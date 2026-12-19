import { describe, expect, it } from 'vitest';
import { decrypt, encrypt } from '@/lib/crypto';

describe('crypto', () => {
  it.each(['a-refresh-token', '', 'héllo 🔐'])('round trips %j', (plain) => {
    expect(decrypt(encrypt(plain))).toBe(plain);
  });

  it('uses a new IV each time', () => {
    expect(encrypt('same')).not.toBe(encrypt('same'));
  });

  it.each([1, 2, 3])('rejects a value when part %i was changed', (index) => {
    const parts = encrypt('secret').split('.');
    const bytes = Buffer.from(parts[index], 'base64url');
    bytes[0] ^= 1;
    parts[index] = bytes.toString('base64url');
    expect(() => decrypt(parts.join('.'))).toThrow();
  });

  it('rejects a shortened auth tag and unknown formats', () => {
    const parts = encrypt('secret').split('.');
    parts[2] = Buffer.from(parts[2], 'base64url').subarray(0, 4).toString('base64url');
    expect(() => decrypt(parts.join('.'))).toThrow();
    expect(() => decrypt('plain text')).toThrow('unknown format');
  });
});
