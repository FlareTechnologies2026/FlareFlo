import { globSync, readFileSync } from 'node:fs';
import mongoose, { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decrypt, encrypt } from '@/lib/crypto';
import { getEnv } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { keepOnlyLink } from '@/server/ai/text';
import { FailedJob } from '@/server/db/models/failed-job';
import { Heartbeat } from '@/server/db/models/heartbeat';
import { Icp } from '@/server/db/models/icp';
import { Integration } from '@/server/db/models/integration';
import { Lead } from '@/server/db/models/lead';
import { Membership } from '@/server/db/models/membership';
import { QueueItem } from '@/server/db/models/queue-item';
import { User } from '@/server/db/models/user';
import { Workspace } from '@/server/db/models/workspace';
import { WriteBatch } from '@/server/db/models/write-batch';
import { describeError } from '@/server/log';
import { getOverview } from '@/server/services/admin';
import { deliverDue, retry } from '@/server/services/delivery';
import { addDeckForTest } from './fixtures/records';
import { clearExample, hasExample, loadExample } from '@/server/services/example';
import { listFailedJobs, retryJob } from '@/server/services/failed-jobs';
import { checkHealth } from '@/server/services/health';
import { getHome, whatNext } from '@/server/services/home';
import { addLead, findBuyers } from '@/server/services/leads';
import * as queue from '@/server/services/queue';
import { takeOne } from '@/server/services/rate-limit';
import { rotateSecrets } from '@/server/services/rotate-secrets';
import { rescore } from '@/server/services/scoring';
import { requestMessages } from '@/server/services/writing';
import {
  deleteWorkspace,
  exportWorkspace,
  purgeWorkspace,
  WORKSPACE_DATA,
} from '@/server/services/workspace-data';
import { resolveWorkspace } from '@/server/services/workspaces';
import { makeUser, setupTestDb } from './db';

const mocks = vi.hoisted(() => ({
  createDraft: vi.fn(),
  sendMessage: vi.fn(),
  searchPeople: vi.fn(),
  matchPerson: vi.fn(),
  enqueue: vi.fn(),
  cancel: vi.fn(),
  deleteDeckFile: vi.fn(),
  revokeAccess: vi.fn(),
  revokeZoho: vi.fn(),
}));
vi.mock('@/server/integrations/gmail', () => ({
  createDraft: mocks.createDraft,
  sendMessage: mocks.sendMessage,
  getAddress: vi.fn(),
}));
vi.mock('@/server/integrations/apollo', async (original) => ({
  ...(await original<typeof import('@/server/integrations/apollo')>()),
  searchPeople: mocks.searchPeople,
  matchPerson: mocks.matchPerson,
}));
vi.mock('@/server/integrations/storage', () => ({ deleteDeckFile: mocks.deleteDeckFile }));
vi.mock('@/server/integrations/google-oauth', () => ({ revokeAccess: mocks.revokeAccess }));
vi.mock('@/server/integrations/zoho', () => ({ revokeZoho: mocks.revokeZoho }));
vi.mock('@/server/jobs/agenda', () => ({
  enqueue: mocks.enqueue,
  getAgenda: async () => ({ cancel: mocks.cancel }),
}));

setupTestDb();

async function makeOwner(name = 'Riya') {
  const user = await makeUser(name);
  const { workspace } = await resolveWorkspace(user);
  return { workspaceId: workspace.id, userId: user.id, role: 'owner' as const };
}
type Owner = Awaited<ReturnType<typeof makeOwner>>;

const connectGmail = ({ workspaceId, userId }: Owner) =>
  Integration.create({
    workspaceId,
    userId,
    provider: 'gmail',
    status: 'connected',
    encryptedSecret: encrypt('gmail-token'),
    meta: { address: 'riya@acme.com' },
  });

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.createDraft.mockResolvedValue({ id: 'm', threadId: 't', viewUrl: 'https://mail/1' });
  mocks.sendMessage.mockResolvedValue({ id: 'm', threadId: 't', viewUrl: 'https://mail/1' });
  mocks.cancel.mockResolvedValue(0);
  mocks.enqueue.mockResolvedValue(undefined);
  mocks.revokeAccess.mockResolvedValue(true);
  mocks.revokeZoho.mockResolvedValue(true);
});

describe('example data', () => {
  it('loads once, also after a double click, and is marked', async () => {
    const { workspaceId } = await makeOwner();
    await Promise.allSettled([loadExample(workspaceId), loadExample(workspaceId)]);
    expect(await Lead.countDocuments({ workspaceId })).toBe(4);
    expect(await QueueItem.countDocuments({ workspaceId })).toBe(1);
    expect(await Lead.countDocuments({ workspaceId, example: { $ne: true } })).toBe(0);
    expect(await hasExample(workspaceId)).toBe(true);
  });

  it('cannot be approved, looked up, scored, written to or tried again', async () => {
    const by = await makeOwner();
    await connectGmail(by);
    await loadExample(by.workspaceId);
    const item = (await QueueItem.findOne())!;
    const id = String(item._id);
    const example = { code: 'example' };
    await expect(queue.approve(by, id, 'draft')).rejects.toMatchObject(example);
    await expect(queue.findEmail(by, id)).rejects.toMatchObject(example);
    await queue.approveMany(by, 'customer', [id], 'draft').catch(() => {});
    await queue.approveRest(by, 'customer', 1, 'draft').catch(() => {});
    const leads = (await Lead.find().lean()).map((l) => String(l._id));
    await rescore(by.workspaceId, leads).catch(() => {});
    await requestMessages(by, leads).catch(() => {});
    expect(mocks.matchPerson).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(await QueueItem.findById(id).lean()).toMatchObject({ status: 'waiting' });
    await QueueItem.updateOne({ _id: id }, { status: 'failed' });
    await expect(retry(by, id, 'draft', true)).rejects.toMatchObject(example);
  });

  it.each(['draft', 'send'] as const)(
    'is not delivered, even when the database says it is approved (%s)',
    async (onApprove) => {
      const by = await makeOwner();
      await connectGmail(by);
      await loadExample(by.workspaceId);
      const forced = {
        status: 'approved_pending_delivery',
        onApprove,
        mailboxUserId: by.userId,
        approvedAt: new Date(),
        queuedAt: new Date(),
      };
      await QueueItem.updateMany({}, forced);
      await deliverDue();
      // Also when only the person is marked.
      await QueueItem.updateMany({}, { ...forced, example: false, deliverAfter: null });
      await Workspace.updateMany({}, { 'delivery.nextSendAt': null });
      await deliverDue();
      expect(mocks.createDraft).not.toHaveBeenCalled();
      expect(mocks.sendMessage).not.toHaveBeenCalled();
      expect(await QueueItem.findOne().lean()).toMatchObject({ status: 'failed' });
    },
  );

  it('makes room for real people, and never mixes with them', async () => {
    const { workspaceId } = await makeOwner();
    await loadExample(workspaceId);
    await addLead(workspaceId, {
      name: 'Real Person',
      company: 'Real',
      title: '',
      location: '',
      linkedinUrl: '',
      email: '',
    } as Parameters<typeof addLead>[1]);
    expect((await Lead.find().lean()).map((l) => l.name)).toEqual(['Real Person']);
    expect(await QueueItem.countDocuments()).toBe(0);
    await expect(loadExample(workspaceId)).rejects.toMatchObject({ code: 'not_empty' });
    await clearExample(workspaceId);
    expect(await Lead.countDocuments()).toBe(1);
  });
});

it('SENDING_DISABLED stops drafts and sends in the next run, and loses nothing', async () => {
  const by = await makeOwner();
  await connectGmail(by);
  const { workspaceId } = by;
  const lead = await Lead.create({ workspaceId, kind: 'customer', source: 'manual', name: 'Tim' });
  const item = await QueueItem.create({
    workspaceId,
    leadId: lead._id,
    batchId: new Types.ObjectId(),
    kind: 'customer',
    subject: 'Hello',
    body: 'Hi',
    to: 'tim@example.com',
  });
  await queue.approve(by, String(item._id), 'draft');
  getEnv().SENDING_DISABLED = true;
  try {
    await deliverDue();
    expect(mocks.createDraft).not.toHaveBeenCalled();
    expect((await QueueItem.findById(item._id).lean())?.status).toBe('approved_pending_delivery');
  } finally {
    getEnv().SENDING_DISABLED = false;
  }
  await deliverDue();
  expect(mocks.createDraft).toHaveBeenCalledTimes(1);
});

describe('limits', () => {
  it('stops Apollo searches after 60 in an hour, per workspace', async () => {
    const [one, two] = [await makeOwner('One'), await makeOwner('Two')];
    mocks.searchPeople.mockResolvedValue([]);
    for (const { workspaceId } of [one, two]) await Icp.create({ workspaceId, titles: ['CEO'] });
    const limit = { key: `apollo:${one.workspaceId}`, max: 60, windowMs: 3_600_000, message: 'x' };
    for (let i = 0; i < 60; i++) await takeOne(limit);
    await expect(findBuyers(one.workspaceId)).rejects.toMatchObject({ status: 429 });
    await expect(findBuyers(two.workspaceId)).resolves.toEqual({ added: 0 });
  });
});

describe('your data', () => {
  it('covers every model that belongs to a workspace', () => {
    const owned = globSync('src/server/db/models/*.ts')
      .filter((file) => /^\s*workspaceId:/m.test(readFileSync(file, 'utf8')))
      .map((file) => file.replace(/^.*[\\/]|\.ts$/g, ''));
    const covered = Object.values(WORKSPACE_DATA).map((model) =>
      model.modelName.replace(/(?<!^)([A-Z])/g, '-$1').toLowerCase(),
    );
    expect(covered.sort()).toEqual(owned.sort());
  });

  it('exports everything but the secrets, for the owner only', async () => {
    const by = await makeOwner();
    await connectGmail(by);
    await addDeckForTest(by);
    await loadExample(by.workspaceId);
    const text = JSON.stringify(await exportWorkspace(by));
    expect(text).toContain('Riya Kapoor');
    expect(text).toContain('riya@acme.com');
    expect(text).not.toMatch(/encryptedSecret|gmail-token|v1\.|s3Key/);
    await expect(exportWorkspace({ ...by, role: 'admin' } as never)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('deletes a workspace for good and leaves others alone', async () => {
    const by = await makeOwner();
    const other = await makeOwner('Omar');
    const friend = await makeUser('Friend');
    await Membership.create({ workspaceId: by.workspaceId, userId: friend.id, role: 'member' });
    await User.updateOne({ _id: friend.id }, { defaultWorkspaceId: by.workspaceId });
    for (const owner of [by, other]) {
      await connectGmail(owner);
      await addDeckForTest(owner);
      await loadExample(owner.workspaceId);
    }
    await Integration.create({
      workspaceId: by.workspaceId,
      provider: 'zoho',
      status: 'connected',
      encryptedSecret: encrypt('zoho-token'),
      meta: { centre: 'in' },
    });
    const { name } = (await Workspace.findById(by.workspaceId).lean())!;

    await expect(deleteWorkspace(by, 'wrong')).rejects.toMatchObject({ code: 'wrong_name' });
    await expect(deleteWorkspace({ ...by, role: 'admin' }, name)).rejects.toMatchObject({
      status: 403,
    });
    expect(await Lead.countDocuments({ workspaceId: by.workspaceId })).toBe(4);

    await expect(deleteWorkspace(by, name)).resolves.toEqual({ revoked: true });
    expect(mocks.revokeAccess).toHaveBeenCalledWith('gmail-token');
    expect(mocks.revokeZoho).toHaveBeenCalledWith('in', 'zoho-token');
    expect(mocks.deleteDeckFile.mock.calls).toEqual([[`decks/${by.workspaceId}`]]);
    expect(mocks.cancel).toHaveBeenCalledWith({ data: { workspaceId: by.workspaceId } });
    const left = async (workspaceId: string) => {
      const collections = await mongoose.connection.db!.collections();
      const id = new Types.ObjectId(workspaceId);
      const counts = await Promise.all(
        collections.map((c) =>
          c.countDocuments({ $or: [{ workspaceId: id }, { _id: id }, { defaultWorkspaceId: id }] }),
        ),
      );
      return counts.reduce((sum, n) => sum + n, 0);
    };
    expect(await left(by.workspaceId)).toBe(0);
    expect(await left(other.workspaceId)).toBeGreaterThan(6);

    // A job that was still running saves something. The clean-up later removes it.
    await Lead.create({
      workspaceId: by.workspaceId,
      kind: 'customer',
      source: 'manual',
      name: 'Late',
    });
    await purgeWorkspace({ workspaceId: by.workspaceId });
    expect(await left(by.workspaceId)).toBe(0);
    await purgeWorkspace({ workspaceId: other.workspaceId }); // exists, so nothing happens
    expect(await left(other.workspaceId)).toBeGreaterThan(6);

    // Its people can still sign in, and get a new workspace.
    expect((await resolveWorkspace(friend)).role).toBe('owner');
  });

  it('deletes even when Google does not answer, and says so', async () => {
    const by = await makeOwner();
    await connectGmail(by);
    mocks.revokeAccess.mockRejectedValue(new Error('down'));
    const { name } = (await Workspace.findById(by.workspaceId).lean())!;
    await expect(deleteWorkspace(by, name)).resolves.toEqual({ revoked: false });
    expect(await Integration.countDocuments()).toBe(0);
  });
});

describe('home', () => {
  it('counts what is there and names the next step', async () => {
    const by = await makeOwner();
    const { workspaceId } = by;
    const next = async () => whatNext(await getHome(workspaceId)).title;
    expect(await next()).toBe('Tell FlareFlo who you sell to');
    await Icp.create({ workspaceId, sell: 'Bikes', titles: ['CEO'] });
    expect(await next()).toBe('Find your first buyers');
    await loadExample(workspaceId);
    expect(await next()).toBe('1 message waiting for your OK');
    expect((await getHome(workspaceId)).done).toEqual({
      icp: true,
      apollo: false,
      gmail: false,
      buyers: false, // examples don't count
      approved: false,
    });
    await QueueItem.updateMany({}, { status: 'sent' });
    expect(await next()).toBe('Check your replies');
    expect((await getHome(workspaceId)).counts).toEqual({
      people: 4,
      waiting: 0,
      out: 1,
      replies: 0,
    });
  });
});

describe('operations', () => {
  it('health needs the database and a worker that was seen in the last two minutes', async () => {
    expect(await checkHealth()).toEqual({ ok: false, db: 'ok', worker: 'down' });
    await Heartbeat.create({ _id: 'worker', at: new Date(Date.now() - 119_000) });
    expect(await checkHealth()).toEqual({ ok: true, db: 'ok', worker: 'ok' });
    await Heartbeat.updateOne({ _id: 'worker' }, { at: new Date(Date.now() - 121_000) });
    expect(await checkHealth()).toMatchObject({ ok: false });
  });

  it('starts a failed job again, once', async () => {
    const by = await makeOwner();
    const { workspaceId } = by;
    const lead = await Lead.create({
      workspaceId,
      kind: 'customer',
      source: 'manual',
      name: 'Tim',
    });
    const batch = await WriteBatch.create({
      ...by,
      kind: 'customer',
      total: 1,
      leadIds: [lead._id],
      status: 'failed',
    });
    const data = { workspaceId, batchId: String(batch._id) };
    await FailedJob.create({ workspaceId, name: 'write-messages', data, code: 'provider' });
    const [job] = await listFailedJobs();
    expect(job).toMatchObject({ name: 'write-messages', code: 'provider', retried: false });
    await Icp.create({
      workspaceId,
      sell: 'Bikes',
      titles: ['CEO'],
      bookingUrl: 'https://cal.com/riya',
    });
    await retryJob(by, job.id);
    expect(mocks.enqueue).toHaveBeenCalledWith('write-messages', expect.anything());
    await expect(retryJob(by, job.id)).rejects.toMatchObject({ status: 404 });
    expect((await listFailedJobs())[0].retried).toBe(true);
  });

  it('can be tried again when starting it did not work', async () => {
    const by = await makeOwner();
    const { _id } = await FailedJob.create({ name: 'gone', data: {}, code: 'x' });
    await expect(retryJob(by, String(_id))).rejects.toMatchObject({ code: 'unknown_job' });
    expect((await listFailedJobs())[0].retried).toBe(false);
  });

  it('shows usage per workspace without texts or addresses', async () => {
    const by = await makeOwner();
    await loadExample(by.workspaceId);
    await QueueItem.updateMany({}, { status: 'sent', deliveredAt: new Date() });
    const overview = await getOverview();
    expect(overview.workspaces).toMatchObject([{ members: 1, leads: 0, sent: 1, tokens: 0 }]);
    expect(overview.days).toMatchObject([{ sent: 1, drafts: 0 }]);
    expect(JSON.stringify(overview)).not.toMatch(/Kapoor|riya@example/);
  });

  it('moves secrets to a new key, can run twice, and leaves unreadable ones alone', async () => {
    const by = await makeOwner();
    const [old, next, lost] = [7, 8, 9].map((n) => Buffer.alloc(32, n));
    await connectGmail(by);
    const broken = await Integration.create({
      workspaceId: by.workspaceId,
      provider: 'zoho',
      status: 'connected',
      encryptedSecret: encrypt('x', lost),
    });
    const unreadable = [String(broken._id)];
    const secret = async () =>
      (await Integration.findOne({ provider: 'gmail' }).select('+encryptedSecret').lean())!
        .encryptedSecret!;
    const before = await secret();
    const run = (write: boolean) => rotateSecrets(old, next, write);
    expect(await run(false)).toEqual({ changed: 1, already: 0, unreadable });
    expect(await secret()).toBe(before);
    expect(await run(true)).toEqual({ changed: 1, already: 0, unreadable });
    expect(decrypt(await secret(), next)).toBe('gmail-token');
    expect(await run(true)).toEqual({ changed: 0, already: 1, unreadable });
  });
});

describe('what goes into the log', () => {
  it('has names, codes and places, but never the message', () => {
    const error = Object.assign(new Error('dup key: riya@acme.com'), { code: 11000 });
    const facts = describeError(error);
    expect(facts).toMatchObject({ name: 'Error', code: 11000 });
    expect(JSON.stringify(facts)).not.toContain('riya@acme.com');
    expect(describeError(new AppError('gone', 'Text'))).toEqual({ code: 'gone' });
    expect(describeError('riya@acme.com')).toEqual({ name: 'string' });
  });

  it('also when the message has several lines', () => {
    const facts = JSON.stringify(describeError(new Error('one\n    at riya@acme.com\ntwo')));
    expect(facts).not.toContain('riya@acme.com');
  });
});

describe('links in customer emails', () => {
  const booking = 'https://cal.com/riya';
  it.each([
    ['Book: https://cal.com/riya.', 'Book: https://cal.com/riya.'],
    ['See https://evil.example/x now', 'See  now'],
    ['https://cal.com/riya-evil', ''],
    ['No links here.', 'No links here.'],
  ])('%s', (text, expected) => {
    expect(keepOnlyLink(text, booking)).toBe(expected);
  });
});
