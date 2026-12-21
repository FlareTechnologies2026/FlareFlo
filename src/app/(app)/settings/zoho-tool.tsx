'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm-provider';
import { NativeSelect } from '@/components/native-select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ZOHO_CENTRE_IDS, ZOHO_CENTRES } from '@/lib/zoho';
import { startZoho } from '@/server/auth/connect-actions';
import type { ToolStatus } from '@/server/services/integrations';
import { disconnectZohoCrm, setZohoAutoSave } from './actions';

interface ZohoToolProps {
  status: ToolStatus;
  autoSave: boolean;
  canManage: boolean;
}

export function ZohoTool({ status, autoSave, canManage }: ZohoToolProps) {
  const confirm = useConfirm();
  const [centre, setCentre] = useState<string>(ZOHO_CENTRE_IDS[0]);
  const [pending, startTransition] = useTransition();

  function connect() {
    startTransition(async () => {
      const result = await startZoho(centre);
      if (result.ok) window.location.assign(result.data.url);
      else toast.error(result.message);
    });
  }

  async function disconnect() {
    const ok = await confirm({
      title: 'Disconnect Zoho CRM?',
      text: 'FlareFlo can no longer add people there. Everyone you saved stays in Zoho.',
      confirmLabel: 'Disconnect',
    });
    if (!ok) return;
    startTransition(async () => {
      const result = await disconnectZohoCrm();
      if (!result.ok) {
        toast.error(result.message);
      } else if (result.data.revoked) {
        toast.success('Zoho CRM is disconnected.');
      } else {
        toast.warning(
          "Zoho CRM is disconnected here, but Zoho didn't confirm. Remove FlareFlo in your Zoho account too, under Sessions, Connected Apps.",
        );
      }
    });
  }

  function changeAutoSave(on: boolean) {
    startTransition(async () => {
      const result = await setZohoAutoSave(on);
      if (result.ok) toast.success(on ? 'On. This starts with the next reply.' : 'Off.');
      else toast.error(result.message);
    });
  }

  return (
    <section aria-label="Zoho CRM" className="grid gap-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-semibold">Zoho CRM</p>
          <p className="text-muted-foreground text-sm">Keeps the people who wrote back.</p>
        </div>
        <div className="flex items-center gap-3">
          <Badge
            variant={status === 'reauth' ? 'destructive' : 'secondary'}
            className={status === 'connected' ? 'text-ok' : undefined}
          >
            {status === 'connected' ? 'Connected' : status === 'reauth' ? 'Reconnect' : 'Not added'}
          </Badge>
          {canManage && status !== 'missing' && (
            <Button variant="outline" size="sm" disabled={pending} onClick={disconnect}>
              Disconnect
            </Button>
          )}
        </div>
      </div>
      {canManage && status !== 'connected' && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            Where is your Zoho account?
            <NativeSelect
              value={centre}
              onChange={(e) => setCentre(e.target.value)}
              className="max-w-full font-normal"
            >
              {ZOHO_CENTRE_IDS.map((id) => (
                <option key={id} value={id}>
                  {ZOHO_CENTRES[id].label}
                </option>
              ))}
            </NativeSelect>
          </label>
          <Button disabled={pending} onClick={connect}>
            {status === 'reauth' ? 'Reconnect Zoho CRM' : 'Connect Zoho CRM'}
          </Button>
        </div>
      )}
      {!canManage && status !== 'connected' && (
        <p className="text-muted-foreground text-sm">Your founder or an admin can connect it.</p>
      )}
      {canManage && status === 'connected' && (
        <label className="flex items-start gap-2.5 text-sm">
          <Checkbox
            checked={autoSave}
            disabled={pending}
            onCheckedChange={(checked) => changeAutoSave(checked === true)}
            className="mt-0.5"
          />
          Add interested replies to Zoho automatically
        </label>
      )}
    </section>
  );
}
