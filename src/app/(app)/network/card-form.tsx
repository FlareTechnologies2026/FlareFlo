'use client';

import { LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm-provider';
import { Field } from '@/components/field';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useFailureToast } from '@/components/use-failure-toast';
import type { MyCard, ProfileInput } from '@/lib/network';
import { leaveClub, saveCard, showMyCard, suggestCategories } from './actions';

interface CardFormProps {
  card: MyCard | null;
  /** What we know already, for someone who hasn't joined. */
  start: ProfileInput;
}

export function CardForm({ card, start }: CardFormProps) {
  const confirm = useConfirm();
  const showFailure = useFailureToast();
  const [form, setForm] = useState<ProfileInput>(card ?? start);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [ideas, setIdeas] = useState<string[] | 'loading'>([]);
  const [busy, setBusy] = useState(false);

  const props = (key: keyof ProfileInput) => ({
    value: form[key],
    autoComplete: 'off',
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setForm((current) => ({ ...current, [key]: e.target.value }));
      setErrors((current) => ({ ...current, [key]: '' }));
    },
  });

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setIdeas([]);
    const result = await saveCard(form).catch(() => null);
    setBusy(false);
    if (result?.ok) {
      setErrors({});
      toast.success(card ? 'Your card is saved.' : 'Welcome to the club.');
      return;
    }
    if (result?.code === 'seat_taken') {
      setErrors({ category: result.message });
      document.getElementById('category')?.focus();
      setIdeas('loading');
      const { category, city, company, offer } = form;
      const found = await suggestCategories({ category, city, company, offer }).catch(() => null);
      setIdeas(found?.ok ? found.data : []);
      return;
    }
    if (result?.fieldErrors) {
      setErrors(result.fieldErrors);
      document.getElementById(Object.keys(result.fieldErrors)[0])?.focus();
      return;
    }
    showFailure(result);
  }

  async function show(visible: boolean) {
    const result = await showMyCard(visible).catch(() => null);
    if (!result?.ok) return showFailure(result);
    toast.success(visible ? 'Founders can see your card.' : 'Your card is hidden.');
  }

  async function leave() {
    const sure = await confirm({
      title: 'Leave the club?',
      text: 'Your card and all your 1:1 requests are deleted, and someone else can take your seat.',
      confirmLabel: 'Leave the club',
    });
    if (!sure) return;
    const result = await leaveClub().catch(() => null);
    if (!result?.ok) return showFailure(result);
    toast.success('You left the club.');
  }

  return (
    <Card className="min-w-0 shadow-none">
      <CardHeader>
        <CardTitle>
          <h2>{card ? 'Your founder card' : 'Join the club'}</h2>
        </CardTitle>
        <p className="text-muted-foreground text-sm break-words">
          {!card
            ? 'One seat per business category in each city. The first founder gets it.'
            : card.hasSeat
              ? `You hold the ${card.category} seat in ${card.city}.`
              : 'You have no seat right now. Save your card to claim one.'}
        </p>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} noValidate className="grid gap-4">
          <Field id="name" label="Your name" error={errors.name}>
            <Input maxLength={80} {...props('name')} />
          </Field>
          <Field id="company" label="Company" error={errors.company}>
            <Input maxLength={80} {...props('company')} />
          </Field>
          <Field id="city" label="City" error={errors.city}>
            <Input maxLength={60} placeholder="Pune" {...props('city')} />
          </Field>
          <div className="grid gap-2">
            <Field id="category" label="Business category" error={errors.category}>
              <Input maxLength={60} placeholder="B2B marketing agency" {...props('category')} />
            </Field>
            <div role="status" className="text-sm empty:hidden">
              {ideas === 'loading' ? (
                <span className="text-muted-foreground">Looking for free categories…</span>
              ) : (
                ideas.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground">Free in {form.city}:</span>
                    {ideas.map((idea) => (
                      <Button
                        key={idea}
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-auto py-1 whitespace-normal"
                        onClick={() => {
                          setForm((current) => ({ ...current, category: idea }));
                          setErrors({});
                          setIdeas([]);
                        }}
                      >
                        {idea}
                      </Button>
                    ))}
                  </div>
                )
              )}
            </div>
          </div>
          <Field id="offer" label="What can you help with?" error={errors.offer}>
            <Textarea rows={2} maxLength={300} {...props('offer')} />
          </Field>
          <Field id="ask" label="What are you looking for?" error={errors.ask}>
            <Textarea rows={2} maxLength={300} {...props('ask')} />
          </Field>
          <Field
            id="bookingUrl"
            label="Booking link"
            hint="Only founders you agree to meet can see this and your LinkedIn."
            error={errors.bookingUrl}
          >
            <Input type="url" placeholder="https://cal.com/you" {...props('bookingUrl')} />
          </Field>
          <Field id="linkedinUrl" label="LinkedIn" optional error={errors.linkedinUrl}>
            <Input
              type="url"
              placeholder="https://www.linkedin.com/in/you"
              {...props('linkedinUrl')}
            />
          </Field>
          <Button type="submit" disabled={busy}>
            {busy && <LoaderCircle aria-hidden="true" className="animate-spin" />}
            {card ? 'Save my card' : 'Claim my seat'}
          </Button>
        </form>
        {card && (
          <div className="mt-5 grid gap-3 border-t pt-4 text-sm">
            <label className="flex items-start gap-2.5">
              <Checkbox
                className="mt-0.5"
                checked={!card.visible}
                onCheckedChange={(on) => show(on !== true)}
              />
              <span>
                <span className="font-semibold">Hide my card</span>
                <span className="text-muted-foreground block">
                  You keep your seat, but nobody sees you in the list.
                </span>
              </span>
            </label>
            <Button
              variant="link"
              className="text-ink h-auto justify-self-start p-0 underline"
              onClick={leave}
            >
              Leave the club
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
