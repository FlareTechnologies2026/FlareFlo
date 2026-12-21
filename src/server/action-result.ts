import { inRequest } from '@/server/request-id';
import { reportError } from '@/server/report';
import { unstable_rethrow } from 'next/navigation';
import { z } from 'zod';
import { AppError } from '@/lib/errors';

export type ActionResult<T = void> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: string;
      status: number;
      message: string;
      fieldErrors?: Record<string, string>;
    };

/** Runs a server action and turns failures into something the UI can show. No stack traces leak. */
export async function runAction<T>(work: () => Promise<T>): Promise<ActionResult<T>> {
  return inRequest(() => run(work));
}

async function run<T>(work: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    unstable_rethrow(error); // redirects
    if (error instanceof AppError) {
      return { ok: false, code: error.code, status: error.status, message: error.message };
    }
    if (error instanceof z.ZodError) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of error.issues) fieldErrors[issue.path.join('.')] ??= issue.message;
      return {
        ok: false,
        code: 'invalid',
        status: 400,
        message: error.issues[0]?.message ?? 'Check your answers and try again.',
        fieldErrors,
      };
    }
    reportError('Server action failed', error);
    return {
      ok: false,
      code: 'unexpected',
      status: 500,
      message: 'Something went wrong. Try again in a moment.',
    };
  }
}
