import { Types } from 'mongoose';
import { AppError } from '@/lib/errors';
import * as customerMessage from '@/server/ai/prompts/customerMessage';
import { Icp } from '@/server/db/models/icp';
import { Lead } from '@/server/db/models/lead';
import { QueueItem } from '@/server/db/models/queue-item';
import { Workspace } from '@/server/db/models/workspace';
import { WriteBatch } from '@/server/db/models/write-batch';
import { generateJson } from '@/server/integrations/anthropic';
import { enqueue, type Jobs } from '@/server/jobs/agenda';
import { getDoNotContact, isBlocked } from './do-not-contact';

/** A page stops following a writing job after this long. The job itself still runs. */
const FOLLOW_MS = 60 * 60_000;

interface Facts {
  senderName: string;
  sell: string;
  problem: string;
  proof: string;
  bookingUrl: string;
}

/** What every message needs. The booking link in Settings wins over the ideal-customer answer. */
async function getFacts(workspaceId: string): Promise<Facts> {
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
  return { sell, problem, proof, bookingUrl, senderName: workspace?.settings.senderName ?? '' };
}

/** Starts writing to the chosen leads. Leaves out anyone who already has a message or is blocked. */
export async function requestMessages(
  by: { workspaceId: string; userId: string },
  leadIds: string[],
) {
  const { workspaceId, userId } = by;
  await getFacts(workspaceId); // say what is missing now, not later in the worker
  const doNotContact = await getDoNotContact(workspaceId);
  const chosen = await Lead.find({ workspaceId, _id: { $in: leadIds } }, 'email domain').lean();
  const allowed = chosen.filter((lead) => !isBlocked(doNotContact, lead)).map((lead) => lead._id);
  const batchId = new Types.ObjectId();
  const { modifiedCount: total } = await Lead.updateMany(
    { workspaceId, kind: 'customer', _id: { $in: allowed }, status: 'new', writingBatchId: null },
    { writingBatchId: batchId },
  );
  if (!total) {
    throw new AppError(
      'nothing_to_write',
      'Everyone you selected already has a message or is on your do-not-contact list.',
    );
  }
  try {
    await WriteBatch.create({ _id: batchId, workspaceId, userId, kind: 'customer', total });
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
  const facts = await getFacts(workspaceId);
  await QueueItem.init(); // the unique indexes must exist first
  // Claude sometimes leaves someone out, so whoever is left gets a second try.
  for (let pass = 0; pass < 2; pass++) {
    const leads = await Lead.find({ workspaceId, writingBatchId: batchId })
      .sort({ scoreRank: 1, _id: 1 })
      .lean();
    for (let i = 0; i < leads.length; i += customerMessage.BATCH_SIZE) {
      await writeGroup(
        { workspaceId, batchId },
        leads.slice(i, i + customerMessage.BATCH_SIZE),
        facts,
      );
    }
  }
  await release(workspaceId, batchId);
  await WriteBatch.updateOne({ _id: batchId, workspaceId }, { status: 'done' });
}

type LeadForWriting = {
  _id: Types.ObjectId;
  name: string;
  title: string;
  company: string;
  location: string;
  why: string;
  email: string;
};

async function writeGroup(
  { workspaceId, batchId }: Jobs['write-messages'],
  leads: LeadForWriting[],
  facts: Facts,
) {
  // A crash can happen after saving the messages but before updating the leads.
  const written = await QueueItem.find(
    { workspaceId, batchId, leadId: { $in: leads.map((l) => l._id) } },
    'leadId',
  ).lean();
  const done = new Set(written.map((item) => String(item.leadId)));
  const todo = leads.filter((lead) => !done.has(String(lead._id)));

  if (todo.length) {
    const { messages } = await generateJson({
      workspaceId,
      purpose: 'customer_message',
      ...customerMessage.build({
        ...facts,
        leads: todo.map(({ _id, name, title, company, location, why }) => ({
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
    const byId = new Map(messages.map((m) => [m.id, m]));
    const items = todo.flatMap((lead) => {
      const raw = byId.get(String(lead._id));
      const message = raw && customerMessage.tidy(raw, facts.bookingUrl);
      if (!message) return [];
      done.add(String(lead._id));
      const { note, subject, body } = message;
      return {
        workspaceId,
        batchId,
        leadId: lead._id,
        kind: 'customer' as const,
        linkedinNote: note,
        subject,
        body,
        to: lead.email,
      };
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
export async function getLatestBatch(by: { workspaceId: string; userId: string }) {
  const batch = await WriteBatch.findOne({
    workspaceId: by.workspaceId,
    userId: by.userId,
    kind: 'customer',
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
