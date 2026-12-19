import { FITS, type Fit } from '@/lib/leads';
import * as leadScore from '@/server/ai/prompts/leadScore';
import { Icp } from '@/server/db/models/icp';
import { Lead } from '@/server/db/models/lead';
import { generateJson } from '@/server/integrations/anthropic';
import { enqueue, type Jobs } from '@/server/jobs/agenda';

/** Marks leads as waiting for a score, then lets the worker do it. Returns how many. */
export async function requestScores(workspaceId: string, leadIds: string[]) {
  if (!leadIds.length) return 0;
  const { matchedCount } = await Lead.updateMany(
    { workspaceId, kind: 'customer', _id: { $in: leadIds } },
    { scoreRequestedAt: new Date(), scoreFailed: false },
  );
  if (matchedCount) await enqueue('score-leads', { workspaceId, leadIds });
  return matchedCount;
}

/** Re-scores the chosen leads, or every lead without a score when none are chosen. */
export async function rescore(workspaceId: string, leadIds: string[]) {
  if (leadIds.length) return requestScores(workspaceId, leadIds);
  const unscored = await Lead.find({ workspaceId, kind: 'customer', score: null }, '_id').lean();
  return requestScores(
    workspaceId,
    unscored.map((l) => String(l._id)),
  );
}

const waiting = ({ workspaceId, leadIds }: Jobs['score-leads']) => ({
  workspaceId,
  kind: 'customer' as const,
  _id: { $in: leadIds },
  scoreRequestedAt: { $ne: null },
});

const toFit = (value: string): Fit => {
  const word = value.trim().toLowerCase();
  return FITS.find((fit) => fit === word) ?? 'warm';
};

/** The job. Each batch is saved as it finishes, so a restart carries on with the rest. */
export async function scoreLeads(data: Jobs['score-leads']) {
  const { workspaceId } = data;
  const [icp, leads] = await Promise.all([
    Icp.findOne({ workspaceId }).lean(),
    Lead.find(waiting(data), 'title company location').sort({ _id: 1 }).lean(),
  ]);
  for (let i = 0; i < leads.length; i += leadScore.BATCH_SIZE) {
    const batch = leads.slice(i, i + leadScore.BATCH_SIZE);
    const { scores } = await generateJson({
      workspaceId,
      purpose: 'lead_score',
      ...leadScore.build({
        icp: {
          sell: icp?.sell ?? '',
          industries: icp?.industries ?? [],
          places: icp?.places ?? [],
          sizes: icp?.sizes ?? [],
          titles: icp?.titles ?? [],
          signals: icp?.signals ?? [],
        },
        leads: batch.map(({ _id, title, company, location }) => ({
          id: String(_id),
          title,
          company,
          location,
        })),
      }),
      schema: leadScore.schema,
    });
    const byId = new Map(scores.map((s) => [s.id, s]));
    await Lead.bulkWrite(
      batch.map(({ _id }) => {
        const result = byId.get(String(_id));
        const score = result && toFit(result.score);
        return {
          updateOne: {
            filter: { _id, workspaceId },
            update: {
              $set: score
                ? {
                    score,
                    scoreRank: FITS.indexOf(score),
                    why: result.why.trim().slice(0, 300),
                    scoreRequestedAt: null,
                    scoreFailed: false,
                  }
                : { scoreRequestedAt: null, scoreFailed: true }, // Claude left this one out
            },
          },
        };
      }),
    );
  }
}

export async function failScoring(data: Jobs['score-leads']) {
  await Lead.updateMany(waiting(data), { scoreRequestedAt: null, scoreFailed: true });
}
