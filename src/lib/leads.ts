import { z } from 'zod';

export const FITS = ['hot', 'warm', 'cold'] as const;
export type Fit = (typeof FITS)[number];

export const LEAD_STATUSES = [
  'new',
  'queued',
  'drafted',
  'contacted',
  'linkedin',
  'replied',
  'do_not_contact',
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const STATUS_LABEL: Record<LeadStatus, string> = {
  new: 'New',
  queued: 'Message ready',
  drafted: 'In Gmail drafts',
  contacted: 'Contacted',
  linkedin: 'LinkedIn note',
  replied: 'Replied',
  do_not_contact: 'Do not contact',
};

export const PAGE_SIZE = 50;

/** An https link to linkedin.com, or an empty string for anything else. */
export function cleanLinkedinUrl(value: string) {
  const text = value.trim();
  if (!text) return '';
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(withScheme)) return '';
  const url = new URL(withScheme);
  if (!/(^|\.)linkedin\.com$/i.test(url.hostname)) return '';
  url.protocol = 'https:';
  return url.href;
}

const short = z.string().trim().max(200, 'Keep it under 200 characters.');

export const emailAddress = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email('Enter a valid email address.'));

export const newLeadSchema = z.object({
  name: short.min(1, 'Add their name.'),
  title: short,
  company: short.min(1, 'Add their company.'),
  linkedinUrl: z
    .string()
    .max(500)
    .refine((v) => !v.trim() || cleanLinkedinUrl(v), 'Paste a link to their LinkedIn page.')
    .transform(cleanLinkedinUrl),
  email: z.union([z.literal(''), emailAddress], 'Enter a valid email address.'),
});
export type NewLead = z.output<typeof newLeadSchema>;

const oneOf = <T extends string>(values: readonly [T, ...T[]]) =>
  z.enum(values).optional().catch(undefined);

/** Reads the filters from the page address. Anything unknown is ignored. */
export const leadFilterSchema = z.object({
  fit: oneOf(FITS),
  status: oneOf(LEAD_STATUSES),
  q: z.string().trim().max(100).catch(''),
  page: z.coerce.number().int().min(1).max(1000).catch(1),
});
export type LeadFilter = z.output<typeof leadFilterSchema>;

export interface LeadRow {
  id: string;
  name: string;
  title: string;
  company: string;
  location: string;
  score: string | null;
  why: string;
  scoring: boolean;
  scoreFailed: boolean;
  status: LeadStatus;
  example: boolean;
}
