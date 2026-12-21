import { z } from 'zod';
import { httpsUrl } from './settings-schema';

export const MAX_NOTE = 400;
export const FOUNDERS_PER_PAGE = 24;

/** "agencies" to "agency". Two spellings only need the same result, not a real word. */
function singular(word: string) {
  if (word.length < 4) return word;
  if (/ies?$/.test(word)) return word.replace(/ies?$/, 'y');
  if (/(?:ch|sh|x|z|ss)es$/.test(word)) return word.slice(0, -2);
  return /[^siu]s$/.test(word) ? word.slice(0, -1) : word;
}

/** So that "B2B Marketing Agencies" and "b2b marketing agency" are the same seat. */
export const normalise = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // accents
    .normalize('NFKC')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’.\p{Pd}]/gu, '') // "e-commerce" is "ecommerce"
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .map(singular)
    .join(' ');

export const makeSeatKey = (category: string, city: string) =>
  `${normalise(category)}|${normalise(city)}`;

const line = (missing: string, max: number) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, ' '))
    .pipe(z.string().min(1, missing).max(max, `Keep it under ${max} characters.`));

/** A category like "!!!" would give everyone the same empty seat. */
const seatPart = (missing: string) =>
  line(missing, 60).refine((v) => normalise(v) !== '', { message: missing });

export const profileSchema = z.object({
  name: line('Add your name.', 80),
  company: line('Add your company.', 80),
  city: seatPart('Add your city.'),
  category: seatPart('Add your business category.'),
  offer: line('Write what you can help with.', 300),
  ask: line('Write what you are looking for.', 300),
  bookingUrl: httpsUrl.refine((v) => v !== '', {
    message: 'Add your booking link, so founders can meet you.',
  }),
  linkedinUrl: httpsUrl.refine(
    (v) => v === '' || /^https:\/\/([a-z\d-]+\.)?linkedin\.com\//i.test(v),
    { message: 'Use a link that starts with https://www.linkedin.com/' },
  ),
});
export type ProfileInput = z.output<typeof profileSchema>;

export const seatSchema = profileSchema.pick({ category: true, city: true });

export const noteSchema = z
  .string()
  .trim()
  .min(1, 'Write a short note.')
  .max(MAX_NOTE, `Keep it under ${MAX_NOTE} characters.`);

const param = z.preprocess((v) => (Array.isArray(v) ? v[0] : v), z.string().max(80)).catch('');
export const founderFilterSchema = z.object({
  city: param,
  category: param,
  q: param,
  page: z.coerce.number().int().min(1).max(500).catch(1),
});
export type FounderFilter = z.output<typeof founderFilterSchema>;

export interface MyCard extends ProfileInput {
  visible: boolean;
  /** False when an admin freed the seat. Saving the card claims it again. */
  hasSeat: boolean;
}

/** Shown only after both founders agreed to meet. */
export interface ContactLinks {
  bookingUrl: string;
  linkedinUrl: string;
}

export interface FounderCard {
  id: string;
  name: string;
  company: string;
  category: string;
  city: string;
  offer: string;
  ask: string;
  /** "pending" also means declined: we never tell the person who asked. */
  intro: 'none' | 'pending' | 'accepted';
  links: ContactLinks | null;
}

export interface IntroView {
  id: string;
  name: string;
  company: string;
  category: string;
  city: string;
  note: string;
  askedAt: string;
  accepted: boolean;
  links: ContactLinks | null;
}
