import { objectId } from '@/lib/ids';
import { requireWorkspace } from '@/server/auth/context';
import { runRoute } from '@/server/route-result';
import { openDeck } from '@/server/services/decks';

/** Downloads a deck. The file has no address of its own, so this check is the only way in. */
export async function GET(_request: Request, { params }: RouteContext<'/api/decks/[id]'>) {
  return runRoute(async () => {
    const { workspace } = await requireWorkspace();
    const id = objectId.parse((await params).id);
    const { fileName, size, body } = await openDeck(workspace.id, id);
    return new Response(body, {
      headers: {
        'content-type': 'application/pdf',
        'content-length': String(size),
        'content-disposition': `attachment; filename="deck.pdf"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  });
}
