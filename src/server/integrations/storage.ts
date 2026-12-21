import { log } from '@/server/log';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getEnv } from '@/lib/env';
import { NotConnected, NotFound, ProviderError } from '@/lib/errors';

/**
 * Pitch decks, in a private S3 bucket. On EC2 the SDK uses the instance role, so there are no keys.
 * There are never public or signed links: files only leave through our own route.
 */
let client: S3Client | undefined;

function getStore() {
  const { S3_BUCKET, AWS_REGION, S3_BASE_URL } = getEnv();
  if (!S3_BUCKET || !AWS_REGION) {
    throw new NotConnected("Deck uploads aren't set up on FlareFlo yet. Contact support.");
  }
  client ??= new S3Client({
    region: AWS_REGION,
    maxAttempts: 3,
    ...(S3_BASE_URL && { endpoint: S3_BASE_URL, forcePathStyle: true }),
  });
  return { client, Bucket: S3_BUCKET };
}

/** Throws now if storage isn't set up, before we do any work on the file. */
export const requireStorage = () => void getStore();

/** Never log the key's error in full: it can hold the bucket name and the request. */
function toAppError(error: unknown) {
  const { name, $metadata } = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  if (name === 'NoSuchKey') return new NotFound('That file is no longer there.');
  log.error({ name, status: $metadata?.httpStatusCode }, 'S3 error');
  return new ProviderError("We couldn't reach the file storage. Try again in a moment.");
}

export async function putDeckFile(Key: string, Body: Uint8Array) {
  const { client, Bucket } = getStore();
  await client
    .send(
      new PutObjectCommand({
        Bucket,
        Key,
        Body,
        ContentType: 'application/pdf',
        ServerSideEncryption: 'AES256',
      }),
    )
    .catch((error: unknown) => {
      throw toAppError(error);
    });
}

export async function getDeckFile(Key: string): Promise<ReadableStream> {
  const { client, Bucket } = getStore();
  try {
    const { Body } = await client.send(new GetObjectCommand({ Bucket, Key }));
    if (!Body) throw new NotFound('That file is no longer there.');
    return Body.transformToWebStream();
  } catch (error) {
    throw error instanceof NotFound ? error : toAppError(error);
  }
}

export async function deleteDeckFile(Key: string) {
  const { client, Bucket } = getStore();
  await client.send(new DeleteObjectCommand({ Bucket, Key })).catch((error: unknown) => {
    throw toAppError(error);
  });
}
