import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderError } from '@/lib/errors';
import {
  makeSeatKey,
  normalise,
  noteSchema,
  profileSchema,
  type ProfileInput,
} from '@/lib/network';
import { AuditLog } from '@/server/db/models/audit-log';
import { FounderProfile } from '@/server/db/models/founder-profile';
import { IntroRequest } from '@/server/db/models/intro-request';
import { RaiseProfile } from '@/server/db/models/raise-profile';
import { RateCount } from '@/server/db/models/rate-count';
import { SeatClaim } from '@/server/db/models/seat-claim';
import * as network from '@/server/services/network';
import { makeUser, setupTestDb } from './db';

const { generateJson, enqueue, sendNotice } = vi.hoisted(() => ({
  generateJson: vi.fn(),
  enqueue: vi.fn(),
  sendNotice: vi.fn(),
}));
vi.mock('@/server/integrations/anthropic', () => ({ generateJson }));
vi.mock('@/server/integrations/ses', () => ({ sendNotice }));
vi.mock('@/server/jobs/agenda', () => ({ enqueue }));

setupTestDb({ transactions: true });

const EVERYONE = { city: '', category: '', q: '', page: 1 };
const DAY_MS = 24 * 60 * 60_000;

const input = (name: string, over: Partial<ProfileInput> = {}): ProfileInput => ({
  name,
  company: `${name} Co`,
  city: 'Pune',
  category: `${name} services`,
  offer: 'Sales help',
  ask: 'Design help',
  bookingUrl: `https://cal.com/${name.toLowerCase()}`,
  linkedinUrl: '',
  ...over,
});

async function join(name: string, over: Partial<ProfileInput> = {}) {
  const user = await makeUser(name);
  await network.saveCard(user.id, input(name, over));
  const profile = await FounderProfile.findOne({ userId: user.id }).lean().orFail();
  return { ...user, profileId: String(profile._id) };
}

const requestId = async () => String((await IntroRequest.findOne().lean().orFail())._id);

beforeEach(() => {
  for (const mock of [generateJson, enqueue, sendNotice])
    mock.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('normalise', () => {
  it.each([
    ['B2B Marketing Agencies', 'b2b marketing agency'],
    ['  Café   Owners ', 'cafe owner'],
    ['E-commerce', 'Ecommerce'],
    ['Food & Drink', 'food and drinks'],
    ['Law firms / tax', 'law firm, tax'],
    ['Coaches', 'coach'],
    ['Movies', 'movie'],
  ])('%s is the same as %s', (a, b) => expect(normalise(a)).toBe(normalise(b)));

  it('keeps different words apart, also in other scripts', () => {
    expect(normalise('Business')).toBe('business');
    expect(normalise('Paris')).toBe('paris');
    expect(normalise('पुणे')).not.toBe(normalise('पुणा'));
    expect(makeSeatKey('Tax', 'Pune')).not.toBe(makeSeatKey('Tax', 'Mumbai'));
    expect(normalise('!!!')).toBe('');
  });

  it('refuses empty categories, other links and long notes', () => {
    const problem = (over: object) =>
      profileSchema.safeParse({ ...input('Riya'), ...over }).error?.issues[0].path[0];
    expect(problem({})).toBeUndefined();
    expect(problem({ category: '!!!' })).toBe('category');
    expect(problem({ bookingUrl: '' })).toBe('bookingUrl');
    expect(problem({ bookingUrl: 'javascript:alert(1)' })).toBe('bookingUrl');
    expect(problem({ linkedinUrl: 'https://linkedin.com.evil.example/in/x' })).toBe('linkedinUrl');
    expect(noteSchema.safeParse('x'.repeat(401)).success).toBe(false);
  });
});

describe('seats', () => {
  it('gives a seat to exactly one of many founders who claim it at the same moment', async () => {
    const users = await Promise.all(['A', 'B', 'C', 'D', 'E', 'F'].map(makeUser));
    const results = await Promise.allSettled(
      users.map((user, i) =>
        network.saveCard(
          user.id,
          input(user.name, { category: i % 2 ? 'B2B Marketing Agencies' : 'b2b marketing agency' }),
        ),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const result of results) {
      if (result.status === 'fulfilled') continue;
      expect(result.reason).toMatchObject({ code: 'seat_taken', status: 409 });
      expect(result.reason.message).toMatch(
        /seat in Pune is taken\. Pick a more specific category\.$/,
      );
    }
    // The others have no half-made card either.
    expect(await SeatClaim.countDocuments()).toBe(1);
    expect(await FounderProfile.countDocuments()).toBe(1);
  });

  it('saves a double click once', async () => {
    const user = await makeUser('Riya');
    await Promise.all([1, 2, 3].map(() => network.saveCard(user.id, input('Riya'))));
    expect(await SeatClaim.countDocuments()).toBe(1);
    expect(await FounderProfile.countDocuments()).toBe(1);
  });

  it('frees the old seat when moving, and changes nothing when the new one is taken', async () => {
    const [riya, omar] = [
      await join('Riya', { category: 'Tax' }),
      await join('Omar', { category: 'Law' }),
    ];
    const taken = { category: 'laws', company: 'Changed' };
    await expect(network.saveCard(riya.id, input('Riya', taken))).rejects.toMatchObject({
      code: 'seat_taken',
    });
    expect(await network.getMyCard(riya.id)).toMatchObject({ category: 'Tax', company: 'Riya Co' });
    await network.saveCard(riya.id, input('Riya', { category: 'Audits' }));
    await network.saveCard(omar.id, input('Omar', { category: 'Tax' }));
    expect((await SeatClaim.find().lean()).map((s) => s.seatKey).sort()).toEqual([
      'audit|pune',
      'tax|pune',
    ]);
  });

  it('is free again after leaving, and the requests are gone', async () => {
    const [riya, omar] = [await join('Riya', { category: 'Tax' }), await join('Omar')];
    await network.askForIntro(riya.id, omar.profileId, 'Hi');
    await network.leaveClub(riya.id);
    expect(await network.getMyCard(riya.id)).toBeNull();
    expect(await IntroRequest.countDocuments()).toBe(0);
    await join('Mei', { category: 'tax' });
  });

  it('can be freed by an admin, which is logged, and claimed again', async () => {
    const [riya, omar] = [await join('Riya'), await join('Omar')];
    const seat = (await network.listSeats()).find((s) => s.name === 'Riya')!;
    const admin = { workspaceId: String(new Types.ObjectId()), userId: omar.id };
    await network.freeSeat(admin, seat.id);
    await expect(network.freeSeat(admin, seat.id)).rejects.toMatchObject({ status: 404 });
    expect(await AuditLog.countDocuments({ action: 'seat.freed', userId: omar.id })).toBe(1);
    expect(await network.getMyCard(riya.id)).toMatchObject({ hasSeat: false });
    expect((await network.listFounders(omar.id, EVERYONE)).total).toBe(0);
    await expect(network.listFounders(riya.id, EVERYONE)).rejects.toMatchObject({
      code: 'no_seat',
    });
    await network.saveCard(riya.id, input('Riya'));
    expect((await network.listFounders(omar.id, EVERYONE)).total).toBe(1);
  });

  it('suggests only free, different categories', async () => {
    await join('Riya', { category: 'Tax for clinics' });
    const workspaceId = String(new Types.ObjectId());
    await RaiseProfile.create({ workspaceId, what: 'We do tax for doctors' });
    generateJson.mockResolvedValue({
      categories: ['TAX', 'Tax for clinic', 'Tax for doctors', 'tax for doctor', 'GST filing'],
    });
    const ideas = { category: 'Tax', city: 'Pune', company: 'Acme', offer: '' };
    expect(await network.suggestSeats({ workspaceId }, ideas)).toEqual([
      'Tax for doctors',
      'GST filing',
    ]);
    expect(generateJson.mock.calls[0][0].prompt).toContain('We do tax for doctors');
  });
});

describe('the list', () => {
  it('is for members only, and never holds an email or a link', async () => {
    const [riya] = [await join('Riya'), await join('Omar', { city: 'Mumbai' }), await join('Mei')];
    const outsider = await makeUser('Sam');
    await expect(network.listFounders(outsider.id, EVERYONE)).rejects.toMatchObject({
      status: 403,
    });
    const all = await network.listFounders(riya.id, EVERYONE);
    expect(all.founders.map((f) => f.name).sort()).toEqual(['Mei', 'Omar']);
    expect(all.cities.map((c) => c.label)).toEqual(['Mumbai', 'Pune']);
    expect(JSON.stringify(all)).not.toMatch(/@example\.com|cal\.com/);

    const names = async (filter: object) =>
      (await network.listFounders(riya.id, { ...EVERYONE, ...filter })).founders.map((f) => f.name);
    expect(await names({ city: 'mumbai' })).toEqual(['Omar']);
    expect(await names({ q: 'mei co' })).toEqual(['Mei']);
    expect(await names({ q: '.*' })).toEqual([]);
  });

  it('leaves out hidden cards, which keep their seat', async () => {
    const [riya, omar] = [await join('Riya'), await join('Omar', { category: 'Tax' })];
    await network.setVisible(omar.id, false);
    expect((await network.listFounders(riya.id, EVERYONE)).total).toBe(0);
    await expect(network.askForIntro(riya.id, omar.profileId, 'Hi')).rejects.toMatchObject({
      status: 404,
    });
    await expect(join('Mei', { category: 'Tax' })).rejects.toMatchObject({ code: 'seat_taken' });
  });
});

describe('1:1 requests', () => {
  it('can be read by the two founders only', async () => {
    const [riya, omar, mei] = [await join('Riya'), await join('Omar'), await join('Mei')];
    await network.askForIntro(riya.id, omar.profileId, 'A private note');
    const id = await requestId();
    expect(await network.getIntro(riya.id, id)).toMatchObject({ note: 'A private note' });
    expect(await network.getIntro(omar.id, id)).toMatchObject({ note: 'A private note' });
    await expect(network.getIntro(mei.id, id)).rejects.toMatchObject({ status: 404 });
    for (const accept of [true, false]) {
      await expect(network.answerIntro(mei.id, id, accept)).rejects.toMatchObject({ status: 404 });
      await expect(network.answerIntro(riya.id, id, accept)).rejects.toMatchObject({ status: 404 });
    }
    expect(await network.listIntros(mei.id)).toEqual([]);
    expect(JSON.stringify(await network.listFounders(mei.id, EVERYONE))).not.toContain('private');
  });

  it('shows both links after a yes', async () => {
    const [riya, omar] = [await join('Riya'), await join('Omar')];
    await network.askForIntro(riya.id, omar.profileId, 'Hi');
    expect((await network.listIntros(omar.id))[0].links).toBeNull();
    await network.answerIntro(omar.id, await requestId(), true);
    expect((await network.listIntros(omar.id))[0]).toMatchObject({
      accepted: true,
      links: { bookingUrl: 'https://cal.com/riya' },
    });
    const seen = (await network.listFounders(riya.id, EVERYONE)).founders[0];
    expect(seen).toMatchObject({
      intro: 'accepted',
      links: { bookingUrl: 'https://cal.com/omar' },
    });
    expect((await IntroRequest.findOne().lean())?.expiresAt).toBeUndefined(); // it stays
    await expect(network.askForIntro(omar.id, riya.profileId, 'Hi')).rejects.toMatchObject({
      code: 'already_met',
    });
  });

  it('keeps a no silent until it expires', async () => {
    const [riya, omar] = [await join('Riya'), await join('Omar')];
    await network.askForIntro(riya.id, omar.profileId, 'Hi');
    await network.answerIntro(omar.id, await requestId(), false);
    expect(await network.listIntros(omar.id)).toEqual([]);
    expect((await network.getIntro(riya.id, await requestId())).status).toBe('pending');
    expect((await network.listFounders(riya.id, EVERYONE)).founders[0]).toMatchObject({
      intro: 'pending',
      links: null,
    });
    await expect(network.askForIntro(riya.id, omar.profileId, 'Again')).rejects.toMatchObject({
      code: 'already_asked',
    });
    await IntroRequest.updateMany({}, { expiresAt: new Date(Date.now() - 1) });
    await network.askForIntro(riya.id, omar.profileId, 'Again');
    expect(await network.listIntros(omar.id)).toHaveLength(1);
  });

  it('allows one open request per pair, also when pressed twice', async () => {
    const [riya, omar] = [await join('Riya'), await join('Omar')];
    const results = await Promise.allSettled(
      [1, 2, 3].map(() => network.askForIntro(riya.id, omar.profileId, 'Hi')),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await IntroRequest.countDocuments()).toBe(1);
    expect((await RateCount.findOne().lean())?.count).toBe(1); // the failed ones don't count
    await expect(network.askForIntro(omar.id, riya.profileId, 'Hi')).rejects.toMatchObject({
      code: 'asked_you',
    });
    await expect(network.askForIntro(riya.id, riya.profileId, 'Hi')).rejects.toMatchObject({
      code: 'yourself',
    });
  });

  it('stops at 10 a day, also after leaving and joining again', async () => {
    const riya = await join('Riya');
    const others: { profileId: string }[] = [];
    for (let i = 0; i < 11; i++) others.push(await join(`P${i}`, { category: `Category ${i}` }));
    for (const other of others.slice(0, 10))
      await network.askForIntro(riya.id, other.profileId, 'Hi');
    const more = () => network.askForIntro(riya.id, others[10].profileId, 'Hi');
    await expect(more()).rejects.toMatchObject({ code: 'rate_limited', status: 429 });
    await network.leaveClub(riya.id);
    await network.saveCard(riya.id, input('Riya'));
    await expect(more()).rejects.toMatchObject({ code: 'rate_limited' });
    vi.useFakeTimers({ now: Date.now() + DAY_MS, toFake: ['Date'] });
    await more().finally(() => vi.useRealTimers());
  });
});

describe('the email notice', () => {
  it('goes to the founder who was asked, once, without the sender’s address', async () => {
    const riya = await join('Riya', { name: 'Riya\n https://evil.example/x', company: 'Acme' });
    const omar = await join('Omar');
    await network.askForIntro(riya.id, omar.profileId, 'Coffee?');
    const job = enqueue.mock.calls[0][1];
    expect(enqueue).toHaveBeenCalledWith('notify-intro', { requestId: await requestId() });
    sendNotice.mockRejectedValueOnce(new ProviderError('down'));
    await expect(network.notifyIntro(job)).rejects.toThrow('down');
    await network.notifyIntro(job);
    await network.notifyIntro(job);
    expect(sendNotice).toHaveBeenCalledTimes(2);
    const email = sendNotice.mock.calls[1][0];
    expect(email).toMatchObject({ to: omar.email, subject: 'Riya from Acme would like a 1:1' });
    expect(email.text).toContain('Note: Coffee?');
    expect(email.text).toContain('http://localhost:3000/network');
    expect(email.text).not.toContain(riya.email);
  });

  it('is not needed for the request itself, and not sent after an answer', async () => {
    const [riya, omar] = [await join('Riya'), await join('Omar')];
    enqueue.mockRejectedValueOnce(new Error('queue down'));
    await network.askForIntro(riya.id, omar.profileId, 'Hi');
    expect(await network.listIntros(omar.id)).toHaveLength(1);
    await network.answerIntro(omar.id, await requestId(), true);
    await network.notifyIntro({ requestId: await requestId() });
    expect(sendNotice).not.toHaveBeenCalled();
  });
});
