import { z } from 'zod';

export interface BlockedEntry {
  id: string;
  /** An address such as "tim@acme.com", or a domain such as "acme.com". */
  value: string;
  reason: string;
}

const isEmail = (text: string) => z.email().max(254).safeParse(text).success;
const DOMAIN = /^(?=.{4,253}$)([a-z\d]([a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/;

/**
 * Reads a pasted list or CSV. A line with an email address blocks only that address, so a company
 * column such as "Acme.io" doesn't block everyone there.
 */
export function parseBlocklist(text: string) {
  const emails = new Set<string>();
  const domains = new Set<string>();
  let unreadable = 0;
  for (const line of text.toLowerCase().split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line
      .split(/[\s,;"'<>()]+/)
      .map((part) => part.replace(/^mailto:/, '').replace(/\.$/, ''))
      .filter(Boolean);
    const addresses = parts.filter(isEmail);
    const sites = addresses.length
      ? []
      : parts.map((part) => part.replace(/^@/, '')).filter((part) => DOMAIN.test(part));
    addresses.forEach((email) => emails.add(email));
    sites.forEach((domain) => domains.add(domain));
    if (!addresses.length && !sites.length) unreadable++;
  }
  return { emails: [...emails], domains: [...domains], unreadable };
}
