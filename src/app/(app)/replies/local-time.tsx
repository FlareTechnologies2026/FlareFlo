'use client';

import { useSyncExternalStore } from 'react';

const never = () => () => {};

/** A date in the reader's own time zone. The server doesn't know it, so it renders nothing. */
export function LocalTime({ value }: { value: string }) {
  const text = useSyncExternalStore(
    never,
    () => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }),
    () => '',
  );
  return <time dateTime={value}>{text}</time>;
}
