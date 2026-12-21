import { decrypt, encrypt } from '@/lib/crypto';
import { AppError, NotConnected, NotFound } from '@/lib/errors';
import { Integration } from '@/server/db/models/integration';
import { User } from '@/server/db/models/user';
import { Workspace } from '@/server/db/models/workspace';
import { getAddress } from '@/server/integrations/gmail';
import {
  exchangeCode,
  GMAIL_COMPOSE,
  GMAIL_READ,
  revokeAccess,
} from '@/server/integrations/google-oauth';
import { audit } from './audit';

type Actor = { workspaceId: string; userId: string };

export interface MailboxInfo {
  userId: string;
  name: string;
  address: string;
  status: 'connected' | 'needs_reauth';
  /** True when this person turned on reply tracking, and Google allows it. */
  tracking: boolean;
}

interface GmailMeta {
  address?: string;
  scopes?: string[];
  tracking?: boolean;
}

/** Everyone's connected Gmail, and the one that sends. */
export async function getMailboxes(workspaceId: string) {
  const [docs, workspace] = await Promise.all([
    Integration.find({ workspaceId, provider: 'gmail' }).sort({ createdAt: 1 }).lean(),
    Workspace.findById(workspaceId, 'ownerId settings.mailboxUserId').lean(),
  ]);
  const users = docs.length
    ? await User.find({ _id: { $in: docs.map((doc) => doc.userId) } }, 'name').lean()
    : [];
  const names = new Map(users.map((user) => [String(user._id), user.name ?? '']));
  const mailboxes = docs.map((doc): MailboxInfo => {
    const { address = '', tracking = false } = (doc.meta ?? {}) as GmailMeta;
    const userId = String(doc.userId);
    return { userId, name: names.get(userId) ?? '', address, status: doc.status, tracking };
  });
  const of = (userId: unknown) => mailboxes.find((box) => box.userId === String(userId));
  // The chosen one, else the owner's, else whoever connected first.
  const sender = of(workspace?.settings?.mailboxUserId) ?? of(workspace?.ownerId) ?? mailboxes[0];
  return { mailboxes, sender: sender ?? null };
}

const ownMailbox = ({ workspaceId, userId }: Actor) => ({
  workspaceId,
  userId,
  provider: 'gmail' as const,
});

/** What to ask Google for. Someone who had reply tracking on keeps it when they reconnect. */
export async function scopesToAsk(by: Actor) {
  const meta = (await Integration.findOne(ownMailbox(by), 'meta').lean())?.meta as
    GmailMeta | undefined;
  return meta?.tracking ? [GMAIL_COMPOSE, GMAIL_READ] : [GMAIL_COMPOSE];
}

/**
 * Turns reply tracking on. Returns what to ask Google, or null when Google already allows it and
 * nothing more is needed.
 */
export async function beginTracking(by: Actor) {
  const own = ownMailbox(by);
  const doc = await Integration.findOne(own).lean();
  if (!doc) throw new NotConnected('Connect Gmail first.');
  const { address = '', scopes = [] } = (doc.meta ?? {}) as GmailMeta;
  // Lost access has to be given again in full.
  if (doc.status !== 'connected') return { address, scopes: [GMAIL_COMPOSE, GMAIL_READ] };
  if (!scopes.includes(GMAIL_READ)) return { address, scopes: [GMAIL_READ] };
  await Integration.updateOne(own, { 'meta.tracking': true });
  await audit(by, 'reply_tracking.changed', { on: true });
  return null;
}

export async function stopTracking(by: Actor) {
  await Integration.updateOne(ownMailbox(by), { 'meta.tracking': false });
  await audit(by, 'reply_tracking.changed', { on: false });
}

/**
 * Finishes connecting, after Google sent the user back with a code. With `tracking`, the user was
 * asked for reading too, on top of what they gave before.
 */
export async function connectGmail(by: Actor, code: string, tracking = false) {
  const { accessToken, refreshToken, scopes } = await exchangeCode(code);
  // Google lets people untick a permission, so check what we really got.
  if (!scopes.includes(GMAIL_COMPOSE)) {
    throw new AppError('missing_scope', 'Google did not give FlareFlo access to write email.');
  }
  if (tracking && !scopes.includes(GMAIL_READ)) {
    throw new AppError('missing_read_scope', 'Google did not give FlareFlo access to replies.');
  }
  if (!refreshToken) throw new AppError('no_refresh_token', 'Google did not finish connecting.');
  const address = await getAddress(accessToken);

  const own = ownMailbox(by);
  const before = await Integration.findOne(own).select('+encryptedSecret').lean();
  const old = (before?.meta ?? {}) as GmailMeta;
  if (tracking && old.address && old.address !== address) {
    throw new AppError('wrong_account', 'That is another Google account.');
  }
  await Integration.init(); // the unique index must exist first
  const save = () =>
    Integration.updateOne(
      own,
      {
        status: 'connected',
        encryptedSecret: encrypt(refreshToken),
        meta: {
          address,
          scopes,
          tracking: scopes.includes(GMAIL_READ) && (tracking || old.tracking === true),
        },
      },
      { upsert: true },
    );
  await save().catch((error: { code?: number }) => {
    if (error.code === 11000) return save(); // connected in two tabs at once
    throw error;
  });
  if (before?.encryptedSecret && old.address && old.address !== address) {
    await revokeAccess(decrypt(before.encryptedSecret));
  }
  await audit(by, 'integration.connected', { provider: 'gmail' });
  if (tracking) await audit(by, 'reply_tracking.changed', { on: true });
}

/** Deletes our copy of the access, and asks Google to end it. */
export async function disconnectGmail(by: Actor, mailboxUserId = by.userId) {
  const { workspaceId } = by;
  const doc = await Integration.findOneAndDelete({
    workspaceId,
    userId: mailboxUserId,
    provider: 'gmail',
  })
    .select('+encryptedSecret')
    .lean();
  if (!doc) return { revoked: true };
  await Workspace.updateOne(
    { _id: workspaceId, 'settings.mailboxUserId': mailboxUserId },
    { $unset: { 'settings.mailboxUserId': 1 } },
  );
  await audit(by, 'integration.disconnected', { provider: 'gmail', memberId: mailboxUserId });
  return { revoked: !doc.encryptedSecret || (await revokeAccess(decrypt(doc.encryptedSecret))) };
}

/** Picks whose Gmail sends the workspace's email. */
export async function chooseMailbox(by: Actor, userId: string) {
  const { workspaceId } = by;
  if (!(await Integration.exists({ workspaceId, userId, provider: 'gmail' }))) {
    throw new NotFound("That person's Gmail isn't connected.");
  }
  await Workspace.updateOne({ _id: workspaceId }, { 'settings.mailboxUserId': userId });
  await audit(by, 'mailbox.changed', { memberId: userId });
}
