'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useFailureToast } from '@/components/use-failure-toast';
import type { ConnectPage } from '@/lib/connect';
import { startGmail } from '@/server/auth/connect-actions';

interface ConnectGmailButtonProps {
  from: ConnectPage;
  again?: boolean;
}

/** Sends the user to Google to give access. */
export function ConnectGmailButton({ from, again }: ConnectGmailButtonProps) {
  const showFailure = useFailureToast();
  const [busy, setBusy] = useState(false);

  async function go() {
    setBusy(true);
    const result = await startGmail(from).catch(() => null);
    if (result?.ok) {
      window.location.assign(result.data.url);
      return;
    }
    setBusy(false);
    showFailure(result);
  }

  return (
    <Button onClick={go} disabled={busy}>
      {again ? 'Reconnect Gmail' : 'Connect Gmail'}
    </Button>
  );
}
