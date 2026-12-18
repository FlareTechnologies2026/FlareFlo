'use client';

import { cn } from 'cn';
import { LoaderCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Field } from '@/components/field';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { DRAFT_FIELDS, pickForEmpty, SIZES, splitList, type IcpForm, type Size } from '@/lib/icp';
import { httpsUrl } from '@/lib/settings-schema';
import { suggestAnswers } from './actions';
import { useAutosave, type SaveStatus } from './use-autosave';

type TextKey = Exclude<keyof IcpForm, 'sizes'>;

interface Question {
  key: TextKey;
  label: string;
  hint?: string;
  long?: boolean;
  optional?: boolean;
  type?: 'url';
}

const BEFORE_SIZE: Question[] = [
  {
    key: 'sell',
    label: 'What do you sell, in one sentence?',
    hint: 'Write it the way you would say it to a friend. Then press "Fill the rest for me".',
    long: true,
  },
  {
    key: 'industries',
    label: 'Which industries are your best customers in?',
    hint: 'Separate with commas. Example: SaaS, Fintech, Healthcare',
  },
  { key: 'places', label: 'Which countries or cities?', hint: 'Separate with commas.' },
];

const AFTER_SIZE: Question[] = [
  {
    key: 'titles',
    label: 'Who signs the cheque? (job titles)',
    hint: 'Example: Founder, CEO, Head of Sales',
  },
  { key: 'problem', label: 'What problem do you solve for them?', long: true },
  {
    key: 'signals',
    label: 'What shows a company needs you right now?',
    hint: 'Example: just raised money, hiring sales people, new website',
    optional: true,
  },
  {
    key: 'proof',
    label: 'Your best proof',
    hint: 'A real result for a real client. FlareFlo uses it in messages.',
    optional: true,
  },
  {
    key: 'exclude',
    label: 'Who should we never contact?',
    hint: 'Company names, separated by commas: current clients, competitors.',
    optional: true,
  },
  {
    key: 'bookingUrl',
    label: 'Where should interested people book a call?',
    hint: 'Your Calendly or booking link.',
    type: 'url',
  },
];

const STATUS_TEXT: Record<SaveStatus, string> = {
  idle: '',
  saving: 'Saving…',
  saved: 'Saved',
  failed: 'Not saved. We try again when you change something.',
};

const linkError = (value: string) => httpsUrl.safeParse(value).error?.issues[0]?.message;

function Numbered({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <>
      <span className="bg-soft text-muted-foreground mr-2 inline-grid size-6 place-items-center rounded-sm text-xs tabular-nums">
        {n}
      </span>
      {children}
    </>
  );
}

export function IcpQuestions({ initial }: { initial: IcpForm }) {
  const router = useRouter();
  const { status, queue, drop, flush } = useAutosave();
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<TextKey, string>>>({});
  const [busy, setBusy] = useState<'drafting' | 'leaving' | null>(null);

  // Claude takes a few seconds. This lets us see what was typed in the meantime.
  const latest = useRef(form);
  useEffect(() => {
    latest.current = form;
  }, [form]);

  function change(patch: Partial<IcpForm>) {
    setForm((current) => ({ ...current, ...patch }));
    queue(patch);
  }

  function changeText(key: TextKey, value: string) {
    setErrors((current) => ({ ...current, [key]: undefined }));
    if (key === 'bookingUrl' && linkError(value)) {
      drop(key); // half-typed: don't save it yet
      setForm((current) => ({ ...current, [key]: value }));
    } else {
      change({ [key]: value });
    }
  }

  function toggleSize(size: Size) {
    const on = form.sizes.includes(size);
    change({ sizes: on ? form.sizes.filter((s) => s !== size) : [...form.sizes, size] });
  }

  async function fillTheRest() {
    if (DRAFT_FIELDS.every((key) => form[key].trim())) {
      toast.info('Nothing left to fill in. Clear an answer to get a new idea for it.');
      return;
    }
    setBusy('drafting');
    const result = await suggestAnswers(form.sell).catch(() => null);
    setBusy(null);
    if (!result?.ok) {
      toast.error(result?.message ?? "We couldn't reach FlareFlo. Check your connection.");
      return;
    }
    const filled = pickForEmpty(latest.current, result.data);
    change(filled);
    if (filled.titles) setErrors((current) => ({ ...current, titles: undefined }));
    toast.success('Filled in. Check each answer and change anything.');
  }

  async function saveAndFindBuyers() {
    const found: typeof errors = {
      titles: splitList(form.titles).length ? undefined : 'Add the job titles you sell to first.',
      bookingUrl: linkError(form.bookingUrl),
    };
    setErrors(found);
    const firstBad = (['titles', 'bookingUrl'] as const).find((key) => found[key]);
    if (firstBad) {
      document.getElementById(firstBad)?.focus();
      return;
    }
    setBusy('leaving');
    if (await flush()) {
      router.push('/leads');
    } else {
      setBusy(null);
      toast.error("We couldn't save your answers. Try again in a moment.");
    }
  }

  const ask = (question: Question, n: number) => {
    const { key, label, hint, long, optional, type } = question;
    const props = {
      value: form[key],
      maxLength: 1000,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        changeText(key, e.target.value),
      onBlur: () => {
        if (key === 'bookingUrl') {
          setErrors((current) => ({ ...current, bookingUrl: linkError(form.bookingUrl) }));
        }
      },
    };
    return (
      <Field
        key={key}
        id={key}
        label={<Numbered n={n}>{label}</Numbered>}
        hint={hint}
        optional={optional}
        error={errors[key]}
      >
        {long ? <Textarea rows={2} {...props} /> : <Input type={type ?? 'text'} {...props} />}
      </Field>
    );
  };

  return (
    <>
      <PageHeader
        kicker="Step 1 · Get customers"
        title="Who do you sell to?"
        subtitle="10 quick answers. FlareFlo uses them to find people and write every message."
        action={
          <Button
            variant="outline"
            onClick={fillTheRest}
            disabled={!form.sell.trim() || busy !== null}
          >
            {busy === 'drafting' && <LoaderCircle aria-hidden="true" className="animate-spin" />}
            {busy === 'drafting' ? 'Filling in…' : 'Fill the rest for me'}
          </Button>
        }
      />
      <Card className="shadow-none">
        <CardContent className="grid gap-7">
          {BEFORE_SIZE.map((question, i) => ask(question, i + 1))}
          <div role="group" aria-labelledby="sizes-label" className="grid gap-2">
            <span id="sizes-label" className="text-sm font-semibold">
              <Numbered n={4}>How big are their companies? (employees)</Numbered>
            </span>
            <div className="flex flex-wrap gap-2">
              {SIZES.map((size) => {
                const on = form.sizes.includes(size);
                return (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleSize(size)}
                    className={cn(
                      'focus-visible:ring-ring/50 rounded-full border px-3.5 py-1.5 text-sm font-medium tabular-nums outline-none focus-visible:ring-[3px]',
                      on ? 'border-ink bg-ink text-background' : 'hover:bg-soft',
                    )}
                  >
                    {size}
                  </button>
                );
              })}
            </div>
          </div>
          {AFTER_SIZE.map((question, i) => ask(question, i + 5))}
        </CardContent>
      </Card>
      <div className="bg-background sticky bottom-0 flex flex-wrap items-center justify-end gap-4 py-4">
        <p
          role="status"
          className={cn('text-sm', status === 'failed' ? 'text-red' : 'text-muted-foreground')}
        >
          {STATUS_TEXT[status]}
        </p>
        <Button onClick={saveAndFindBuyers} disabled={busy !== null}>
          {busy === 'leaving' ? 'Saving…' : 'Save and find buyers'}
        </Button>
      </div>
    </>
  );
}
