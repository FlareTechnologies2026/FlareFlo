import { AppError, NotFound } from '@/lib/errors';
import { FailedJob } from '@/server/db/models/failed-job';
import { WriteBatch } from '@/server/db/models/write-batch';
import { enqueue, type Jobs } from '@/server/jobs/agenda';
import { requestScores } from './scoring';
import { requestCheck } from './replies';
import { requestMessages } from './writing';
import { audit } from './audit';

/** Starts the work again the way the founder would, so every check still applies. */
const AGAIN: { [N in keyof Jobs]: (data: Jobs[N]) => Promise<unknown> } = {
  'score-leads': ({ workspaceId, leadIds }) => requestScores(workspaceId, leadIds, 'customer'),
  'score-investors': ({ workspaceId, leadIds }) => requestScores(workspaceId, leadIds, 'investor'),
  'write-messages': async ({ workspaceId, batchId }) => {
    const batch = await WriteBatch.findOne({ _id: batchId, workspaceId }).lean();
    if (!batch) throw new NotFound('That writing job is gone.');
    const by = { workspaceId, userId: String(batch.userId) };
    return requestMessages(by, batch.leadIds.map(String), batch.kind);
  },
  'check-replies': ({ workspaceId }) => requestCheck({ workspaceId, userId: '' }),
  'notify-intro': (data) => enqueue('notify-intro', data),
  'purge-workspace': (data) => enqueue('purge-workspace', data),
};

export async function listFailedJobs() {
  const jobs = await FailedJob.find().sort({ createdAt: -1 }).limit(50).lean();
  return jobs.map((job) => ({
    id: String(job._id),
    name: job.name,
    workspaceId: job.workspaceId ? String(job.workspaceId) : '',
    code: job.code,
    failedAt: job.createdAt.toISOString(),
    retried: Boolean(job.retriedAt),
  }));
}

export async function retryJob(admin: { workspaceId: string; userId: string }, jobId: string) {
  const open = { _id: jobId, retriedAt: null };
  const job = await FailedJob.findOneAndUpdate(open, { retriedAt: new Date() }).lean();
  if (!job) throw new NotFound('Someone already tried this job again.');
  const again = AGAIN[job.name as keyof Jobs] as ((data: unknown) => Promise<unknown>) | undefined;
  try {
    if (!again) throw new AppError('unknown_job', 'This kind of job no longer exists.');
    await again(job.data);
  } catch (error) {
    await FailedJob.updateOne({ _id: jobId }, { retriedAt: null });
    throw error;
  }
  await audit(admin, 'job.retried', { jobId, name: job.name });
}
