import { cloneElement } from 'react';

interface FieldProps {
  id: string;
  label: React.ReactNode;
  hint?: string;
  error?: string;
  optional?: boolean;
  /** One input. It gets the id and the aria attributes. */
  children: React.ReactElement<React.ComponentProps<'input'>>;
}

export function Field({ id, label, hint, error, optional, children }: FieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className="grid content-start gap-2">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
        {optional && <span className="text-muted-foreground ml-2 font-normal">Optional</span>}
      </label>
      {cloneElement(children, {
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': [errorId, hintId].filter(Boolean).join(' ') || undefined,
      })}
      {error && (
        <p id={errorId} className="text-red text-sm">
          {error}
        </p>
      )}
      {hint && (
        <p id={hintId} className="text-muted-foreground text-sm">
          {hint}
        </p>
      )}
    </div>
  );
}
