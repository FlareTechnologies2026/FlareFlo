import { log } from '@/server/log';
import { z } from 'zod';
import { decrypt } from '@/lib/crypto';
import { getEnv } from '@/lib/env';
import { NeedsReauth, NotConnected, ProviderError, QuotaExceeded, RateLimited } from '@/lib/errors';
import { cleanLinkedinUrl } from '@/lib/leads';
import { Integration } from '@/server/db/models/integration';

const BASE_URL = 'https://api.apollo.io/api/v1';
const TIMEOUT_MS = 30_000;
/** Apollo serves 500 pages at most. */
export const LAST_PAGE = 500;

export interface SearchFilters {
  titles: string[];
  places: string[];
  /** Ranges as "11-50". */
  sizes: string[];
  industries: string[];
}

export interface ApolloPerson {
  apolloId: string;
  name: string;
  title: string;
  company: string;
  domain: string;
  location: string;
  linkedinUrl: string;
  email: string;
  emailStatus: string;
}

type Params = [name: string, value: string][];

const text = z.string().nullish();
const personSchema = z.object({
  id: text,
  name: text,
  first_name: text,
  last_name: text,
  last_name_obfuscated: text,
  title: text,
  headline: text,
  email: text,
  email_status: text,
  linkedin_url: text,
  city: text,
  state: text,
  country: text,
  match_confidence: text,
  organization: z.object({ name: text, primary_domain: text }).nullish(),
});
type RawPerson = z.infer<typeof personSchema>;

const searchSchema = z.object({ people: z.array(z.unknown()).nullish() });
const matchSchema = z.object({ person: personSchema.nullish() });

/** Apollo fills hidden emails with addresses like email_not_unlocked@domain.com. */
const realEmail = (email: string) =>
  /not_unlocked|^email_not|@domain\.com$/i.test(email) ? '' : email.trim().toLowerCase();

function nameOf(p: RawPerson) {
  const first = p.first_name?.trim() ?? '';
  const full = p.name?.trim() || [first, p.last_name?.trim()].filter(Boolean).join(' ');
  // Search results hide the last name ("Hu***n"). Keep the initial only: "Tim H."
  const initial = p.last_name_obfuscated?.trim()[0];
  if (initial && !p.last_name && (!p.name || full === first)) return `${first} ${initial}.`.trim();
  return full;
}

export function personFrom(p: RawPerson): ApolloPerson {
  return {
    apolloId: p.id ?? '',
    name: nameOf(p) || 'Unknown',
    title: (p.title || p.headline || '').trim(),
    company: p.organization?.name?.trim() ?? '',
    domain: p.organization?.primary_domain?.trim().toLowerCase() ?? '',
    location: [p.city, p.state, p.country].filter(Boolean).join(', '),
    linkedinUrl: cleanLinkedinUrl(p.linkedin_url ?? ''),
    email: realEmail(p.email ?? ''),
    emailStatus: p.email_status ?? '',
  };
}

/** Sends one request. Never log the URL or the body: they hold people's details. */
async function send(apiKey: string, path: string, params: Params): Promise<unknown> {
  const url = `${getEnv().APOLLO_BASE_URL ?? BASE_URL}${path}?${new URLSearchParams(params)}`;
  let response: Response;
  let body: string;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'x-api-key': apiKey, accept: 'application/json', 'cache-control': 'no-cache' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error', // never carry the key to another address
      cache: 'no-store',
    });
    body = await response.text();
  } catch {
    throw new ProviderError("Apollo didn't answer. Try again in a moment.");
  }
  if (response.ok) {
    try {
      return JSON.parse(body);
    } catch {
      throw new ProviderError('Apollo sent an answer we could not read. Try again in a moment.');
    }
  }
  log.error({ path, status: response.status }, 'Apollo API error');
  if (response.status === 401) {
    throw new NeedsReauth('Apollo no longer accepts your API key. Reconnect it in Settings.');
  }
  // Apollo's docs don't say which status means "out of credits", so look at the message too.
  if (response.status === 402 || /(insufficient|not enough|out of|no) [\w ]*credits/i.test(body)) {
    throw new QuotaExceeded('Your Apollo account has no credits left. Top up in Apollo first.');
  }
  if (response.status === 403) {
    throw new ProviderError(
      "Your Apollo key isn't allowed to do this. Check your Apollo plan, and that the key can use People API Search and People Enrichment.",
    );
  }
  if (response.status === 429) {
    throw new RateLimited('You reached an Apollo limit. Wait a few minutes, then try again.');
  }
  if (response.status === 422 || response.status === 400) {
    throw new ProviderError("Apollo couldn't use those search details. Check your answers.");
  }
  throw new ProviderError("Apollo didn't answer. Try again in a moment.");
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new ProviderError('Apollo sent an answer we could not read. Try again in a moment.');
}

async function call(workspaceId: string, path: string, params: Params) {
  const integration = await Integration.findOne({ workspaceId, provider: 'apollo' }).select(
    '+encryptedSecret',
  );
  if (!integration?.encryptedSecret) throw new NotConnected('Connect Apollo in Settings first.');
  const { encryptedSecret } = integration;
  try {
    return await send(decrypt(encryptedSecret), path, params);
  } catch (error) {
    if (error instanceof NeedsReauth) {
      // Only for the key we used. Someone may have saved a new one in the meantime.
      await Integration.updateOne(
        { workspaceId, provider: 'apollo', encryptedSecret },
        { status: 'needs_reauth' },
      );
    }
    throw error;
  }
}

/** Checks a key with the smallest search there is. It uses no credits. */
export async function testKey(apiKey: string) {
  await send(apiKey, '/mixed_people/api_search', [
    ['person_titles[]', 'CEO'],
    ['page', '1'],
    ['per_page', '1'],
  ]);
}

/** Finds people. Free, but returns no emails, full last names, places or LinkedIn links. */
export async function searchPeople(
  workspaceId: string,
  { titles, places, sizes, industries }: SearchFilters,
  page: number,
  perPage = 25,
): Promise<ApolloPerson[]> {
  const many = (name: string, values: string[]): Params => values.map((v) => [name, v]);
  const body = await call(workspaceId, '/mixed_people/api_search', [
    ...many('person_titles[]', titles.slice(0, 50)),
    ...many('person_locations[]', places),
    ...many(
      'organization_num_employees_ranges[]',
      sizes.map((size) => size.replace('-', ',')),
    ),
    // Not in Apollo's current docs. See PROGRESS.md, Phase 3.
    ...many('q_organization_keyword_tags[]', industries),
    ['page', String(page)],
    ['per_page', String(perPage)],
  ]);
  // One odd record must not lose the rest of the page.
  return (parse(searchSchema, body).people ?? []).flatMap((raw) => {
    const person = personSchema.safeParse(raw);
    return person.success && person.data.id ? [personFrom(person.data)] : [];
  });
}

export type MatchQuery =
  | { apolloId: string }
  | { name: string; organizationName: string; domain?: string; linkedinUrl?: string };

export interface MatchResult {
  /** Null when Apollo doesn't know them, or isn't sure it is the same person. */
  person: ApolloPerson | null;
  /** What Apollo's pricing says this call cost. Apollo doesn't report it. */
  credits: 0 | 1;
}

/** Looks up one person, email included. Costs 1 credit if Apollo finds anything. Ask first. */
export async function matchPerson(workspaceId: string, query: MatchQuery): Promise<MatchResult> {
  const params: Params =
    'apolloId' in query
      ? [['id', query.apolloId]]
      : [
          ['name', query.name],
          ['organization_name', query.organizationName],
          ['domain', query.domain ?? ''],
          ['linkedin_url', query.linkedinUrl ?? ''],
        ];
  const body = await call(workspaceId, '/people/match', [
    ...params.filter(([, value]) => value),
    ['reveal_personal_emails', 'false'],
    ['reveal_phone_number', 'false'],
  ]);
  const { person } = parse(matchSchema, body);
  if (!person) return { person: null, credits: 0 };
  const found = personFrom(person);
  if (person.match_confidence === 'none') return { person: null, credits: found.email ? 1 : 0 };
  // A weak match on a name can be someone else. Writing to a stranger is worse than no email.
  const unsure = person.match_confidence === 'low' && !('apolloId' in query);
  return { person: unsure ? null : found, credits: 1 };
}
