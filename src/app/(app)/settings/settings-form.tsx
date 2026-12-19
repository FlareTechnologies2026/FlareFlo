'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm-provider';
import { Field } from '@/components/field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import type { SettingsInput } from '@/lib/settings-schema';
import { saveSettings } from './actions';

const ON_APPROVE = [
  ['draft', 'Save to Gmail drafts', 'You send it from Gmail yourself.'],
  [
    'send',
    'Send right away',
    'It goes out from your Gmail after you approve, one every 20 to 60 seconds.',
  ],
] as const;

export function SettingsForm({ initial }: { initial: SettingsInput }) {
  const confirm = useConfirm();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    if (input.onApprove === 'send' && initial.onApprove !== 'send') {
      const ok = await confirm({
        title: 'Send emails right away?',
        text: 'From now on, approving an email sends it from your Gmail. You can’t take it back after that. Emails you approved before stay drafts.',
        confirmLabel: 'Yes, send when I approve',
      });
      if (!ok) return;
    }
    startTransition(async () => {
      const result = await saveSettings(input);
      setErrors(result.ok ? {} : (result.fieldErrors ?? {}));
      if (result.ok) toast.success('Settings saved.');
      else toast.error(result.message);
    });
  }

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-6">
      <div className="grid gap-6 md:grid-cols-2">
        <Field id="name" label="Workspace name" error={errors.name}>
          <Input name="name" defaultValue={initial.name} maxLength={80} />
        </Field>
        <Field id="senderName" label="Sign messages as" error={errors.senderName}>
          <Input name="senderName" defaultValue={initial.senderName} maxLength={80} />
        </Field>
        <Field
          id="bookingUrl"
          label="Booking link"
          hint="Your Calendly or other booking page. It must start with https://"
          error={errors.bookingUrl}
        >
          <Input name="bookingUrl" type="url" defaultValue={initial.bookingUrl} />
        </Field>
        <Field
          id="dailySendCap"
          label="Most emails to send in a day"
          hint="50 is a safe start. Sending too many can land you in spam."
          error={errors.dailySendCap}
        >
          <Input
            name="dailySendCap"
            type="number"
            min={1}
            max={2000}
            defaultValue={initial.dailySendCap}
          />
        </Field>
      </div>
      <fieldset>
        <legend className="mb-3 text-sm font-semibold">When you approve an email</legend>
        <RadioGroup name="onApprove" defaultValue={initial.onApprove}>
          {ON_APPROVE.map(([value, label, hint]) => (
            <div key={value} className="flex items-start gap-3">
              <RadioGroupItem value={value} id={`onApprove-${value}`} className="mt-0.5" />
              <Label htmlFor={`onApprove-${value}`} className="grid gap-1 font-medium">
                {label}
                <span className="text-muted-foreground font-normal">{hint}</span>
              </Label>
            </div>
          ))}
        </RadioGroup>
      </fieldset>
      <Field
        id="emailFooter"
        label="Email footer"
        optional
        hint="Your company address and an opt-out line help you stay within anti-spam law."
        error={errors.emailFooter}
      >
        <Textarea name="emailFooter" rows={3} defaultValue={initial.emailFooter} maxLength={1000} />
      </Field>
      <Button type="submit" disabled={pending} className="justify-self-start">
        {pending ? 'Saving…' : 'Save settings'}
      </Button>
    </form>
  );
}
