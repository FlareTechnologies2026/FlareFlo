import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { getEnv } from './env';

const ALGORITHM = 'aes-256-gcm';
const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

const key = () => Buffer.from(getEnv().ENCRYPTION_KEY, 'base64');

/** Encrypts a secret for storage. Output: `v1.<iv>.<tag>.<ciphertext>`, each part base64url. */
export function encrypt(plain: string, secret = key()): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, secret, iv, { authTagLength: TAG_BYTES });
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [VERSION, ...[iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url'))].join(
    '.',
  );
}

/** Decrypts `encrypt` output. Throws if the value was changed or the key is wrong. */
export function decrypt(value: string, secret = key()): string {
  const [version, iv, tag, data, ...rest] = value.split('.');
  if (version !== VERSION || !iv || !tag || data === undefined || rest.length) {
    throw new Error('Cannot decrypt: unknown format');
  }
  const decipher = createDecipheriv(ALGORITHM, secret, Buffer.from(iv, 'base64url'), {
    authTagLength: TAG_BYTES,
  });
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
