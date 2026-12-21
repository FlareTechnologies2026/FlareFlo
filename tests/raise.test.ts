import { describe, expect, it } from 'vitest';
import { raisePatchSchema } from '@/lib/raise';
import * as deckReview from '@/server/ai/prompts/deckReview';
import * as investorFit from '@/server/ai/prompts/investorFit';
import * as investorMessage from '@/server/ai/prompts/investorMessage';
import { looksLikePdf, readPdf } from '@/server/integrations/pdf';
import { cleanFileName } from '@/server/services/decks';
import { investorFilters } from '@/server/services/investors';
import { DECK_SLIDES, makePdf } from './fixtures/pdf';

const profile = {
  company: 'Acme',
  what: 'Software for clinics',
  sector: ['Health'],
  stage: '',
  raising: '',
  basedIn: 'Pune, India',
  cheque: '',
  investorType: '',
  traction: '',
};

describe('investorFilters', () => {
  it('looks where the investors are, never where the company is', () => {
    const answers = {
      ...profile,
      sector: ['Health', 'SaaS', 'AI', 'Fintech'],
      investorLocations: ['Singapore'],
    };
    const filters = investorFilters(answers);
    expect(filters.places).toEqual(['Singapore']);
    expect(filters.industries).toEqual(['venture capital', 'Health', 'SaaS', 'AI']);
    expect(filters.titles).toContain('Angel Investor');
    expect(JSON.stringify(filters)).not.toMatch(/Pune|India/);
  });

  it('searches everywhere when no place is given', () => {
    expect(investorFilters({ sector: [], investorLocations: [] }).places).toEqual([]);
  });
});

describe('reading a PDF', () => {
  it('reads the words, slide by slide', async () => {
    const { pages, text } = await readPdf(makePdf(DECK_SLIDES));
    expect(pages).toBe(3);
    expect(text).toContain(`[Slide 1]\n${DECK_SLIDES[0]}`);
    expect(text).toContain(`[Slide 3]\n${DECK_SLIDES[2]}`);
  });

  it('stops after 40 slides', async () => {
    const { pages, text } = await readPdf(
      makePdf(Array.from({ length: 42 }, (_, i) => `Slide number ${i + 1} here`)),
    );
    expect(pages).toBe(42);
    expect(text).toContain('[Slide 40]');
    expect(text).not.toContain('[Slide 41]');
  });

  it('explains what to do when the slides are images', async () => {
    await expect(readPdf(makePdf(['', '', '']))).rejects.toMatchObject({
      code: 'image_pdf',
      message: expect.stringContaining('selectable text'),
    });
  });

  it('explains a broken file, and knows a PDF by its first bytes', async () => {
    const broken = new Uint8Array(Buffer.from('%PDF-1.7 but nothing else'));
    await expect(readPdf(broken)).rejects.toMatchObject({ code: 'bad_pdf' });
    expect(looksLikePdf(broken)).toBe(true);
    expect(looksLikePdf(new Uint8Array(Buffer.from('PK a zip file')))).toBe(false);
  });
});

describe('what Claude is told', () => {
  it('gets the facts it has, and is told not to invent the rest', () => {
    const investors = [
      { id: '1', name: 'Mei Tan', title: 'Partner', firm: 'Peak', location: 'SG' },
    ];
    const message = investorMessage.build({
      senderName: 'Riya Kapoor',
      profile,
      verdict: '',
      investors,
    });
    expect(message.system).toContain('Traction: "not given"');
    expect(message.system).toContain('never invent portfolio companies or quotes');
    expect(message.system).toContain('Sign off with "Riya"');
    expect(investorFit.build({ profile, verdict: '', investors }).system).toContain(
      'Do not invent portfolio companies or deals',
    );
    const review = deckReview.build({ profile, text: 'x'.repeat(50_000) });
    expect(review.system).toContain('Never invent facts, numbers or competitors');
    expect(review.prompt.length).toBeLessThan(16_000);
  });
});

describe('tidying what Claude says', () => {
  it('keeps the score between 1 and 10 and three points of each', () => {
    const raw = {
      score: 14.6,
      oneLine: ' Good\nstart ',
      strengths: ['a', ' ', 'b'],
      fixes: ['1', '2', '3', '4'],
    };
    expect(deckReview.tidy(raw)).toEqual({
      score: 10,
      oneLine: 'Good start',
      strengths: ['a', 'b'],
      fixes: ['1', '2', '3'],
    });
    expect(deckReview.tidy({ ...raw, score: -3 })?.score).toBe(1);
    expect(deckReview.tidy({ ...raw, fixes: [] })).toBeNull();
    expect(deckReview.tidy({ ...raw, score: NaN })).toBeNull();
  });

  it('removes links from investor emails, and refuses an empty one', () => {
    const email = investorMessage.tidy({
      subject: 'Hello\nthere',
      body: 'Hi Mei,\n\nSee https://made.up/deck now.\n\nRiya',
    });
    expect(email?.subject).toBe('Hello there');
    expect(email?.body).not.toContain('made.up');
    expect(investorMessage.tidy({ subject: '', body: 'Hi' })).toBeNull();
  });
});

it('cleans file names and splits lists', () => {
  expect(cleanFileName('C:\\decks\\my "deck"\r\n.pdf')).toBe('my deck.pdf');
  expect(cleanFileName('')).toBe('deck.pdf');
  expect(raisePatchSchema.parse({ sector: 'AI, SaaS', extra: 1 })).toEqual({
    sector: ['AI', 'SaaS'],
  });
});
