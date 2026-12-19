'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm-provider';
import { Field } from '@/components/field';
import { RoleSelect } from '@/components/role-select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import type { ActionResult } from '@/server/action-result';
import type { PendingInvite, TeamMember } from '@/server/services/team';
import { cancelInvite, inviteMember, removeTeamMember, setMemberRole } from './actions';

const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', member: 'Member' };

interface TeamProps {
  members: TeamMember[];
  invites: PendingInvite[];
  canManage: boolean;
  currentUserId: string;
}

export function Team({ members, invites, canManage, currentUserId }: TeamProps) {
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();

  function run(action: () => Promise<ActionResult>, done: string) {
    startTransition(async () => {
      const result = await action();
      if (result.ok) toast.success(done);
      else toast.error(result.message);
    });
  }

  async function remove(member: TeamMember) {
    const name = member.name || member.email;
    const ok = await confirm({
      title: `Remove ${name}?`,
      text: 'They lose access to this workspace right away. You can invite them again later.',
      confirmLabel: 'Remove',
    });
    if (ok) run(() => removeTeamMember(member.userId), `${name} was removed.`);
  }

  return (
    <Card className="shadow-none">
      <CardHeader>
        <CardTitle>
          <h2>Team</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-6">
        <ul className="divide-y border-y">
          {members.map((member) => {
            const editable =
              canManage && member.role !== 'owner' && member.userId !== currentUserId;
            return (
              <li
                key={member.userId}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="min-w-0">
                  <p className="font-semibold">
                    {member.name || member.email}
                    {member.userId === currentUserId && (
                      <span className="text-muted-foreground font-normal"> (you)</span>
                    )}
                  </p>
                  <p className="text-muted-foreground text-sm break-all">{member.email}</p>
                </div>
                {editable ? (
                  <div className="flex items-center gap-2">
                    <RoleSelect
                      aria-label={`Role for ${member.name || member.email}`}
                      value={member.role}
                      disabled={pending}
                      onChange={(e) => {
                        const role = e.target.value;
                        run(() => setMemberRole(member.userId, role), 'Role changed.');
                      }}
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={pending}
                      onClick={() => remove(member)}
                    >
                      Remove
                    </Button>
                  </div>
                ) : (
                  <Badge variant="secondary">{ROLE_LABEL[member.role]}</Badge>
                )}
              </li>
            );
          })}
        </ul>

        {canManage && (
          <>
            {invites.length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-semibold">Waiting to join</h3>
                <ul className="grid gap-2">
                  {invites.map((invite) => (
                    <li
                      key={invite.id}
                      className="bg-soft flex flex-wrap items-center justify-between gap-3 rounded-md px-3 py-2 text-sm"
                    >
                      <span className="break-all">
                        {invite.email}{' '}
                        <span className="text-muted-foreground">as {ROLE_LABEL[invite.role]}</span>
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={() => run(() => cancelInvite(invite.id), 'Invite cancelled.')}
                      >
                        Cancel invite
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <InviteForm />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function InviteForm() {
  const [link, setLink] = useState<{ url: string; email: string } | null>(null);
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get('email')).trim();
    startTransition(async () => {
      const result = await inviteMember({ email, role: data.get('role') });
      setError(result.ok ? '' : result.message);
      if (!result.ok) return;
      setLink({ url: result.data.link, email });
      form.reset();
    });
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Link copied.');
    } catch {
      toast.error('Could not copy. Select the link and copy it by hand.');
    }
  }

  return (
    <div className="grid gap-4">
      <form onSubmit={onSubmit} noValidate className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <Field
            id="invite-email"
            label="Invite someone"
            hint="Use the email address of their Google account."
            error={error}
          >
            <Input name="email" type="email" placeholder="name@company.com" />
          </Field>
        </div>
        <div className="flex gap-3 sm:pt-7">
          <RoleSelect name="role" aria-label="Role" defaultValue="member" />
          <Button type="submit" disabled={pending}>
            {pending ? 'Making link…' : 'Make invite link'}
          </Button>
        </div>
      </form>
      {link && (
        <div role="status" className="bg-soft grid gap-2 rounded-md p-4">
          <p className="text-sm">
            Send this link to <b className="break-all">{link.email}</b>. It works once, for 7 days,
            and we only show it now.
          </p>
          <div className="flex gap-2">
            <Input
              readOnly
              value={link.url}
              aria-label="Invite link"
              onFocus={(e) => e.target.select()}
            />
            <Button variant="outline" onClick={() => copy(link.url)}>
              Copy link
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
