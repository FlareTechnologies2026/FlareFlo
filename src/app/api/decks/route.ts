import { AppError } from '@/lib/errors';
import { MAX_DECK_BYTES } from '@/lib/raise';
import { requireWorkspace } from '@/server/auth/context';
import { readBody, runRoute } from '@/server/route-result';
import { addDeck } from '@/server/services/decks';

function fileName(request: Request) {
  try {
    return decodeURIComponent(request.headers.get('x-file-name') ?? '');
  } catch {
    return '';
  }
}

/** Takes the PDF as the request body. A server action can't: those allow 1 MB at most. */
export async function POST(request: Request) {
  return runRoute(async () => {
    const { user, workspace } = await requireWorkspace();
    // Another website can't send this type without asking us first, so it can't upload for a user.
    if (request.headers.get('content-type') !== 'application/pdf') {
      throw new AppError(
        'not_pdf',
        'That file is not a PDF. Export your deck as a PDF first.',
        415,
      );
    }
    const tooBig = new AppError('too_big', 'That file is over 20 MB. Export a smaller PDF.', 413);
    const bytes = await readBody(request, MAX_DECK_BYTES, tooBig);
    const by = { workspaceId: workspace.id, userId: user.id };
    return Response.json(await addDeck(by, bytes, fileName(request)), { status: 201 });
  });
}
