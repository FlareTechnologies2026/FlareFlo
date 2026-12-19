'use client';

import { Button } from '@/components/ui/button';

export default function AppError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="py-16">
      <h1 className="text-2xl font-bold">This page didn&apos;t load</h1>
      <p className="text-muted-foreground mt-2 mb-5">Your work is saved. Try again in a moment.</p>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}
