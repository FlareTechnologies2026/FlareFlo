import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderError } from '@/lib/errors';
import { AuditLog } from '@/server/db/models/audit-log';
import { Deck } from '@/server/db/models/deck';
import { Lead } from '@/server/db/models/lead';
import { QueueItem } from '@/server/db/models/queue-item';
import { Workspace } from '@/server/db/models/workspace';
import type { ApolloPerson } from '@/server/integrations/apollo';
import { addDeck, listDecks, openDeck, reviewDeck } from '@/server/services/decks';
import { findInvestors } from '@/server/services/investors';
import { listLeads } from '@/server/services/leads';
import * as queue from '@/server/services/queue';
import { getRaiseForm, saveRaise } from '@/server/services/raise-profile';
import { failInvestors, rescore, scoreInvestors } from '@/server/services/scoring';
import { getLatestBatch, requestMessages, writeMessages } from '@/server/services/writing';
import { setupTestDb } from './db';
import { DECK_SLIDES, makePdf } from './fixtures/pdf';

const { searchPeople, generateJson, enqueue, files } = vi.hoisted(() => ({
  searchPeople: vi.fn(),
  generateJson: vi.fn(),
  enqueue: vi.fn(),
  files: new Map<string, Uint8Array>(),
}));
vi.mock('@/server/integrations/apollo', async (original) => ({
  ...(await original()),
  searchPeople,
}));
vi.mock('@/server/integrations/anthropic', () => ({ generateJson }));
vi.mock('@/server/jobs/agenda', () => ({ enqueue }));
vi.mock('@/server/integrations/storage', () => ({
  requireStorage: vi.fn(),
  putDeckFile: async (key: string, bytes: Uint8Array) => void files.set(key, bytes),
  getDeckFile: async (key: string) => new Blob([Buffer.from(files.get(key)!)]).stream(),
  deleteDeckFile: async (key: string) => void files.delete(key),
}));

setupTestDb();

const REVIEW = {
  score: 7,
  oneLine: 'Clear and early.',
  strengths: ['Growth'],
  fixes: ['Add a team slide'],
};

async function makeWorkspace() {
  const ownerId = new Types.ObjectId();
  const ws = await Workspace.create({
    name: 'W',
    ownerId,
    settings: { senderName: 'Riya Kapoor' },
  });
  return { workspaceId: String(ws._id), userId: String(ownerId), role: 'owner' as const };
}

const investor = (n: number, over: Partial<ApolloPerson> = {}): ApolloPerson => ({
  apolloId: `i${n}`,
  name: `Investor${n} T.`,
  title: 'Partner',
  company: `Fund ${n}`,
  domain: '',
  location: 'Singapore',
  linkedinUrl: '',
  email: '',
  emailStatus: '',
  ...over,
});
const idsIn = (prompt: string) => [...prompt.matchAll(/"id":"([a-f\d]{24})"/g)].map(([, id]) => id);

async function withInvestors(count: number, over: Partial<ApolloPerson> = {}) {
  const by = await makeWorkspace();
  await saveRaise(by.workspaceId, {
    company: 'Acme',
    what: 'Software for clinics',
    basedIn: 'Pune',
  });
  searchPeople.mockResolvedValueOnce(Array.from({ length: count }, (_, i) => investor(i, over)));
  await findInvestors(by.workspaceId);
  const leads = await Lead.find({ workspaceId: by.workspaceId }).sort({ _id: 1 }).lean();
  return { by, leadIds: leads.map((lead) => String(lead._id)) };
}

beforeEach(() => {
  for (const mock of [searchPeople, generateJson, enqueue]) mock.mockReset();
  files.clear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the raise answers', () => {
  it('start with the usual places, and save one answer without touching the others', async () => {
    const { workspaceId } = await makeWorkspace();
    expect((await getRaiseForm(workspaceId)).investorLocations).toBe(
      'United States, India, Singapore, United Arab Emirates',
    );
    await Promise.all([
      saveRaise(workspaceId, { what: 'Clinics' }),
      saveRaise(workspaceId, { sector: ['Health', 'AI'] }),
    ]);
    await saveRaise(workspaceId, { investorLocations: [] });
    expect(await getRaiseForm(workspaceId)).toMatchObject({
      what: 'Clinics',
      sector: 'Health, AI',
      investorLocations: '',
    });
  });
});

describe('decks', () => {
  const pdf = makePdf(DECK_SLIDES);

  it('keeps every version, privately, under the workspace', async () => {
    const [by, other] = [await makeWorkspace(), await makeWorkspace()];
    const first = await addDeck(by, pdf, 'deck.pdf');
    await addDeck(by, pdf, 'deck 2.pdf');
    expect((await listDecks(by.workspaceId)).map((d) => [d.version, d.fileName, d.pages])).toEqual([
      [2, 'deck 2.pdf', 3],
      [1, 'deck.pdf', 3],
    ]);
    for (const key of files.keys()) {
      expect(key).toMatch(new RegExp(`^workspaces/${by.workspaceId}/decks/[a-f\\d-]{36}\\.pdf$`));
    }
    expect(await AuditLog.countDocuments({ action: 'deck.uploaded' })).toBe(2);

    const { body, size } = await openDeck(by.workspaceId, first.id);
    expect((await new Response(body).arrayBuffer()).byteLength).toBe(size);
    expect(await listDecks(other.workspaceId)).toEqual([]);
    await expect(openDeck(other.workspaceId, first.id)).rejects.toMatchObject({ status: 404 });
    await expect(reviewDeck(other, first.id)).rejects.toMatchObject({ status: 404 });
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('gives two uploads at the same moment their own version', async () => {
    const by = await makeWorkspace();
    await Promise.all([addDeck(by, pdf, 'a.pdf'), addDeck(by, pdf, 'b.pdf')]);
    expect((await listDecks(by.workspaceId)).map((d) => d.version)).toEqual([2, 1]);
  });

  it('refuses other files, large files and image slides, and stores nothing', async () => {
    const by = await makeWorkspace();
    const refuse = (bytes: Uint8Array, code: string) =>
      expect(addDeck(by, bytes, 'x.pdf')).rejects.toMatchObject({ code });
    await refuse(new Uint8Array(Buffer.from('<html>')), 'not_pdf');
    await refuse(new Uint8Array(20 * 1024 * 1024 + 1), 'too_big');
    await refuse(makePdf(['', '']), 'image_pdf');
    expect(files.size).toBe(0);
    expect(await Deck.countDocuments()).toBe(0);
  });

  it('removes the file again when saving fails', async () => {
    const by = await makeWorkspace();
    vi.spyOn(Deck, 'create').mockRejectedValueOnce(new Error('db'));
    await expect(addDeck(by, pdf, 'a.pdf')).rejects.toThrow('db');
    expect(files.size).toBe(0);
  });

  it('saves the feedback with its version, and can be checked again after a failure', async () => {
    const by = await makeWorkspace();
    const { id } = await addDeck(by, pdf, 'a.pdf');
    generateJson.mockRejectedValueOnce(new ProviderError('Claude is down.'));
    await expect(reviewDeck(by, id)).rejects.toThrow('Claude is down.');
    let answer: (value: unknown) => void = () => {};
    generateJson.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const first = reviewDeck(by, id);
    await vi.waitFor(() => expect(generateJson).toHaveBeenCalledTimes(2));
    await expect(reviewDeck(by, id)).rejects.toMatchObject({ code: 'busy' });
    answer(REVIEW);
    expect((await first).feedback).toEqual(REVIEW);
    await addDeck(by, pdf, 'b.pdf');
    expect((await listDecks(by.workspaceId)).map((d) => d.feedback?.score)).toEqual([undefined, 7]);
    expect(generateJson.mock.calls[1][0].prompt).toContain(DECK_SLIDES[1]);
  });
});

describe('finding investors', () => {
  it('needs what the company does, and keeps investors apart from customers', async () => {
    const empty = await makeWorkspace();
    await expect(findInvestors(empty.workspaceId)).rejects.toMatchObject({ code: 'no_raise' });
    const { by } = await withInvestors(3);
    expect(searchPeople.mock.calls[0][1].places).not.toContain('Pune');
    const all = { fit: undefined, status: undefined, q: '', page: 1 };
    expect((await listLeads(by.workspaceId, all, 'investor')).total).toBe(3);
    expect((await listLeads(by.workspaceId, all)).total).toBe(0);
    expect(enqueue).toHaveBeenCalledWith('score-investors', expect.anything());
  });

  it('rates them with a reason, and reads an odd rating as maybe', async () => {
    const { by, leadIds } = await withInvestors(3);
    generateJson.mockImplementation(async ({ prompt }: { prompt: string }) => ({
      investors: idsIn(prompt)
        .slice(0, 2)
        .map((id, i) => ({ id, fit: ['strong', 'huge'][i], why: 'Backs health.' })),
    }));
    await scoreInvestors({ workspaceId: by.workspaceId, leadIds });
    const all = { fit: undefined, status: undefined, q: '', page: 1 };
    const { rows, scoring } = await listLeads(by.workspaceId, all, 'investor');
    const row = (id: string) => rows.find((r) => r.id === id)!;
    expect(row(leadIds[0])).toMatchObject({ score: 'strong', why: 'Backs health.' });
    expect(row(leadIds[1]).score).toBe('maybe');
    expect(row(leadIds[2]).scoreFailed).toBe(true);
    expect(scoring).toBe(false);
    expect(await rescore(by.workspaceId, leadIds, 'investor')).toBeTruthy();
    await failInvestors({ workspaceId: by.workspaceId, leadIds });
    expect((await listLeads(by.workspaceId, all, 'investor')).scoring).toBe(false);
  });
});

describe('investor emails', () => {
  it('reach the Investors tab only, and need an email address to approve', async () => {
    const { by, leadIds } = await withInvestors(10);
    generateJson.mockImplementation(async ({ prompt }: { prompt: string }) => ({
      messages: idsIn(prompt).map((id) => ({ id, subject: 'Clinics', body: 'Hi,\n\nRiya' })),
    }));
    // Unlike customers, this needs no booking link.
    const { batchId, total } = await requestMessages(by, leadIds, 'investor');
    expect(total).toBe(10);
    await writeMessages({ workspaceId: by.workspaceId, batchId });
    expect(generateJson).toHaveBeenCalledTimes(2); // 8, then 2
    expect(await getLatestBatch(by, 'investor')).toMatchObject({ status: 'done', written: 10 });
    expect(await getLatestBatch(by)).toBeNull();

    const view = (kind: 'investor' | 'customer') =>
      queue.getQueue(by.workspaceId, { kind, page: 1, showDone: false });
    expect((await view('customer')).cards).toHaveLength(0);
    const { cards } = await view('investor');
    expect(cards).toHaveLength(10);
    await expect(queue.approve(by, cards[0].id, 'draft')).rejects.toMatchObject({
      code: 'no_email',
    });
    await queue.updateDraft(by, cards[0].id, { to: 'mei@fund.example' });
    await queue.approve(by, cards[0].id, 'draft');
    expect((await QueueItem.findById(cards[0].id).lean())?.status).toBe(
      'approved_pending_delivery',
    );
  });

  it("can't be written for customers or another workspace's investors", async () => {
    const { by, leadIds } = await withInvestors(1);
    const nothing = { code: 'nothing_to_write' };
    const other = await makeWorkspace();
    await saveRaise(other.workspaceId, { company: 'Sol', what: 'Tea' });
    await expect(requestMessages(other, leadIds, 'investor')).rejects.toMatchObject(nothing);
    await Lead.updateMany({}, { kind: 'customer' });
    await expect(requestMessages(by, leadIds, 'investor')).rejects.toMatchObject(nothing);
  });
});
