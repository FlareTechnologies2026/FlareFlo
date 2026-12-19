import { createHash } from 'node:crypto';
import { AppError } from '@/lib/errors';
import {
  PAGE_SIZE,
  type LeadFilter,
  type LeadRow,
  type LeadStatus,
  type NewLead,
} from '@/lib/leads';
import { Icp } from '@/server/db/models/icp';
import { Lead } from '@/server/db/models/lead';
import { Workspace } from '@/server/db/models/workspace';
import {
  LAST_PAGE,
  searchPeople,
  type ApolloPerson,
  type SearchFilters,
} from '@/server/integrations/apollo';
import { requestScores } from './scoring';

export const MAX_LEADS = 2000;
/** If a whole page is people we already have, look this many pages further before giving up. */
const PAGES_PER_SEARCH = 4;
/** After this long, stop telling the page to wait. The worker is probably not running. */
const SCORING_TIMEOUT_MS = 15 * 60_000;

const customers = (workspaceId: string) => ({ workspaceId, kind: 'customer' as const });

const limitReached = () =>
  new AppError(
    'lead_limit',
    `You have ${MAX_LEADS.toLocaleString('en-US')} people saved, which is the most for now.`,
  );

/** True if the address, its domain, or a parent of its domain is on the list. */
export function isBlocked(doNotContact: string[], { email = '', domain = '' }) {
  const hosts = [email.split('@')[1] ?? '', domain].map((h) => h.toLowerCase()).filter(Boolean);
  return doNotContact.some((entry) => {
    const blocked = entry.trim().toLowerCase().replace(/^@/, '');
    if (!blocked) return false;
    if (blocked.includes('@')) return blocked === email.toLowerCase();
    return hosts.some((host) => host === blocked || host.endsWith(`.${blocked}`));
  });
}

export async function getDoNotContact(workspaceId: string) {
  return (await Workspace.findById(workspaceId, 'doNotContact').lean())?.doNotContact ?? [];
}

/** Apollo shows "Tim H.", so a lead saved as "Tim Hunt" has to match that too. */
function personKey({ name, company }: { name: string; company: string }) {
  const [first = '', ...rest] = name.toLowerCase().split(/\s+/);
  return `${first} ${rest.at(-1)?.[0] ?? ''}|${company.trim().toLowerCase()}`;
}

async function knownPeople(workspaceId: string) {
  const leads = await Lead.find(customers(workspaceId), 'apolloId name company').lean();
  return {
    ids: new Set(leads.map((l) => l.apolloId).filter(Boolean)),
    keys: new Set(leads.map(personKey)),
  };
}

/** Searches Apollo for people we don't have yet, saves them and asks for scores. */
export async function findBuyers(workspaceId: string) {
  const icp = await Icp.findOne({ workspaceId }).lean();
  if (!icp?.titles.length) {
    throw new AppError('no_titles', 'Add the job titles you sell to first.');
  }
  const filters: SearchFilters = {
    titles: icp.titles,
    places: icp.places,
    sizes: icp.sizes,
    industries: icp.industries,
  };
  const room = MAX_LEADS - (await Lead.countDocuments(customers(workspaceId)));
  if (room <= 0) throw limitReached();

  const key = createHash('sha256').update(JSON.stringify(filters)).digest('hex');
  let page = icp.searchCursor?.key === key ? icp.searchCursor.page : 1;
  const [known, doNotContact] = await Promise.all([
    knownPeople(workspaceId),
    getDoNotContact(workspaceId),
    Lead.init(), // the unique index must exist first
  ]);
  const excluded = icp.exclude.map((name) => name.toLowerCase());

  const isNew = (person: ApolloPerson) => {
    const company = person.company.toLowerCase();
    if (known.ids.has(person.apolloId) || known.keys.has(personKey(person))) return false;
    if (excluded.some((name) => company.includes(name)) || isBlocked(doNotContact, person)) {
      return false;
    }
    known.ids.add(person.apolloId);
    known.keys.add(personKey(person));
    return true;
  };

  let added = 0;
  for (let tries = 0; tries < PAGES_PER_SEARCH && !added && page <= LAST_PAGE; tries++) {
    const people = await searchPeople(workspaceId, filters, page);
    if (!people.length) break;
    const ids = await insertLeads(workspaceId, people.filter(isNew).slice(0, room));
    page++;
    await Icp.updateOne({ workspaceId }, { searchCursor: { key, page } }, { timestamps: false });
    await requestScores(workspaceId, ids);
    added = ids.length;
  }
  return { added };
}

async function insertLeads(workspaceId: string, people: ApolloPerson[]) {
  if (!people.length) return [];
  const docs = people.map((p) => new Lead({ ...p, ...customers(workspaceId), source: 'apollo' }));
  try {
    await Lead.insertMany(docs, { ordered: false });
    return docs.map((d) => String(d._id));
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    // Someone else searched at the same moment and saved some of them first.
    const saved = await Lead.find({ workspaceId, _id: { $in: docs.map((d) => d._id) } }, '_id');
    return saved.map((d) => String(d._id));
  }
}

export async function addLead(workspaceId: string, input: NewLead) {
  if ((await Lead.countDocuments(customers(workspaceId))) >= MAX_LEADS) throw limitReached();
  if (isBlocked(await getDoNotContact(workspaceId), input)) {
    throw new AppError('do_not_contact', 'This person asked not to be contacted.');
  }
  const { name, company } = input;
  const ignoreCase = { locale: 'en', strength: 2 };
  if (await Lead.findOne({ ...customers(workspaceId), name, company }).collation(ignoreCase)) {
    throw new AppError('duplicate', 'This person is already on your list.');
  }
  const lead = await Lead.create({
    ...input,
    ...customers(workspaceId),
    source: 'manual',
    emailStatus: input.email ? 'manual' : '',
  });
  await requestScores(workspaceId, [String(lead._id)]);
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function query(workspaceId: string, { fit, status, q }: Omit<LeadFilter, 'page'>) {
  const text = { $regex: escapeRegex(q), $options: 'i' };
  return {
    ...customers(workspaceId),
    ...(fit && { score: fit }),
    ...(status && { status }),
    ...(q && { $or: [{ name: text }, { company: text }] }),
  };
}

export async function listLeads(workspaceId: string, filter: LeadFilter) {
  const matching = query(workspaceId, filter);
  const since = new Date(Date.now() - SCORING_TIMEOUT_MS);
  const [total, found, scoring] = await Promise.all([
    Lead.countDocuments(customers(workspaceId)),
    Lead.countDocuments(matching),
    Lead.exists({ ...customers(workspaceId), scoreRequestedAt: { $gt: since } }),
  ]);
  const pages = Math.max(1, Math.ceil(found / PAGE_SIZE));
  const page = Math.min(filter.page, pages);
  const leads = await Lead.find(matching)
    .sort({ scoreRank: 1, createdAt: -1, _id: 1 })
    .skip((page - 1) * PAGE_SIZE)
    .limit(PAGE_SIZE)
    .lean();
  return {
    total,
    found,
    page,
    pages,
    scoring: Boolean(scoring),
    rows: leads.map((l): LeadRow => ({
      id: String(l._id),
      name: l.name,
      title: l.title,
      company: l.company,
      location: l.location,
      score: l.score ?? null,
      why: l.why,
      scoring: Boolean(l.scoreRequestedAt && l.scoreRequestedAt > since),
      scoreFailed: l.scoreFailed,
      status: l.status as LeadStatus,
    })),
  };
}
export type LeadList = Awaited<ReturnType<typeof listLeads>>;

/** Ids of every new hot or warm lead that matches the filters, on all pages. */
export async function hotAndWarmIds(workspaceId: string, filter: Omit<LeadFilter, 'page'>) {
  const leads = await Lead.find(
    { $and: [query(workspaceId, filter), { status: 'new', score: { $in: ['hot', 'warm'] } }] },
    '_id',
  ).lean();
  return leads.map((l) => String(l._id));
}
