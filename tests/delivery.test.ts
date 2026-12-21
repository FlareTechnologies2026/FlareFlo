import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encrypt } from '@/lib/crypto';
import { NeedsReauth, OutcomeUnknown, ProviderError } from '@/lib/errors';
import { DoNotContact } from '@/server/db/models/do-not-contact';
import { Integration } from '@/server/db/models/integration';
import { Lead } from '@/server/db/models/lead';
import { QueueItem } from '@/server/db/models/queue-item';
import { Workspace } from '@/server/db/models/workspace';
import * as delivery from '@/server/services/delivery';
import * as queue from '@/server/services/queue';
import { setupTestDb } from './db';

const { createDraft, sendMessage } = vi.hoisted(() => ({
  createDraft: vi.fn(),
  sendMessage: vi.fn(),
}));
vi.mock('@/server/integrations/gmail', () => ({ createDraft, sendMessage, getAddress: vi.fn() }));
vi.mock('@/server/integrations/apollo', () => ({ matchPerson: vi.fn() }));

setupTestDb();

type OnApprove = 'draft' | 'send';

async function makeWorkspace(onApprove: OnApprove, over = {}) {
  const ownerId = new Types.ObjectId();
  const ws = await Workspace.create({
    name: 'W',
    ownerId,
    settings: { senderName: 'Riya', onApprove, emailFooter: 'Acme, Pune', ...over },
  });
  const by = { workspaceId: String(ws._id), userId: String(ownerId), role: 'owner' as const };
  return by;
}

const connect = ({ workspaceId, userId }: queue.Actor) =>
  Integration.create({
    workspaceId,
    userId,
    provider: 'gmail',
    status: 'connected',
    encryptedSecret: encrypt('refresh'),
    meta: { address: 'riya@acme.com' },
  });

async function approved(
  by: queue.Actor,
  count: number,
  onApprove: OnApprove,
  kind: 'customer' | 'investor' = 'customer',
) {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const lead = await Lead.create({
      workspaceId: by.workspaceId,
      kind,
      source: 'manual',
      name: `P${i}`,
      status: 'queued',
    });
    const item = await QueueItem.create({
      workspaceId: by.workspaceId,
      leadId: lead._id,
      batchId: new Types.ObjectId(),
      kind,
      subject: 'Hi',
      body: 'Text',
      to: `p${i}@x.com`,
    });
    await queue.approve(by, String(item._id), onApprove);
    ids.push(String(item._id));
  }
  return ids;
}

const item = async (id: string) => (await QueueItem.findById(id).lean())!;
const statuses = async () => (await QueueItem.find().sort({ _id: 1 }).lean()).map((i) => i.status);
/** Lets the next email go out now instead of in 20 to 60 seconds. */
const skipWait = () =>
  Workspace.updateMany({}, { 'delivery.nextSendAt': new Date(Date.now() - 1) });
const skipRetryWait = () => QueueItem.updateMany({}, { deliverAfter: null });

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  let n = 0;
  const gmail = async () => ({ id: `m${++n}`, threadId: `t${n}`, viewUrl: `https://mail/${n}` });
  createDraft.mockReset().mockImplementation(gmail);
  sendMessage.mockReset().mockImplementation(gmail);
});

describe('drafts', () => {
  it('go to Gmail right away, with the footer, and move the lead on', async () => {
    const by = await makeWorkspace('draft');
    await connect(by);
    const [id] = await approved(by, 3, 'draft');
    await delivery.deliverDue();
    expect(await statuses()).toEqual(['drafted', 'drafted', 'drafted']);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(createDraft.mock.calls[0]).toEqual([
      { workspaceId: by.workspaceId, userId: by.userId },
      {
        from: { name: 'Riya', address: 'riya@acme.com' },
        to: 'p0@x.com',
        subject: 'Hi',
        body: 'Text',
        footer: 'Acme, Pune',
      },
    ]);
    const { leadId, gmailThreadId } = await item(id);
    expect(gmailThreadId).toBe('t1');
    expect((await Lead.findById(leadId).lean())?.status).toBe('drafted');
  });
});

it('sends investor emails the same way as customer emails', async () => {
  const by = await makeWorkspace('send');
  await connect(by);
  const [id] = await approved(by, 1, 'send', 'investor');
  await delivery.deliverDue();
  expect(sendMessage).toHaveBeenCalledTimes(1);
  expect(await item(id)).toMatchObject({ kind: 'investor', status: 'sent' });
});

describe('never twice', () => {
  it('two workers at the same moment deliver each message once', async () => {
    const by = await makeWorkspace('draft');
    await connect(by);
    await approved(by, 8, 'draft');
    await Promise.all([delivery.deliverDue(), delivery.deliverDue(), delivery.deliverDue()]);
    expect(createDraft).toHaveBeenCalledTimes(8);
    expect(new Set(createDraft.mock.calls.map(([, email]) => email.to)).size).toBe(8);
  });

  it('a message a dead worker was sending is never sent again by itself', async () => {
    const by = await makeWorkspace('send');
    await connect(by);
    const [id] = await approved(by, 1, 'send');
    // Killed after Gmail got it, before the answer was saved.
    await QueueItem.updateOne({ _id: id }, { status: 'sending', sendingAt: new Date() });
    await delivery.deliverDue();
    expect((await item(id)).status).toBe('sending'); // it may still be running
    await QueueItem.updateOne({ _id: id }, { sendingAt: new Date(Date.now() - 3 * 60_000) });
    await delivery.deliverDue();
    await skipWait();
    await delivery.deliverDue();
    expect(await item(id)).toMatchObject({ status: 'failed', unsure: true });
    expect(sendMessage).not.toHaveBeenCalled();

    await expect(delivery.retry(by, id, 'send', false)).rejects.toMatchObject({ code: 'unsure' });
    await delivery.retry(by, id, 'send', true);
    await skipWait();
    await delivery.deliverDue();
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect((await item(id)).status).toBe('sent');
  });

  it('an unclear answer from Gmail is not retried, and counts towards the limit', async () => {
    const by = await makeWorkspace('send', { dailySendCap: 1 });
    await connect(by);
    const [first] = await approved(by, 2, 'send');
    sendMessage.mockRejectedValueOnce(new OutcomeUnknown('May have gone out.'));
    for (let i = 0; i < 3; i++) {
      await delivery.deliverDue();
      await skipWait();
    }
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(await item(first)).toMatchObject({ status: 'failed', unsure: true });
    expect((await delivery.getDelivery(by.workspaceId)).limitReached).toBe(true);
  });
});

describe('pacing', () => {
  it('sends one at a time, 20 to 60 seconds apart, up to the daily limit', async () => {
    const by = await makeWorkspace('send', { dailySendCap: 2 });
    await connect(by);
    await approved(by, 3, 'send');
    const before = Date.now();
    await delivery.deliverDue();
    await delivery.deliverDue();
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const next = (await Workspace.findOne().lean())!.delivery!.nextSendAt!.getTime() - before;
    expect(next).toBeGreaterThanOrEqual(20_000);
    expect(next).toBeLessThan(62_000);
    expect(await delivery.getDelivery(by.workspaceId)).toMatchObject({
      sendsLeft: 2,
      sendsTotal: 3,
      limitReached: false,
    });

    await skipWait();
    await delivery.deliverDue();
    await skipWait();
    await delivery.deliverDue();
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect((await delivery.getDelivery(by.workspaceId)).limitReached).toBe(true);

    // The window rolls: a day after the first one, there is room again.
    await QueueItem.updateMany(
      { status: 'sent' },
      { countedAt: new Date(Date.now() - 25 * 3600e3) },
    );
    await delivery.deliverDue();
    expect(await statuses()).toEqual(['sent', 'sent', 'sent']);
  });

  it('pause stops new sends at once, and resuming carries on', async () => {
    const by = await makeWorkspace('send');
    await connect(by);
    await approved(by, 1, 'send');
    await expect(delivery.setPaused({ ...by, role: 'member' }, true)).rejects.toMatchObject({
      status: 403,
    });
    await delivery.setPaused(by, true);
    await delivery.deliverDue();
    expect(sendMessage).not.toHaveBeenCalled();
    await delivery.setPaused(by, false);
    await delivery.deliverDue();
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });
});

describe('when it goes wrong', () => {
  it('lost access puts everything on hold, without retrying, until the founder says go', async () => {
    const by = await makeWorkspace('send');
    const box = await connect(by);
    await approved(by, 3, 'send');
    sendMessage.mockImplementationOnce(async () => {
      await Integration.updateOne({ _id: box._id }, { status: 'needs_reauth' });
      throw new NeedsReauth('Reconnect');
    });
    for (let i = 0; i < 3; i++) {
      await delivery.deliverDue();
      await skipWait();
    }
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(await delivery.getDelivery(by.workspaceId)).toMatchObject({
      held: 3,
      sendsLeft: 0,
      gmail: { status: 'needs_reauth' },
    });
    await expect(delivery.releaseHeld(by, 3, 'send')).rejects.toMatchObject({
      code: 'not_connected',
    });
    await Integration.updateOne({ _id: box._id }, { status: 'connected' });
    await delivery.deliverDue();
    expect(sendMessage).toHaveBeenCalledTimes(1); // reconnecting alone sends nothing
    await expect(delivery.releaseHeld(by, 2, 'send')).rejects.toMatchObject({ code: 'changed' });
    expect(await delivery.releaseHeld(by, 3, 'send')).toEqual({ released: 3 });
    await delivery.deliverDue();
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it('tries a passing problem 3 more times, then says so', async () => {
    const by = await makeWorkspace('draft');
    await connect(by);
    const [id] = await approved(by, 1, 'draft');
    createDraft.mockRejectedValue(new ProviderError("Gmail didn't answer."));
    await delivery.deliverDue();
    await delivery.deliverDue();
    expect(createDraft).toHaveBeenCalledTimes(1); // waits before the next try
    for (let i = 0; i < 5; i++) {
      await skipRetryWait();
      await delivery.deliverDue();
    }
    expect(createDraft).toHaveBeenCalledTimes(4);
    expect(await item(id)).toMatchObject({
      status: 'failed',
      unsure: false,
      error: "Gmail didn't answer.",
    });
  });

  it('blocks people who were added to do-not-contact after the approval', async () => {
    const by = await makeWorkspace('send');
    await connect(by);
    const [id] = await approved(by, 1, 'send');
    await DoNotContact.create({ workspaceId: by.workspaceId, email: 'p0@x.com' });
    await delivery.deliverDue();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(await item(id)).toMatchObject({ status: 'failed', countedAt: null });
    await expect(delivery.retry(by, id, 'send', false)).rejects.toMatchObject({
      code: 'do_not_contact',
    });
  });
});

describe('the button and the setting', () => {
  it('refuses to send when the button said draft', async () => {
    const by = await makeWorkspace('send');
    await connect(by);
    await expect(approved(by, 1, 'draft')).rejects.toMatchObject({ code: 'changed' });
    expect(await statuses()).toEqual(['waiting']);
  });

  it('an email approved as a draft stays a draft when the setting changes', async () => {
    const by = await makeWorkspace('draft');
    await connect(by);
    await approved(by, 1, 'draft');
    await Workspace.updateOne({ _id: by.workspaceId }, { 'settings.onApprove': 'send' });
    await delivery.deliverDue();
    expect(await statuses()).toEqual(['drafted']);
  });

  it('holds messages approved before Gmail was connected, also old ones', async () => {
    const by = await makeWorkspace('send');
    const [id] = await approved(by, 1, 'send');
    await QueueItem.collection.updateOne({}, { $unset: { onApprove: 1 } }); // saved by Phase 4
    await connect(by);
    await delivery.deliverDue();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(await delivery.getResult(by.workspaceId, id)).toMatchObject({ held: true });
    expect((await delivery.getDelivery(by.workspaceId)).held).toBe(1);
  });

  it("can't reach another workspace's messages", async () => {
    const [a, b] = [await makeWorkspace('draft'), await makeWorkspace('draft')];
    const [id] = await approved(b, 1, 'draft');
    await QueueItem.updateOne({ _id: id }, { status: 'failed' });
    await expect(delivery.retry(a, id, 'draft', true)).rejects.toMatchObject({ status: 404 });
    await expect(delivery.getResult(a.workspaceId, id)).rejects.toMatchObject({ status: 404 });
  });
});
