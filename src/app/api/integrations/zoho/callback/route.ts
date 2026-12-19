import { ZOHO_CENTRE_IDS } from '@/lib/zoho';
import { finishConnect } from '@/server/auth/oauth-state';
import { centreFrom } from '@/server/integrations/zoho';
import { connectZoho } from '@/server/services/crm';

/** Zoho sends the user back here. It also says which data centre their account is in. */
export async function GET(request: Request) {
  return finishConnect(request, 'zoho', async ({ by, code, extra, params }) => {
    const chosen = ZOHO_CENTRE_IDS.find((id) => id === extra) ?? 'in';
    await connectZoho(by, centreFrom(params.get('accounts-server'), chosen), code);
    return 'zoho';
  });
}
