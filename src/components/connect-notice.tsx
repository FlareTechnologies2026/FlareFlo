'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { CONNECT_ERROR_TEXT, CONNECTED_TEXT } from '@/lib/connect';

/** Says how connecting a tool went, after the user comes back from the other site. */
export function ConnectNotice() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const connected = params.get('connected');
  const error = params.get('connect_error');

  useEffect(() => {
    if (!connected && !error) return;
    // The fixed id keeps React's double run in development from showing it twice.
    if (error)
      toast.error(CONNECT_ERROR_TEXT[error] ?? CONNECT_ERROR_TEXT.other, { id: 'connect' });
    else if (connected && CONNECTED_TEXT[connected]) {
      toast.success(CONNECTED_TEXT[connected], { id: 'connect' });
    }
    router.replace(pathname, { scroll: false });
  }, [connected, error, pathname, router]);

  return null;
}
