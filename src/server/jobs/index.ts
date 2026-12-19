import type { Agenda } from 'agenda';
import { failScoring, scoreLeads } from '@/server/services/scoring';
import { defineJob } from './agenda';

/** Called by the worker only. The web process just adds jobs. */
export function registerJobs(agenda: Agenda) {
  defineJob(agenda, 'score-leads', scoreLeads, failScoring);
}
