import type { Metadata } from 'next';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { hasRole } from '@/lib/roles';
import { signOutNow } from '@/server/auth/actions';
import { requireWorkspace } from '@/server/auth/context';
import { getUsageThisMonth } from '@/server/services/ai-usage';
import { listConnectedTools } from '@/server/services/integrations';
import { listBlocked } from '@/server/services/do-not-contact';
import { getMailboxes } from '@/server/services/mailboxes';
import { listInvites, listMembers } from '@/server/services/team';
import { ConnectedTools } from './connected-tools';
import { DoNotContact } from './do-not-contact';
import { GmailTool } from './gmail-tool';
import { SettingsForm } from './settings-form';
import { Team } from './team';
import { YourData } from './your-data';
import { ZohoTool } from './zoho-tool';

export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage() {
  const { user, workspace, role } = await requireWorkspace();
  const canManage = hasRole(role, 'admin');
  const [members, invites, usage, tools, { mailboxes, sender }, blocked] = await Promise.all([
    listMembers(workspace.id),
    canManage ? listInvites(workspace.id) : [],
    getUsageThisMonth(workspace.id),
    listConnectedTools(workspace.id),
    getMailboxes(workspace.id),
    canManage ? listBlocked(workspace.id) : null,
  ]);
  const { senderName, bookingUrl, onApprove, dailySendCap, emailFooter, autoSaveToZoho } =
    workspace.settings;
  const statusOf = (id: string) => tools.find((tool) => tool.id === id)?.status ?? 'missing';

  return (
    <>
      <PageHeader
        kicker="Your workspace"
        title="Settings"
        subtitle="How FlareFlo sends, and what it signs your messages with."
      />
      <div className="grid gap-6">
        <Card className="shadow-none">
          <CardHeader>
            <CardTitle>
              <h2>Sending</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {canManage ? (
              <SettingsForm
                initial={{
                  name: workspace.name,
                  senderName,
                  bookingUrl,
                  onApprove,
                  dailySendCap,
                  emailFooter,
                }}
              />
            ) : (
              <p className="text-muted-foreground">
                Your founder or an admin manages these settings.
              </p>
            )}
          </CardContent>
        </Card>
        <ConnectedTools apollo={statusOf('apollo')} canManage={canManage}>
          <GmailTool
            mailboxes={mailboxes}
            senderId={sender?.userId ?? null}
            userId={user.id}
            canManage={canManage}
          />
          <ZohoTool status={statusOf('zoho')} autoSave={autoSaveToZoho} canManage={canManage} />
        </ConnectedTools>
        {blocked && <DoNotContact initial={blocked} />}
        <Team members={members} invites={invites} canManage={canManage} currentUserId={user.id} />
        {role === 'owner' && <YourData workspaceName={workspace.name} />}
        <p className="text-muted-foreground text-sm">
          AI usage this month: {usage.tokens.toLocaleString('en-US')} tokens in{' '}
          {usage.calls.toLocaleString('en-US')} {usage.calls === 1 ? 'call' : 'calls'}.
        </p>
        <form action={signOutNow} className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-muted-foreground min-w-0 break-words">
            Signed in as {user.email}
          </span>
          <Button variant="outline" size="sm">
            Sign out
          </Button>
        </form>
      </div>
    </>
  );
}
