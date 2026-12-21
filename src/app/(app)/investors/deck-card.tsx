'use client';

import { cn } from 'cn';
import { FileUp, LoaderCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useFailureToast } from '@/components/use-failure-toast';
import { MAX_DECK_BYTES, type DeckFeedback, type DeckView } from '@/lib/raise';
import { checkDeck } from './actions';

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

interface DeckCardProps {
  /** The newest first. */
  decks: DeckView[];
  saveFirst: () => Promise<boolean>;
}

export function DeckCard({ decks, saveFirst }: DeckCardProps) {
  const router = useRouter();
  const showFailure = useFailureToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'uploading' | 'checking' | null>(null);
  const [over, setOver] = useState(false);
  const [error, setError] = useState('');
  const [latest, ...older] = decks;

  async function upload(file: File | undefined) {
    if (!file || busy) return;
    setError('');
    if (file.size > MAX_DECK_BYTES) {
      return setError('That file is over 20 MB. Export a smaller PDF.');
    }
    if (file.type !== 'application/pdf') {
      return setError('That file is not a PDF. Export your deck as a PDF first.');
    }
    setBusy('uploading');
    try {
      const response = await fetch('/api/decks', {
        method: 'POST',
        headers: {
          'content-type': 'application/pdf',
          'x-file-name': encodeURIComponent(file.name),
        },
        body: file,
      });
      const answer = await response.json();
      if (response.ok) {
        toast.success(`Read ${answer.pages} slides. Press "Check my deck".`);
        router.refresh();
      } else {
        setError(answer.message);
      }
    } catch {
      setError("We couldn't upload that file. Check your connection and try again.");
    }
    setBusy(null);
  }

  async function check() {
    setBusy('checking');
    const result = (await saveFirst()) ? await checkDeck(latest.id).catch(() => null) : undefined;
    setBusy(null);
    if (result === undefined) return;
    router.refresh();
    if (!result?.ok) return showFailure(result);
    toast.success('Deck checked.');
  }

  return (
    <Card className="shadow-none">
      <CardHeader>
        <CardTitle>
          <h2>Your pitch deck</h2>
        </CardTitle>
        <p className="text-muted-foreground text-sm">
          Upload a PDF. Claude reads it and tells you what to fix before investors see it.
        </p>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div>
          <button
            type="button"
            aria-describedby={error ? 'deck-error' : undefined}
            disabled={busy !== null}
            onClick={() => input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              void upload(e.dataTransfer.files[0]);
            }}
            className={cn(
              'focus-visible:ring-ring/50 grid w-full justify-items-center gap-1 rounded-lg border border-dashed px-4 py-6 text-center outline-none focus-visible:ring-[3px]',
              over ? 'border-red bg-soft' : 'hover:bg-soft',
            )}
          >
            {busy === 'uploading' ? (
              <LoaderCircle aria-hidden="true" className="size-5 animate-spin" />
            ) : (
              <FileUp aria-hidden="true" className="size-5" />
            )}
            <span className="max-w-full font-semibold break-words">
              {busy === 'uploading'
                ? 'Reading your deck…'
                : (latest?.fileName ?? 'Choose your deck (PDF)')}
            </span>
            <span className="text-muted-foreground text-sm">
              {latest
                ? `Version ${latest.version} · ${latest.pages} slides. Click or drop to replace it.`
                : 'Or drop it here. 20 MB at most.'}
            </span>
          </button>
          <input
            ref={input}
            type="file"
            accept="application/pdf"
            aria-label="Pitch deck"
            className="sr-only"
            tabIndex={-1}
            onChange={(e) => {
              void upload(e.target.files?.[0]);
              e.target.value = ''; // so the same file can be chosen again
            }}
          />
          {error && (
            <p id="deck-error" role="alert" className="text-red mt-2 text-sm">
              {error}
            </p>
          )}
        </div>
        {latest && (
          <div className="flex flex-wrap items-center gap-4">
            <Button size="sm" onClick={check} disabled={busy !== null}>
              {busy === 'checking' && <LoaderCircle aria-hidden="true" className="animate-spin" />}
              {busy === 'checking'
                ? 'Reading it…'
                : latest.feedback
                  ? 'Check it again'
                  : 'Check my deck'}
            </Button>
            <a
              href={`/api/decks/${latest.id}`}
              className="text-sm font-medium underline underline-offset-4"
            >
              Download
            </a>
          </div>
        )}
        {latest?.feedback && (
          <div className="border-t pt-4">
            <Feedback feedback={latest.feedback} />
          </div>
        )}
        {older.length > 0 && (
          <details className="border-t pt-4 text-sm">
            <summary className="cursor-pointer font-medium">
              Previous versions ({older.length})
            </summary>
            <ul className="mt-3 divide-y border-y">
              {older.map((deck) => (
                <li key={deck.id} className="grid gap-3 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="min-w-0 break-words">
                      Version {deck.version} · {deck.fileName}{' '}
                      <span className="text-muted-foreground">{day(deck.uploadedAt)}</span>
                    </span>
                    <a href={`/api/decks/${deck.id}`} className="underline underline-offset-4">
                      Download
                    </a>
                  </div>
                  {deck.feedback && <Feedback feedback={deck.feedback} small />}
                </li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}

function Feedback({ feedback, small }: { feedback: DeckFeedback; small?: boolean }) {
  return (
    <div className="grid gap-4">
      <div className="flex items-center gap-4">
        <p className="shrink-0 font-extrabold tracking-tight tabular-nums">
          <span className={small ? 'text-2xl' : 'text-5xl'}>{feedback.score}</span>
          <span className="text-muted-foreground text-lg">/10</span>
        </p>
        <p>{feedback.oneLine}</p>
      </div>
      <Points title="What works" points={feedback.strengths} />
      <Points title="Fix before sending" points={feedback.fixes} />
    </div>
  );
}

function Points({ title, points }: { title: string; points: string[] }) {
  if (!points.length) return null;
  return (
    <div className="text-sm">
      <h3 className="font-semibold">{title}</h3>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {points.map((point, i) => (
          <li key={i}>{point}</li>
        ))}
      </ul>
    </div>
  );
}
