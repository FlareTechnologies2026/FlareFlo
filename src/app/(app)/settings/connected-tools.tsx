'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm-provider';
import { Field } from '@/components/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import type { ToolStatus } from '@/server/services/integrations';
import { connectApolloKey, disconnectApolloKey } from './actions';

const STATUS_LABEL: Partial<Record<ToolStatus, string>> = {
  connected: 'Connected',
  reauth: 'Reconnect',
};

interface ConnectedToolsProps {
  apollo: ToolStatus;
  canManage: boolean;
  /** The other tools. */
  children: React.ReactNode;
}

export function ConnectedTools({ apollo, canManage, children }: ConnectedToolsProps) {
  const confirm = useConfirm();
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  function connect(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const key = new FormData(form).get('apolloKey');
    startTransition(async () => {
      const result = await connectApolloKey(key);
      setError(result.ok ? '' : result.message);
      if (!result.ok) return;
      form.reset();
      toast.success('Apollo is connected.');
    });
  }

  async function disconnect() {
    const ok = await confirm({
      title: 'Disconnect Apollo?',
      text: 'We delete the saved key. The people you found stay here. You can connect again later.',
      confirmLabel: 'Disconnect',
    });
    if (!ok) return;
    startTransition(async () => {
      const result = await disconnectApolloKey();
      if (result.ok) toast.success('Apollo is disconnected.');
      else toast.error(result.message);
    });
  }

  return (
    <Card id="tools" className="scroll-mt-20 shadow-none">
      <CardHeader>
        <CardTitle>
          <h2>Connected tools</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold">Apollo.io</p>
            <p className="text-muted-foreground text-sm">Finds people who match your answers.</p>
          </div>
          <div className="flex items-center gap-3">
            <Badge
              variant={apollo === 'reauth' ? 'destructive' : 'secondary'}
              className={apollo === 'connected' ? 'text-ok' : undefined}
            >
              {STATUS_LABEL[apollo] ?? 'Not added'}
            </Badge>
            {canManage && apollo !== 'missing' && (
              <Button variant="outline" size="sm" disabled={pending} onClick={disconnect}>
                Disconnect
              </Button>
            )}
          </div>
        </div>
        {canManage && apollo !== 'connected' && (
          <form onSubmit={connect} noValidate className="flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1 basis-60">
              <Field
                id="apolloKey"
                label="Apollo API key"
                hint="In Apollo, go to Settings, then API keys. Allow People API Search and People Enrichment. We store it encrypted."
                error={error}
              >
                <Input name="apolloKey" type="password" autoComplete="off" spellCheck={false} />
              </Field>
            </div>
            <Button type="submit" disabled={pending} className="sm:mt-7">
              {pending ? 'Checking…' : 'Connect'}
            </Button>
          </form>
        )}
        {!canManage && apollo !== 'connected' && (
          <p className="text-muted-foreground text-sm">Your founder or an admin can connect it.</p>
        )}
        {children}
      </CardContent>
    </Card>
  );
}
