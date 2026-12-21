'use client';

import { LoaderCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { useAutosave } from '@/components/use-autosave';
import { useFailureToast } from '@/components/use-failure-toast';
import type { DeckView, RaiseForm } from '@/lib/raise';
import type { LeadList } from '@/server/services/leads';
import type { BatchProgress } from '@/server/services/writing';
import { findInvestors, saveRaiseAnswers } from './actions';
import { DeckCard } from './deck-card';
import { InvestorTable } from './investor-table';
import { RaiseAnswers, type RaiseErrors } from './raise-answers';

const MISSING = {
  company: 'Write your company name first. It goes in the emails.',
  what: 'Write what you do first. We need it to judge who fits.',
};

interface RaiseMoneyProps {
  initial: RaiseForm;
  decks: DeckView[];
  list: LeadList;
  batch: BatchProgress | null;
}

export function RaiseMoney({ initial, decks, list, batch }: RaiseMoneyProps) {
  const router = useRouter();
  const showFailure = useFailureToast();
  const { status, queue, flush } = useAutosave<RaiseForm>(saveRaiseAnswers);
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<RaiseErrors>({});
  const [finding, setFinding] = useState(false);

  function change(patch: Partial<RaiseForm>) {
    setForm((current) => ({ ...current, ...patch }));
    setErrors((current) => ({
      company: patch.company ? undefined : current.company,
      what: patch.what ? undefined : current.what,
    }));
    queue(patch);
  }

  /** What Claude and Apollo get must be what is on the screen. */
  async function saveFirst() {
    if (await flush()) return true;
    toast.error("We couldn't save your answers. Try again in a moment.");
    return false;
  }

  /** Shows what is missing next to the question. */
  function has(...keys: (keyof typeof MISSING)[]) {
    const missing = keys.filter((key) => !form[key].trim());
    setErrors(Object.fromEntries(missing.map((key) => [key, MISSING[key]])));
    if (missing.length) document.getElementById(missing[0])?.focus();
    return !missing.length;
  }

  async function find() {
    if (!has('what')) return;
    setFinding(true);
    const result = (await saveFirst()) ? await findInvestors().catch(() => null) : undefined;
    setFinding(false);
    if (result === undefined) return;
    router.refresh();
    if (!result?.ok) return showFailure(result);
    const { added } = result.data;
    if (added) {
      toast.success(`Found ${added} new ${added === 1 ? 'investor' : 'investors'}. Checking fit…`);
    } else {
      toast.info('No new investors found. Try a broader sector or more places.');
    }
  }

  return (
    <>
      <PageHeader
        kicker="Find investors"
        title="Raise money"
        subtitle="Investors who back companies like yours, and a plain reason why each one fits."
      />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <RaiseAnswers form={form} onChange={change} status={status} errors={errors} />
        <div className="grid min-w-0 gap-4">
          <DeckCard decks={decks} saveFirst={saveFirst} />
          <section className="bg-ink text-background flex flex-wrap items-center justify-between gap-4 rounded-xl p-6">
            <div className="min-w-0 flex-1 basis-56">
              <h2 className="text-lg font-bold">Find investors</h2>
              <p className="mt-1 text-sm opacity-75">
                Partners at funds and angels in the places you chose, from your Apollo account.
              </p>
            </div>
            <Button onClick={find} disabled={finding}>
              {finding && <LoaderCircle aria-hidden="true" className="animate-spin" />}
              {finding ? 'Searching…' : list.total ? 'Find more investors' : 'Find investors'}
            </Button>
          </section>
        </div>
      </div>
      {list.total > 0 && (
        <InvestorTable
          list={list}
          batch={batch}
          saveFirst={saveFirst}
          canWrite={() => has('company', 'what')}
        />
      )}
      <p className="text-muted-foreground mt-4 text-sm">
        FlareFlo never sends your deck to anyone automatically. Every investor email waits for your
        OK.
      </p>
    </>
  );
}
