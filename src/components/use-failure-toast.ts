import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { toast } from 'sonner';

const FIX_LINK: Record<string, [label: string, href: string]> = {
  not_connected: ['Open Settings', '/settings#tools'],
  needs_reauth: ['Open Settings', '/settings#tools'],
  no_titles: ['Add them', '/ideal-customer'],
  no_sell: ['Add it', '/ideal-customer'],
  no_raise: ['Add it', '/investors'],
  no_booking_link: ['Open Settings', '/settings'],
};

/** Shows a plain error message, with a button to the page where the user can fix it. */
export function useFailureToast() {
  const router = useRouter();
  return useCallback(
    (result: { code: string; message: string } | null) => {
      if (!result) {
        toast.error("We couldn't reach FlareFlo. Check your connection.");
        return;
      }
      const [label, href] = FIX_LINK[result.code] ?? [];
      toast.error(
        result.message,
        label && href ? { action: { label, onClick: () => router.push(href) } } : undefined,
      );
    },
    [router],
  );
}
