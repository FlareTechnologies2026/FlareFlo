'use server';

import { z } from 'zod';
import { CONNECT_PAGES } from '@/lib/connect';
import { runAction } from '@/server/action-result';
import { googleAuthUrl, GMAIL_COMPOSE } from '@/server/integrations/google-oauth';
import { requireRole } from './context';
import { beginConnect } from './oauth-state';

const page = z.enum(CONNECT_PAGES);

/** Returns the Google page where the user gives FlareFlo access to their Gmail. */
export async function startGmail(from: unknown) {
  return runAction(async () => {
    const { user, workspace } = await requireRole('admin');
    const who = { userId: user.id, workspaceId: workspace.id };
    const state = await beginConnect('gmail', who, page.parse(from));
    return { url: googleAuthUrl(state, [GMAIL_COMPOSE]) };
  });
}
