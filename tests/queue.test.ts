import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderError } from '@/lib/errors';
import { draftPatchSchema, type Kind, type ReviewMode } from '@/lib/queue';
import { ApolloUsage } from '@/server/db/models/apollo-usage';
import { AuditLog } from '@/server/db/models/audit-log';
import { DoNotContact } from '@/server/db/models/do-not-contact';
import { Icp } from '@/server/db/models/icp';
import { Lead } from '@/server/db/models/lead';
import { QueueItem } from '@/server/db/models/queue-item';
import { Workspace } from '@/server/db/models/workspace';
import { WriteBatch } from '@/server/db/models/write-batch';
import * as queue from '@/server/services/queue';
import {
  failWriting,
  getLatestBatch,
  requestMessages,
  writeMessages,
} from '@/server/services/writing';
import { setupTestDb } from './db';

const { matchPerson, generateJson, enqueue } = vi.hoisted(() => ({
  matchPerson: vi.fn(),
  generateJson: vi.fn(),
  enqueue: vi.fn(),
}));
vi.mock('@/server/integrations/apollo', () => ({ matchPerson }));
vi.mock('@/server/integrations/anthropic', () => ({ generateJson }));
vi.mock('@/server/jobs/agenda', () => ({ enqueue }));

setupTestDb();

const BOOKING = 'https://cal.com/riya';

async function makeWorkspace() {
  const ownerId = new Types.ObjectId();
  const ws = await Workspace.create({
    name: 'W',
    ownerId,
    settings: { senderName: 'Riya Kapoor', bookingUrl: BOOKING },
  });
  await Icp.create({ workspaceId: ws._id, sell: 'Tea' });
  const by: queue.Actor = { workspaceId: String(ws._id), userId: String(ownerId), role: 'owner' };
  return by;
}

async function makeLeads(workspaceId: string, count: number, over = {}) {
  const docs = await Lead.insertMany(
    Array.from({ length: count }, (_, i) => ({
      workspaceId,
      kind: 'customer' as const,
      source: 'apollo' as const,
      apolloId: String(new Types.ObjectId()),
      name: `Person${i} T.`,
      company: `Company ${i}`,
      ...over,
    })),
  );
  return docs.map((d) => String(d._id));
}

async function makeItem(
  by: queue.Actor,
  over: { to?: string; kind?: Kind; subject?: string } = {},
) {
  const [leadId] = await makeLeads(by.workspaceId, 1, {
    kind: over.kind ?? 'customer',
    status: 'queued',
  });
  const item = await QueueItem.create({
    workspaceId: by.workspaceId,
    leadId,
    batchId: new Types.ObjectId(),
    kind: 'customer',
    linkedinNote: 'Hi',
    subject: 'Hello',
    body: 'Text',
    ...over,
  });
  return { id: String(item._id), leadId };
}

const statusOf = async (id: string) => (await QueueItem.findById(id).lean())?.status;
const leadStatus = async (id: string) => (await Lead.findById(id).lean())?.status;
const approvals = async (by: queue.Actor) =>
  (await Workspace.findById(by.workspaceId).lean())?.approvalCounts;

beforeEach(() => {
  for (const mock of [matchPerson, generateJson, enqueue]) mock.mockReset();
  generateJson.mockImplementation(async ({ prompt }: { prompt: string }) => ({
    messages: [...prompt.matchAll(/"id":"([a-f\d]{24})"/g)].map(([, id]) => ({
      id,
      note: 'Nice to meet you',
      subject: 'A quick idea',
      body: `Hi\n\nTalk? ${BOOKING}\n\nRiya`,
    })),
  }));
});

describe('writing', () => {
  it('carries on after a crash without writing to anyone twice', async () => {
    const by = await makeWorkspace();
    const leadIds = await makeLeads(by.workspaceId, 20);
    const { batchId, total } = await requestMessages(by, leadIds);
    expect(total).toBe(20);
    const job = { workspaceId: by.workspaceId, batchId };

    const answer = generateJson.getMockImplementation()!;
    generateJson.mockImplementationOnce(answer).mockRejectedValueOnce(new ProviderError('down'));
    await expect(writeMessages(job)).rejects.toThrow('down');
    expect(await QueueItem.countDocuments()).toBe(8);
    // The nastiest moment to crash: messages saved, leads not updated yet.
    await Lead.updateMany({ status: 'queued' }, { status: 'new', writingBatchId: batchId });

    await writeMessages(job);
    expect(await QueueItem.countDocuments()).toBe(20);
    expect(await Lead.countDocuments({ status: 'queued', writingBatchId: null })).toBe(20);
    expect(await getLatestBatch(by)).toMatchObject({ status: 'done', written: 20, total: 20 });
  });

  it('leaves out people who already have a message, also when pressed twice at once', async () => {
    const by = await makeWorkspace();
    const leadIds = await makeLeads(by.workspaceId, 3);
    const results = await Promise.allSettled([
      requestMessages(by, leadIds),
      requestMessages(by, leadIds),
    ]);
    const totals = results.map((r) => (r.status === 'fulfilled' ? r.value.total : 0));
    expect(totals[0] + totals[1]).toBe(3);
    await expect(requestMessages(by, leadIds)).rejects.toMatchObject({ code: 'nothing_to_write' });
  });

  it('asks Claude again for anyone it left out, then lets them go', async () => {
    const by = await makeWorkspace();
    const leadIds = await makeLeads(by.workspaceId, 2);
    const { batchId } = await requestMessages(by, leadIds);
    generateJson.mockResolvedValue({ messages: [] });
    await writeMessages({ workspaceId: by.workspaceId, batchId });
    expect(generateJson).toHaveBeenCalledTimes(2);
    expect(await Lead.countDocuments({ status: 'new', writingBatchId: null })).toBe(2);
    expect(await getLatestBatch(by)).toMatchObject({ status: 'done', written: 0 });
  });

  it('frees the leads and keeps the reason when it gives up', async () => {
    const by = await makeWorkspace();
    const leadIds = await makeLeads(by.workspaceId, 2);
    const { batchId } = await requestMessages(by, leadIds);
    await failWriting(
      { workspaceId: by.workspaceId, batchId },
      new ProviderError('Claude is down.'),
    );
    expect(await getLatestBatch(by)).toMatchObject({ status: 'failed', error: 'Claude is down.' });
    expect((await requestMessages(by, leadIds)).total).toBe(2);
  });

  it('frees the leads when the job cannot be queued', async () => {
    const by = await makeWorkspace();
    const leadIds = await makeLeads(by.workspaceId, 1);
    enqueue.mockRejectedValueOnce(new Error('db'));
    await expect(requestMessages(by, leadIds)).rejects.toThrow('db');
    expect(await WriteBatch.countDocuments()).toBe(0);
    expect((await requestMessages(by, leadIds)).total).toBe(1);
  });

  it('needs a booking link, from Settings or the ideal-customer answers', async () => {
    const by = await makeWorkspace();
    const leadIds = await makeLeads(by.workspaceId, 1);
    await Workspace.updateOne({ _id: by.workspaceId }, { 'settings.bookingUrl': '' });
    await expect(requestMessages(by, leadIds)).rejects.toMatchObject({ code: 'no_booking_link' });
    await Icp.updateOne({ workspaceId: by.workspaceId }, { bookingUrl: 'https://cal.com/icp' });
    expect((await requestMessages(by, leadIds)).total).toBe(1);
  });

  it('leaves out people on the do-not-contact list', async () => {
    const by = await makeWorkspace();
    const [blocked] = await makeLeads(by.workspaceId, 1, { email: 'tim@mail.blocked.com' });
    const [fine] = await makeLeads(by.workspaceId, 1, { email: 'tim@fine.com' });
    await DoNotContact.create({ workspaceId: by.workspaceId, domain: 'blocked.com' });
    expect(await requestMessages(by, [blocked, fine])).toMatchObject({ total: 1, skipped: 1 });
  });

  it("never writes to another workspace's leads", async () => {
    const [a, b] = [await makeWorkspace(), await makeWorkspace()];
    const theirs = await makeLeads(b.workspaceId, 1);
    await expect(requestMessages(a, theirs)).rejects.toMatchObject({ code: 'nothing_to_write' });
  });
});

describe('approving', () => {
  it('counts a double click once', async () => {
    const by = await makeWorkspace();
    const { id } = await makeItem(by, { to: 'a@x.com' });
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => queue.approve(by, id, 'draft')),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { code: 'already_handled' },
    });
    expect(await approvals(by)).toMatchObject({ customer: 1, investor: 0 });
    expect(await AuditLog.countDocuments({ action: 'message.approved' })).toBe(1);
    expect(await QueueItem.findById(id).lean()).toMatchObject({
      status: 'approved_pending_delivery',
      approvedVia: 'single',
      approvedBy: new Types.ObjectId(by.userId),
    });
  });

  it('without an email: customers go to LinkedIn, investors are refused', async () => {
    const by = await makeWorkspace();
    const customer = await makeItem(by);
    await queue.approve(by, customer.id, 'draft');
    expect(await statusOf(customer.id)).toBe('approved_linkedin');
    expect(await leadStatus(customer.leadId)).toBe('linkedin');
    const investor = await makeItem(by, { kind: 'investor' });
    await expect(queue.approve(by, investor.id, 'draft')).rejects.toMatchObject({
      code: 'no_email',
    });
    expect(await statusOf(investor.id)).toBe('waiting');
  });

  it('refuses empty emails and blocked addresses', async () => {
    const by = await makeWorkspace();
    const empty = await makeItem(by, { to: 'a@x.com', subject: ' ' });
    await expect(queue.approve(by, empty.id, 'draft')).rejects.toMatchObject({
      code: 'empty_message',
    });
    const blocked = await makeItem(by, { to: 'a@blocked.com' });
    await DoNotContact.create({ workspaceId: by.workspaceId, domain: 'blocked.com' });
    await expect(queue.approve(by, blocked.id, 'draft')).rejects.toMatchObject({
      code: 'do_not_contact',
    });
    expect(await approvals(by)).toMatchObject({ customer: 0 });
  });

  it('skipping frees the lead, and a handled message cannot change', async () => {
    const by = await makeWorkspace();
    const { id, leadId } = await makeItem(by, { to: 'a@x.com' });
    await queue.skip(by, id);
    expect(await leadStatus(leadId)).toBe('new');
    const handled = { code: 'already_handled' };
    await expect(queue.approve(by, id, 'draft')).rejects.toMatchObject(handled);
    await expect(queue.skip(by, id)).rejects.toMatchObject(handled);
    await expect(queue.updateDraft(by, id, { body: 'x' })).rejects.toMatchObject(handled);
  });

  it("can't touch another workspace's messages", async () => {
    const [a, b] = [await makeWorkspace(), await makeWorkspace()];
    const { id } = await makeItem(b, { to: 'a@x.com' });
    const missing = { status: 404 };
    await expect(queue.approve(a, id, 'draft')).rejects.toMatchObject(missing);
    await expect(queue.skip(a, id)).rejects.toMatchObject(missing);
    await expect(queue.updateDraft(a, id, { body: 'x' })).rejects.toMatchObject(missing);
    await expect(queue.findEmail(a, id)).rejects.toThrow();
    expect(await queue.approveMany(a, 'customer', [id], 'draft')).toEqual({ approved: 0, left: 1 });
    const view = await queue.getQueue(a.workspaceId, { kind: 'customer', page: 1, showDone: true });
    expect(view.cards).toEqual([]);
    expect(await statusOf(id)).toBe('waiting');
  });
});

describe('review modes', () => {
  const setMode = (by: queue.Actor, mode: ReviewMode, kind: Kind = 'customer') =>
    queue.setReviewMode(by, kind, mode);

  it('members cannot change modes or approve, but can edit and skip', async () => {
    const by = await makeWorkspace();
    const member: queue.Actor = { ...by, role: 'member' };
    const { id } = await makeItem(by, { to: 'a@x.com' });
    await setMode(by, 'auto');
    const forbidden = { status: 403 };
    await expect(setMode(member, 'review')).rejects.toMatchObject(forbidden);
    await expect(queue.approve(member, id, 'draft')).rejects.toMatchObject(forbidden);
    await expect(queue.approveMany(member, 'customer', [id], 'draft')).rejects.toMatchObject(
      forbidden,
    );
    await expect(queue.approveRest(member, 'customer', 1, 'draft')).rejects.toMatchObject(
      forbidden,
    );
    expect(await statusOf(id)).toBe('waiting');
    await queue.updateDraft(member, id, { subject: 'Better' });
    await queue.skip(member, id);
    expect(await statusOf(id)).toBe('skipped');
  });

  it('first10 unlocks after 10 approvals of that kind, and counts again after a change', async () => {
    const by = await makeWorkspace();
    await setMode(by, 'first10');
    await setMode(by, 'first10', 'investor');
    const left = async (kind: Kind) =>
      (await queue.getQueue(by.workspaceId, { kind, page: 1, showDone: false })).leftToReview;

    for (let i = 0; i < 9; i++)
      await queue.approve(by, (await makeItem(by, { to: 'a@x.com' })).id, 'draft');
    expect(await left('customer')).toBe(1);
    expect(await left('investor')).toBe(10);
    await makeItem(by, { to: 'b@x.com' });
    const noEmail = await makeItem(by);
    await expect(queue.approveRest(by, 'customer', 1, 'draft')).rejects.toMatchObject({
      code: 'not_yet',
    });

    await queue.approve(by, (await makeItem(by, { to: 'a@x.com' })).id, 'draft');
    expect(await queue.approveRest(by, 'customer', 1, 'draft')).toEqual({ approved: 1, left: 0 });
    expect(await statusOf(noEmail.id)).toBe('waiting');
    await expect(queue.approveRest(by, 'investor', 1, 'draft')).rejects.toMatchObject({
      code: 'not_yet',
    });

    await setMode(by, 'first10'); // no change, so the count stays
    expect(await left('customer')).toBe(0);
    await setMode(by, 'review');
    await setMode(by, 'first10');
    expect(await left('customer')).toBe(10);
  });

  it('auto approves at most what was confirmed, and records who did it', async () => {
    const by = await makeWorkspace();
    const items = [await makeItem(by, { to: 'a@x.com' }), await makeItem(by, { to: 'b@x.com' })];
    await expect(queue.approveRest(by, 'customer', 2, 'draft')).rejects.toMatchObject({
      code: 'wrong_mode',
    });
    await setMode(by, 'auto');
    await expect(queue.approveRest(by, 'customer', 1, 'draft')).rejects.toMatchObject({
      code: 'changed',
    });
    expect(await queue.approveRest(by, 'customer', 2, 'draft')).toEqual({ approved: 2, left: 0 });
    expect(await QueueItem.findById(items[0].id).lean()).toMatchObject({ approvedVia: 'auto' });
    expect(await AuditLog.findOne({ action: 'messages.bulk_approved' }).lean()).toMatchObject({
      userId: new Types.ObjectId(by.userId),
      details: { via: 'auto', count: 2 },
    });
  });
});

describe('finding an email', () => {
  const found = {
    person: {
      name: 'Person0 Test',
      email: 'p@x.com',
      emailStatus: 'verified',
      location: 'Pune',
      linkedinUrl: 'https://www.linkedin.com/in/p',
      domain: 'x.com',
    },
    credits: 1,
  };

  it('asks Apollo once for two clicks, and saves the email in both places', async () => {
    const by = await makeWorkspace();
    const { id, leadId } = await makeItem(by);
    matchPerson.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return found;
    });
    await Promise.allSettled([queue.findEmail(by, id), queue.findEmail(by, id)]);
    expect(matchPerson).toHaveBeenCalledTimes(1);
    expect(await QueueItem.findById(id).lean()).toMatchObject({
      to: 'p@x.com',
      findingEmailAt: null,
    });
    expect(await Lead.findById(leadId).lean()).toMatchObject({
      email: 'p@x.com',
      name: 'Person0 Test',
      emailStatus: 'verified',
    });
    expect(await ApolloUsage.find().lean()).toMatchObject([{ credits: 1, foundEmail: true }]);
  });

  it('records no credit when Apollo finds nobody', async () => {
    const by = await makeWorkspace();
    const { id, leadId } = await makeItem(by);
    matchPerson.mockResolvedValue({ person: null, credits: 0 });
    expect(await queue.findEmail(by, id)).toEqual({ email: '' });
    expect(await ApolloUsage.find().lean()).toMatchObject([{ credits: 0, foundEmail: false }]);
    expect(await Lead.findById(leadId).lean()).toMatchObject({
      name: 'Person0 T.',
      emailStatus: 'not_found',
    });
  });

  it('can be tried again after an error', async () => {
    const by = await makeWorkspace();
    const { id } = await makeItem(by);
    matchPerson.mockRejectedValueOnce(new ProviderError('down')).mockResolvedValueOnce(found);
    await expect(queue.findEmail(by, id)).rejects.toThrow('down');
    expect(await queue.findEmail(by, id)).toEqual({ email: 'p@x.com' });
  });
});

it('checks edits', () => {
  expect(draftPatchSchema.parse({ subject: 'Hi\r\nBcc: x@y.com' }).subject).toBe('Hi Bcc: x@y.com');
  expect(draftPatchSchema.parse({ to: ' A@X.com ' }).to).toBe('a@x.com');
  expect(draftPatchSchema.safeParse({ to: 'nope' }).success).toBe(false);
  expect(draftPatchSchema.parse({ status: 'sent' })).toEqual({});
});
