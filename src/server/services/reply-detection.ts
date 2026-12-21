import type { ThreadMessage } from '@/server/integrations/gmail';

const SNIPPET_LENGTH = 500;

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Gmail escapes its snippets for HTML. We show them as text, so turn "I&#39;m" back into "I'm". */
export function plainText(text: string) {
  return text
    .replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|([a-z]{2,4}));/gi, (whole, dec, hex, name) => {
      if (name) return ENTITIES[String(name).toLowerCase()] ?? whole;
      const code = dec ? parseInt(dec, 10) : parseInt(hex, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    .replace(/[\s\u200b-\u200f\u2028\u2029\ufeff]+/g, ' ')
    .trim();
}

/**
 * Only what they wrote, without our own email quoted below it. Our footer can say "reply
 * unsubscribe", and that must not count as their words.
 */
export function ownWords(snippet: string) {
  const text = plainText(snippet);
  const quote = text.search(
    /\bOn .{6,120}? wrote:|-{2,} ?(Original|Forwarded) message|\bFrom: .{3,120}?\b(Sent|Date|To): |(^| )> /i,
  );
  return (quote >= 0 ? text.slice(0, quote) : text).trim().slice(0, SNIPPET_LENGTH);
}

export const asksToStop = (words: string) =>
  /\bunsubscribe\b|\bremove me\b|\bstop e-?mailing\b/i.test(words);

/** "Tim Hunt <tim@x.com>" and friends. The address is the part that matters. */
export function parseFrom(header: string) {
  const angled = header.match(/^(.*)<([^<>\s]+@[^<>\s]+)>\s*$/);
  const email = (angled?.[2] ?? header.match(/[^\s<>",;]+@[^\s<>",;]+/)?.[0] ?? '').toLowerCase();
  const name = (angled?.[1] ?? '')
    .trim()
    .replace(/^"(.*)"$/, '$1')
    .replace(/\\(.)/g, '$1');
  return { name, email };
}

const header = (message: ThreadMessage, name: string) =>
  message.headers.find((h) => h.name.toLowerCase() === name)?.value ?? '';

export interface FoundReply {
  messageId: string;
  name: string;
  email: string;
  subject: string;
  snippet: string;
  receivedAt: Date;
}

/**
 * Finds answers in one conversation: messages from someone else, after ours went out. `sent` is
 * false while our own email is still a draft.
 */
export function findReplies(messages: ThreadMessage[], ourId: string, ourAddress: string) {
  const isDraft = (m: ThreadMessage) => m.labelIds.includes('DRAFT');
  const isOurs = (m: ThreadMessage) =>
    m.labelIds.includes('SENT') ||
    m.id === ourId ||
    parseFrom(header(m, 'from')).email === ourAddress.toLowerCase();

  const ourTimes = messages.filter((m) => isOurs(m) && !isDraft(m)).map((m) => m.receivedAt);
  if (!ourTimes.length) return { sent: false, replies: [] };
  const sentAt = Math.min(...ourTimes);

  const replies = messages.flatMap((message): FoundReply[] => {
    if (isOurs(message) || isDraft(message) || message.receivedAt < sentAt) return [];
    if (message.labelIds.includes('SPAM')) return [];
    const { name, email } = parseFrom(header(message, 'from'));
    // "Address not found" comes from the mail system, not from a person.
    if (!email || /^(mailer-daemon|postmaster)@/.test(email)) return [];
    return [
      {
        messageId: message.id,
        name,
        email,
        subject: header(message, 'subject') || '(no subject)',
        snippet: ownWords(message.snippet),
        receivedAt: new Date(message.receivedAt),
      },
    ];
  });
  return { sent: true, replies };
}
