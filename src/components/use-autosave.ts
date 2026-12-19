import { useCallback, useEffect, useRef, useState } from 'react';

const DELAY_MS = 800;

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed';

export const SAVE_STATUS_TEXT: Record<SaveStatus, string> = {
  idle: '',
  saving: 'Saving…',
  saved: 'Saved',
  failed: 'Not saved. We try again when you change something.',
};

/**
 * Saves changed answers a moment after the last edit, one request at a time.
 * `save` must be the same function on every render.
 */
export function useAutosave<T extends object>(
  save: (patch: Partial<T>) => Promise<{ ok: boolean }>,
) {
  const [status, setStatus] = useState<SaveStatus>('idle');
  const unsaved = useRef<Partial<T>>({});
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const running = useRef<Promise<boolean>>(Promise.resolve(true));

  /** Saves everything now. Resolves to false if something could not be saved. */
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    running.current = running.current.then(async () => {
      const patch = unsaved.current;
      if (!Object.keys(patch).length) {
        setStatus((current) => (current === 'saving' ? 'idle' : current));
        return true;
      }
      unsaved.current = {};
      setStatus('saving');
      const ok = await save(patch).then(
        (result) => result.ok,
        () => false, // offline
      );
      // Keep failed answers for the next try, unless they were edited again meanwhile.
      if (!ok) unsaved.current = { ...patch, ...unsaved.current };
      setStatus(ok ? 'saved' : 'failed');
      return ok;
    });
    return running.current;
  }, [save]);

  const queue = useCallback(
    (patch: Partial<T>) => {
      unsaved.current = { ...unsaved.current, ...patch };
      setStatus('saving');
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, DELAY_MS);
    },
    [flush],
  );

  /** Forgets an unsaved answer, such as a link that isn't valid yet. */
  const drop = useCallback((key: keyof T) => {
    delete unsaved.current[key];
  }, []);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (Object.keys(unsaved.current).length) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      void flush(); // moving to another page in the app
    };
  }, [flush]);

  return { status, queue, drop, flush };
}
