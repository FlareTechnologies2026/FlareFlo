import { z } from 'zod';
import { httpsUrl } from './settings-schema';

export const SIZES = ['1-10', '11-50', '51-200', '201-500', '501-1000'] as const;
export type Size = (typeof SIZES)[number];

const clean = (parts: string[]) => [...new Set(parts.map((p) => p.trim()).filter(Boolean))];

/** "SaaS, Fintech" to ["SaaS", "Fintech"] */
export const splitList = (text: string) => clean(text.split(/[,;\n]/));

/** A buying signal can contain a comma, so semicolons win when there are any. */
export const splitSignals = (text: string) => clean(text.split(/[;\n]/.test(text) ? /[;\n]/ : ','));

const text = z.string().trim().max(1000, 'Keep it under 1,000 characters.');
const list = text.transform(splitList);

/** What the form sends. Every field is optional: it only sends what changed. */
export const icpPatchSchema = z
  .object({
    sell: text,
    industries: list,
    places: list,
    sizes: z.array(z.enum(SIZES)).transform((v) => SIZES.filter((size) => v.includes(size))),
    titles: list,
    problem: text,
    signals: text.transform(splitSignals),
    proof: text,
    exclude: list,
    bookingUrl: httpsUrl,
  })
  .partial();

export type IcpPatch = z.output<typeof icpPatchSchema>;

/** The answers as the form shows them: lists are comma-separated text. */
export interface IcpForm {
  sell: string;
  industries: string;
  places: string;
  sizes: Size[];
  titles: string;
  problem: string;
  signals: string;
  proof: string;
  exclude: string;
  bookingUrl: string;
}

/** The answers Claude can fill in. */
export const DRAFT_FIELDS = ['industries', 'places', 'titles', 'problem', 'signals'] as const;
export type IcpDraft = Pick<IcpForm, (typeof DRAFT_FIELDS)[number]>;

/** Only the suggestions for answers that are still empty. What the founder typed always stays. */
export function pickForEmpty(form: IcpForm, draft: IcpDraft): Partial<IcpDraft> {
  return Object.fromEntries(
    DRAFT_FIELDS.filter((key) => !form[key].trim() && draft[key].trim()).map((key) => [
      key,
      draft[key].trim(),
    ]),
  );
}
