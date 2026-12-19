import { Types } from 'mongoose';
import { AiUsage } from '@/server/db/models/ai-usage';

/** Totals since the first of this month (UTC). */
export async function getUsageThisMonth(workspaceId: string, now = new Date()) {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [totals] = await AiUsage.aggregate<{ calls: number; tokens: number }>([
    { $match: { workspaceId: new Types.ObjectId(workspaceId), createdAt: { $gte: monthStart } } },
    {
      $group: {
        _id: null,
        calls: { $sum: 1 },
        tokens: { $sum: { $add: ['$inputTokens', '$outputTokens'] } },
      },
    },
  ]);
  return { calls: totals?.calls ?? 0, tokens: totals?.tokens ?? 0 };
}
