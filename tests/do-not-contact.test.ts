import { Types } from 'mongoose';
import { expect, it } from 'vitest';
import { parseBlocklist } from '@/lib/do-not-contact';
import {
  addFromText,
  getDoNotContact,
  listBlocked,
  removeEntry,
} from '@/server/services/do-not-contact';
import { setupTestDb } from './db';

setupTestDb();

it('reads lists and CSV files, and never blocks a company because of one person', () => {
  expect(
    parseBlocklist(
      'Name,Email,Company\r\n"Tim Hunt","TIM@Acme.io",Acme.io\n@spam.example\nhttps://nope\nfoo.com, bar.co.in;tim@acme.io\nbig.com small.com\n\n',
    ),
  ).toEqual({
    emails: ['tim@acme.io'],
    domains: ['spam.example', 'big.com', 'small.com'],
    unreadable: 2,
  });
});

it('adds each entry once, finds it, and removes it, per workspace', async () => {
  const [a, b] = [0, 1].map(() => ({
    workspaceId: String(new Types.ObjectId()),
    userId: String(new Types.ObjectId()),
  }));
  await addFromText(b, 'theirs.com');
  expect(await addFromText(a, 'x@y.com\nacme.com')).toEqual({
    added: 2,
    already: 0,
    unreadable: 0,
  });
  expect(await addFromText(a, 'ACME.com\nnew.com')).toMatchObject({ added: 1, already: 1 });
  await expect(addFromText(a, 'hello')).rejects.toMatchObject({ code: 'nothing_found' });
  expect((await getDoNotContact(a.workspaceId)).sort()).toEqual(['acme.com', 'new.com', 'x@y.com']);
  const { entries, total } = await listBlocked(a.workspaceId, 'Acme.');
  expect([total, entries[0].value]).toEqual([1, 'acme.com']);
  await expect(removeEntry(b, entries[0].id)).rejects.toMatchObject({ status: 404 });
  expect((await listBlocked(a.workspaceId)).total).toBe(3);
  await removeEntry(a, entries[0].id);
  expect((await listBlocked(a.workspaceId)).total).toBe(2);
});
