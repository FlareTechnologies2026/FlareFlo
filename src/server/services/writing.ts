import { Types } from 'mongoose';
import { AppError } from '@/lib/errors';
import type { Kind } from '@/lib/queue';
import * as customerMessage from '@/server/ai/prompts/customerMessage';
import * as investorMessage from '@/server/ai/prompts/investorMessage';
import { Icp } from '@/server/db/models/icp';
import { Lead } from '@/server/db/models/lead';
import { QueueItem } from '@/server/db/models/queue-item';
import { Workspace } from '@/server/db/models/workspace';
import { WriteBatch } from '@/server/db/models/write-batch';
import { generateJson } from '@/server/integrations/anthropic';
import { enqueue, type Jobs } from '@/server/jobs/agenda';
import { getDoNotContact, isBlocked } from './do-not-contact';
import { getRaiseFacts } from './raise-profile';

/** A page stops following a writing job after this long. The job itself still runs. */
const FOLLOW_MS = 60 * 60_000;

type LeadForWriting = {
  _id: Types.ObjectId;
  name: string;
  title: string;
  company: string;
  location: string;
  why: string;
  email: string;
};
type Written = { linkedinNote: string; subject: string; body: string };

/** Knows how to write to one kind of person. */
interface Writer {
  batchSize: number;
  /** Returns messages by lead id. Someone Claude left out is simply missing. */
  write: (leads: LeadForWriting[]) => Promise<Map<string, Written>>;
}

/** The booking link in Settings wins over the ideal-customer answer. */
async function customerWriter(workspaceId: string): Promise<Writer> {
  const [icp, workspace] = await Promise.all([
    Icp.findOne({ workspaceId }).lean(),
    Workspace.findById(workspaceId, 'settings').lean(),
  ]);
  const bookingUrl = workspace?.settings.bookingUrl || icp?.bookingUrl || '';
  if (!icp?.sell) throw new AppError('no_sell', 'Tell FlareFlo what you sell first.');
  if (!bookingUrl) {
    throw new AppError('no_booking_link', 'Add your booking link first. Every email includes it.');
  }
  const { sell, problem, proof } = icp;
  const senderName = workspace?.settings.senderName ?? '';
  return {
    batchSize: customerMessage.BATCH_SIZE,
    write: async (leads) => {
      const { messages } = await generateJson({
        workspaceId,
        purpose: 'customer_message',
        ...customerMessage.build({
          sell,
          problem,
          proof,
          bookingUrl,
          senderName,
          leads: leads.map(({ _id, name, title, company, location, why }) => ({
            id: String(_id),
            name,
            title,
            company,
            location,
            why_they_fit: why,
          })),
        }),
        schema: customerMessage.schema,
        maxTokens: 16_000,
      });
      return new Map(
        messages.flatMap((raw) => {
          const message = customerMessage.tidy(raw, bookingUrl);
          if (!message) return [];
          const { note, subject, body } = message;
          return [[raw.id, { linkedinNote: note, subject, body }]];
        }),
      );
    },
  };
}

async function investorWriter(workspaceId: string): Promise<Writer> {
  const [facts, workspace] = await Promise.all([
    getRaiseFacts(workspaceId),
    Workspace.findById(workspaceId, 'settings').lean(),
  ]);
  if (!facts.profile.company || !facts.profile.what) {
    throw new AppError('no_raise', 'Write your company name and what you do first.');
  }
  const senderName = workspace?.settings.senderName ?? '';
  return {
    batchSize: investorMessage.BATCH_SIZE,
    write: async (leads) => {
      const { messages } = await generateJson({
        workspaceId,
        purpose: 'investor_message',
        ...investorMessage.build({
          ...facts,
          senderName,
          investors: leads.map(({ _id, name, title, company }) => ({
            id: String(_id),
            name,
            title,
            firm: company,
          })),
        }),
        schema: investorMessage.schema,
        maxTokens: 16_000,
      });
      return new Map(
        messages.flatMap((raw) => {
          const message = investorMessage.tidy(raw);
          return message ? [[raw.id, { linkedinNote: '', ...message }]] : [];
        }),
      );
    },
  };
}

/** Throws in plain words when an answer is missing. */
const getWriter = (workspaceId: string, kind: Kind) =>
  kind === 'investor' ? investorWriter(workspaceId) : customerWriter(workspaceId);

/** Starts writing to the chosen leads. Leaves out anyone who already has a message or is blocked. */
export async function requestMessages(
  by: { workspaceId: string; userId: string },
  leadIds: string[],
  kind: Kind = 'customer',
) {
  const { workspaceId, userId } = by;
  await getWriter(workspaceId, kind); // say what is missing now, not later in the worker
  const doNotContact = await getDoNotContact(workspaceId);
  const chosen = await Lead.find(
    { workspaceId, kind, example: { $ne: true }, _id: { $in: leadIds } },
    'email domain',
  ).lean();
  const allowed = chosen.filter((lead) => !isBlocked(doNotContact, lead)).map((lead) => lead._id);
  const batchId = new Types.ObjectId();
  const { modifiedCount: total } = await Lead.updateMany(
    { workspaceId, kind, _id: { $in: allowed }, status: 'new', writingBatchId: null },
    { writingBatchId: batchId },
  );
  if (!total) {
    throw new AppError(
      'nothing_to_write',
      'Everyone you selected already has a message or is on your do-not-contact list.',
    );
  }
  try {
    await WriteBatch.create({ _id: batchId, workspaceId, userId, kind, total, leadIds: allowed });
    await enqueue('write-messages', { workspaceId, batchId: String(batchId) });
  } catch (error) {
    await Lead.updateMany({ workspaceId, writingBatchId: batchId }, { writingBatchId: null });
    await WriteBatch.deleteOne({ _id: batchId, workspaceId });
    throw error;
  }
  return { batchId: String(batchId), total, skipped: leadIds.length - total };
}

/** The job. Each group of 8 is saved as it finishes, so a restart carries on with the rest. */
export async function writeMessages({ workspaceId, batchId }: Jobs['write-messages']) {
  const batch = await WriteBatch.findOne({ _id: batchId, workspaceId }, 'kind').lean();
  if (!batch) return;
  const writer = await getWriter(workspaceId, batch.kind);
  await QueueItem.init(); // the unique indexes must exist first
  // Claude sometimes leaves someone out, so whoever is left gets a second try.
  for (let pass = 0; pass < 2; pass++) {
    const leads = await Lead.find({ workspaceId, writingBatchId: batchId })
      .sort({ scoreRank: 1, _id: 1 })
      .lean();
    for (let i = 0; i < leads.length; i += writer.batchSize) {
      const group = leads.slice(i, i + writer.batchSize);
      await writeGroup({ workspaceId, batchId }, batch.kind, group, writer);
    }
  }
  await release(workspaceId, batchId);
  await WriteBatch.updateOne({ _id: batchId, workspaceId }, { status: 'done' });
}

async function writeGroup(
  { workspaceId, batchId }: Jobs['write-messages'],
  kind: Kind,
  leads: LeadForWriting[],
  writer: Writer,
) {
  // A crash can happen after saving the messages but before updating the leads.
  const saved = await QueueItem.find(
    { workspaceId, batchId, leadId: { $in: leads.map((l) => l._id) } },
    'leadId',
  ).lean();
  const done = new Set(saved.map((item) => String(item.leadId)));
  const todo = leads.filter((lead) => !done.has(String(lead._id)));

  if (todo.length) {
    const written = await writer.write(todo);
    const items = todo.flatMap((lead) => {
      const message = written.get(String(lead._id));
      if (!message) return [];
      done.add(String(lead._id));
      return { ...message, workspaceId, batchId, leadId: lead._id, kind, to: lead.email };
    });
    await QueueItem.insertMany(items, { ordered: false }).catch((error: { code?: number }) => {
      if (error.code !== 11000) throw error; // the same job ran twice and the other one was first
    });
  }
  await Lead.updateMany(
    { workspaceId, writingBatchId: batchId, _id: { $in: [...done] } },
    { status: 'queued', writingBatchId: null },
  );
}

const release = (workspaceId: string, batchId: string) =>
  Lead.updateMany({ workspaceId, writingBatchId: batchId }, { writingBatchId: null });

export async function failWriting(
  { workspaceId, batchId }: Jobs['write-messages'],
  error: unknown,
) {
  await release(workspaceId, batchId);
  await WriteBatch.updateOne(
    { _id: batchId, workspaceId },
    {
      status: 'failed',
      error: error instanceof AppError ? error.message : 'Something went wrong while writing.',
    },
  );
}

/** The user's last writing job, so the page can show how far it is. */
export async function getLatestBatch(
  by: { workspaceId: string; userId: string },
  kind: Kind = 'customer',
) {
  const batch = await WriteBatch.findOne({
    workspaceId: by.workspaceId,
    userId: by.userId,
    kind,
    createdAt: { $gt: new Date(Date.now() - FOLLOW_MS) },
  })
    .sort({ createdAt: -1 })
    .lean();
  if (!batch) return null;
  return {
    id: String(batch._id),
    status: batch.status,
    total: batch.total,
    error: batch.error,
    written: await QueueItem.countDocuments({ workspaceId: by.workspaceId, batchId: batch._id }),
  };
}
export type BatchProgress = NonNullable<Awaited<ReturnType<typeof getLatestBatch>>>;
