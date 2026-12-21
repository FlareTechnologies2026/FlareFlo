import { AppError, Forbidden, NotFound } from '@/lib/errors';
import type { LeadStatus } from '@/lib/leads';
import {
  FIRST,
  KINDS,
  type DraftPatch,
  type Kind,
  type OnApprove,
  type QueueCard,
  type QueueStatus,
  type ReviewMode,
} from '@/lib/queue';
import { hasRole, type Role } from '@/lib/roles';
import { ApolloUsage } from '@/server/db/models/apollo-usage';
import { Lead, type LeadDoc } from '@/server/db/models/lead';
import { QueueItem, type QueueItemDoc } from '@/server/db/models/queue-item';
import { Workspace } from '@/server/db/models/workspace';
import { matchPerson } from '@/server/integrations/apollo';
import { audit } from './audit';
import { exampleError, getRoute, queued, startRun, type Route } from './delivery';
import { blockedError, getDoNotContact, isBlocked } from './do-not-contact';

export interface Actor {
  workspaceId: string;
  userId: string;
  role: Role;
}
type ApprovedVia = 'single' | 'selected' | 'first10' | 'auto';

const CARDS_PER_PAGE = 25;
const DONE_SHOWN = 100;
const FIND_EMAIL_TIMEOUT_MS = 60_000;

const modeField = (kind: Kind) => `settings.${kind}ReviewMode` as const;

function requireAdmin(by: Actor) {
  if (!hasRole(by.role, 'admin')) throw new Forbidden();
}

/** Matches real messages only. Examples can be read and edited, never sent. */
const REAL = { example: { $ne: true } } as const;

const alreadyHandled = () =>
  new AppError('already_handled', 'Someone already handled this message.', 409);

/** Moves a lead on, but only from "Message ready". A reply that came in meanwhile stays. */
const moveLead = (workspaceId: string, leadId: unknown, status: LeadStatus) =>
  Lead.updateOne({ _id: leadId, workspaceId, status: 'queued' }, { status });

// ---------- Reading ----------

type WithId<T> = T & { _id: unknown };

function toCard(item: WithId<QueueItemDoc>, lead: WithId<LeadDoc> | undefined): QueueCard {
  return {
    id: String(item._id),
    kind: item.kind,
    status: item.status as QueueStatus,
    linkedinNote: item.linkedinNote,
    subject: item.subject,
    body: item.body,
    to: item.to,
    name: lead?.name ?? 'Unknown',
    title: lead?.title ?? '',
    company: lead?.company ?? '',
    linkedinUrl: lead?.linkedinUrl ?? '',
    fit: lead?.score ?? null,
    why: lead?.why ?? '',
    emailNotFound: lead?.emailStatus === 'not_found',
    held: item.status === 'approved_pending_delivery' && !item.onApprove,
    viewUrl: item.viewUrl,
    error: item.error,
    example: item.example,
    unsure: item.unsure,
  };
}

async function withLeads(workspaceId: string, items: WithId<QueueItemDoc>[]) {
  const leads = await Lead.find({
    workspaceId,
    _id: { $in: items.map((item) => item.leadId) },
  }).lean();
  const byId = new Map(leads.map((lead) => [String(lead._id), lead]));
  return items.map((item) => toCard(item, byId.get(String(item.leadId))));
}

export const countWaiting = (workspaceId: string) =>
  QueueItem.countDocuments({ workspaceId, status: 'waiting' });

interface QueueView {
  kind: Kind;
  page: number;
  showDone: boolean;
}

export async function getQueue(workspaceId: string, { kind, page, showDone }: QueueView) {
  const waiting = { workspaceId, kind, status: 'waiting' as const };
  const handled = { workspaceId, kind, status: { $ne: 'waiting' as const } };
  const [workspace, counts, withEmail, doneCount] = await Promise.all([
    Workspace.findById(workspaceId, 'settings approvalCounts').lean().orFail(),
    Promise.all(
      KINDS.map((k) => QueueItem.countDocuments({ workspaceId, kind: k, status: 'waiting' })),
    ),
    QueueItem.countDocuments({ ...waiting, ...REAL, to: { $ne: '' } }),
    QueueItem.countDocuments(handled),
  ]);
  const waitingCounts = { customer: counts[0], investor: counts[1] };
  const pages = Math.max(1, Math.ceil(waitingCounts[kind] / CARDS_PER_PAGE));
  const shownPage = Math.min(page, pages);
  const [cards, done] = await Promise.all([
    QueueItem.find(waiting)
      .sort({ createdAt: -1, _id: 1 })
      .skip((shownPage - 1) * CARDS_PER_PAGE)
      .limit(CARDS_PER_PAGE)
      .lean(),
    showDone ? QueueItem.find(handled).sort({ updatedAt: -1 }).limit(DONE_SHOWN).lean() : [],
  ]);
  return {
    kind,
    mode: workspace.settings[`${kind}ReviewMode`] as ReviewMode,
    /** Approvals still needed before the rest can go at once. Only matters in "first10" mode. */
    leftToReview: Math.max(0, FIRST - (workspace.approvalCounts?.[kind] ?? 0)),
    waitingCounts,
    withEmail,
    doneCount,
    page: shownPage,
    pages,
    cards: await withLeads(workspaceId, cards),
    done: await withLeads(workspaceId, done),
  };
}
export type Queue = Awaited<ReturnType<typeof getQueue>>;

// ---------- Editing ----------

export async function updateDraft(by: Actor, itemId: string, patch: DraftPatch) {
  const { workspaceId } = by;
  if (patch.to && isBlocked(await getDoNotContact(workspaceId), { email: patch.to })) {
    throw blockedError();
  }
  const item = await QueueItem.findOneAndUpdate(
    { _id: itemId, workspaceId, status: 'waiting' },
    { $set: patch },
  );
  if (!item) throw await whyNot(workspaceId, itemId);
  if (patch.to) {
    await Lead.updateOne(
      { _id: item.leadId, workspaceId },
      { email: patch.to, emailStatus: 'manual' },
    );
  }
}

/** Asks Apollo for the email. The page has already asked the user about the credit. */
export async function findEmail(by: Actor, itemId: string) {
  const { workspaceId, userId } = by;
  const item = await QueueItem.findOneAndUpdate(
    {
      _id: itemId,
      workspaceId,
      ...REAL,
      status: 'waiting',
      to: '',
      $or: [
        { findingEmailAt: null },
        { findingEmailAt: { $lt: new Date(Date.now() - FIND_EMAIL_TIMEOUT_MS) } },
      ],
    },
    { findingEmailAt: new Date() },
  );
  if (!item) {
    const found = await QueueItem.findOne({ _id: itemId, workspaceId }, 'example').lean();
    if (!found) throw new NotFound('We could not find that message.');
    if (found.example) throw exampleError();
    throw new AppError('busy', 'This message already has an email, or a search is running.', 409);
  }
  const own = { _id: item._id, workspaceId };
  try {
    const lead = await Lead.findOne({ _id: item.leadId, workspaceId }).lean();
    if (!lead) throw new NotFound();
    let email = lead.email;
    if (!email) {
      const { person, credits } = await matchPerson(
        workspaceId,
        lead.apolloId
          ? { apolloId: lead.apolloId }
          : {
              name: lead.name,
              organizationName: lead.company,
              domain: lead.domain,
              linkedinUrl: lead.linkedinUrl,
            },
      );
      email = person?.email ?? '';
      await ApolloUsage.create({
        workspaceId,
        userId,
        leadId: lead._id,
        foundEmail: Boolean(email),
        credits,
      });
      // The credit also buys the full name, place and LinkedIn link. Keep what we had otherwise.
      await Lead.updateOne(
        { _id: lead._id, workspaceId },
        {
          ...(person && {
            name: person.name === 'Unknown' ? lead.name : person.name,
            location: person.location || lead.location,
            linkedinUrl: person.linkedinUrl || lead.linkedinUrl,
            domain: person.domain || lead.domain,
          }),
          email,
          emailStatus: email ? person?.emailStatus : 'not_found',
        },
      );
    }
    if (email && isBlocked(await getDoNotContact(workspaceId), { email })) throw blockedError();
    // Someone may have typed an address while Apollo was looking. Theirs stays.
    if (email) await QueueItem.updateOne({ ...own, status: 'waiting', to: '' }, { to: email });
    return { email };
  } finally {
    await QueueItem.updateOne(own, { findingEmailAt: null });
  }
}

// ---------- Deciding ----------

/** Explains why a change to a waiting message didn't go through. */
async function whyNot(workspaceId: string, itemId: string) {
  const item = await QueueItem.findOne({ _id: itemId, workspaceId }).lean();
  if (!item) return new NotFound('We could not find that message.');
  if (item.example) return exampleError();
  if (item.status !== 'waiting') return alreadyHandled();
  if (!item.to && item.kind === 'investor') {
    return new AppError('no_email', 'Add an email address first.');
  }
  return new AppError('empty_message', 'Write a subject and a message first.');
}

/** What applies to every message of one approval. Read once. */
async function prepare({ workspaceId }: Actor, expected: OnApprove) {
  const [route, doNotContact] = await Promise.all([
    getRoute(workspaceId, expected),
    getDoNotContact(workspaceId),
  ]);
  await startRun(workspaceId, route);
  return { route, doNotContact };
}

/**
 * Approves one message. The status check is part of the update, so a double click approves once.
 * The worker then hands it to Gmail, or it waits on hold if Gmail isn't connected.
 */
async function approveItem(
  by: Actor,
  itemId: string,
  via: ApprovedVia,
  { route, doNotContact }: { route: Route; doNotContact: string[] },
) {
  const { workspaceId, userId } = by;
  const waiting = { ...REAL, _id: itemId, workspaceId, status: 'waiting' as const };
  const approval = { approvedBy: userId, approvedAt: new Date(), approvedVia: via };

  const draft = await QueueItem.findOne(waiting, 'to').lean();
  if (draft?.to && isBlocked(doNotContact, { email: draft.to })) throw blockedError();

  // Matching on `to` makes sure the address we just checked is the one we approve.
  const item = draft?.to
    ? await QueueItem.findOneAndUpdate(
        { ...waiting, to: draft.to, subject: /\S/, body: /\S/ },
        { ...approval, ...queued(route) },
        { returnDocument: 'after' },
      )
    : await QueueItem.findOneAndUpdate(
        { ...waiting, to: '', kind: 'customer' },
        { ...approval, status: 'approved_linkedin' },
        { returnDocument: 'after' },
      );
  if (!item) throw await whyNot(workspaceId, itemId);

  await Workspace.updateOne({ _id: workspaceId }, { $inc: { [`approvalCounts.${item.kind}`]: 1 } });
  if (item.status === 'approved_linkedin') await moveLead(workspaceId, item.leadId, 'linkedin');
  return item.status as QueueStatus;
}

/** `expected` is what the button said would happen: a draft, or a send. */
export async function approve(by: Actor, itemId: string, expected: OnApprove) {
  requireAdmin(by);
  const context = await prepare(by, expected);
  const status = await approveItem(by, itemId, 'single', context);
  await audit(by, 'message.approved', { itemId, status });
  return { status, held: !context.route };
}

async function approveAll(
  by: Actor,
  itemIds: string[],
  via: ApprovedVia,
  kind: Kind,
  expected: OnApprove,
) {
  const context = await prepare(by, expected);
  const approved: string[] = [];
  for (const id of itemIds) {
    try {
      await approveItem(by, id, via, context);
      approved.push(id);
    } catch (error) {
      if (!(error instanceof AppError)) throw error; // one message that can't go doesn't stop the rest
    }
  }
  if (approved.length) {
    await audit(by, 'messages.bulk_approved', {
      via,
      kind,
      count: approved.length,
      itemIds: approved,
    });
  }
  return { approved: approved.length, left: itemIds.length - approved.length };
}

/** Approves the messages an admin ticked. */
export async function approveMany(by: Actor, kind: Kind, itemIds: string[], expected: OnApprove) {
  requireAdmin(by);
  return approveAll(by, [...new Set(itemIds)], 'selected', kind, expected);
}

/**
 * Approves every waiting message that has an email. Only in "first10" mode after 10 approvals, or in
 * "auto" mode. `count` is the number the user said yes to: we never approve more than that.
 */
export async function approveRest(by: Actor, kind: Kind, count: number, expected: OnApprove) {
  requireAdmin(by);
  const { workspaceId } = by;
  const workspace = await Workspace.findById(workspaceId, 'settings approvalCounts')
    .lean()
    .orFail();
  const mode = workspace.settings[`${kind}ReviewMode`] as ReviewMode;
  if (mode === 'review') {
    throw new AppError('wrong_mode', 'The review setting changed. Check it and try again.', 409);
  }
  if (mode === 'first10' && (workspace.approvalCounts?.[kind] ?? 0) < FIRST) {
    throw new AppError('not_yet', `Approve ${FIRST} messages by hand first.`, 409);
  }
  const items = await QueueItem.find(
    { ...REAL, workspaceId, kind, status: 'waiting', to: { $ne: '' } },
    '_id',
  ).lean();
  if (items.length > count) {
    throw new AppError(
      'changed',
      'More messages came in. Check the number and confirm again.',
      409,
    );
  }
  return approveAll(
    by,
    items.map((item) => String(item._id)),
    mode,
    kind,
    expected,
  );
}

/** Drops a waiting or failed message. The person goes back to "New", so you can write to them again later. */
export async function skip(by: Actor, itemId: string) {
  const { workspaceId } = by;
  const item = await QueueItem.findOneAndUpdate(
    { _id: itemId, workspaceId, status: { $in: ['waiting', 'failed'] } },
    { status: 'skipped' },
  );
  if (!item) throw await whyNot(workspaceId, itemId);
  await moveLead(workspaceId, item.leadId, 'new');
  await audit(by, 'message.skipped', { itemId });
}

/** Changing the mode starts the count of approvals again. */
export async function setReviewMode(by: Actor, kind: Kind, mode: ReviewMode) {
  requireAdmin(by);
  const before = await Workspace.findOneAndUpdate(
    { _id: by.workspaceId, [modeField(kind)]: { $ne: mode } },
    { $set: { [modeField(kind)]: mode, [`approvalCounts.${kind}`]: 0 } },
  );
  if (!before) return; // it already had this mode
  await audit(by, 'review_mode.changed', {
    kind,
    from: before.settings[`${kind}ReviewMode`],
    to: mode,
  });
}
