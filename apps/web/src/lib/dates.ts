import 'server-only';
import { isoDateAt } from '@duka/ledger';

/** Today's calendar date in a time zone. Server-only: pages using it render per request. */
export function todayIn(timeZone: string): string {
  return isoDateAt(Date.now(), timeZone);
}
