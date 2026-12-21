import type { Agenda } from 'agenda';
import { reportError } from '@/server/report';
import { deliverDue } from '@/server/services/delivery';
import { failNotice, notifyIntro } from '@/server/services/network';
import { checkAllWorkspaces, checkReplies, failCheck } from '@/server/services/replies';
import { failInvestors, failScoring, scoreInvestors, scoreLeads } from '@/server/services/scoring';
import { failWriting, writeMessages } from '@/server/services/writing';
import { beat } from '@/server/services/health';
import { purgeWorkspace } from '@/server/services/workspace-data';
import { defineJob } from './agenda';

const DELIVER_EVERY = '3 seconds';
const CHECK_REPLIES_EVERY = '15 minutes';
let delivering: Promise<void> | undefined;

/** Lets an email that is on its way to Gmail finish, so we know whether it got there. */
export const finishDelivery = async () => delivering;

/** Called by the worker only. The web process just adds jobs. */
export function registerJobs(agenda: Agenda) {
  defineJob(agenda, 'score-leads', scoreLeads, failScoring);
  defineJob(agenda, 'score-investors', scoreInvestors, failInvestors);
  defineJob(agenda, 'write-messages', writeMessages, failWriting);
  defineJob(agenda, 'check-replies', checkReplies, failCheck);
  defineJob(agenda, 'notify-intro', notifyIntro, failNotice);
  defineJob(agenda, 'purge-workspace', purgeWorkspace, async () => {});
  agenda.define('check-all-replies', () =>
    checkAllWorkspaces().catch((error: unknown) => reportError('Reply check failed', error)),
  );
  // One job looks after all email, so nothing is lost when a worker stops. A failed run is logged,
  // and the next one starts on time.
  agenda.define('deliver-messages', () => {
    delivering = deliverDue()
      .then(beat)
      .catch((error: unknown) => reportError('Delivery run failed', error));
    return delivering;
  });
}

/** Jobs that run on a timer. Starting two workers still gives one of each. */
export async function scheduleJobs(agenda: Agenda) {
  await agenda.every(DELIVER_EVERY, 'deliver-messages');
  await agenda.every(CHECK_REPLIES_EVERY, 'check-all-replies');
}
