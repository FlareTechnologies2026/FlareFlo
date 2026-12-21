import { getEnv } from '@/lib/env';
import { reportError } from '@/server/report';
import {
  AppError,
  Forbidden,
  NeedsReauth,
  NotConnected,
  NotFound,
  OutcomeUnknown,
  ProviderError,
  RateLimited,
} from '@/lib/errors';
import type { OnApprove, QueueStatus } from '@/lib/queue';
import { hasRole, type Role } from '@/lib/roles';
import { Lead } from '@/server/db/models/lead';
import { QueueItem, type QueueItemDoc } from '@/server/db/models/queue-item';
import { Workspace } from '@/server/db/models/workspace';
import { createDraft, sendMessage } from '@/server/integrations/gmail';
import { audit } from './audit';
import { blockedError, getDoNotContact, isBlocked } from './do-not-contact';
import { getMailboxes } from './mailboxes';

interface Actor {
  workspaceId: string;
  userId: string;
  role: Role;
}

const DAY_MS = 24 * 60 * 60_000;
const [MIN_GAP_MS, MAX_GAP_MS] = [20_000, 60_000];
/** The first try, plus one after each wait. */
const RETRY_WAITS_MS = [15_000, 60_000, 5 * 60_000];
/** Longer than any request to Gmail can take. After this, the worker must have died. */
const STUCK_MS = 2 * 60_000;
const DRAFTS_PER_RUN = 10;

const PENDING = 'approved_pending_delivery' as const;

export const exampleError = () =>
  new AppError(
    'example',
    "This is an example, so it can't be sent. Clear the examples to start.",
    409,
  );

const settingChanged = () =>
  new AppError(
    'changed',
    'The setting "When you approve an email" just changed. Check the button and try again.',
    409,
  );

// ---------- Handing messages to the worker ----------

export type Route = { onApprove: OnApprove; mailboxUserId: string } | null;

/**
 * Where approved emails go right now. Null when Gmail isn't connected: they wait, on hold.
 * `expected` is what the button said. We never send when the user was told "save a draft".
 */
export async function getRoute(workspaceId: string, expected: OnApprove): Promise<Route> {
  const [workspace, { sender }] = await Promise.all([
    Workspace.findById(workspaceId, 'settings').lean().orFail(),
    getMailboxes(workspaceId),
  ]);
  if (workspace.settings.onApprove !== expected) throw settingChanged();
  return sender?.status === 'connected'
    ? { onApprove: expected, mailboxUserId: sender.userId }
    : null;
}

/** Call before adding sends, so "Sending 1 of N" starts at 1 again after a quiet time. */
export async function startRun(workspaceId: string, route: Route) {
  if (route?.onApprove !== 'send') return;
  const busy = await QueueItem.exists({
    workspaceId,
    onApprove: 'send',
    status: { $in: [PENDING, 'sending'] },
  });
  if (busy) return;
  await Workspace.updateOne({ _id: workspaceId }, { 'delivery.runStartedAt': new Date() });
}

/** The fields that put a message in the worker's hands, or on hold. */
export const queued = (route: Route) => ({
  status: PENDING,
  onApprove: route?.onApprove ?? null,
  ...(route && { mailboxUserId: route.mailboxUserId }),
  queuedAt: new Date(),
  attempts: 0,
  deliverAfter: null,
  unsure: false,
  error: '',
});

// ---------- The worker's part ----------

type Item = QueueItemDoc & { _id: unknown };

/** The switch for emergencies. It stops drafts too, and nothing that waits is lost. */
const sendingStopped = () => getEnv().SENDING_DISABLED;

/** Runs every few seconds. Everything it needs is in the database, so it can stop at any point. */
export async function deliverDue() {
  if (sendingStopped()) return;
  // A worker died between asking Gmail and saving the answer. We can't know, so a person decides.
  await QueueItem.updateMany(
    { status: 'sending', sendingAt: { $lt: new Date(Date.now() - STUCK_MS) } },
    {
      status: 'failed',
      unsure: true,
      error: 'FlareFlo stopped halfway, so this may already be in Gmail. Check there first.',
    },
  );
  const due = await QueueItem.distinct('workspaceId', {
    status: PENDING,
    onApprove: { $in: ['draft', 'send'] },
  });
  await Promise.all(
    due.map((id) =>
      deliverWorkspace(String(id)).catch((error: unknown) => reportError('Delivery failed', error)),
    ),
  );
}

async function deliverWorkspace(workspaceId: string) {
  for (let i = 0; i < DRAFTS_PER_RUN; i++) {
    const draft = await claim(workspaceId, 'draft');
    if (!draft || !(await deliver(draft))) break;
  }
  await sendNext(workspaceId);
}

const dueItem = (workspaceId: string, onApprove: OnApprove) => ({
  workspaceId,
  status: PENDING,
  onApprove,
  $or: [{ deliverAfter: null }, { deliverAfter: { $lte: new Date() } }],
});

/** The status is part of the update, so only one worker can ever take a message. */
const claim = (workspaceId: string, onApprove: OnApprove): Promise<Item | null> =>
  QueueItem.findOneAndUpdate(
    dueItem(workspaceId, onApprove),
    {
      status: 'sending',
      sendingAt: new Date(),
      ...(onApprove === 'send' && { countedAt: new Date() }),
      $inc: { attempts: 1 },
    },
    { sort: { queuedAt: 1, _id: 1 }, returnDocument: 'after' },
  )
    .lean()
    .exec();

const sentToday = (workspaceId: string) =>
  QueueItem.countDocuments({ workspaceId, countedAt: { $gt: new Date(Date.now() - DAY_MS) } });

/** Sends one email at most, if it is time, the limit allows it and nobody pressed pause. */
async function sendNext(workspaceId: string) {
  if (!(await QueueItem.exists(dueItem(workspaceId, 'send')))) return;
  const workspace = await Workspace.findById(workspaceId, 'settings').lean();
  if (!workspace || (await sentToday(workspaceId)) >= workspace.settings.dailySendCap) return;
  const now = Date.now();
  const gap = MIN_GAP_MS + Math.random() * (MAX_GAP_MS - MIN_GAP_MS);
  const turn = await Workspace.updateOne(
    {
      _id: workspaceId,
      'delivery.paused': { $ne: true },
      $or: [{ 'delivery.nextSendAt': null }, { 'delivery.nextSendAt': { $lte: new Date(now) } }],
    },
    { 'delivery.nextSendAt': new Date(now + gap) },
  );
  if (!turn.modifiedCount) return;
  const item = await claim(workspaceId, 'send');
  if (item) await deliver(item);
}

/** Hands one claimed message to Gmail. Returns false if the next one should wait too. */
async function deliver(item: Item): Promise<boolean> {
  const workspaceId = String(item.workspaceId);
  const own = { _id: item._id, workspaceId, status: 'sending' as const };
  const sending = item.onApprove === 'send';
  let result: Awaited<ReturnType<typeof createDraft>>;
  try {
    if (item.example || (await Lead.exists({ _id: item.leadId, workspaceId, example: true }))) {
      throw exampleError();
    }
    if (isBlocked(await getDoNotContact(workspaceId), { email: item.to })) throw blockedError();
    const userId = String(item.mailboxUserId);
    const [{ settings }, { mailboxes }] = await Promise.all([
      Workspace.findById(workspaceId, 'settings').lean().orFail(),
      getMailboxes(workspaceId),
    ]);
    const address = mailboxes.find((box) => box.userId === userId)?.address;
    if (!address) throw new NotConnected('Connect Gmail first.');
    result = await (sending ? sendMessage : createDraft)(
      { workspaceId, userId },
      {
        from: { name: settings.senderName, address },
        to: item.to,
        subject: item.subject,
        body: item.body,
        footer: settings.emailFooter,
      },
    );
  } catch (error) {
    return notDelivered(item, error);
  }
  // If saving this fails, the message stays "sending" and is later marked as unsure. Never resent.
  await QueueItem.updateOne(own, {
    status: sending ? 'sent' : 'drafted',
    deliveredAt: new Date(),
    gmailMessageId: result.id,
    gmailThreadId: result.threadId,
    gmailDraftId: result.draftId,
    viewUrl: result.viewUrl,
  });
  await Lead.updateOne(
    { _id: item.leadId, workspaceId, status: { $in: ['queued', 'drafted'] } },
    { status: sending ? 'contacted' : 'drafted' },
  );
  await audit(
    { workspaceId, userId: String(item.approvedBy) },
    sending ? 'message.sent' : 'message.drafted',
    { itemId: String(item._id) },
  );
  return true;
}

async function notDelivered(item: Item, error: unknown): Promise<boolean> {
  const { workspaceId, mailboxUserId, onApprove, attempts } = item;
  const own = { _id: item._id, workspaceId, status: 'sending' as const };
  const notSent = { countedAt: null };

  // Trying again can't help until someone reconnects. Put all of this mailbox's messages on hold.
  if (error instanceof NeedsReauth || error instanceof NotConnected) {
    const hold = { status: PENDING, onApprove: null };
    await QueueItem.updateOne(own, { ...hold, ...notSent });
    await QueueItem.updateMany({ workspaceId, mailboxUserId, status: PENDING }, hold);
    return false;
  }
  if (error instanceof OutcomeUnknown) {
    await QueueItem.updateOne(own, { status: 'failed', unsure: true, error: error.message });
    return true;
  }
  const wait = RETRY_WAITS_MS[attempts - 1];
  const passing = error instanceof RateLimited || error instanceof ProviderError;
  if (passing && wait) {
    const deliverAfter = new Date(Date.now() + wait);
    await QueueItem.updateOne(own, { status: PENDING, deliverAfter, ...notSent });
    if (onApprove === 'send') {
      await Workspace.updateOne(
        { _id: workspaceId },
        { $max: { 'delivery.nextSendAt': deliverAfter } },
      );
    }
    return false;
  }
  if (!(error instanceof AppError)) reportError('Could not deliver a message', error);
  await QueueItem.updateOne(own, {
    status: 'failed',
    error: error instanceof AppError ? error.message : 'Something went wrong. Try again.',
    ...notSent,
  });
  return !passing;
}

// ---------- What the page shows and does ----------

export async function getDelivery(workspaceId: string) {
  const inProgress = (onApprove: OnApprove) =>
    QueueItem.countDocuments({
      workspaceId,
      onApprove,
      status: { $in: [PENDING, 'sending'] },
    });
  const [workspace, { sender }, held, drafting, sendsLeft, today] = await Promise.all([
    Workspace.findById(workspaceId, 'settings delivery').lean().orFail(),
    getMailboxes(workspaceId),
    QueueItem.countDocuments({ workspaceId, status: PENDING, onApprove: null }),
    inProgress('draft'),
    inProgress('send'),
    sentToday(workspaceId),
  ]);
  const { delivery } = workspace;
  const total = sendsLeft
    ? await QueueItem.countDocuments({
        workspaceId,
        onApprove: 'send',
        queuedAt: { $gte: delivery?.runStartedAt ?? new Date(0) },
      })
    : 0;
  const waitMs = (delivery?.nextSendAt?.getTime() ?? 0) - Date.now();
  return {
    stopped: sendingStopped(),
    gmail: sender && {
      userId: sender.userId,
      name: sender.name,
      address: sender.address,
      status: sender.status,
    },
    held,
    drafting,
    sendsLeft,
    sendsTotal: Math.max(total, sendsLeft),
    paused: delivery?.paused ?? false,
    limitReached: today >= workspace.settings.dailySendCap,
    nextInSeconds: Math.max(0, Math.round(waitMs / 1000)),
  };
}
export type Delivery = Awaited<ReturnType<typeof getDelivery>>;

function requireAdmin(by: Actor) {
  if (!hasRole(by.role, 'admin')) throw new Forbidden();
}

export async function setPaused(by: Actor, paused: boolean) {
  requireAdmin(by);
  await Workspace.updateOne({ _id: by.workspaceId }, { 'delivery.paused': paused });
  await audit(by, paused ? 'sending.paused' : 'sending.resumed');
}

/** Delivers messages approved while Gmail wasn't connected. `count` is what the user said yes to. */
export async function releaseHeld(by: Actor, count: number, expected: OnApprove) {
  requireAdmin(by);
  const { workspaceId } = by;
  const route = await getRoute(workspaceId, expected);
  if (!route) throw new NotConnected('Connect Gmail first.');
  const onHold = { workspaceId, status: PENDING, onApprove: null };
  const held = await QueueItem.find(onHold, '_id').lean();
  if (held.length > count) {
    throw new AppError('changed', 'More messages came in. Check the number and try again.', 409);
  }
  await startRun(workspaceId, route);
  const { modifiedCount } = await QueueItem.updateMany(
    { ...onHold, _id: { $in: held.map((item) => item._id) } },
    queued(route),
  );
  await audit(by, 'messages.released', { count: modifiedCount, onApprove: expected });
  return { released: modifiedCount };
}

/** `sure` means the user checked Gmail, for a message that may have gone out already. */
export async function retry(by: Actor, itemId: string, expected: OnApprove, sure: boolean) {
  requireAdmin(by);
  const { workspaceId } = by;
  const item = await QueueItem.findOne({ _id: itemId, workspaceId }).lean();
  if (!item) throw new NotFound('We could not find that message.');
  if (item.example) throw exampleError();
  if (item.unsure && !sure) {
    throw new AppError('unsure', 'Check Gmail first. This one may have gone out.', 409);
  }
  if (isBlocked(await getDoNotContact(workspaceId), { email: item.to })) throw blockedError();
  const route = await getRoute(workspaceId, expected);
  if (!route) throw new NotConnected('Connect Gmail first.');
  await startRun(workspaceId, route);
  const { modifiedCount } = await QueueItem.updateOne(
    { _id: itemId, workspaceId, status: 'failed', unsure: item.unsure },
    queued(route),
  );
  if (!modifiedCount) {
    throw new AppError('already_handled', 'Someone already handled this message.', 409);
  }
  await audit(by, 'message.retried', { itemId });
}

/** How one message is doing, so the page can say when it has reached Gmail. */
export async function getResult(workspaceId: string, itemId: string) {
  const item = await QueueItem.findOne(
    { _id: itemId, workspaceId },
    'status onApprove viewUrl error',
  ).lean();
  if (!item) throw new NotFound('We could not find that message.');
  return {
    status: item.status as QueueStatus,
    held: item.status === PENDING && !item.onApprove,
    viewUrl: item.viewUrl,
    error: item.error,
  };
}
