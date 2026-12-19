import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encrypt } from '@/lib/crypto';
import { ProviderError } from '@/lib/errors';
import { DoNotContact } from '@/server/db/models/do-not-contact';
import { Integration } from '@/server/db/models/integration';
import { Lead } from '@/server/db/models/lead';
import { QueueItem } from '@/server/db/models/queue-item';
import { Reply } from '@/server/db/models/reply';
import { Workspace } from '@/server/db/models/workspace';
import { generateJson } from '@/server/integrations/anthropic';
import { GMAIL_COMPOSE, GMAIL_READ } from '@/server/integrations/google-oauth';
import {
  getDoNotContact,
  isBlocked,
  listBlocked,
  removeEntry,
} from '@/server/services/do-not-contact';
import { beginTracking, connectGmail, getMailboxes } from '@/server/services/mailboxes';
import { changeTag, checkReplies, listReplies, requestCheck } from '@/server/services/replies';
import { setupTestDb } from './db';

vi.mock('@/server/integrations/anthropic', () => ({
  generateJson: vi.fn(),
  isClaudeReady: vi.fn(),
}));
vi.mock('@/server/jobs/agenda', () => ({ enqueue: vi.fn() }));
setupTestDb();

const claude = vi.mocked(generateJson);
const fetchMock = vi.fn<typeof fetch>();
/** What Gmail holds, by conversation. A missing one was deleted. */
let threads: Record<string, object[]>;
let workspaceId: string;
let userId: string;
let n = 0;

const gmailMessage = (
  id: string,
  from: string,
  at: number,
  snippet: string,
  labelIds = ['INBOX'],
) => ({
  id,
  labelIds,
  snippet,
  internalDate: String(at),
  payload: {
    headers: [
      { name: 'From', value: from },
      { name: 'Subject', value: 'Re: Hi' },
    ],
  },
});

async function emailed(status: 'sent' | 'drafted' = 'sent', over = {}) {
  const i = ++n;
  const email = `tim${i}@x.com`;
  const lead = await Lead.create({
    workspaceId,
    kind: 'customer',
    source: 'manual',
    name: `Tim ${i}`,
    email,
    status: status === 'sent' ? 'contacted' : 'drafted',
  });
  const item = await QueueItem.create({
    workspaceId,
    kind: 'customer',
    leadId: lead._id,
    batchId: new Types.ObjectId(),
    linkedinNote: 'Hi',
    subject: 'Hi',
    body: 'Hi',
    to: email,
    status,
    mailboxUserId: userId,
    gmailThreadId: `t${i}`,
    gmailMessageId: `o${i}`,
    deliveredAt: new Date(),
    ...over,
  });
  threads[`t${i}`] = [
    gmailMessage(`o${i}`, 'me@acme.com', 100, 'Hi', [status === 'sent' ? 'SENT' : 'DRAFT']),
  ];
  return {
    email,
    lead,
    item,
    thread: `t${i}`,
    answer: (snippet: string, from = `Tim <${email}>`) =>
      threads[`t${i}`].push(gmailMessage(`r${i}-${threads[`t${i}`].length}`, from, 200, snippet)),
  };
}
const check = () => checkReplies({ workspaceId, everything: true });
const tagAll = (tag: string) =>
  claude.mockImplementation(async ({ prompt }) => ({
    tags: [...prompt.matchAll(/"id":"([a-f\d]{24})"/g)].map(([, id]) => ({ id, tag })),
  }));

beforeEach(async () => {
  threads = {};
  claude.mockReset();
  tagAll('interested');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url) => {
    const { pathname } = new URL(String(url));
    if (pathname === '/token') return Response.json({ access_token: 'a', expires_in: 3600 });
    const thread = threads[pathname.split('/').pop()!];
    return thread
      ? Response.json({ messages: thread })
      : Response.json({ error: {} }, { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  userId = String(new Types.ObjectId());
  workspaceId = String((await Workspace.create({ name: 'W', ownerId: userId }))._id);
  await Integration.create({
    workspaceId,
    userId,
    provider: 'gmail',
    status: 'connected',
    encryptedSecret: encrypt('r'),
    meta: { address: 'me@acme.com', scopes: [GMAIL_COMPOSE, GMAIL_READ], tracking: true },
  });
});

describe('checking for replies', () => {
  it('saves and tags an answer once, and marks the lead', async () => {
    const tim = await emailed();
    tim.answer('Tell me more');
    await check();
    await check();
    const { cards, peopleEmailed, checking, checkedAt } = await listReplies(workspaceId, {
      page: 1,
    });
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      name: 'Tim',
      email: tim.email,
      tag: 'interested',
      blocked: false,
    });
    expect({ peopleEmailed, checking }).toEqual({ peopleEmailed: 1, checking: false });
    expect(checkedAt).not.toBeNull();
    expect((await Lead.findById(tim.lead._id))?.status).toBe('replied');
    expect(claude).toHaveBeenCalledTimes(1);
  });

  it('reads only conversations FlareFlo started, without full text', async () => {
    await emailed();
    await check();
    const urls = fetchMock.mock.calls.map(([url]) => new URL(String(url)));
    const reads = urls.filter((url) => url.pathname !== '/token');
    expect(reads).toHaveLength(1);
    expect(reads[0].pathname).toMatch(/\/threads\/t\d+$/);
    expect(reads[0].searchParams.get('format')).toBe('metadata');
  });

  it('notices when the founder sent our draft from Gmail', async () => {
    const tim = await emailed('drafted');
    await check();
    expect((await QueueItem.findById(tim.item._id))?.status).toBe('drafted');
    threads[tim.thread] = [gmailMessage('new-id', 'me@acme.com', 100, 'Hi', ['SENT'])];
    await check();
    expect((await QueueItem.findById(tim.item._id))?.status).toBe('sent');
    expect((await Lead.findById(tim.lead._id))?.status).toBe('contacted');
  });

  it('blocks people who ask to stop, even when Claude is down', async () => {
    claude.mockRejectedValue(new ProviderError('down'));
    const tim = await emailed();
    tim.answer('Please remove me', 'Tim <tim@private.com>');
    const ana = await emailed();
    ana.answer('Hello');
    await expect(check()).rejects.toThrow('down');
    const blocked = await getDoNotContact(workspaceId);
    expect(isBlocked(blocked, { email: 'tim@private.com' })).toBe(true);
    expect(isBlocked(blocked, { email: tim.email })).toBe(true);
    expect((await Lead.findById(tim.lead._id))?.status).toBe('do_not_contact');
    expect(await Reply.countDocuments({ workspaceId, tag: null })).toBe(1); // tagged next time
  });

  it('brings a lead back when their address leaves the list', async () => {
    const tim = await emailed();
    tim.answer('unsubscribe');
    await check();
    const { entries } = await listBlocked(workspaceId);
    await removeEntry({ workspaceId, userId }, entries[0].id);
    expect((await Lead.findById(tim.lead._id))?.status).toBe('replied');
    await check(); // the old reply does not block them again
    expect(await DoNotContact.countDocuments({ workspaceId })).toBe(0);
  });

  it('carries on when a conversation was deleted in Gmail', async () => {
    const gone = await emailed();
    delete threads[gone.thread];
    const tim = await emailed();
    tim.answer('Yes');
    await check();
    expect(await Reply.countDocuments({ workspaceId })).toBe(1);
  });

  it('still reads the other mailboxes when one lost access', async () => {
    await Integration.create({
      workspaceId,
      userId: new Types.ObjectId(),
      provider: 'gmail',
      status: 'needs_reauth',
      encryptedSecret: encrypt('old'),
      meta: { address: 'b@acme.com', tracking: true },
    });
    (await emailed()).answer('Yes');
    await check();
    expect(await Reply.countDocuments({ workspaceId })).toBe(1);
  });

  it('turns an answer it does not know into "other"', async () => {
    tagAll('very keen');
    (await emailed()).answer('Hm');
    await check();
    expect((await Reply.findOne({ workspaceId }))?.tag).toBe('other');
  });
});

it('sorts by who to call first, filters, and keeps a tag set by hand', async () => {
  tagAll('not now');
  for (let i = 0; i < 3; i++) (await emailed()).answer('Hm');
  await check();
  const [first] = (await listReplies(workspaceId, { page: 1 })).cards.slice(-1);
  await changeTag({ workspaceId, userId }, first.id, 'interested');
  const { cards } = await listReplies(workspaceId, { page: 1 });
  expect(cards[0].id).toBe(first.id);
  expect((await listReplies(workspaceId, { tag: 'not now', page: 1 })).cards).toHaveLength(2);
  const other = { workspaceId: String(new Types.ObjectId()), userId };
  await expect(changeTag(other, first.id, 'other')).rejects.toThrow('could not find');
});

describe('turning tracking on', () => {
  const by = () => ({ workspaceId, userId });
  const token = (scope: string) =>
    fetchMock
      .mockResolvedValueOnce(
        Response.json({ access_token: 'a', expires_in: 3600, refresh_token: 'r2', scope }),
      )
      .mockResolvedValueOnce(Response.json({ emailAddress: 'me@acme.com' }));
  const withScopes = (scopes: string[], status = 'connected') =>
    Integration.updateOne(by(), { status, meta: { address: 'me@acme.com', scopes } });

  it('asks only for what is missing', async () => {
    await withScopes([GMAIL_COMPOSE]);
    expect(await beginTracking(by())).toEqual({ address: 'me@acme.com', scopes: [GMAIL_READ] });
    await withScopes([GMAIL_COMPOSE], 'needs_reauth');
    expect((await beginTracking(by()))?.scopes).toEqual([GMAIL_COMPOSE, GMAIL_READ]);
    await withScopes([GMAIL_COMPOSE, GMAIL_READ]);
    expect(await beginTracking(by())).toBeNull();
  });

  it('keeps sending possible, and says so when reading was unticked', async () => {
    await withScopes([GMAIL_COMPOSE]);
    token(GMAIL_COMPOSE);
    await expect(connectGmail(by(), 'code', true)).rejects.toMatchObject({
      code: 'missing_read_scope',
    });
    expect((await getMailboxes(workspaceId)).sender).toMatchObject({
      status: 'connected',
      tracking: false,
    });
    fetchMock.mockReset();
    token(`${GMAIL_COMPOSE} ${GMAIL_READ}`);
    await connectGmail(by(), 'code', true);
    expect((await getMailboxes(workspaceId)).sender?.tracking).toBe(true);
  });

  it('needs tracking before a check', async () => {
    await withScopes([GMAIL_COMPOSE]);
    await expect(requestCheck(by())).rejects.toMatchObject({ code: 'not_connected' });
  });
});
