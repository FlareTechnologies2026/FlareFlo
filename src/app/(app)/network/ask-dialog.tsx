'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Field } from '@/components/field';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useFailureToast } from '@/components/use-failure-toast';
import { MAX_NOTE, type FounderCard } from '@/lib/network';
import { askForIntro } from './actions';

export function AskDialog({ founder, topic }: { founder: FounderCard; topic: string }) {
  const showFailure = useFailureToast();
  const firstName = founder.name.split(' ')[0];
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(
    `Hi ${firstName}, I'd love 20 minutes to swap notes on ${topic}.`,
  );

  async function send(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    const result = await askForIntro(founder.id, note).catch(() => null);
    setBusy(false);
    if (!result?.ok) return showFailure(result);
    setOpen(false);
    toast.success(`Sent. You see ${firstName}'s booking link here when they accept.`);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" aria-label={`Ask ${founder.name} for a 1:1`}>
          Ask for a 1:1
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form onSubmit={send} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Ask {founder.name} for a 1:1</DialogTitle>
            <DialogDescription>
              Only the two of you can read this note. If they accept, you see each other&apos;s
              booking link and LinkedIn.
            </DialogDescription>
          </DialogHeader>
          <Field
            id="intro-note"
            label="Your note"
            hint={`${note.length} of ${MAX_NOTE} characters`}
          >
            <Textarea
              rows={4}
              required
              maxLength={MAX_NOTE}
              value={note}
              onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setNote(e.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !note.trim()}>
              Send request
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
