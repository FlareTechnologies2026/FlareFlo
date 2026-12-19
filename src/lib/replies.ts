import { z } from 'zod';

/** In the order the page shows them: who to call first. */
export const REPLY_TAGS = [
  'interested',
  'referral',
  'not now',
  'not interested',
  'out of office',
  'other',
  'unsubscribe',
] as const;
export type ReplyTag = (typeof REPLY_TAGS)[number];

export const TAG_LABEL: Record<ReplyTag, string> = {
  interested: 'Interested',
  referral: 'Referral',
  'not now': 'Not now',
  'not interested': 'Not interested',
  'out of office': 'Out of office',
  other: 'Other',
  unsubscribe: 'Asked to stop',
};

/** Everything after "not now" sorts by date only. */
export const tagRank = (tag: ReplyTag | null) => {
  const place = tag ? REPLY_TAGS.indexOf(tag) : 3;
  return Math.min(place, 3);
};

export const replyFilterSchema = z.object({
  tag: z.enum(REPLY_TAGS).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(1000).catch(1),
});
export type ReplyFilter = z.output<typeof replyFilterSchema>;

export interface ReplyCard {
  id: string;
  name: string;
  email: string;
  company: string;
  /** Set when someone else answered, such as a colleague. */
  writtenTo: string;
  subject: string;
  snippet: string;
  receivedAt: string;
  tag: ReplyTag | null;
  blocked: boolean;
  viewUrl: string;
  inCrm: boolean;
  crmUrl: string;
}
