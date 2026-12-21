import { Types } from 'mongoose';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderError } from '@/lib/errors';
import { leadFilterSchema, newLeadSchema } from '@/lib/leads';
import { DoNotContact } from '@/server/db/models/do-not-contact';
import { Icp } from '@/server/db/models/icp';
import { Lead } from '@/server/db/models/lead';
import { Workspace } from '@/server/db/models/workspace';
import type { ApolloPerson } from '@/server/integrations/apollo';
import { getAgenda } from '@/server/jobs/agenda';
import { registerJobs } from '@/server/jobs';
import { isBlocked } from '@/server/services/do-not-contact';
import { addLead, findBuyers, hotAndWarmIds, listLeads } from '@/server/services/leads';
import { failScoring, rescore, scoreLeads } from '@/server/services/scoring';
import { setupTestDb } from './db';

const { searchPeople, generateJson } = vi.hoisted(() => ({
  searchPeople: vi.fn(),
  generateJson: vi.fn(),
}));
vi.mock('@/server/integrations/apollo', async (original) => ({
  ...(await original()),
  searchPeople,
}));
vi.mock('@/server/integrations/anthropic', () => ({ generateJson }));

setupTestDb();
afterAll(async () => (await getAgenda()).stop());

const person = (n: number, over: Partial<ApolloPerson> = {}): ApolloPerson => ({
  apolloId: `a${n}`,
  name: `Person${n} T.`,
  title: 'CEO',
  company: `Company ${n}`,
  domain: '',
  location: '',
  linkedinUrl: '',
  email: '',
  emailStatus: '',
  ...over,
});
const people = (from: number, count = 25) =>
  Array.from({ length: count }, (_, i) => person(from + i));
const filter = (input = {}) => leadFilterSchema.parse(input);

/** Scores every lead in the prompt the same way. */
const scoreAll = (score: string) =>
  generateJson.mockImplementation(async ({ prompt }: { prompt: string }) => ({
    scores: [...prompt.matchAll(/"id":"([a-f\d]{24})"/g)].map(([, id]) => ({
      id,
      score,
      why: 'Fits.',
    })),
  }));

async function makeWorkspace(icp = {}) {
  const ws = await Workspace.create({ name: 'W', ownerId: new Types.ObjectId() });
  await Icp.create({
    workspaceId: ws._id,
    sell: 'Tea',
    titles: ['CEO'],
    exclude: ['Globex'],
    ...icp,
  });
  return String(ws._id);
}

beforeEach(() => {
  searchPeople.mockReset();
  generateJson.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('findBuyers', () => {
  it('adds new people, then continues on the next page, and starts over for new answers', async () => {
    const id = await makeWorkspace();
    searchPeople.mockImplementation(async (_w, _f, page) => people(page * 100));
    expect(await findBuyers(id)).toEqual({ added: 25 });
    expect(await findBuyers(id)).toEqual({ added: 25 });
    expect(searchPeople.mock.calls.map((c) => c[2])).toEqual([1, 2]);
    await Icp.updateOne({ workspaceId: id }, { titles: ['Founder'] });
    await findBuyers(id);
    // Page 1 again. Those people are known by now, so it moves on until it finds someone new.
    expect(searchPeople.mock.calls.slice(2).map((c) => c[2])).toEqual([1, 2, 3]);
    expect(await Lead.countDocuments({ workspaceId: id })).toBe(75);
  });

  it('drops excluded companies, blocked domains and people we already have', async () => {
    const id = await makeWorkspace();
    await DoNotContact.create({ workspaceId: id, domain: 'blocked.example' });
    await Lead.create({
      workspaceId: id,
      kind: 'customer',
      source: 'manual',
      name: 'Tim Hunt',
      company: 'Acme',
    });
    searchPeople.mockResolvedValueOnce([
      person(1),
      person(1),
      person(2, { company: 'GLOBEX India' }),
      person(3, { name: 'Tim H.', company: 'acme' }),
      person(4, { domain: 'mail.blocked.example' }),
    ]);
    expect(await findBuyers(id)).toEqual({ added: 1 });
    expect(await Lead.countDocuments({ workspaceId: id })).toBe(2);
  });

  it('keeps one copy when two searches run at once', async () => {
    const id = await makeWorkspace();
    searchPeople.mockImplementation(async (_w, _f, page) => (page === 1 ? people(1) : []));
    await Promise.all([findBuyers(id), findBuyers(id)]);
    expect(await Lead.countDocuments({ workspaceId: id })).toBe(25);
  });

  it('needs job titles, and stops when the list is full', async () => {
    await expect(findBuyers(await makeWorkspace({ titles: [] }))).rejects.toMatchObject({
      code: 'no_titles',
    });
    const id = await makeWorkspace();
    await Lead.insertMany(
      people(1, 2000).map((p) => ({ ...p, workspaceId: id, kind: 'customer', source: 'apollo' })),
    );
    await expect(findBuyers(id)).rejects.toMatchObject({ code: 'lead_limit' });
  });
});

describe('scoring', () => {
  async function withLeads(count: number) {
    const id = await makeWorkspace();
    searchPeople.mockResolvedValueOnce(people(1, count));
    await findBuyers(id);
    const leads = await Lead.find({ workspaceId: id }).sort({ _id: 1 }).lean();
    return { workspaceId: id, leadIds: leads.map((l) => String(l._id)) };
  }

  it('ignores unknown ids, reads odd scores as warm, and flags leads Claude left out', async () => {
    const data = await withLeads(3);
    const [a, b, c] = data.leadIds;
    generateJson.mockResolvedValueOnce({
      scores: [
        { id: a, score: 'HOT', why: 'Great.' },
        { id: b, score: 'lukewarm', why: 'Hm.' },
        { id: String(new Types.ObjectId()), score: 'hot', why: 'Not ours.' },
      ],
    });
    await scoreLeads(data);
    expect(await Lead.findById(a).lean()).toMatchObject({ score: 'hot', why: 'Great.' });
    expect(await Lead.findById(b).lean()).toMatchObject({ score: 'warm' });
    expect(await Lead.findById(c).lean()).toMatchObject({ score: null, scoreFailed: true });
    expect((await listLeads(data.workspaceId, filter())).scoring).toBe(false);
  });

  it('carries on after a crash without scoring anyone twice', async () => {
    const data = await withLeads(40);
    scoreAll('hot');
    const answer = generateJson.getMockImplementation()!;
    generateJson.mockImplementationOnce(answer).mockRejectedValueOnce(new ProviderError('down'));
    await expect(scoreLeads(data)).rejects.toThrow('down');
    expect(await Lead.countDocuments({ score: 'hot' })).toBe(25);
    await scoreLeads(data);
    expect(await Lead.countDocuments({ score: 'hot' })).toBe(40);
    expect(generateJson.mock.lastCall![0].prompt.match(/"id":/g)).toHaveLength(15 + 1);
  });

  it('can be tried again after giving up', async () => {
    const data = await withLeads(2);
    await failScoring(data);
    expect(await Lead.countDocuments({ scoreFailed: true })).toBe(2);
    expect(await rescore(data.workspaceId, [])).toBe(2);
    expect(await Lead.countDocuments({ scoreFailed: true })).toBe(0);
  });

  it('runs through the real job queue', async () => {
    const agenda = await getAgenda();
    registerJobs(agenda);
    await agenda.start();
    scoreAll('cold');
    await withLeads(2);
    await vi.waitFor(async () => expect(await Lead.countDocuments({ score: 'cold' })).toBe(2), {
      timeout: 15_000,
      interval: 200,
    });
    await agenda.stop(false);
  }, 20_000);
});

describe('the list', () => {
  async function seed(id: string) {
    const base = { workspaceId: id, kind: 'customer', source: 'manual' } as const;
    await Lead.create([
      { ...base, name: 'Unscored', company: 'A' },
      { ...base, name: 'Cold', company: 'B', score: 'cold', scoreRank: 2 },
      { ...base, name: 'Hot', company: 'C (UK)', score: 'hot', scoreRank: 0 },
      { ...base, name: 'Warm', company: 'D', score: 'warm', scoreRank: 1, status: 'queued' },
    ]);
  }
  const names = async (id: string, input = {}) =>
    (await listLeads(id, filter(input))).rows.map((r) => r.name);

  it('sorts best first, filters and searches', async () => {
    const id = await makeWorkspace();
    await seed(id);
    expect(await names(id)).toEqual(['Hot', 'Warm', 'Cold', 'Unscored']);
    expect(await names(id, { fit: 'cold' })).toEqual(['Cold']);
    expect(await names(id, { status: 'queued' })).toEqual(['Warm']);
    expect(await names(id, { q: 'c (uk' })).toEqual(['Hot']);
    expect(await names(id, { fit: 'nonsense', page: '99' })).toHaveLength(4);
    expect(await hotAndWarmIds(id, filter())).toHaveLength(1); // Warm already has a message
  });

  it("never shows or changes another workspace's leads", async () => {
    const [a, b] = [await makeWorkspace(), await makeWorkspace()];
    await seed(b);
    const theirs = (await Lead.find({ workspaceId: b }).lean()).map((l) => String(l._id));
    expect(await names(a)).toEqual([]);
    expect(await hotAndWarmIds(a, filter())).toEqual([]);
    expect(await rescore(a, theirs)).toBe(0);
    await scoreLeads({ workspaceId: a, leadIds: theirs });
    expect(generateJson).not.toHaveBeenCalled();
    expect(await Lead.countDocuments({ scoreRequestedAt: { $ne: null } })).toBe(0);
  });
});

describe('adding by hand', () => {
  const input = {
    name: 'Ana Díaz',
    title: '',
    company: 'Sol',
    linkedinUrl: 'linkedin.com/in/ana',
    email: ' Ana@Sol.example ',
  };

  it('cleans the input, queues a score and refuses duplicates', async () => {
    const id = await makeWorkspace();
    await addLead(id, newLeadSchema.parse(input));
    expect(await Lead.findOne({ workspaceId: id }).lean()).toMatchObject({
      linkedinUrl: 'https://linkedin.com/in/ana',
      email: 'ana@sol.example',
      source: 'manual',
      scoreRequestedAt: expect.any(Date),
    });
    await expect(
      addLead(id, newLeadSchema.parse({ ...input, name: 'ana díaz' })),
    ).rejects.toMatchObject({ code: 'duplicate' });
  });

  it.each(['javascript:alert(1)', 'https://linkedin.com.evil.example/in/a', 'https://example.com'])(
    'refuses %s as a LinkedIn link',
    (linkedinUrl) => expect(newLeadSchema.safeParse({ ...input, linkedinUrl }).success).toBe(false),
  );
});

it('matches do-not-contact entries by address and domain', () => {
  const list = ['a@x.com', 'y.com'];
  expect(isBlocked(list, { email: 'A@x.com' })).toBe(true);
  expect(isBlocked(list, { email: 'b@x.com' })).toBe(false);
  expect(isBlocked(list, { email: 'c@mail.y.com' })).toBe(true);
  expect(isBlocked(list, { email: 'c@noty.com' })).toBe(false);
});
