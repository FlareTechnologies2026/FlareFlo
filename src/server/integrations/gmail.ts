import { log } from '@/server/log';
import MailComposer from 'nodemailer/lib/mail-composer';
import { z } from 'zod';
import { decrypt } from '@/lib/crypto';
import {
  AppError,
  NeedsReauth,
  NotConnected,
  OutcomeUnknown,
  ProviderError,
  RateLimited,
} from '@/lib/errors';
import { Integration } from '@/server/db/models/integration';
import { googleUrl, refreshAccess } from './google-oauth';

const TIMEOUT_MS = 30_000;

/** Gmail is connected per person, so a mailbox is a person in a workspace. */
export interface Mailbox {
  workspaceId: string;
  userId: string;
}

// ---------- Access ----------

/** Short-lived access tokens, kept in memory only. The key is the encrypted refresh token. */
const tokens = new Map<string, { token: string; expiresAt: number }>();

const reauth = () =>
  new NeedsReauth('Google no longer lets FlareFlo use your Gmail. Reconnect it.');

async function markReauth({ workspaceId, userId }: Mailbox, encryptedSecret: string) {
  tokens.delete(encryptedSecret);
  // Only for the token we used. The user may have reconnected in the meantime.
  await Integration.updateOne(
    { workspaceId, userId, provider: 'gmail', encryptedSecret },
    { status: 'needs_reauth' },
  );
}

async function getAccess(box: Mailbox) {
  const integration = await Integration.findOne({ ...box, provider: 'gmail' })
    .select('+encryptedSecret')
    .lean();
  if (!integration?.encryptedSecret) throw new NotConnected('Connect Gmail first.');
  if (integration.status === 'needs_reauth') throw reauth();
  const { encryptedSecret } = integration;
  const cached = tokens.get(encryptedSecret);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return { token: cached.token, encryptedSecret };
  }
  try {
    const { accessToken, expiresAt } = await refreshAccess(decrypt(encryptedSecret));
    tokens.set(encryptedSecret, { token: accessToken, expiresAt });
    return { token: accessToken, encryptedSecret };
  } catch (error) {
    if (error instanceof NeedsReauth) await markReauth(box, encryptedSecret);
    throw error;
  }
}

// ---------- Requests ----------

interface RequestOptions {
  body?: object;
  /** A send must never happen twice, so an unclear answer is not an ordinary error. */
  once?: boolean;
}

const unknownOutcome = () =>
  new OutcomeUnknown(
    "Gmail didn't confirm this one, so it may already be there. Check Gmail before you try again.",
  );
const noAnswer = () => new ProviderError("Gmail didn't answer. Try again in a moment.");

/** The request never left, so it is safe to try again. */
const neverSent = (error: unknown) => {
  const code = (error as { cause?: { code?: string } })?.cause?.code ?? '';
  return ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'].includes(code);
};

const errorSchema = z.object({
  error: z.object({
    status: z.string().optional(),
    errors: z.array(z.object({ reason: z.string().optional() })).optional(),
  }),
});

/** Never log the address, the subject or the body: they hold people's details. */
async function send(token: string, path: string, { body, once }: RequestOptions) {
  let status: number;
  let text: string;
  try {
    const response = await fetch(googleUrl('gmail.googleapis.com', `/gmail/v1/users/me${path}`), {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        ...(body && { 'content-type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
      cache: 'no-store',
    });
    status = response.status;
    text = await response.text();
  } catch (error) {
    throw once && !neverSent(error) ? unknownOutcome() : noAnswer();
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  if (status >= 200 && status < 300) return json;

  const details = errorSchema.safeParse(json).data?.error;
  const reason = details?.errors?.[0]?.reason ?? details?.status ?? '';
  log.error({ path: path.split(/[/?]/)[1], status, reason }, 'Gmail API error');
  if (status === 401) throw reauth();
  if (status === 429 || (status === 403 && /limitExceeded|quotaExceeded/i.test(reason))) {
    throw new RateLimited('Gmail asked us to slow down. Try again later.');
  }
  if (status === 403 && /insufficientPermissions|PERMISSION_DENIED/i.test(reason)) throw reauth();
  if (status === 403 && reason === 'domainPolicy') {
    throw new AppError('gmail_blocked', "Your company's Google admin blocks apps like FlareFlo.");
  }
  if (status === 403) {
    throw new AppError('google_setup', "FlareFlo's Google setup has a problem. Contact support.");
  }
  if (status === 404) throw new AppError('gmail_gone', 'That is no longer in Gmail.', 404);
  if (status < 500) {
    throw new AppError('gmail_refused', 'Gmail refused this email. Check the address.');
  }
  // 503 means Gmail turned the request away. The others can come after it did the work.
  throw once && status !== 503 ? unknownOutcome() : noAnswer();
}

export async function gmailRequest(box: Mailbox, path: string, options: RequestOptions = {}) {
  const { token, encryptedSecret } = await getAccess(box);
  try {
    return await send(token, path, options);
  } catch (error) {
    if (!(error instanceof NeedsReauth)) throw error;
  }
  // The token can end early. A 401 means nothing happened, so one more try is safe.
  tokens.delete(encryptedSecret);
  const fresh = await getAccess(box);
  try {
    return await send(fresh.token, path, options);
  } catch (error) {
    if (error instanceof NeedsReauth) await markReauth(box, fresh.encryptedSecret);
    throw error;
  }
}

/** The address of the mailbox this access token belongs to. */
export async function getAddress(accessToken: string) {
  const profile = z
    .object({ emailAddress: z.email() })
    .safeParse(await send(accessToken, '/profile', {}));
  if (!profile.success) throw noAnswer();
  return profile.data.emailAddress.toLowerCase();
}

// ---------- Writing email ----------

export interface Email {
  from: { name: string; address: string };
  to: string;
  subject: string;
  body: string;
  footer: string;
}

export async function buildRaw({ from, to, subject, body, footer }: Email) {
  const text = footer.trim() ? `${body.trimEnd()}\n\n--\n${footer.trim()}` : body.trimEnd();
  const message = await new MailComposer({
    from,
    to: { name: '', address: to }, // an object, so the address is never parsed as a list
    subject,
    text,
    disableFileAccess: true,
    disableUrlAccess: true,
  })
    .compile()
    .build();
  return message.toString('base64url');
}

export interface Delivered {
  id: string;
  threadId: string;
  draftId?: string;
  viewUrl: string;
}

const messageSchema = z.object({ id: z.string().min(1), threadId: z.string().min(1) });
const draftSchema = z.object({ id: z.string().min(1), message: messageSchema });

export const threadUrl = (threadId: string) =>
  `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(threadId)}`;

export async function createDraft(box: Mailbox, email: Email): Promise<Delivered> {
  const raw = await buildRaw(email);
  const draft = draftSchema.safeParse(
    await gmailRequest(box, '/drafts', { body: { message: { raw } } }),
  );
  if (!draft.success) throw unknownOutcome();
  const { id, message } = draft.data;
  return { ...message, draftId: id, viewUrl: 'https://mail.google.com/mail/u/0/#drafts' };
}

export async function sendMessage(box: Mailbox, email: Email): Promise<Delivered> {
  const raw = await buildRaw(email);
  const sent = messageSchema.safeParse(
    await gmailRequest(box, '/messages/send', { body: { raw }, once: true }),
  );
  if (!sent.success) throw unknownOutcome();
  return { ...sent.data, viewUrl: threadUrl(sent.data.threadId) };
}

// ---------- Reading conversations FlareFlo started ----------

export interface ThreadMessage {
  id: string;
  labelIds: string[];
  snippet: string;
  /** Milliseconds since 1970. */
  receivedAt: number;
  headers: { name: string; value: string }[];
}

const threadSchema = z.object({
  messages: z
    .array(
      z
        .object({
          id: z.string(),
          labelIds: z.array(z.string()).default([]),
          snippet: z.string().default(''),
          internalDate: z.coerce.number(),
          payload: z
            .object({
              headers: z.array(z.object({ name: z.string(), value: z.string() })).default([]),
            })
            .default({ headers: [] }),
        })
        .transform(({ internalDate, payload, ...message }): ThreadMessage => ({
          ...message,
          receivedAt: internalDate,
          headers: payload.headers,
        })),
    )
    .default([]),
});

/** One conversation: who wrote, when, and the first lines. Not the full text. */
export async function getThread(box: Mailbox, threadId: string) {
  const query = new URLSearchParams([
    ['format', 'metadata'],
    ['metadataHeaders', 'From'],
    ['metadataHeaders', 'Subject'],
  ]);
  const thread = threadSchema.safeParse(
    await gmailRequest(box, `/threads/${encodeURIComponent(threadId)}?${query}`),
  );
  if (!thread.success) throw noAnswer();
  return thread.data.messages;
}
