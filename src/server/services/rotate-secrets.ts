import { decrypt, encrypt } from '@/lib/crypto';
import { Integration } from '@/server/db/models/integration';

type Secret = Buffer<ArrayBuffer>;

const opens = (value: string, key: Secret) => {
  try {
    decrypt(value, key);
    return true;
  } catch {
    return false;
  }
};

/** Moves stored secrets from the old key to the new one. Leaves what neither key opens alone. */
export async function rotateSecrets(old: Secret, next: Secret, write: boolean) {
  const result = { changed: 0, already: 0, unreadable: [] as string[] };
  const all = Integration.find({ encryptedSecret: { $type: 'string', $ne: '' } })
    .select('+encryptedSecret')
    .lean()
    .cursor();
  for await (const { _id, encryptedSecret } of all) {
    const value = encryptedSecret as string;
    if (opens(value, next)) result.already++;
    else if (!opens(value, old)) result.unreadable.push(String(_id));
    else {
      // Only if nobody connected the tool again meanwhile.
      const filter = { _id, encryptedSecret: value };
      if (write) {
        await Integration.updateOne(filter, {
          encryptedSecret: encrypt(decrypt(value, old), next),
        });
      }
      result.changed++;
    }
  }
  return result;
}
