import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encrypt } from '@/lib/crypto';
import { Integration } from '@/server/db/models/integration';
import { matchPerson, personFrom, searchPeople } from '@/server/integrations/apollo';
import {
  connectApollo,
  disconnectApollo,
  listConnectedTools,
} from '@/server/services/integrations';
import { setupTestDb } from './db';
import match from './fixtures/apollo-match.json';
import search from './fixtures/apollo-search.json';

setupTestDb();

const fetchMock = vi.fn<typeof fetch>();
const reply = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValueOnce(Response.json(body, { status }));
const sentUrl = () => new URL(String(fetchMock.mock.lastCall![0]));

const filters = {
  titles: ['Founder', 'CEO'],
  places: ['India'],
  sizes: ['11-50'],
  industries: ['SaaS'],
};
let workspaceId: string;

beforeEach(async () => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  workspaceId = String(new Types.ObjectId());
  await Integration.create({
    workspaceId,
    provider: 'apollo',
    status: 'connected',
    encryptedSecret: encrypt('good-key'),
  });
});

describe('searchPeople', () => {
  it('sends the filters and the key the way Apollo documents them', async () => {
    reply(search);
    await searchPeople(workspaceId, filters, 3);
    const { pathname, searchParams } = sentUrl();
    expect(pathname).toBe('/api/v1/mixed_people/api_search');
    expect(searchParams.getAll('person_titles[]')).toEqual(['Founder', 'CEO']);
    expect(searchParams.getAll('person_locations[]')).toEqual(['India']);
    expect(searchParams.getAll('organization_num_employees_ranges[]')).toEqual(['11,50']);
    expect(searchParams.get('page')).toBe('3');
    expect(searchParams.get('per_page')).toBe('25');
    expect(String(sentUrl())).not.toContain('good-key');
    expect(fetchMock.mock.lastCall![1]!.headers).toMatchObject({ 'x-api-key': 'good-key' });
  });

  it('maps people with hidden last names, and skips broken records', async () => {
    reply(search);
    const people = await searchPeople(workspaceId, filters, 1);
    expect(people.map((p) => [p.apolloId, p.name, p.company])).toEqual([
      ['p1', 'Asha R.', 'Acme Foods'],
      ['p2', 'Ben C.', 'Bluebird Labs'],
      ['p3', 'Chloe', ''],
    ]);
    expect(people[0]).toMatchObject({ email: '', location: '', linkedinUrl: '' });
  });
});

describe('matchPerson', () => {
  it('returns the full person and never asks for personal emails or phones', async () => {
    reply(match);
    const { person, credits } = await matchPerson(workspaceId, { apolloId: 'p1' });
    expect(credits).toBe(1);
    expect(person).toMatchObject({
      name: 'Asha Raman',
      email: 'asha@acme.example',
      location: 'Pune, Maharashtra, India',
      linkedinUrl: 'https://www.linkedin.com/in/example-asha',
      domain: 'acme.example',
    });
    expect(sentUrl().searchParams.get('reveal_personal_emails')).toBe('false');
    expect(sentUrl().searchParams.get('reveal_phone_number')).toBe('false');
  });

  it.each(['email_not_unlocked@domain.com', 'email_not_found@x.com', null])(
    'treats %s as no email',
    (email) => expect(personFrom({ ...match.person, email }).email).toBe(''),
  );

  it('does not trust a weak match on a name, but does on an id', async () => {
    const weak = { person: { ...match.person, match_confidence: 'low' } };
    reply(weak);
    const byName = { name: 'Asha Raman', organizationName: 'Acme' };
    expect(await matchPerson(workspaceId, byName)).toEqual({ person: null, credits: 1 });
    reply(weak);
    expect((await matchPerson(workspaceId, { apolloId: 'p1' })).person?.name).toBe('Asha Raman');
  });

  it('counts no credit when nobody is found', async () => {
    reply({ person: null });
    expect(await matchPerson(workspaceId, { apolloId: 'x' })).toEqual({ person: null, credits: 0 });
  });
});

describe('errors', () => {
  it.each([
    [403, {}, 'provider_error'],
    [422, {}, 'provider_error'],
    [422, { error: 'You have insufficient credits' }, 'quota_exceeded'],
    [429, {}, 'rate_limited'],
    [500, {}, 'provider_error'],
  ])('maps %i %o to %s', async (status, body, code) => {
    reply(body, status);
    await expect(searchPeople(workspaceId, filters, 1)).rejects.toMatchObject({ code });
  });

  it('says when Apollo is not connected', async () => {
    const other = String(new Types.ObjectId());
    await expect(searchPeople(other, filters, 1)).rejects.toMatchObject({ code: 'not_connected' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('marks the connection for reconnecting after a 401', async () => {
    reply({}, 401);
    await expect(searchPeople(workspaceId, filters, 1)).rejects.toMatchObject({
      code: 'needs_reauth',
    });
    const [apollo] = await listConnectedTools(workspaceId);
    expect(apollo).toMatchObject({ id: 'apollo', status: 'reauth' });
  });
});

describe('connecting', () => {
  const actor = () => ({
    workspaceId: String(new Types.ObjectId()),
    userId: String(new Types.ObjectId()),
  });

  it('rejects a bad key without saving it', async () => {
    const by = actor();
    reply({}, 401);
    await expect(connectApollo(by, 'bad')).rejects.toMatchObject({ code: 'bad_key' });
    expect(await Integration.countDocuments({ workspaceId: by.workspaceId })).toBe(0);
  });

  it('saves a good key encrypted, replaces it, and disconnects', async () => {
    const by = actor();
    reply({ people: [] });
    await connectApollo(by, 'first-key');
    reply({ people: [] });
    await connectApollo(by, 'second-key');
    const saved = await Integration.find({ workspaceId: by.workspaceId }).select(
      '+encryptedSecret',
    );
    expect(saved).toHaveLength(1);
    expect(saved[0].encryptedSecret).not.toContain('key');
    expect((await listConnectedTools(by.workspaceId))[0].status).toBe('connected');
    await disconnectApollo(by);
    expect((await listConnectedTools(by.workspaceId))[0].status).toBe('missing');
  });
});
