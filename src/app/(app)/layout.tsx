import { ConfirmProvider } from '@/components/confirm-provider';
import { ConnectNotice } from '@/components/connect-notice';
import { Sidebar } from '@/components/sidebar';
import { Button } from '@/components/ui/button';
import { signOutNow } from '@/server/auth/actions';
import { requireWorkspace } from '@/server/auth/context';
import { listConnectedTools } from '@/server/services/integrations';
import { hasExample } from '@/server/services/example';
import { countWaiting } from '@/server/services/queue';

import { ExampleBanner } from './example';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, workspace } = await requireWorkspace();
  const [tools, waitingCount, example] = await Promise.all([
    listConnectedTools(workspace.id),
    countWaiting(workspace.id),
    hasExample(workspace.id),
  ]);
  return (
    <ConfirmProvider>
      <ConnectNotice />
      <div className="grid grid-cols-1 md:grid-cols-[240px_minmax(0,1fr)]">
        <Sidebar
          tools={tools}
          waitingCount={waitingCount}
          workspaceName={workspace.name}
          account={
            <form action={signOutNow} className="border-t px-2.5 pt-3">
              <p className="text-muted-foreground truncate text-sm">{user.email}</p>
              <Button variant="link" className="text-ink h-auto p-0 underline">
                Sign out
              </Button>
            </form>
          }
        />
        <main className="min-w-0 px-4 pt-6 pb-20 sm:px-8 md:pt-8 lg:px-11">
          <div className="mx-auto max-w-[1060px]">
            {example && <ExampleBanner />}
            {children}
          </div>
        </main>
      </div>
    </ConfirmProvider>
  );
}
