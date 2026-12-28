// How long the link in an invitation works: the page (Add user) and the server (api/_lib/accountLinks.ts) say the same.

import { parseDate } from './leave.js';

export const INVITE_HOURS = 72;
/** However late the start is, a link does not wait longer. */
const LONGEST_DAYS = 60;

/**
 * 72 hours from now (owner, 26.12.2026). For someone who starts later, 72 hours from the start date: the account is made
 * a few days before, and the person opens the invitation on their first day (28.12.2026).
 */
export function inviteExpires(startDate: string | null | undefined, now: Date): Date {
  const hours = INVITE_HOURS * 3600_000;
  const start = startDate ? parseDate(startDate) : null;
  const latest = now.getTime() + LONGEST_DAYS * 24 * 3600_000;
  return new Date(Math.max(now.getTime() + hours, start ? Math.min(start.getTime() + hours, latest) : 0));
}
