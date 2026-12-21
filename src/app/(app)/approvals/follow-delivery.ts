import { toast } from 'sonner';
import { getDeliveryResult } from './actions';

const CHECK_MS = 1500;
const CHECKS = 16;

const openInGmail = (url: string) => ({
  label: 'Open in Gmail',
  onClick: () => window.open(url, '_blank', 'noopener,noreferrer'),
});

/** Waits for the worker to hand one message to Gmail, and says how it went. */
export async function followDelivery(itemId: string, name: string, refresh: () => void) {
  const id = toast.loading('Approved. Handing it to Gmail…');
  for (let i = 0; i < CHECKS; i++) {
    await new Promise((resolve) => setTimeout(resolve, CHECK_MS));
    const result = await getDeliveryResult(itemId).catch(() => null);
    if (!result?.ok) continue;
    const { status, held, viewUrl, error } = result.data;
    if (status === 'drafted') {
      toast.success(`Saved to your Gmail drafts for ${name}.`, {
        id,
        action: openInGmail(viewUrl),
      });
    } else if (status === 'sent') {
      toast.success(`Sent to ${name}.`, { id, action: openInGmail(viewUrl) });
    } else if (status === 'failed') {
      toast.error(error, { id });
    } else if (held) {
      toast.error('Gmail needs to be reconnected first. Nothing was lost.', { id });
    } else {
      continue;
    }
    refresh();
    return;
  }
  toast.info('Approved. Gmail is taking a while. "Show done" tells you when it is there.', { id });
}
