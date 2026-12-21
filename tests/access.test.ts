import { globSync, readFileSync } from 'node:fs';
import mongoose, { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encrypt } from '@/lib/crypto';
import { Deck } from '@/server/db/models/deck';
import { DoNotContact } from '@/server/db/models/do-not-contact';
import { FailedJob } from '@/server/db/models/failed-job';
import { FounderProfile } from '@/server/db/models/founder-profile';
import { Integration } from '@/server/db/models/integration';
import { IntroRequest } from '@/server/db/models/intro-request';
import { Invite } from '@/server/db/models/invite';
import { Lead } from '@/server/db/models/lead';
import { Membership } from '@/server/db/models/membership';
import { QueueItem } from '@/server/db/models/queue-item';
import { Reply } from '@/server/db/models/reply';
import { SeatClaim } from '@/server/db/models/seat-claim';
import { resolveWorkspace, type SessionUser } from '@/server/services/workspaces';
import { makeUser, setupTestDb } from './db';

/** Calls every server action, route and page as someone who may not touch what they ask for. */

const session = vi.hoisted(() => ({ user: null as { id: string; email: string } | null }));
vi.mock('@/server/auth', () => ({
  auth: async () => (session.user ? { user: session.user } : null),
  signIn: vi.fn(),
  signOut: vi.fn(),
  handlers: { GET: vi.fn(), POST: vi.fn() },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: vi.fn(), delete: vi.fn() }),
}));
vi.mock('next/font/google', () => ({ Archivo: () => ({}) }));
vi.mock('@/server/jobs/agenda', () => ({
  enqueue: vi.fn(),
  getAgenda: async () => ({ cancel: vi.fn() }),
}));
vi.mock('@/server/integrations/apollo');
vi.mock('@/server/integrations/anthropic');
vi.mock('@/server/integrations/gmail');
vi.mock('@/server/integrations/google-oauth');
vi.mock('@/server/integrations/ses');
vi.mock('@/server/integrations/storage');
vi.mock('@/server/integrations/zoho');

setupTestDb();

/** Something in every record of the victim, so a leak shows. */
const SECRET = 'victim-secret';

/**
 * `denied`: names something in the other workspace, so the answer must be 403 or 404.
 * `own`: takes no id, or a list of ids. Whatever it answers, the other workspace must not change
 * and nothing of it may come back.
 */
type Case = { denied: (v: Victim) => unknown[] } | { own: (v: Victim) => unknown[] };
const none = { own: () => [] };

const draft = { linkedinNote: '', subject: 'x', body: 'x', to: 'x@evil.example' };

const CASES: Record<string, Record<string, Case>> = {
  'src/app/(app)/actions.ts': { showExample: none, clearExample: none },
  'src/app/(app)/admin/actions.ts': {
    freeSeat: { denied: (v) => [v.seat] },
    retryJob: { denied: (v) => [v.failedJob] },
  },
  'src/app/(app)/approvals/actions.ts': {
    saveDraft: { denied: (v) => [v.waiting, draft] },
    findEmail: { denied: (v) => [v.waiting] },
    approveMessage: { denied: (v) => [v.waiting, 'draft'] },
    skipMessage: { denied: (v) => [v.waiting] },
    approveSelected: { own: (v) => ['customer', [v.waiting], 'draft'] },
    approveTheRest: { own: () => ['customer', 1, 'draft'] },
    changeReviewMode: { own: () => ['customer', 'review'] },
    getDeliveryResult: { denied: (v) => [v.failed] },
    retryMessage: { denied: (v) => [v.failed, 'draft', true] },
    deliverHeld: { own: () => [1, 'draft'] },
    pauseSending: { own: () => [true] },
  },
  'src/app/(app)/ideal-customer/actions.ts': {
    saveAnswers: { own: () => [{ sell: 'x' }] },
    suggestAnswers: { own: () => ['x'] },
  },
  'src/app/(app)/investors/actions.ts': {
    saveRaiseAnswers: { own: () => [{ company: 'x' }] },
    checkDeck: { denied: (v) => [v.deck] },
    findInvestors: none,
    rateInvestors: { own: (v) => [[v.investor]] },
    writeInvestorEmails: { own: (v) => [[v.investor]] },
  },
  'src/app/(app)/leads/actions.ts': {
    findBuyers: none,
    addLead: { own: () => [{ name: 'New Person', company: 'X' }] },
    rescoreLeads: { own: (v) => [[v.lead]] },
    getHotAndWarm: { own: () => [{}] },
    writeMessages: { own: (v) => [[v.lead]] },
  },
  'src/app/(app)/network/actions.ts': {
    // The club is shared by all workspaces, so what counts here is the person.
    saveCard: { own: () => [{}] },
    suggestCategories: { own: () => [{ category: 'x', city: 'x', company: '', offer: '' }] },
    showMyCard: { own: () => [false] },
    leaveClub: none,
    askForIntro: { own: () => ['f'.repeat(24), 'Hello'] },
    answerIntro: { denied: (v) => [v.intro, true] },
  },
  'src/app/(app)/replies/actions.ts': {
    checkNow: none,
    setTag: { denied: (v) => [v.reply, 'interested'] },
    saveReplyToZoho: { denied: (v) => [v.reply] },
  },
  'src/app/(app)/settings/actions.ts': {
    saveSettings: { own: () => [{ name: 'x' }] },
    inviteMember: { own: () => [{ email: 'new@example.com', role: 'member' }] },
    cancelInvite: { denied: (v) => [v.invite] },
    setMemberRole: { denied: (v) => [v.member.id, 'admin'] },
    removeTeamMember: { denied: (v) => [v.member.id] },
    connectApolloKey: { own: () => ['key'] },
    disconnectApolloKey: none,
    disconnectMyGmail: none,
    stopReplyTracking: none,
    disconnectZohoCrm: none,
    setZohoAutoSave: { own: () => [true] },
    setMailbox: { denied: (v) => [v.owner.id] },
    blockContacts: { own: () => ['someone@example.com'] },
    unblockContact: { denied: (v) => [v.blocked] },
    searchBlocked: { own: () => [''] },
    deleteThisWorkspace: { own: () => ['wrong name'] },
  },
  'src/app/(marketing)/invite/[token]/actions.ts': {
    joinTeam: { own: () => ['a-made-up-token'] },
  },
  'src/server/auth/connect-actions.ts': {
    startGmail: { own: () => ['/settings', 'in'] },
    startTracking: { own: () => ['/settings', 'in'] },
    startZoho: { own: () => ['/settings', 'in'] },
  },
};

/** Open on purpose: they start or end a session, and take no ids. */
const PUBLIC = ['src/server/auth/actions.ts'];

const ROUTES: Record<string, (v: Victim) => [Request, unknown?]> = {
  'src/app/api/decks/route.ts#POST': () => [
    new Request('http://x/api/decks', { method: 'POST', body: 'x' }),
  ],
  'src/app/api/decks/[id]/route.ts#GET': (v) => [
    new Request('http://x'),
    { params: Promise.resolve({ id: v.deck }) },
  ],
  'src/app/api/export/route.ts#GET': () => [new Request('http://x')],
  'src/app/api/integrations/gmail/callback/route.ts#GET': () => [
    new Request('http://x/?state=a&code=b'),
  ],
  'src/app/api/integrations/zoho/callback/route.ts#GET': () => [
    new Request('http://x/?state=a&code=b'),
  ],
};
const PUBLIC_ROUTES = ['src/app/api/auth/[...nextauth]/route.ts', 'src/app/api/health/route.ts'];

const files = (pattern: string) =>
  globSync(pattern, { cwd: process.cwd() }).map((file) => file.replaceAll('\\', '/'));
const load = (file: string) => import(/* @vite-ignore */ `../${file}`) as Promise<Module>;
type Module = Record<string, (...args: unknown[]) => Promise<unknown>>;

const signIn = (user: SessionUser | null) => (session.user = user);

/** Makes a workspace with one of everything. */
async function makeVictim() {
  const owner = await makeUser('Vera');
  const member = await makeUser('Vik');
  const { workspace } = await resolveWorkspace(owner);
  const workspaceId = workspace.id;
  await Membership.create({ workspaceId, userId: member.id, role: 'member' });
  const person = {
    workspaceId,
    source: 'manual',
    name: SECRET,
    why: SECRET,
    score: 'hot',
  } as const;
  const lead = await Lead.create({ ...person, kind: 'customer' });
  const second = await Lead.create({ ...person, kind: 'customer', status: 'queued' });
  const investor = await Lead.create({ ...person, kind: 'investor', score: 'strong' });
  const message = {
    workspaceId,
    batchId: new Types.ObjectId(),
    kind: 'customer',
    body: SECRET,
    to: 'buyer@example.com',
  } as const;
  const waiting = await QueueItem.create({ ...message, leadId: lead._id });
  const failed = await QueueItem.create({ ...message, leadId: second._id, status: 'failed' });
  const deck = await Deck.create({
    workspaceId,
    uploadedBy: owner.id,
    version: 1,
    fileName: `${SECRET}.pdf`,
    size: 1,
    s3Key: SECRET,
    pages: 1,
    text: SECRET,
  });
  const reply = await Reply.create({
    workspaceId,
    leadId: lead._id,
    gmailThreadId: 't',
    gmailMessageId: 'm',
    fromEmail: 'buyer@example.com',
    snippet: SECRET,
    receivedAt: new Date(),
  });
  const invite = await Invite.create({
    workspaceId,
    email: 'friend@example.com',
    role: 'member',
    tokenHash: SECRET,
    invitedBy: owner.id,
    expiresAt: new Date(Date.now() + 1e7),
  });
  const blocked = await DoNotContact.create({ workspaceId, email: `${SECRET}@example.com` });
  for (const provider of ['apollo', 'gmail', 'zoho'] as const) {
    await Integration.create({
      workspaceId,
      provider,
      userId: owner.id,
      status: 'connected',
      encryptedSecret: encrypt(SECRET),
      meta: { address: 'vera@example.com', centre: 'in' },
    });
  }
  const seat = await SeatClaim.create({
    seatKey: 'k',
    userId: owner.id,
    category: 'c',
    city: 'c',
    claimedAt: new Date(),
  });
  await FounderProfile.create({ userId: owner.id, name: 'Vera' });
  const intro = await IntroRequest.create({
    fromUserId: member.id,
    toUserId: owner.id,
    note: SECRET,
  });
  const failedJob = await FailedJob.create({
    workspaceId,
    name: 'check-replies',
    data: { workspaceId },
    code: 'x',
  });
  const id = (doc: { _id: unknown }) => String(doc._id);
  return {
    owner,
    member,
    workspaceId,
    lead: id(lead),
    investor: id(investor),
    waiting: id(waiting),
    failed: id(failed),
    deck: id(deck),
    reply: id(reply),
    invite: id(invite),
    blocked: id(blocked),
    seat: id(seat),
    intro: id(intro),
    failedJob: id(failedJob),
  };
}
type Victim = Awaited<ReturnType<typeof makeVictim>>;

/** Everything the victim has, to compare before and after. */
async function snapshot({ workspaceId, owner, member }: Victim) {
  const id = new Types.ObjectId(workspaceId);
  const people = { $in: [new Types.ObjectId(owner.id), new Types.ObjectId(member.id)] };
  const collections = await mongoose.connection.db!.collections();
  const all = await Promise.all(
    collections.map(async (c) => [
      c.collectionName,
      await c
        .find({
          $or: [{ workspaceId: id }, { _id: id }, { userId: people }, { toUserId: people }],
        })
        .sort({ _id: 1 })
        .toArray(),
    ]),
  );
  return JSON.stringify(all.filter(([, docs]) => docs!.length).sort());
}

/** The status of an answer, also when Next.js throws to redirect or to show "not found". */
async function call(work: () => Promise<unknown>) {
  try {
    const answer = await work();
    if (answer instanceof Response) return { status: answer.status, text: await answer.text() };
    const { ok, status } = answer as { ok: boolean; status?: number };
    return { status: ok ? 200 : status!, text: JSON.stringify(answer) };
  } catch (error) {
    const digest = String((error as { digest?: string }).digest ?? '');
    if (digest.startsWith('NEXT_REDIRECT')) return { status: 307, text: digest };
    if (digest.startsWith('NEXT_HTTP_ERROR_FALLBACK;404')) return { status: 404, text: '' };
    throw error;
  }
}

let victim: Victim;
beforeEach(async () => {
  victim = await makeVictim();
  signIn(null);
});

const ALL = Object.entries(CASES).flatMap(([file, actions]) =>
  Object.entries(actions).map(([name, test]) => ({ file, name, test })),
);

it('covers every server action, route and page', async () => {
  const withActions = files('src/**/*.{ts,tsx}').filter((file) =>
    readFileSync(file, 'utf8').includes("'use server'"),
  );
  expect(withActions.sort()).toEqual([...Object.keys(CASES), ...PUBLIC].sort());
  for (const [file, cases] of Object.entries(CASES)) {
    expect(Object.keys(cases).sort(), file).toEqual(Object.keys(await load(file)).sort());
  }
  const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
  const routes: string[] = [];
  for (const file of files('src/app/**/route.ts')) {
    if (PUBLIC_ROUTES.includes(file)) continue;
    const found = Object.keys(await load(file)).filter((name) => methods.includes(name));
    routes.push(...found.map((name) => `${file}#${name}`));
  }
  expect(routes.sort()).toEqual(Object.keys(ROUTES).sort());
});

describe('the owner of another workspace', () => {
  beforeEach(async () => {
    const stranger = await makeUser('Mallory');
    await resolveWorkspace(stranger);
    signIn(stranger);
  });

  it.each(ALL)('$name', async ({ file, name, test }) => {
    const before = await snapshot(victim);
    const action = (await load(file))[name];
    const denied = 'denied' in test;
    const args = denied ? test.denied(victim) : test.own(victim);
    const { status, text } = await call(() => action(...args));
    if (denied) expect([403, 404], text).toContain(status);
    expect(text).not.toContain(SECRET);
    expect(await snapshot(victim)).toBe(before);
  });

  it.each(Object.keys(ROUTES))('%s', async (key) => {
    const [file, method] = key.split('#');
    const before = await snapshot(victim);
    const { status, text } = await call(async () =>
      (await load(file))[method](...ROUTES[key](victim)),
    );
    if (key.includes('[id]')) expect(status).toBe(404);
    expect(text).not.toContain(SECRET);
    expect(await snapshot(victim)).toBe(before);
  });
});

describe('signed out', () => {
  it.each(ALL)('$name', async ({ file, name, test }) => {
    const before = await snapshot(victim);
    const args = 'denied' in test ? test.denied(victim) : test.own(victim);
    const { status, text } = await call(async () => (await load(file))[name](...args));
    expect({ status, text }).toMatchObject({ status: 307 });
    expect(text).toContain('/sign-in');
    expect(await snapshot(victim)).toBe(before);
  });

  it.each(Object.keys(ROUTES))('%s', async (key) => {
    const [file, method] = key.split('#');
    const { status, text } = await call(async () =>
      (await load(file))[method](...ROUTES[key](victim)),
    );
    expect(status).toBe(307);
    expect(text).toContain('/sign-in');
  });

  it.each(files('src/app/(app)/**/page.tsx'))('%s', async (file) => {
    const page = (await load(file)).default;
    const { status, text } = await call(() => page({ searchParams: Promise.resolve({}) }));
    expect(status).toBe(307);
    expect(text).toContain('/sign-in');
  });
});

describe('a member of the same workspace', () => {
  const settings = 'src/app/(app)/settings/actions.ts';
  const approvals = 'src/app/(app)/approvals/actions.ts';
  const adminOnly: [string, string, ((v: Victim) => unknown[])?][] = [
    [settings, 'saveSettings', () => [{}]],
    [settings, 'inviteMember', () => [{}]],
    [settings, 'cancelInvite', (v) => [v.invite]],
    [settings, 'setMemberRole', (v) => [v.owner.id, 'member']],
    [settings, 'removeTeamMember', (v) => [v.owner.id]],
    [settings, 'connectApolloKey', () => ['key']],
    [settings, 'disconnectApolloKey'],
    [settings, 'disconnectZohoCrm'],
    [settings, 'setZohoAutoSave', () => [true]],
    [settings, 'setMailbox', (v) => [v.owner.id]],
    [settings, 'blockContacts', () => ['a@b.co']],
    [settings, 'unblockContact', (v) => [v.blocked]],
    [settings, 'searchBlocked', () => ['']],
    [settings, 'deleteThisWorkspace', () => ["Vera's workspace"]],
    [approvals, 'approveMessage', (v) => [v.waiting, 'draft']],
    [approvals, 'approveSelected', (v) => ['customer', [v.waiting], 'draft']],
    [approvals, 'approveTheRest', () => ['customer', 1, 'draft']],
    [approvals, 'changeReviewMode', () => ['customer', 'auto']],
    [approvals, 'retryMessage', (v) => [v.failed, 'draft', true]],
    [approvals, 'deliverHeld', () => [1, 'draft']],
    [approvals, 'pauseSending', () => [true]],
    ['src/app/(app)/admin/actions.ts', 'freeSeat', (v) => [v.seat]],
    ['src/app/(app)/admin/actions.ts', 'retryJob', (v) => [v.failedJob]],
  ];

  it.each(adminOnly)('%s %s is not allowed', async (file, name, args) => {
    signIn(victim.member);
    const before = await snapshot(victim);
    const { status } = await call(async () => (await load(file))[name](...(args?.(victim) ?? [])));
    expect([403, 404]).toContain(status);
    expect(await snapshot(victim)).toBe(before);
  });

  it('cannot export the data or see the admin page', async () => {
    signIn(victim.member);
    const route = await load('src/app/api/export/route.ts');
    expect((await call(() => route.GET())).status).toBe(403);
    const page = (await load('src/app/(app)/admin/page.tsx')).default;
    expect((await call(() => page({}))).status).toBe(404);
  });
});
