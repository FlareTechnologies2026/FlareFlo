'use server';

import { z } from 'zod';
import { CONNECT_PAGES } from '@/lib/connect';
import { ZOHO_CENTRE_IDS } from '@/lib/zoho';
import { runAction } from '@/server/action-result';
import { googleAuthUrl } from '@/server/integrations/google-oauth';
import { zohoAuthUrl } from '@/server/integrations/zoho';
import { beginTracking, scopesToAsk } from '@/server/services/mailboxes';
import { requestCheck } from '@/server/services/replies';
import { requireRole } from './context';
import { beginConnect } from './oauth-state';

const page = z.enum(CONNECT_PAGES);

/** Returns the Google page where the user gives FlareFlo access to their Gmail. */
export async function startGmail(from: unknown) {
  return runAction(async () => {
    const { user, workspace } = await requireRole('admin');
    const who = { userId: user.id, workspaceId: workspace.id };
    const state = await beginConnect('gmail', who, page.parse(from));
    return { url: googleAuthUrl(state, await scopesToAsk(who)) };
  });
}

/** Asks Google only for what is missing. What the user gave before stays. No `url`: it is on. */
export async function startTracking() {
  return runAction(async () => {
    const { user, workspace } = await requireRole('admin');
    const who = { userId: user.id, workspaceId: workspace.id };
    const ask = await beginTracking(who);
    if (!ask) {
      await requestCheck(who);
      return { url: null };
    }
    const state = await beginConnect('gmail', who, '/replies', 'tracking');
    return { url: googleAuthUrl(state, ask.scopes, ask.address) };
  });
}

export async function startZoho(centre: unknown) {
  return runAction(async () => {
    const { user, workspace } = await requireRole('admin');
    const chosen = z.enum(ZOHO_CENTRE_IDS).parse(centre);
    const who = { userId: user.id, workspaceId: workspace.id };
    const state = await beginConnect('zoho', who, '/settings', chosen);
    return { url: zohoAuthUrl(state, chosen) };
  });
}
