import { FITS } from '@/lib/leads';
import type { Kind } from '@/lib/queue';
import { INVESTOR_FITS } from '@/lib/raise';
import * as investorFit from '@/server/ai/prompts/investorFit';
import * as leadScore from '@/server/ai/prompts/leadScore';
import { Icp } from '@/server/db/models/icp';
import { Lead } from '@/server/db/models/lead';
import { generateJson } from '@/server/integrations/anthropic';
import { enqueue, type Jobs } from '@/server/jobs/agenda';
import { getRaiseFacts } from './raise-profile';

type Data = Jobs['score-leads'];

const JOB = { customer: 'score-leads', investor: 'score-investors' } as const;

/** Best first, and what an answer we can't read counts as. */
const SCALE = {
  customer: { fits: FITS as readonly string[], unclear: 'warm' },
  investor: { fits: INVESTOR_FITS as readonly string[], unclear: 'maybe' },
};

/** Marks leads as waiting for a score, then lets the worker do it. Returns how many. */
export async function requestScores(
  workspaceId: string,
  leadIds: string[],
  kind: Kind = 'customer',
) {
  if (!leadIds.length) return 0;
  const { matchedCount } = await Lead.updateMany(
    { workspaceId, kind, example: { $ne: true }, _id: { $in: leadIds } },
    { scoreRequestedAt: new Date(), scoreFailed: false },
  );
  if (matchedCount) await enqueue(JOB[kind], { workspaceId, leadIds });
  return matchedCount;
}

/** Re-scores the chosen leads, or every lead without a score when none are chosen. */
export async function rescore(workspaceId: string, leadIds: string[], kind: Kind = 'customer') {
  if (leadIds.length) return requestScores(workspaceId, leadIds, kind);
  const unscored = await Lead.find({ workspaceId, kind, score: null }, '_id').lean();
  return requestScores(
    workspaceId,
    unscored.map((l) => String(l._id)),
    kind,
  );
}

const waiting = ({ workspaceId, leadIds }: Data, kind: Kind) => ({
  workspaceId,
  kind,
  _id: { $in: leadIds },
  scoreRequestedAt: { $ne: null },
});

interface Person {
  id: string;
  title: string;
  company: string;
  location: string;
}
type Score = { id: string; score: string; why: string };

/** Scores in batches. Each one is saved as it finishes, so a restart carries on with the rest. */
async function scoreWaiting(
  data: Data,
  kind: Kind,
  batchSize: number,
  ask: (people: Person[]) => Promise<Score[]>,
) {
  const { workspaceId } = data;
  const { fits, unclear } = SCALE[kind];
  const leads = await Lead.find(waiting(data, kind), 'title company location')
    .sort({ _id: 1 })
    .lean();
  for (let i = 0; i < leads.length; i += batchSize) {
    const batch = leads.slice(i, i + batchSize);
    const scores = await ask(
      batch.map(({ _id, title, company, location }) => ({
        id: String(_id),
        title,
        company,
        location,
      })),
    );
    const byId = new Map(scores.map((s) => [s.id, s]));
    await Lead.bulkWrite(
      batch.map(({ _id }) => {
        const result = byId.get(String(_id));
        const word = result?.score.trim().toLowerCase() ?? '';
        const score = fits.includes(word) ? word : unclear;
        return {
          updateOne: {
            filter: { _id, workspaceId },
            update: {
              $set: result
                ? {
                    score: score as (typeof FITS)[number] | (typeof INVESTOR_FITS)[number],
                    scoreRank: fits.indexOf(score),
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

/** The job for buyers. */
export async function scoreLeads(data: Data) {
  const { workspaceId } = data;
  const icp = await Icp.findOne({ workspaceId }).lean();
  await scoreWaiting(data, 'customer', leadScore.BATCH_SIZE, async (leads) => {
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
        leads,
      }),
      schema: leadScore.schema,
    });
    return scores;
  });
}

/** The job for investors. */
export async function scoreInvestors(data: Data) {
  const { workspaceId } = data;
  const facts = await getRaiseFacts(workspaceId);
  await scoreWaiting(data, 'investor', investorFit.BATCH_SIZE, async (people) => {
    const { investors } = await generateJson({
      workspaceId,
      purpose: 'investor_fit',
      ...investorFit.build({
        ...facts,
        investors: people.map(({ company, ...person }) => ({ ...person, firm: company })),
      }),
      schema: investorFit.schema,
    });
    return investors.map(({ fit, ...rest }) => ({ ...rest, score: fit }));
  });
}

const giveUp = (kind: Kind) => async (data: Data) => {
  await Lead.updateMany(waiting(data, kind), { scoreRequestedAt: null, scoreFailed: true });
};
export const failScoring = giveUp('customer');
export const failInvestors = giveUp('investor');
