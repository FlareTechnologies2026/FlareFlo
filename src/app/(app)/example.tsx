'use client';

import { useTransition } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useFailureToast } from '@/components/use-failure-toast';
import { clearExample, showExample } from './actions';

export function ShowExample() {
  const showFailure = useFailureToast();
  const [busy, start] = useTransition();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={() =>
        start(async () => {
          const result = await showExample().catch(() => null);
          if (!result?.ok) showFailure(result);
          else toast.success('Look around. Example messages are never sent.');
        })
      }
    >
      Show me an example
    </Button>
  );
}

/** On every page while there are made-up people. */
export function ExampleBanner() {
  const showFailure = useFailureToast();
  const [busy, start] = useTransition();
  return (
    <div
      role="note"
      className="bg-soft mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm"
    >
      <p>
        <strong>Example data.</strong> These people are made up, and their messages can&apos;t be
        sent.
      </p>
      <Button
        size="sm"
        disabled={busy}
        onClick={() =>
          start(async () => {
            const result = await clearExample().catch(() => null);
            if (!result?.ok) showFailure(result);
          })
        }
      >
        Clear examples and start
      </Button>
    </div>
  );
}
