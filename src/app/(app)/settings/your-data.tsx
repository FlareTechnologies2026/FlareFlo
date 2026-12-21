'use client';

import { useState } from 'react';
import { Field } from '@/components/field';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useFailureToast } from '@/components/use-failure-toast';
import { deleteThisWorkspace } from './actions';

/** Only the owner sees this. */
export function YourData({ workspaceName }: { workspaceName: string }) {
  const showFailure = useFailureToast();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function remove(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    const result = await deleteThisWorkspace(name).catch(() => null);
    if (result?.ok) {
      // A full load, so nothing of the workspace stays in memory.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign('/sign-in');
      return;
    }
    setBusy(false);
    if (result?.code === 'wrong_name') setError(result.message);
    else showFailure(result);
  }

  return (
    <Card className="shadow-none">
      <CardHeader>
        <CardTitle>
          <h2>Your data</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-[60ch]">
            <strong className="block">Export my data</strong>
            Everything in this workspace as one JSON file. Pitch decks are on the Raise money page.
          </p>
          <Button asChild variant="outline" size="sm">
            <a href="/api/export" download>
              Download
            </a>
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-5">
          <p className="max-w-[60ch]">
            <strong className="block">Delete workspace</strong>
            Deletes all people, messages, replies and decks for your whole team, and disconnects
            Gmail and Zoho.
          </p>
          <Dialog
            onOpenChange={() => {
              setName('');
              setError('');
            }}
          >
            <DialogTrigger asChild>
              <Button variant="outline" size="sm" className="text-red">
                Delete workspace
              </Button>
            </DialogTrigger>
            <DialogContent>
              <form onSubmit={remove} className="grid gap-4">
                <DialogHeader>
                  <DialogTitle>Delete {workspaceName}?</DialogTitle>
                  <DialogDescription>
                    This can&apos;t be undone, and it is for your whole team. Emails that are in
                    Gmail stay there. Your card in the founders&apos; club stays too: leave the club
                    on Meet founders if you want it gone.
                  </DialogDescription>
                </DialogHeader>
                <Field id="confirm-name" label={`Type "${workspaceName}"`} error={error}>
                  <Input
                    autoComplete="off"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setError('');
                    }}
                  />
                </Field>
                <DialogFooter>
                  <Button type="submit" disabled={busy || !name.trim()}>
                    {busy ? 'Deleting…' : 'Delete everything'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      </CardContent>
    </Card>
  );
}
