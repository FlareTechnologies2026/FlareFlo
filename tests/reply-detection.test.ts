import { describe, expect, it } from 'vitest';
import type { ThreadMessage } from '@/server/integrations/gmail';
import { asksToStop, findReplies, ownWords, parseFrom } from '@/server/services/reply-detection';

const ME = 'riya@acme.com';
const message = (
  id: string,
  from: string,
  receivedAt: number,
  over: Partial<ThreadMessage> = {},
): ThreadMessage => ({
  id,
  labelIds: ['INBOX'],
  snippet: 'Sounds good',
  receivedAt,
  headers: [
    { name: 'From', value: from },
    { name: 'Subject', value: 'Re: Hi' },
  ],
  ...over,
});
const ours = message('m1', `Riya <${ME}>`, 100, { labelIds: ['SENT'] });
const ids = (messages: ThreadMessage[]) =>
  findReplies(messages, 'm1', ME).replies.map((reply) => reply.messageId);

describe('finding replies', () => {
  it('finds an answer, with who wrote it', () => {
    const { sent, replies } = findReplies([ours, message('m2', 'Tim <Tim@X.com>', 200)], 'm1', ME);
    expect(sent).toBe(true);
    expect(replies).toEqual([
      {
        messageId: 'm2',
        name: 'Tim',
        email: 'tim@x.com',
        subject: 'Re: Hi',
        snippet: 'Sounds good',
        receivedAt: new Date(200),
      },
    ]);
  });

  it("does not count the founder's own follow-ups, also from an alias", () => {
    const followUp = message('m2', `Riya <${ME.toUpperCase()}>`, 200);
    const alias = message('m3', 'Riya <sales@acme.com>', 300, { labelIds: ['SENT'] });
    expect(ids([ours, followUp, alias])).toEqual([]);
  });

  it('skips drafts, spam, older messages and bounces', () => {
    expect(
      ids([
        message('m0', 'tim@x.com', 50),
        ours,
        message('m2', 'tim@x.com', 200, { labelIds: ['DRAFT'] }),
        message('m3', 'tim@x.com', 200, { labelIds: ['SPAM'] }),
        message('m4', 'Mail Delivery <mailer-daemon@googlemail.com>', 200),
      ]),
    ).toEqual([]);
  });

  it('knows our draft was not sent yet, and when it was sent under a new id', () => {
    const draft = { ...ours, labelIds: ['DRAFT'] };
    expect(findReplies([draft], 'm1', ME)).toEqual({ sent: false, replies: [] });
    const sent = { ...ours, id: 'm9' };
    expect(findReplies([sent, message('m2', 'tim@x.com', 200)], 'm1', ME).replies).toHaveLength(1);
  });

  it('takes colleagues who answer too', () => {
    expect(ids([ours, message('m2', 'Ana <ana@x.com>', 200)])).toEqual(['m2']);
  });
});

describe('their words', () => {
  it('leaves out our own email quoted below', () => {
    const snippet =
      'No thanks On Mon, Dec 14, 2026 at 9:00 AM Riya &lt;riya@acme.com&gt; wrote: reply unsubscribe to stop';
    expect(ownWords(snippet)).toBe('No thanks');
    expect(asksToStop(ownWords(snippet))).toBe(false);
  });

  it('turns escaped characters into text, and keeps it short', () => {
    expect(ownWords('I&#39;m in &amp; &lt;b&gt;')).toBe("I'm in & <b>");
    expect(ownWords('&#9999999;')).toBe('&#9999999;');
    expect(ownWords('a'.repeat(900))).toHaveLength(500);
  });

  it('hears people who want it to stop', () => {
    for (const text of ['Please remove me', 'UNSUBSCRIBE', 'stop emailing me', 'Stop e-mailing'])
      expect(asksToStop(text)).toBe(true);
    expect(asksToStop('We removed metal from the list')).toBe(false);
  });
});

it('reads a From header', () => {
  expect(parseFrom('"Hunt, Tim" <Tim@x.com>')).toEqual({ name: 'Hunt, Tim', email: 'tim@x.com' });
  expect(parseFrom('tim@x.com')).toEqual({ name: '', email: 'tim@x.com' });
  expect(parseFrom('"riya@acme.com" <evil@x.com>').email).toBe('evil@x.com');
  expect(parseFrom('nobody')).toEqual({ name: '', email: '' });
});
