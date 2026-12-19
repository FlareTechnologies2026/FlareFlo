import { finishConnect } from '@/server/auth/oauth-state';
import { connectGmail } from '@/server/services/mailboxes';

/** Google sends the user back here after they give access to Gmail. */
export async function GET(request: Request) {
  return finishConnect(request, 'gmail', async ({ by, code }) => {
    await connectGmail(by, code);
    return 'gmail';
  });
}
