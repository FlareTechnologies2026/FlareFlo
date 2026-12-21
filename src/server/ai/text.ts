/** Small fixes for text that Claude wrote. */

// Digits, # and * count as emoji parts in Unicode, and ©, ® and ™ are normal in company names.
const EMOJI = /(?![©®™])\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
const EMOJIS = new RegExp(`(?:${EMOJI.source}|[\\u200d\\ufe0f])+`, 'gu');
// A bare "acme.io" stays: it is often the name of the company.
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b(?:[a-z\d-]+\.)+[a-z]{2,}\/\S*/gi;

export const oneLine = (text: string) => text.replace(EMOJIS, '').replace(/\s+/g, ' ').trim();

export const removeLinks = (text: string) => text.replace(LINK, '');

/** Removes every link except this one. What a lead calls themselves must not add links to emails. */
export const keepOnlyLink = (text: string, allowed: string) =>
  text.replace(LINK, (found) => {
    const [, link, rest] = /^(.*?)([.,;:!?)>\]'"]*)$/.exec(found)!;
    return link.replace(/\/$/, '') === allowed.replace(/\/$/, '') ? link + rest : '';
  });

/** Shortens at a word where possible. */
export function cut(text: string, limit: number) {
  if (text.length <= limit) return text;
  const short = text.slice(0, limit + 1);
  const lastSpace = short.lastIndexOf(' ');
  return short.slice(0, lastSpace > limit / 2 ? lastSpace : limit).trimEnd();
}

/** Drops lines with emojis and extra empty lines. */
export const cleanBody = (text: string) =>
  text
    .split(/\r?\n/)
    .filter((line) => !EMOJI.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? '';
