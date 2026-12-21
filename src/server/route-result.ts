import { inRequest } from '@/server/request-id';
import { reportError } from '@/server/report';
import { unstable_rethrow } from 'next/navigation';
import { z } from 'zod';
import { AppError } from '@/lib/errors';

const problem = (code: string, message: string, status: number) =>
  Response.json({ code, message }, { status });

/** Runs a route handler and turns failures into a plain JSON answer. No stack traces leak. */
export async function runRoute(work: () => Promise<Response>): Promise<Response> {
  return inRequest(() => run(work));
}

async function run(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    unstable_rethrow(error); // redirects
    if (error instanceof AppError) return problem(error.code, error.message, error.status);
    if (error instanceof z.ZodError) return problem('not_found', 'We could not find that.', 404);
    reportError('Route failed', error);
    return problem('unexpected', 'Something went wrong. Try again in a moment.', 500);
  }
}

/** Reads a request body, and stops as soon as it is larger than allowed. */
export async function readBody(request: Request, maxBytes: number, tooBig: AppError) {
  if (Number(request.headers.get('content-length')) > maxBytes) throw tooBig;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      throw tooBig;
    }
    chunks.push(value);
  }
  return new Uint8Array(Buffer.concat(chunks));
}
