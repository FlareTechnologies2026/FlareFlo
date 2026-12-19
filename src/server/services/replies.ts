import { AppError, NeedsReauth, NotConnected, NotFound } from '@/lib/errors';
import {
  REPLY_TAGS,
  tagRank,
  type ReplyCard,
  type ReplyFilter,
  type ReplyTag,
} from '@/lib/replies';
import { FAST } from '@/server/ai/models';
import * as replyTag from '@/server/ai/prompts/replyTag';
import { Integration } from '@/server/db/models/integration';
import { Lead } from '@/server/db/models/lead';
import { QueueItem } from '@/server/db/models/queue-item';
import { Reply, type ReplyDoc } from '@/server/db/models/reply';
import { Workspace } from '@/server/db/models/workspace';
import { generateJson } from '@/server/integrations/anthropic';
import { getThread, threadUrl } from '@/server/integrations/gmail';
import { enqueue, type Jobs } from '@/server/jobs/agenda';
import { audit } from './audit';
import { saveIfInterested } from './crm';
import { block, getDoNotContact, isBlocked } from './do-not-contact';
import { getMailboxes, type MailboxInfo } from './mailboxes';
import { asksToStop, findReplies, type FoundReply } from './reply-detection';

type Actor = { workspaceId: string; userId: string };

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const LOOK_BACK_MS = 60 * DAY_MS;
/** Gmail allows about 150 conversations a minute. This leaves room for sending. */
const GROUP = 5;
const GROUP_MS = 2500;
/** The first ones go without waiting, so a small workspace gets its answer at once. */
const AT_ONCE = 60;
const MAX_PER_CHECK = 600;
const CARDS_PER_PAGE = 25;
/** After this long, stop saying "Checking". The worker is probably not running. */
const CHECK_TIMEOUT_MS = 15 * MINUTE_MS;

const tracked = (mailboxes: MailboxInfo[]) =>
  mailboxes.filter((box) => box.tracking && box.status === 'connected');

// ---------- Starting a check ----------

/** "Check now". Anyone on the team can press it. */
export async function requestCheck({ workspaceId }: Actor) {
  const { mailboxes } = await getMailboxes(workspaceId);
  if (!tracked(mailboxes).length) {
    throw mailboxes.some((box) => box.tracking)
      ? new NeedsReauth('Google no longer lets FlareFlo use your Gmail. Reconnect it.')
      : new NotConnected('Turn on reply tracking first.');
  }
  const free = {
    _id: workspaceId,
    $or: [
      { 'replyCheck.requestedAt': null },
      { 'replyCheck.requestedAt': { $lt: new Date(Date.now() - CHECK_TIMEOUT_MS) } },
    ],
  };
  const started = await Workspace.updateOne(free, {
    'replyCheck.requestedAt': new Date(),
    'replyCheck.error': '',
  });
  if (started.modifiedCount) await enqueue('check-replies', { workspaceId, everything: true });
}

/** The timer. Adds one check for each workspace that tracks replies. */
export async function checkAllWorkspaces() {
  const ids = await Integration.distinct('workspaceId', {
    provider: 'gmail',
    status: 'connected',
    'meta.tracking': true,
  });
  for (const id of ids) {
    await enqueue('check-replies', { workspaceId: String(id), everything: false });
  }
}

// ---------- The job ----------

/** Looks for answers in the conversations FlareFlo started, then tags them. Safe to run again. */
export async function checkReplies({ workspaceId, everything }: Jobs['check-replies']) {
  const { mailboxes } = await getMailboxes(workspaceId);
  await Reply.init(); // the unique index must exist first
  // A problem with one mailbox must not hide the replies in another, or leave them untagged.
  const problems: unknown[] = [];
  const attempt = (work: Promise<void>) => work.catch((error: unknown) => problems.push(error));
  for (const box of tracked(mailboxes)) await attempt(checkMailbox(workspaceId, box, everything));
  await attempt(tagReplies(workspaceId));
  if (problems.length) throw problems[0];
  await Workspace.updateOne(
    { _id: workspaceId },
    {
      'replyCheck.requestedAt': null,
      'replyCheck.checkedAt': new Date(),
      'replyCheck.error': '',
    },
  );
}

export async function failCheck({ workspaceId }: Jobs['check-replies'], error: unknown) {
  await Workspace.updateOne(
    { _id: workspaceId },
    {
      'replyCheck.requestedAt': null,
      'replyCheck.error':
        error instanceof AppError ? error.message : 'Something went wrong while checking.',
    },
  );
}

/** New conversations are checked every time, older ones less and less often. */
function dueNow() {
  const ago = (ms: number) => new Date(Date.now() - ms);
  return {
    $or: [
      { replyCheckedAt: null },
      { deliveredAt: { $gt: ago(3 * DAY_MS) } },
      { deliveredAt: { $gt: ago(14 * DAY_MS) }, replyCheckedAt: { $lt: ago(DAY_MS / 12) } },
      { replyCheckedAt: { $lt: ago(DAY_MS / 2) } },
    ],
  };
}

async function checkMailbox(workspaceId: string, box: MailboxInfo, everything: boolean) {
  const items = await QueueItem.find(
    {
      workspaceId,
      mailboxUserId: box.userId,
      status: { $in: ['sent', 'drafted'] },
      gmailThreadId: { $type: 'string' },
      deliveredAt: { $gt: new Date(Date.now() - LOOK_BACK_MS) },
      ...(!everything && dueNow()),
    },
    'leadId gmailThreadId gmailMessageId status',
  )
    .sort(everything ? { deliveredAt: -1 } : { replyCheckedAt: 1 })
    .limit(MAX_PER_CHECK)
    .lean();

  for (let i = 0; i < items.length; i += GROUP) {
    const pause =
      i >= AT_ONCE ? new Promise((resolve) => setTimeout(resolve, GROUP_MS)) : undefined;
    await Promise.all(items.slice(i, i + GROUP).map((item) => checkItem(workspaceId, box, item)));
    await pause;
  }
}

interface SentItem {
  _id: unknown;
  leadId: unknown;
  gmailThreadId?: string | null;
  gmailMessageId?: string | null;
  status: string;
}

async function checkItem(workspaceId: string, box: MailboxInfo, item: SentItem) {
  const threadId = item.gmailThreadId ?? '';
  const own = { _id: item._id, workspaceId };
  const messages = await getThread({ workspaceId, userId: box.userId }, threadId).catch(
    (error: unknown) => {
      // The founder deleted it in Gmail, or threw the draft away.
      if (error instanceof AppError && error.code === 'gmail_gone') return [];
      throw error;
    },
  );
  const { sent, replies } = findReplies(messages, item.gmailMessageId ?? '', box.address);
  if (sent && item.status === 'drafted') {
    // The founder sent our draft from Gmail.
    await QueueItem.updateOne(
      { ...own, status: 'drafted' },
      { status: 'sent', viewUrl: threadUrl(threadId) },
    );
    await Lead.updateOne(
      { _id: item.leadId, workspaceId, status: 'drafted' },
      { status: 'contacted' },
    );
  }
  for (const reply of replies) await saveReply(workspaceId, item, threadId, reply);
  await QueueItem.updateOne(own, { replyCheckedAt: new Date() }, { timestamps: false });
}

async function saveReply(workspaceId: string, item: SentItem, threadId: string, found: FoundReply) {
  const key = { workspaceId, gmailThreadId: threadId, gmailMessageId: found.messageId };
  if (await Reply.exists(key)) return;
  // The lead first: if we stop in between, the next check finds the reply again.
  await Lead.updateOne(
    { _id: item.leadId, workspaceId, status: { $ne: 'do_not_contact' } },
    { status: 'replied' },
  );
  const { name, email, subject, snippet, receivedAt } = found;
  await Reply.updateOne(
    key,
    {
      $setOnInsert: {
        leadId: item.leadId,
        fromName: name.slice(0, 200),
        fromEmail: email,
        subject: subject.slice(0, 300),
        snippet,
        receivedAt,
      },
    },
    { upsert: true },
  ).catch((error: { code?: number }) => {
    if (error.code !== 11000) throw error; // another check saved it at the same moment
  });
}

// ---------- Tagging ----------

const toTag = (value: string | undefined): ReplyTag => {
  const word = value?.trim().toLowerCase();
  return REPLY_TAGS.find((tag) => tag === word) ?? 'other';
};

/** Tags replies that have no tag yet. If Claude is down they stay untagged until the next check. */
async function tagReplies(workspaceId: string) {
  const replies = await Reply.find({ workspaceId, tag: null }).sort({ receivedAt: -1 }).lean();
  const forClaude: typeof replies = [];
  for (const reply of replies) {
    // Never wait for Claude when someone says stop in plain words.
    if (asksToStop(reply.snippet)) await applyTag(workspaceId, reply, 'unsubscribe');
    else if (!reply.snippet) await applyTag(workspaceId, reply, 'other');
    else forClaude.push(reply);
  }
  for (let i = 0; i < forClaude.length; i += replyTag.BATCH_SIZE) {
    const batch = forClaude.slice(i, i + replyTag.BATCH_SIZE);
    const { tags } = await generateJson({
      workspaceId,
      purpose: 'reply_tag',
      model: FAST,
      ...replyTag.build(
        batch.map(({ _id, subject, snippet }) => ({ id: String(_id), subject, text: snippet })),
      ),
      schema: replyTag.schema,
    });
    const byId = new Map(tags.map((tag) => [tag.id, tag.tag]));
    for (const reply of batch) {
      await applyTag(workspaceId, reply, toTag(byId.get(String(reply._id))));
    }
  }
}

type SavedReply = ReplyDoc & { _id: unknown };

/** Blocking comes before the tag, so a crash in between can't lose it. */
async function applyTag(workspaceId: string, reply: SavedReply, tag: ReplyTag, byHand = false) {
  if (tag === 'unsubscribe') await stopWritingTo(workspaceId, reply);
  const saved = await Reply.updateOne(
    // The founder may have picked a tag while Claude was thinking. Theirs stays.
    { _id: reply._id, workspaceId, ...(!byHand && { tag: null }) },
    { tag, tagRank: tagRank(tag), taggedByHand: byHand },
  );
  if (saved.modifiedCount && tag === 'interested') {
    await saveIfInterested(workspaceId, String(reply._id));
  }
}

/** Blocks who answered, and the address we wrote to. They can differ. */
async function stopWritingTo(workspaceId: string, reply: SavedReply) {
  const lead = await Lead.findOne({ _id: reply.leadId, workspaceId }, 'email').lean();
  const items = await QueueItem.find(
    { workspaceId, gmailThreadId: reply.gmailThreadId },
    'to',
  ).lean();
  const emails = [reply.fromEmail, lead?.email ?? '', ...items.map((item) => item.to)];
  await block(workspaceId, { emails: [...new Set(emails.filter(Boolean))] }, 'Replied: stop');
  await Lead.updateOne({ _id: reply.leadId, workspaceId }, { status: 'do_not_contact' });
}

export async function changeTag(by: Actor, replyId: string, tag: ReplyTag) {
  const { workspaceId } = by;
  const reply = await Reply.findOne({ _id: replyId, workspaceId }).lean();
  if (!reply) throw new NotFound('We could not find that reply.');
  await applyTag(workspaceId, reply, tag, true);
  await audit(by, 'reply.tagged', { replyId, from: reply.tag, to: tag });
}

// ---------- Reading ----------

export async function listReplies(workspaceId: string, { tag, page }: ReplyFilter) {
  const matching = { workspaceId, ...(tag && { tag }) };
  const [workspace, { mailboxes, sender }, total, found, people, doNotContact] = await Promise.all([
    Workspace.findById(workspaceId, 'replyCheck').lean().orFail(),
    getMailboxes(workspaceId),
    Reply.countDocuments({ workspaceId }),
    Reply.countDocuments(matching),
    QueueItem.distinct('leadId', { workspaceId, status: 'sent' }),
    getDoNotContact(workspaceId),
  ]);
  const pages = Math.max(1, Math.ceil(found / CARDS_PER_PAGE));
  const shownPage = Math.min(page, pages);
  const replies = await Reply.find(matching)
    .sort({ tagRank: 1, receivedAt: -1, _id: 1 })
    .skip((shownPage - 1) * CARDS_PER_PAGE)
    .limit(CARDS_PER_PAGE)
    .lean();
  const leads = await Lead.find({
    workspaceId,
    _id: { $in: replies.map((reply) => reply.leadId) },
  }).lean();
  const leadOf = new Map(leads.map((lead) => [String(lead._id), lead]));

  const { requestedAt, checkedAt, error } = workspace.replyCheck ?? {};
  return {
    total,
    page: shownPage,
    pages,
    peopleEmailed: people.length,
    checking: Boolean(requestedAt && requestedAt.getTime() > Date.now() - CHECK_TIMEOUT_MS),
    checkedAt: checkedAt?.toISOString() ?? null,
    error: error ?? '',
    sender,
    tracking: mailboxes.some((box) => box.tracking),
    cards: replies.map((reply): ReplyCard => {
      const lead = leadOf.get(String(reply.leadId));
      const someoneElse = Boolean(lead?.email && lead.email !== reply.fromEmail);
      return {
        id: String(reply._id),
        name: reply.fromName || (!someoneElse && lead?.name) || reply.fromEmail,
        email: reply.fromEmail,
        company: lead?.company ?? '',
        writtenTo: someoneElse ? (lead?.name ?? '') : '',
        subject: reply.subject,
        snippet: reply.snippet,
        receivedAt: reply.receivedAt.toISOString(),
        tag: reply.tag as ReplyTag | null,
        blocked: isBlocked(doNotContact, { email: reply.fromEmail }),
        viewUrl: threadUrl(reply.gmailThreadId),
        inCrm: Boolean(reply.crmRecordId),
        crmUrl: reply.crmUrl,
      };
    }),
  };
}
export type Replies = Awaited<ReturnType<typeof listReplies>>;
