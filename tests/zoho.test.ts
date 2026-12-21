import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encrypt } from '@/lib/crypto';
import { Integration } from '@/server/db/models/integration';
import { Lead } from '@/server/db/models/lead';
import { Reply } from '@/server/db/models/reply';
import { Workspace } from '@/server/db/models/workspace';
import { centreFrom, createLead, findLeadByEmail, zohoAuthUrl } from '@/server/integrations/zoho';
import { connectZoho, saveIfInterested, saveToZoho, splitName } from '@/server/services/crm';
import { setupTestDb } from './db';

setupTestDb();

const fetchMock = vi.fn<typeof fetch>();
const answer = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValueOnce(
    status === 204 ? new Response(null, { status }) : Response.json(body, { status }),
  );
const token = () => answer({ access_token: `a-${Math.random()}`, expires_in: 3600 });
const created = (id = '555') => answer({ data: [{ code: 'SUCCESS', details: { id } }] }, 201);
const called = () =>
  fetchMock.mock.calls.map(([url, init]) => `${init?.method} ${new URL(String(url)).pathname}`);
const SEARCH = 'GET /crm/v8/Leads/search';
const INSERT = 'POST /crm/v8/Leads';

const person = {
  firstName: 'Tim',
  lastName: 'Hunt',
  company: 'X',
  email: 'tim@x.com',
  designation: '',
  description: 'Hi',
};
let workspaceId: string;
let userId: string;
let replyId: string;
const status = async () => (await Integration.findOne({ workspaceId, provider: 'zoho' }))?.status;

beforeEach(async () => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  userId = String(new Types.ObjectId());
  workspaceId = String((await Workspace.create({ name: 'W', ownerId: userId }))._id);
  await Integration.create({
    workspaceId,
    userId,
    provider: 'zoho',
    status: 'connected',
    encryptedSecret: encrypt('r'),
    meta: { centre: 'in', apiDomain: 'https://www.zohoapis.in' },
  });
  const lead = await Lead.create({
    workspaceId,
    kind: 'customer',
    source: 'manual',
    name: 'Tim Hunt',
    title: 'CEO',
    company: 'Acme',
    email: 'tim@x.com',
  });
  replyId = await reply('m1', String(lead._id));
});

async function reply(gmailMessageId: string, leadId: string, fromEmail = 'tim@x.com') {
  const doc = await Reply.create({
    workspaceId,
    leadId,
    gmailThreadId: 't1',
    gmailMessageId,
    fromEmail,
    fromName: 'Tim H',
    subject: 'Re: Hi',
    snippet: 'Yes',
    receivedAt: new Date(),
    tag: 'interested',
  });
  return String(doc._id);
}

describe('connecting', () => {
  it('asks the chosen data centre for leads only', () => {
    const url = new URL(zohoAuthUrl('s', 'in'));
    expect(url.origin).toBe('https://accounts.zoho.in');
    expect(url.searchParams.get('scope')).toBe(
      'ZohoCRM.modules.leads.CREATE,ZohoCRM.modules.leads.READ,ZohoSearch.securesearch.READ',
    );
    expect(url.searchParams.get('access_type')).toBe('offline');
  });

  it('follows Zoho to the right data centre, but never to a strange address', () => {
    expect(centreFrom('https://accounts.zoho.eu', 'in')).toBe('eu');
    expect(centreFrom('https://accounts.zoho.evil.com', 'in')).toBe('in');
    expect(centreFrom(null, 'com')).toBe('com');
  });

  it('stores the token encrypted, and refuses a strange API address', async () => {
    const good = { access_token: 'a', refresh_token: 'secret', expires_in: 3600 };
    answer({ ...good, api_domain: 'https://www.zohoapis.in' });
    await connectZoho({ workspaceId, userId }, 'in', 'code');
    const doc = await Integration.findOne({ workspaceId }).select('+encryptedSecret').lean();
    expect(doc?.encryptedSecret).not.toContain('secret');
    expect(await Integration.countDocuments({ workspaceId })).toBe(1);
    answer({ ...good, api_domain: 'https://evil.example' });
    await expect(connectZoho({ workspaceId, userId }, 'in', 'code')).rejects.toMatchObject({
      code: 'zoho_unfinished',
    });
  });
});

describe('the Zoho client', () => {
  it('finds a lead, or nothing', async () => {
    token();
    answer({ data: [{ id: '42' }] });
    expect(await findLeadByEmail(workspaceId, 'tim@x.com')).toBe('42');
    answer(null, 204);
    expect(await findLeadByEmail(workspaceId, 'ana@x.com')).toBeNull();
    expect(called().filter((call) => call.includes('token'))).toHaveLength(1); // token reused
  });

  it('gets a new token once, then asks to reconnect', async () => {
    const refused = () => answer({ code: 'INVALID_TOKEN' }, 401);
    token();
    refused();
    token();
    refused();
    await expect(findLeadByEmail(workspaceId, 'a@x.com')).rejects.toMatchObject({
      code: 'needs_reauth',
    });
    expect(await status()).toBe('needs_reauth');
    await expect(findLeadByEmail(workspaceId, 'a@x.com')).rejects.toThrow('Reconnect');
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('reads an error inside a 200 answer from the token service', async () => {
    answer({ error: 'invalid_code' });
    await expect(findLeadByEmail(workspaceId, 'a@x.com')).rejects.toMatchObject({
      code: 'needs_reauth',
    });
  });

  it.each([
    [{ error: 'Access Denied' }, 400, 'rate_limited'],
    [{ error: 'invalid_client' }, 200, 'zoho_setup'],
  ])('keeps the connection after %j', async (body, code, expected) => {
    answer(body, code);
    await expect(findLeadByEmail(workspaceId, 'a@x.com')).rejects.toMatchObject({ code: expected });
    expect(await status()).toBe('connected');
  });

  it.each([
    [429, 'rate_limited'],
    [403, 'zoho_refused'],
    [500, 'provider_error'],
  ])('explains a %i', async (code, expected) => {
    token();
    answer({ code: 'X' }, code);
    await expect(findLeadByEmail(workspaceId, 'a@x.com')).rejects.toMatchObject({ code: expected });
  });

  it('sends only filled fields, without starting automations', async () => {
    token();
    created();
    expect(await createLead(workspaceId, person)).toBe('555');
    const body = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(body.trigger).toEqual([]);
    expect(body.data[0]).toEqual({
      First_Name: 'Tim',
      Last_Name: 'Hunt',
      Company: 'X',
      Email: 'tim@x.com',
      Description: 'Hi',
      Lead_Source: 'FlareFlo',
    });
  });

  it('uses the record Zoho already has, and names a field it refuses', async () => {
    token();
    answer(
      {
        data: [
          { code: 'DUPLICATE_DATA', details: { api_name: 'Email', duplicate_record: { id: '7' } } },
        ],
      },
      400,
    );
    expect(await createLead(workspaceId, person)).toBe('7');
    answer({ data: [{ code: 'MANDATORY_NOT_FOUND', details: { api_name: 'Lead_Owner' } }] }, 400);
    await expect(createLead(workspaceId, person)).rejects.toThrow('"Lead Owner"');
  });
});

describe('saving a reply', () => {
  it('searches first, creates once, and keeps the link', async () => {
    token();
    answer(null, 204);
    created();
    const { url } = await saveToZoho(workspaceId, replyId);
    expect(url).toBe('https://crm.zoho.in/crm/tab/Leads/555');
    expect(await saveToZoho(workspaceId, replyId)).toEqual({ url });
    expect(called().slice(1)).toEqual([SEARCH, INSERT]);
    expect((await Lead.findOne({ workspaceId }))?.crmRecordId).toBe('555');
  });

  it('adds one lead for two clicks at once, and for a second reply from them', async () => {
    token();
    answer(null, 204);
    created();
    const results = await Promise.allSettled([
      saveToZoho(workspaceId, replyId),
      saveToZoho(workspaceId, replyId),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const { leadId } = (await Reply.findById(replyId).lean())!;
    await saveToZoho(workspaceId, await reply('m2', String(leadId)));
    expect(called().filter((call) => call === INSERT)).toHaveLength(1);
  });

  it('saves a colleague who answered as themselves', async () => {
    const { leadId } = (await Reply.findById(replyId).lean())!;
    const id = await reply('m3', String(leadId), 'ana@x.com');
    token();
    answer(null, 204);
    created();
    await saveToZoho(workspaceId, id);
    const [record] = JSON.parse(String(fetchMock.mock.calls[2][1]?.body)).data;
    expect(record).toMatchObject({ Email: 'ana@x.com', Company: 'Acme', Last_Name: 'H' });
    expect(record.Designation).toBeUndefined();
    expect((await Lead.findOne({ workspaceId }))?.crmRecordId).toBeFalsy();
  });

  it('can be tried again after a failure', async () => {
    token();
    answer({}, 500);
    await expect(saveToZoho(workspaceId, replyId)).rejects.toThrow("didn't answer");
    answer({ data: [{ id: '42' }] });
    expect((await saveToZoho(workspaceId, replyId)).url).toContain('/42');
  });

  it('does nothing by itself unless the founder turned that on', async () => {
    await saveIfInterested(workspaceId, replyId);
    expect(fetchMock).not.toHaveBeenCalled();
    await Workspace.updateOne({ _id: workspaceId }, { 'settings.autoSaveToZoho': true });
    token();
    answer({ data: [{ id: '42' }] });
    await saveIfInterested(workspaceId, replyId);
    expect((await Reply.findById(replyId))?.crmRecordId).toBe('42');
  });

  it("never touches another workspace's reply", async () => {
    await expect(saveToZoho(String(new Types.ObjectId()), replyId)).rejects.toThrow(
      'could not find',
    );
  });
});

it('splits names the way Zoho wants them', () => {
  expect(splitName('Tim van Hunt')).toEqual({ firstName: 'Tim', lastName: 'van Hunt' });
  expect(splitName('Cher')).toEqual({ firstName: '', lastName: 'Cher' });
  expect(splitName(' ')).toEqual({ firstName: '', lastName: 'Unknown' });
});
