import { z } from 'zod';
import { emailAddress } from './leads';

export const KINDS = ['customer', 'investor'] as const;
export type Kind = (typeof KINDS)[number];

/** What happens to an approved email: it becomes a Gmail draft, or it is sent. */
export const ON_APPROVE = ['draft', 'send'] as const;
export type OnApprove = (typeof ON_APPROVE)[number];

export const REVIEW_MODES = ['review', 'first10', 'auto'] as const;
export type ReviewMode = (typeof REVIEW_MODES)[number];

export const MODE_LABEL: Record<ReviewMode, string> = {
  review: 'Review every message',
  first10: 'Review first 10, then the rest at once',
  auto: 'Skip review',
};

/** In "first10" mode, this many approvals unlock approving the rest at once. */
export const FIRST = 10;

/** LinkedIn's limit for a connection note. */
export const NOTE_LIMIT = 300;

export const QUEUE_STATUSES = [
  'waiting',
  'approved_pending_delivery', // approved; the worker hands it to Gmail
  'sending',
  'sent',
  'drafted',
  'approved_linkedin',
  'skipped',
  'failed',
] as const;
export type QueueStatus = (typeof QUEUE_STATUSES)[number];

export const QUEUE_STATUS_LABEL: Record<QueueStatus, string> = {
  waiting: 'Waiting',
  approved_pending_delivery: 'On its way to Gmail',
  sending: 'Sending',
  sent: 'Sent from Gmail',
  drafted: 'Saved to Gmail drafts',
  approved_linkedin: 'Approved for LinkedIn',
  skipped: 'Skipped',
  failed: 'Failed',
};

export const recipient = z.union([z.literal(''), emailAddress], 'Enter a valid email address.');

/** What the card sends. Every field is optional: it only sends what changed. */
export const draftPatchSchema = z
  .object({
    linkedinNote: z.string().max(2000, 'Keep the note under 2,000 characters.'),
    // One line only: a line break in a subject could add headers to the email.
    subject: z
      .string()
      .max(200, 'Keep the subject under 200 characters.')
      .transform((v) => v.replace(/[\r\n]+/g, ' ')),
    body: z.string().max(10_000, 'Keep the email under 10,000 characters.'),
    to: recipient,
  })
  .partial();
export type DraftPatch = z.output<typeof draftPatchSchema>;

export interface Draft {
  linkedinNote: string;
  subject: string;
  body: string;
  to: string;
}

export interface QueueCard extends Draft {
  id: string;
  kind: Kind;
  status: QueueStatus;
  name: string;
  title: string;
  company: string;
  linkedinUrl: string;
  fit: string | null;
  why: string;
  /** Apollo was asked before and had no email. */
  emailNotFound: boolean;
  /** Approved, but on hold until Gmail is connected and the founder says go. */
  held: boolean;
  viewUrl: string;
  error: string;
  /** It may have gone out. Ask the founder to check Gmail before trying again. */
  unsure: boolean;
  /** Made up, to show how it works. Can't be sent. */
  example: boolean;
}
