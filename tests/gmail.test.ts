import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decrypt, encrypt } from '@/lib/crypto';
import { Integration } from '@/server/db/models/integration';
import { Workspace } from '@/server/db/models/workspace';
import { buildRaw, createDraft, sendMessage } from '@/server/integrations/gmail';
import { GMAIL_COMPOSE, googleAuthUrl } from '@/server/integrations/google-oauth';
import { listConnectedTools } from '@/server/services/integrations';
import {
  chooseMailbox,
  connectGmail,
  disconnectGmail,
  getMailboxes,
} from '@/server/services/mailboxes';
import { setupTestDb } from './db';

setupTestDb();

const fetchMock = vi.fn<typeof fetch>();
const reply = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValueOnce(Response.json(body, { status }));
const token = (over = {}) => ({
  access_token: `access-${Math.random()}`,
  expires_in: 3600,
  scope: `openid ${GMAIL_COMPOSE}`,
  ...over,
});
const gmailError = (status: number, reason: string) =>
  reply({ error: { errors: [{ reason }] } }, status);
const called = () => fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname);

const email = {
  from: { name: 'Riyā', address: 'riya@acme.com' },
  to: 'tim@x.com',
  subject: 'Héllo ✓',
  body: 'Hi Tim,\n\nनमस्ते\n',
  footer: 'Acme, Pune',
};
const decode = (raw: string) => Buffer.from(raw, 'base64url').toString('utf8');

let by: { workspaceId: string; userId: string };
const stored = () => Integration.findOne(by).select('+encryptedSecret').lean();

beforeEach(async () => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const ownerId = new Types.ObjectId();
  const ws = await Workspace.create({ name: 'W', ownerId });
  by = { workspaceId: String(ws._id), userId: String(ownerId) };
});

const connected = () =>
  Integration.create({
    ...by,
    provider: 'gmail',
    status: 'connected',
    encryptedSecret: encrypt('refresh-1'),
    meta: { address: 'riya@acme.com', scopes: [GMAIL_COMPOSE] },
  });

describe('the email', () => {
  it('keeps every character, and adds the footer', async () => {
    const mime = decode(await buildRaw(email));
    expect(mime).toContain('To: tim@x.com\r\n');
    expect(mime).toContain('From: =?UTF-8?Q?Riy=C4=81?= <riya@acme.com>');
    expect(mime).toContain('Subject: =?UTF-8?Q?H=C3=A9llo_=E2=9C=93?=');
    expect(mime).toMatch(/content-type: text\/plain; charset=utf-8/i);
    const text = mime.slice(mime.indexOf('\r\n\r\n') + 4);
    const plain = /transfer-encoding: base64/i.test(mime)
      ? Buffer.from(text, 'base64').toString('utf8')
      : Buffer.from(
          text
            .replace(/=\r\n/g, '')
            .replace(/=([\dA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))),
          'latin1',
        ).toString('utf8');
    expect(plain.replace(/\r\n/g, '\n').trimEnd()).toBe('Hi Tim,\n\nनमस्ते\n\n--\nAcme, Pune');
  });

  it('cannot get extra recipients or headers from its fields', async () => {
    const mime = decode(
      await buildRaw({ ...email, subject: 'Hi\r\nBcc: evil@x.com', to: 'a@x.com, b@x.com' }),
    );
    expect(mime).not.toMatch(/^bcc:/im);
    expect(mime.match(/^To:.*$/m)?.[0]).not.toMatch(/b@x\.com>?,|, *b@x\.com$/);
  });
});

describe('the client', () => {
  it('refreshes access once and reuses it', async () => {
    await connected();
    reply(token());
    reply({ id: 'd1', message: { id: 'm1', threadId: 't1' } });
    reply({ id: 'm2', threadId: 't2' });
    expect(await createDraft(by, email)).toMatchObject({ id: 'm1', threadId: 't1', draftId: 'd1' });
    expect(await sendMessage(by, email)).toMatchObject({
      viewUrl: 'https://mail.google.com/mail/u/0/#all/t2',
    });
    expect(called()).toEqual([
      '/token',
      '/gmail/v1/users/me/drafts',
      '/gmail/v1/users/me/messages/send',
    ]);
    expect(String(fetchMock.mock.calls[0][1]?.body)).toContain('refresh_token=refresh-1');
  });

  it('marks the connection when Google ended the access, and then stops asking', async () => {
    await connected();
    reply({ error: 'invalid_grant' }, 400);
    await expect(sendMessage(by, email)).rejects.toMatchObject({ code: 'needs_reauth' });
    expect((await stored())?.status).toBe('needs_reauth');
    await expect(sendMessage(by, email)).rejects.toMatchObject({ code: 'needs_reauth' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const tools = await listConnectedTools(by.workspaceId);
    expect(tools.find((tool) => tool.id === 'gmail')?.status).toBe('reauth');
  });

  it('gets a fresh token after one 401', async () => {
    await connected();
    reply(token());
    gmailError(401, 'authError');
    reply(token());
    reply({ id: 'm', threadId: 't' });
    await sendMessage(by, email);
    expect((await stored())?.status).toBe('connected');
  });

  it.each([
    [429, 'x', 'rate_limited'],
    [403, 'userRateLimitExceeded', 'rate_limited'],
    [403, 'domainPolicy', 'gmail_blocked'],
    [400, 'invalidArgument', 'gmail_refused'],
    [503, 'backendError', 'provider_error'],
    [500, 'backendError', 'outcome_unknown'],
  ])('sending: %i %s is %s', async (status, reason, code) => {
    await connected();
    reply(token());
    gmailError(status, reason);
    await expect(sendMessage(by, email)).rejects.toMatchObject({ code });
  });

  it('knows a lost connection from one that was never made', async () => {
    await connected();
    reply(token());
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(sendMessage(by, email)).rejects.toMatchObject({ code: 'outcome_unknown' });
    const refused = new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    fetchMock.mockRejectedValueOnce(refused);
    await expect(sendMessage(by, email)).rejects.toMatchObject({ code: 'provider_error' });
  });
});

describe('connecting', () => {
  it('asks only for writing email', () => {
    const params = new URL(googleAuthUrl('s', [GMAIL_COMPOSE])).searchParams;
    expect(params.get('scope')).toBe(`openid email ${GMAIL_COMPOSE}`);
    expect(Object.fromEntries(params)).toMatchObject({
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      redirect_uri: 'http://localhost:3000/api/integrations/gmail/callback',
      state: 's',
    });
  });

  it('stores the token encrypted, and reconnecting replaces it', async () => {
    for (const refresh_token of ['refresh-a', 'refresh-b']) {
      reply(token({ refresh_token }));
      reply({ emailAddress: 'Riya@acme.com' });
      await connectGmail(by, 'code');
    }
    expect(await Integration.countDocuments()).toBe(1);
    const doc = (await stored())!;
    expect(JSON.stringify(doc)).not.toContain('refresh-');
    expect(decrypt(doc.encryptedSecret!)).toBe('refresh-b');
    expect((await getMailboxes(by.workspaceId)).sender?.address).toBe('riya@acme.com');
  });

  it('saves nothing when the user unticked the permission', async () => {
    reply(token({ refresh_token: 'r', scope: 'openid email' }));
    await expect(connectGmail(by, 'code')).rejects.toMatchObject({ code: 'missing_scope' });
    expect(await Integration.countDocuments()).toBe(0);
  });

  it('disconnecting tells Google and deletes our copy, also when Google is down', async () => {
    await connected();
    reply({});
    expect(await disconnectGmail(by)).toEqual({ revoked: true });
    expect(String(fetchMock.mock.lastCall![1]?.body)).toBe('token=refresh-1');
    await connected();
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    expect(await disconnectGmail(by)).toEqual({ revoked: false });
    expect(await Integration.countDocuments()).toBe(0);
  });

  it("uses the owner's mailbox until an admin picks another", async () => {
    const admin = { ...by, userId: String(new Types.ObjectId()) };
    await Integration.create({
      ...admin,
      provider: 'gmail',
      status: 'connected',
      meta: { address: 'admin@acme.com' },
    });
    const sender = async () => (await getMailboxes(by.workspaceId)).sender?.address;
    expect(await sender()).toBe('admin@acme.com'); // nobody else connected yet
    await connected();
    expect(await sender()).toBe('riya@acme.com');
    await chooseMailbox(by, admin.userId);
    expect(await sender()).toBe('admin@acme.com');
    await expect(chooseMailbox(by, String(new Types.ObjectId()))).rejects.toThrow();
  });
});
