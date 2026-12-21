/**
 * Encrypts every stored secret again with a new key. See docs/runbook.md.
 *
 *   OLD_ENCRYPTION_KEY=... ENCRYPTION_KEY=... node dist/rotate-encryption-key.js --write
 *
 * Without --write it only checks. Safe to run again: secrets that use the new key already are
 * skipped. It never prints a secret.
 */
import { loadEnvConfig } from '@next/env';
import { getEnv } from '@/lib/env';
import { connectDb, disconnectDb } from '@/server/db/connect';
import { rotateSecrets } from '@/server/services/rotate-secrets';

async function main() {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production');
  const old = Buffer.from(process.env.OLD_ENCRYPTION_KEY ?? '', 'base64');
  const next = Buffer.from(getEnv().ENCRYPTION_KEY, 'base64');
  if (old.length !== 32) throw new Error('Set OLD_ENCRYPTION_KEY to the key in use until now.');
  if (old.equals(next)) throw new Error('OLD_ENCRYPTION_KEY and ENCRYPTION_KEY are the same.');
  await connectDb();
  const write = process.argv.includes('--write');
  const { changed, already, unreadable } = await rotateSecrets(old, next, write);
  console.log(
    `${write ? 'Changed' : 'Would change'}: ${changed}. On the new key already: ${already}.`,
  );
  if (unreadable.length) {
    console.error(`Neither key opens these integrations: ${unreadable.join(', ')}`);
    process.exitCode = 1;
  } else if (!write) console.log('Run again with --write to do it.');
  await disconnectDb();
}

main().catch((error: unknown) => {
  console.error('Rotation stopped:', error instanceof Error ? error.message : 'unknown error');
  process.exit(1);
});
