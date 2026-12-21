import { parseBlocklist, type BlockedEntry } from '@/lib/do-not-contact';
import { AppError, NotFound } from '@/lib/errors';
import { DoNotContact } from '@/server/db/models/do-not-contact';
import { Lead } from '@/server/db/models/lead';
import { audit } from './audit';

type Actor = { workspaceId: string; userId: string };

const SHOWN = 50;
const MAX_PER_PASTE = 5000;

/** True if the address, its domain, or a parent of its domain is on the list. */
export function isBlocked(doNotContact: string[], { email = '', domain = '' }) {
  const hosts = [email.split('@')[1] ?? '', domain].map((h) => h.toLowerCase()).filter(Boolean);
  return doNotContact.some((blocked) =>
    blocked.includes('@')
      ? blocked === email.toLowerCase()
      : hosts.some((host) => host === blocked || host.endsWith(`.${blocked}`)),
  );
}

/** Every address and domain on the list. */
export async function getDoNotContact(workspaceId: string) {
  const entries = await DoNotContact.find({ workspaceId }, 'email domain').lean();
  return entries.flatMap((entry) => entry.email || entry.domain || []);
}

export const blockedError = () =>
  new AppError(
    'do_not_contact',
    "This address is on your do-not-contact list, so we can't use it.",
  );

/** Adds addresses and domains. One that is already there keeps its first reason. */
export async function block(
  workspaceId: string,
  { emails = [], domains = [] }: { emails?: string[]; domains?: string[] },
  reason: string,
) {
  const entries = [...emails.map((email) => ({ email })), ...domains.map((domain) => ({ domain }))];
  if (!entries.length) return 0;
  await DoNotContact.init(); // the unique indexes must exist first
  const result = await DoNotContact.bulkWrite(
    entries.map((entry) => ({
      updateOne: {
        filter: { workspaceId, ...entry },
        update: { $setOnInsert: { reason } },
        upsert: true,
      },
    })),
    { ordered: false },
  );
  return result.upsertedCount;
}

export async function addFromText(by: Actor, text: string) {
  const { emails, domains, unreadable } = parseBlocklist(text);
  const count = emails.length + domains.length;
  if (!count) throw new AppError('nothing_found', 'We found no email address or domain in that.');
  if (count > MAX_PER_PASTE) throw new AppError('too_many', 'Add 5,000 at a time at most.');
  const added = await block(by.workspaceId, { emails, domains }, 'Added by hand');
  if (added) await audit(by, 'do_not_contact.added', { count: added });
  return { added, already: count - added, unreadable };
}

export async function removeEntry(by: Actor, id: string) {
  const entry = await DoNotContact.findOneAndDelete({ _id: id, workspaceId: by.workspaceId });
  if (!entry) throw new NotFound('That one is off the list already.');
  await audit(by, 'do_not_contact.removed', { wholeDomain: Boolean(entry.domain) });
  if (entry.email) {
    // Only someone who replied gets this status, so that is what they go back to.
    await Lead.updateMany(
      { workspaceId: by.workspaceId, email: entry.email, status: 'do_not_contact' },
      { status: 'replied' },
    );
  }
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The newest entries, or the ones that contain `q`. */
export async function listBlocked(workspaceId: string, q = '') {
  const search = q.trim().toLowerCase();
  const text = { $regex: escapeRegex(search) };
  const matching = { workspaceId, ...(search && { $or: [{ email: text }, { domain: text }] }) };
  const [total, docs] = await Promise.all([
    DoNotContact.countDocuments(matching),
    DoNotContact.find(matching).sort({ createdAt: -1, _id: -1 }).limit(SHOWN).lean(),
  ]);
  return {
    total,
    entries: docs.map((doc): BlockedEntry => ({
      id: String(doc._id),
      value: doc.email || doc.domain || '',
      reason: doc.reason,
    })),
  };
}
export type BlockedList = Awaited<ReturnType<typeof listBlocked>>;
