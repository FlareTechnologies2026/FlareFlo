'use client';

import { useState, useTransition } from 'react';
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
import { Input } from '@/components/ui/input';
import { addLead } from './actions';

export function AddLead({ onAdded }: { onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    startTransition(async () => {
      const result = await addLead(input);
      setErrors(result.ok ? {} : (result.fieldErrors ?? {}));
      if (!result.ok) {
        if (!result.fieldErrors) toast.error(result.message);
        return;
      }
      setOpen(false);
      toast.success(`${input.name} was added.`);
      onAdded();
    });
  }

  function onOpenChange(next: boolean) {
    setOpen(next);
    setErrors({});
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline">Add someone</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add someone by hand</DialogTitle>
          <DialogDescription>For people you found somewhere else.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="grid gap-4">
          <Field id="lead-name" label="Name" error={errors.name}>
            <Input name="name" maxLength={200} autoComplete="off" />
          </Field>
          <Field id="lead-title" label="Job title" optional error={errors.title}>
            <Input name="title" maxLength={200} autoComplete="off" />
          </Field>
          <Field id="lead-company" label="Company" error={errors.company}>
            <Input name="company" maxLength={200} autoComplete="off" />
          </Field>
          <Field id="lead-linkedin" label="LinkedIn link" optional error={errors.linkedinUrl}>
            <Input name="linkedinUrl" type="url" autoComplete="off" />
          </Field>
          <Field id="lead-email" label="Email" optional error={errors.email}>
            <Input name="email" type="email" autoComplete="off" />
          </Field>
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? 'Adding…' : 'Add to list'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
