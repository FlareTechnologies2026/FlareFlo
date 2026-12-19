import { useCallback, useEffect, useRef, useState } from 'react';
import type { IcpForm } from '@/lib/icp';
import { saveAnswers } from './actions';

const DELAY_MS = 800;

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed';

/** Saves changed answers a moment after the last edit, one request at a time. */
export function useAutosave() {
  const [status, setStatus] = useState<SaveStatus>('idle');
  const unsaved = useRef<Partial<IcpForm>>({});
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
      const ok = await saveAnswers(patch).then(
        (result) => result.ok,
        () => false, // offline
      );
      // Keep failed answers for the next try, unless they were edited again meanwhile.
      if (!ok) unsaved.current = { ...patch, ...unsaved.current };
      setStatus(ok ? 'saved' : 'failed');
      return ok;
    });
    return running.current;
  }, []);

  const queue = useCallback(
    (patch: Partial<IcpForm>) => {
      unsaved.current = { ...unsaved.current, ...patch };
      setStatus('saving');
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, DELAY_MS);
    },
    [flush],
  );

  /** Forgets an unsaved answer, such as a link that isn't valid yet. */
  const drop = useCallback((key: keyof IcpForm) => {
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
