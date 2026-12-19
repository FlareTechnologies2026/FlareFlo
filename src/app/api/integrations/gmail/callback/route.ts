import { finishConnect } from '@/server/auth/oauth-state';
import { connectGmail } from '@/server/services/mailboxes';
import { requestCheck } from '@/server/services/replies';

/** Google sends the user back here after they give access to Gmail. */
export async function GET(request: Request) {
  return finishConnect(request, 'gmail', async ({ by, code, extra }) => {
    const tracking = extra === 'tracking';
    await connectGmail(by, code, tracking);
    if (!tracking) return 'gmail';
    await requestCheck(by);
    return 'tracking';
  });
}
