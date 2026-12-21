import { requireWorkspace } from '@/server/auth/context';
import { runRoute } from '@/server/route-result';
import { exportWorkspace } from '@/server/services/workspace-data';

/** "Export my data". The service checks that this is the owner. */
export async function GET() {
  return runRoute(async () => {
    const { user, workspace, role } = await requireWorkspace();
    const data = await exportWorkspace({ workspaceId: workspace.id, userId: user.id, role });
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="flareflo-${data.exportedAt.slice(0, 10)}.json"`,
        'cache-control': 'private, no-store',
      },
    });
  });
}
