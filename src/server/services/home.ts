import { Icp } from '@/server/db/models/icp';
import { Lead } from '@/server/db/models/lead';
import { QueueItem } from '@/server/db/models/queue-item';
import { Reply } from '@/server/db/models/reply';
import { getMailboxes } from './mailboxes';
import { Integration } from '@/server/db/models/integration';

/** What the home page shows: the numbers on the line, and what is done already. */
export async function getHome(workspaceId: string) {
  const [icp, people, waiting, out, replies, apollo, { sender }, approved, realPeople] =
    await Promise.all([
      Icp.findOne({ workspaceId }, 'sell titles').lean(),
      Lead.countDocuments({ workspaceId }),
      QueueItem.countDocuments({ workspaceId, status: 'waiting' }),
      QueueItem.countDocuments({
        workspaceId,
        status: { $in: ['drafted', 'sent', 'approved_linkedin'] },
      }),
      Reply.countDocuments({ workspaceId }),
      Integration.exists({ workspaceId, provider: 'apollo', status: 'connected' }),
      getMailboxes(workspaceId),
      QueueItem.exists({ workspaceId, approvedAt: { $type: 'date' } }),
      Lead.exists({ workspaceId, example: { $ne: true } }),
    ]);
  return {
    counts: { people, waiting, out, replies },
    done: {
      icp: Boolean(icp?.sell && icp.titles.length),
      apollo: Boolean(apollo),
      gmail: sender?.status === 'connected',
      buyers: Boolean(realPeople),
      approved: Boolean(approved),
    },
  };
}
export type Home = Awaited<ReturnType<typeof getHome>>;

/** The one thing to do next. */
export function whatNext({ counts, done }: Home) {
  if (!done.icp) {
    return {
      title: 'Tell FlareFlo who you sell to',
      text: '10 quick answers. It takes about 5 minutes.',
      href: '/ideal-customer',
      cta: 'Start here',
    };
  }
  if (!counts.people) {
    return {
      title: 'Find your first buyers',
      text: 'FlareFlo searches for people who match, and explains why each one fits.',
      href: '/leads',
      cta: 'Find buyers',
    };
  }
  if (counts.waiting) {
    const messages = counts.waiting === 1 ? 'message' : 'messages';
    return {
      title: `${counts.waiting.toLocaleString('en-US')} ${messages} waiting for your OK`,
      text: 'Read, change what you want, and approve. Nothing goes out without you.',
      href: '/approvals',
      cta: 'Review now',
    };
  }
  return {
    title: 'Check your replies',
    text: 'See who wrote back and book the meetings.',
    href: '/replies',
    cta: 'Open replies',
  };
}
