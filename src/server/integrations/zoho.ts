import { log } from '@/server/log';
import { z } from 'zod';
import { decrypt } from '@/lib/crypto';
import { getEnv } from '@/lib/env';
import { AppError, NeedsReauth, NotConnected, ProviderError, RateLimited } from '@/lib/errors';
import { ZOHO_CENTRES, type ZohoCentre } from '@/lib/zoho';
import { Integration } from '@/server/db/models/integration';

const TIMEOUT_MS = 30_000;
const API_VERSION = 'v8';

export const ZOHO_SCOPES = [
  'ZohoCRM.modules.leads.CREATE',
  'ZohoCRM.modules.leads.READ',
  'ZohoSearch.securesearch.READ', // searching needs this one as well
];

export interface ZohoMeta {
  centre: ZohoCentre;
  apiDomain: string;
}

const noAnswer = () => new ProviderError("Zoho didn't answer. Try again in a moment.");
const reauth = () => new NeedsReauth('Zoho no longer lets FlareFlo in. Reconnect it in Settings.');

// ---------- Access ----------

const accountsUrl = (centre: ZohoCentre) =>
  getEnv().ZOHO_BASE_URL ?? `https://${ZOHO_CENTRES[centre].accounts}`;

export const zohoRedirectUri = () => `${getEnv().APP_URL}/api/integrations/zoho/callback`;

function getClient() {
  const { ZOHO_CLIENT_ID: id, ZOHO_CLIENT_SECRET: secret } = getEnv();
  if (!id || !secret) {
    throw new AppError('zoho_setup', "Zoho CRM isn't set up on FlareFlo yet. Contact support.");
  }
  return { client_id: id, client_secret: secret };
}

export function zohoAuthUrl(state: string, centre: ZohoCentre) {
  const params = new URLSearchParams({
    client_id: getClient().client_id,
    redirect_uri: zohoRedirectUri(),
    response_type: 'code',
    scope: ZOHO_SCOPES.join(','),
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `${accountsUrl(centre)}/oauth/v2/auth?${params}`;
}

/** Zoho says where the account really lives. Only believe addresses we know: our secret goes there. */
export function centreFrom(accountsServer: string | null, chosen: ZohoCentre): ZohoCentre {
  const found = Object.entries(ZOHO_CENTRES).find(
    ([, { accounts }]) => accountsServer === `https://${accounts}`,
  );
  return found ? (found[0] as ZohoCentre) : chosen;
}

const API_DOMAIN = /^https:\/\/www\.zohoapis\.[a-z]{2,3}(\.[a-z]{2})?$/;
const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().default(3600),
  refresh_token: z.string().min(1).optional(),
  api_domain: z.string().optional(),
});

async function askForToken(centre: ZohoCentre, params: Record<string, string>) {
  let status: number;
  let body: unknown;
  try {
    const response = await fetch(`${accountsUrl(centre)}/oauth/v2/token`, {
      method: 'POST',
      body: new URLSearchParams({ ...getClient(), ...params }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
      cache: 'no-store',
    });
    status = response.status;
    body = await response.json();
  } catch (error) {
    throw error instanceof AppError ? error : noAnswer();
  }
  const token = tokenSchema.safeParse(body);
  if (token.success) {
    const { access_token, expires_in, refresh_token, api_domain = '' } = token.data;
    return {
      accessToken: access_token,
      expiresAt: Date.now() + expires_in * 1000,
      refreshToken: refresh_token,
      apiDomain: API_DOMAIN.test(api_domain) ? api_domain : '',
    };
  }
  // Zoho can answer 200 with an error inside.
  const reason = z.object({ error: z.string() }).safeParse(body).data?.error ?? '';
  log.error({ status, reason }, 'Zoho token error');
  if (/access.denied/i.test(reason) || status === 429) {
    throw new RateLimited('Zoho asked us to slow down. Wait 10 minutes, then try again.');
  }
  if (reason === 'invalid_code') throw reauth();
  if (reason) throw new AppError('zoho_setup', "FlareFlo's Zoho setup has a problem.", 500);
  throw noAnswer();
}

export const exchangeZohoCode = (centre: ZohoCentre, code: string) =>
  askForToken(centre, { grant_type: 'authorization_code', code, redirect_uri: zohoRedirectUri() });

export async function revokeZoho(centre: ZohoCentre, token: string) {
  try {
    const response = await fetch(
      `${accountsUrl(centre)}/oauth/v2/token/revoke?${new URLSearchParams({ token })}`,
      { method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' },
    );
    return response.ok;
  } catch {
    return false;
  }
}

/** Zoho allows 10 new access tokens in 10 minutes, so keep each one for its hour. In memory only. */
const tokens = new Map<string, { token: string; expiresAt: number }>();

async function getAccess(workspaceId: string) {
  const integration = await Integration.findOne({ workspaceId, provider: 'zoho' })
    .select('+encryptedSecret')
    .lean();
  if (!integration?.encryptedSecret) throw new NotConnected('Connect Zoho CRM in Settings first.');
  if (integration.status === 'needs_reauth') throw reauth();
  const { encryptedSecret } = integration;
  const meta = integration.meta as ZohoMeta;
  const cached = tokens.get(encryptedSecret);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return { token: cached.token, encryptedSecret, meta };
  }
  try {
    const { accessToken, expiresAt } = await askForToken(meta.centre, {
      grant_type: 'refresh_token',
      refresh_token: decrypt(encryptedSecret),
    });
    tokens.set(encryptedSecret, { token: accessToken, expiresAt });
    return { token: accessToken, encryptedSecret, meta };
  } catch (error) {
    if (error instanceof NeedsReauth) await markReauth(workspaceId, encryptedSecret);
    throw error;
  }
}

async function markReauth(workspaceId: string, encryptedSecret: string) {
  tokens.delete(encryptedSecret);
  // Only for the token we used. Someone may have reconnected in the meantime.
  await Integration.updateOne(
    { workspaceId, provider: 'zoho', encryptedSecret },
    { status: 'needs_reauth' },
  );
}

// ---------- Requests ----------

/** Never log the body or the query: they hold people's details. */
async function send(url: string, token: string, body?: object) {
  let status: number;
  let text: string;
  try {
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization: `Zoho-oauthtoken ${token}`,
        ...(body && { 'content-type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
      cache: 'no-store',
    });
    status = response.status;
    text = await response.text();
  } catch {
    throw noAnswer();
  }
  if (status === 204) return null; // nothing found
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw noAnswer();
  }
  if (status < 300) return json;
  const code = z.object({ code: z.string() }).safeParse(json).data?.code ?? '';
  // A refused record comes back as a list, with the reason inside. The caller reads it.
  if (status === 400 && !code) return json;
  log.error({ status, code }, 'Zoho API error');
  if (status === 401) throw reauth();
  if (status === 429) {
    throw new RateLimited('You reached your Zoho limit for now. Try again later.');
  }
  if (status === 403) {
    throw new AppError('zoho_refused', "Your Zoho user isn't allowed to see or add leads.");
  }
  if (status < 500) throw new AppError('zoho_refused', 'Zoho refused this request.');
  throw noAnswer();
}

async function call(workspaceId: string, path: string, body?: object) {
  const url = (meta: ZohoMeta) =>
    `${getEnv().ZOHO_BASE_URL ?? meta.apiDomain}/crm/${API_VERSION}${path}`;
  const first = await getAccess(workspaceId);
  try {
    return await send(url(first.meta), first.token, body);
  } catch (error) {
    if (!(error instanceof NeedsReauth)) throw error;
  }
  // The token can end early. A 401 means nothing happened, so one more try is safe.
  tokens.delete(first.encryptedSecret);
  const second = await getAccess(workspaceId);
  try {
    return await send(url(second.meta), second.token, body);
  } catch (error) {
    if (error instanceof NeedsReauth) await markReauth(workspaceId, second.encryptedSecret);
    throw error;
  }
}

// ---------- Leads ----------

const recordId = z.string().regex(/^\d+$/);

/** The id of the Zoho lead with this address, or null. */
export async function findLeadByEmail(workspaceId: string, email: string) {
  const body = await call(workspaceId, `/Leads/search?${new URLSearchParams({ email })}`);
  if (!body) return null;
  const found = z.object({ data: z.array(z.object({ id: recordId })) }).safeParse(body);
  if (!found.success) throw noAnswer();
  return found.data.data[0]?.id ?? null;
}

export interface ZohoLead {
  firstName: string;
  lastName: string;
  company: string;
  email: string;
  designation: string;
  description: string;
}

const insertSchema = z.object({
  data: z
    .array(
      z.object({
        code: z.string(),
        details: z
          .object({
            id: recordId.optional(),
            api_name: z.string().optional(),
            duplicate_record: z.object({ id: recordId }).optional(),
          })
          .optional(),
      }),
    )
    .min(1),
});

/** Adds a lead and returns its id. If Zoho says it is already there, returns that one's id. */
export async function createLead(workspaceId: string, lead: ZohoLead) {
  const record = {
    First_Name: lead.firstName.slice(0, 40),
    Last_Name: lead.lastName.slice(0, 80),
    Company: lead.company.slice(0, 200),
    Email: lead.email,
    Designation: lead.designation.slice(0, 100),
    Description: lead.description.slice(0, 2000),
    Lead_Source: 'FlareFlo',
  };
  const filled = Object.fromEntries(Object.entries(record).filter(([, value]) => value));
  // No triggers: the workspace's Zoho automations could email this person by themselves.
  const answer = insertSchema.safeParse(
    await call(workspaceId, '/Leads', { data: [filled], trigger: [] }),
  );
  if (!answer.success) throw noAnswer();
  const { code, details } = answer.data.data[0];
  const id = details?.id ?? details?.duplicate_record?.id;
  if ((code === 'SUCCESS' || code === 'DUPLICATE_DATA') && id) return id;
  log.error({ code, field: details?.api_name }, 'Zoho refused a lead');
  const field = details?.api_name?.replaceAll('_', ' ');
  throw new AppError(
    'zoho_refused',
    field
      ? `Zoho needs a different value for "${field}". Add this person in Zoho by hand.`
      : 'Zoho refused this person. Add them in Zoho by hand.',
  );
}
