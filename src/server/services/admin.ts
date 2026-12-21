import { AiUsage } from '@/server/db/models/ai-usage';
import { Lead } from '@/server/db/models/lead';
import { Membership } from '@/server/db/models/membership';
import { QueueItem } from '@/server/db/models/queue-item';
import { Workspace } from '@/server/db/models/workspace';

const DAY_MS = 24 * 60 * 60_000;
const WORKSPACES_SHOWN = 200;

/** For FlareFlo's own team: how much each workspace uses. Never what they write, or to whom. */
export async function getOverview(now = Date.now()) {
  const month = { $gte: new Date(now - 30 * DAY_MS) };
  const [workspaces, total] = await Promise.all([
    Workspace.find({}, 'name createdAt').sort({ createdAt: -1 }).limit(WORKSPACES_SHOWN).lean(),
    Workspace.countDocuments(),
  ]);
  const shown = { workspaceId: { $in: workspaces.map((w) => w._id) } };
  const perWorkspace = [{ $group: { _id: '$workspaceId', count: { $sum: 1 } } }] as const;
  type Count = { _id: unknown; count: number };
  const [members, leads, sent, ai, days, purposes] = await Promise.all([
    Membership.aggregate<Count>([{ $match: shown }, ...perWorkspace]),
    Lead.aggregate<Count>([{ $match: { ...shown, example: { $ne: true } } }, ...perWorkspace]),
    QueueItem.aggregate<Count>([
      { $match: { ...shown, status: 'sent', deliveredAt: month } },
      ...perWorkspace,
    ]),
    AiUsage.aggregate<Count>([
      { $match: { ...shown, createdAt: month } },
      {
        $group: {
          _id: '$workspaceId',
          count: { $sum: { $add: ['$inputTokens', '$outputTokens'] } },
        },
      },
    ]),
    QueueItem.aggregate<{ _id: string; sent: number; drafts: number }>([
      {
        $match: {
          status: { $in: ['sent', 'drafted'] },
          deliveredAt: { $gte: new Date(now - 14 * DAY_MS) },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$deliveredAt' } },
          sent: { $sum: { $cond: [{ $eq: ['$status', 'sent'] }, 1, 0] } },
          drafts: { $sum: { $cond: [{ $eq: ['$status', 'drafted'] }, 1, 0] } },
        },
      },
      { $sort: { _id: -1 } },
    ]),
    AiUsage.aggregate<{ _id: string; calls: number; tokens: number }>([
      { $match: { createdAt: month } },
      {
        $group: {
          _id: '$purpose',
          calls: { $sum: 1 },
          tokens: { $sum: { $add: ['$inputTokens', '$outputTokens'] } },
        },
      },
      { $sort: { tokens: -1 } },
    ]),
  ]);
  const of = (rows: Count[], id: unknown) =>
    rows.find((row) => String(row._id) === String(id))?.count ?? 0;
  return {
    total,
    workspaces: workspaces.map(({ _id, name, createdAt }) => ({
      id: String(_id),
      name,
      since: createdAt.toISOString().slice(0, 10),
      members: of(members, _id),
      leads: of(leads, _id),
      sent: of(sent, _id),
      tokens: of(ai, _id),
    })),
    days: days.map(({ _id, sent, drafts }) => ({ day: _id, sent, drafts })),
    purposes: purposes.map(({ _id, calls, tokens }) => ({ purpose: _id, calls, tokens })),
  };
}
export type Overview = Awaited<ReturnType<typeof getOverview>>;
