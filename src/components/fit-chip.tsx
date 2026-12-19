import { cn } from 'cn';

const LOOK: Record<string, string> = {
  hot: 'bg-red/10 text-red',
  warm: 'bg-warn/10 text-warn',
  strong: 'bg-red/10 text-red',
  good: 'bg-warn/10 text-warn',
};

/** hot, warm or cold for customers. strong, good or maybe for investors. */
export function FitChip({ fit }: { fit: string }) {
  return (
    <span
      className={cn(
        'inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize',
        LOOK[fit] ?? 'bg-soft text-muted-foreground',
      )}
    >
      {fit}
    </span>
  );
}
