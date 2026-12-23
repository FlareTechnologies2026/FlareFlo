import { randomUUID } from 'node:crypto';
import { headers } from 'next/headers';
import { withRequestId } from './log';

// Apart from log.ts, because the worker uses that one and has no Next.js around it.

async function givenId() {
  try {
    return (await headers()).get('x-request-id');
  } catch {
    return null; // not in a request, such as in tests
  }
}

/** For server actions and routes. Uses the id that Caddy or `proxy.ts` gave the request. */
export async function inRequest<T>(work: () => Promise<T>) {
  const given = await givenId();
  return withRequestId(given && /^[\w-]{8,64}$/.test(given) ? given : randomUUID(), work);
}
