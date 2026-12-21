import { z } from 'zod';
import { splitList } from './icp';

export const INVESTOR_FITS = ['strong', 'good', 'maybe'] as const;
export type InvestorFit = (typeof INVESTOR_FITS)[number];

/** Where we look for investors until the founder changes it. */
export const DEFAULT_INVESTOR_LOCATIONS = [
  'United States',
  'India',
  'Singapore',
  'United Arab Emirates',
];

export const MAX_DECK_BYTES = 20 * 1024 * 1024;

const text = z.string().trim().max(1000, 'Keep it under 1,000 characters.');
const list = text.transform(splitList);

/** What the form sends. Every field is optional: it only sends what changed. */
export const raisePatchSchema = z
  .object({
    company: text,
    what: text,
    sector: list,
    stage: text,
    raising: text,
    basedIn: text,
    investorLocations: list,
    cheque: text,
    investorType: text,
    traction: text,
  })
  .partial();
export type RaisePatch = z.output<typeof raisePatchSchema>;

/** The answers as the form shows them: lists are comma-separated text. */
export interface RaiseForm {
  company: string;
  what: string;
  sector: string;
  stage: string;
  raising: string;
  basedIn: string;
  investorLocations: string;
  cheque: string;
  investorType: string;
  traction: string;
}

export interface DeckFeedback {
  /** 1 to 10. */
  score: number;
  oneLine: string;
  strengths: string[];
  fixes: string[];
}

export interface DeckView {
  id: string;
  version: number;
  fileName: string;
  pages: number;
  uploadedAt: string;
  feedback: DeckFeedback | null;
}
