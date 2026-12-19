import { describe, expect, it, vi } from 'vitest';
import { build, tidy } from '@/server/ai/prompts/customerMessage';

const LINK = 'https://cal.com/riya';
const raw = { note: 'Hi Tim', subject: 'Hello', body: `Hi Tim\n\nBook: ${LINK}\n\nRiya` };
const check = (over: Partial<typeof raw>) => tidy({ ...raw, ...over }, LINK);

describe('tidy', () => {
  it('leaves a good message alone', () => expect(check({})).toEqual(raw));

  it('cuts long notes at a word, within 300 characters', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { note } = check({ note: 'hello there '.repeat(40) })!;
    expect(note.length).toBeLessThanOrEqual(300);
    expect(note).toMatch(/(hello|there)$/);
    expect(check({ note: 'x'.repeat(400) })!.note).toHaveLength(300);
  });

  it.each([`See ${LINK}`, 'See www.acme.com/x', 'See cal.com/riya'])('removes links: %s', (note) =>
    expect(check({ note })!.note).toBe('See'),
  );

  it('keeps company names that look like a web address', () =>
    expect(check({ note: 'I like Acme.io' })!.note).toBe('I like Acme.io'));

  it('adds a missing booking link before the sign-off', () => {
    const { body } = check({ body: 'Hi Tim\n\nShall we talk this week?\n\nRiya' })!;
    expect(body.split('\n\n').slice(-2)).toEqual([`You can pick a time here: ${LINK}`, 'Riya']);
  });

  it('drops lines with emojis, also when the booking link was on one', () => {
    const { body } = check({
      body: `Hi Tim\n\nBook 🚀 ${LINK}\n\nWe did 20% for Acme™ #1\n\nRiya`,
    })!;
    expect(body).not.toContain('🚀');
    expect(body).toContain('We did 20% for Acme™ #1');
    expect(body).toContain(LINK);
  });

  it('rejects a message with a missing part', () => {
    expect(check({ note: LINK })).toBeNull();
    expect(check({ subject: '🎉' })).toBeNull();
    expect(check({ body: ' ' })).toBeNull();
  });
});

it('gives Claude first names only, and says "none" without proof', () => {
  const lead = {
    id: '1',
    name: 'Tim H.',
    title: '',
    company: 'Acme',
    location: '',
    why_they_fit: '',
  };
  const { system, prompt } = build({
    senderName: 'Riya Kapoor',
    sell: 'Tea',
    problem: '',
    proof: '',
    bookingUrl: LINK,
    leads: [lead],
  });
  expect(prompt).toContain('"name":"Tim"');
  expect(system).toContain('never mention results): none.');
  expect(system).toContain('Sign off with "Riya"');
});
