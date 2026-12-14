// Out of office in Leave (13.12.2026, owner's request): with a request the person may choose a colleague who takes
// over their e-mails and switch on an automatic reply. Once the leave is approved the server sets the reply in the
// company mail (dhosting API, api/_lib/awayMail.ts) with the dates of the leave, so the mail server itself switches
// it on on the first day and off after the last one. Cancelling approved leave switches it off. README "Leave".

import { isWorkingType, type LeaveType } from './leave.js';

/** Remote work is not an absence: no out-of-office reply (the person works and answers e-mails). */
export const awayAllowed = (type: LeaveType): boolean => !isWorkingType(type);

export const AWAY_MESSAGE_MAX = 2000;
export const AWAY_SUBJECT = 'Out of office / Nieobecność';

const PL_DATE = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const EN_DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const at = (iso: string) => new Date(`${iso}T00:00:00Z`);

/**
 * The suggested reply, Polish then English: until when the person is away and whom to write to. Written in a neutral
 * form ("jestem poza biurem"), so it fits everyone. The person can change it before sending the request.
 */
export function defaultAwayMessage(opts: { name: string; end: string; delegate?: { name: string; email: string } | null }): string {
  const { name, end, delegate } = opts;
  const pl = [
    'Dzień dobry,',
    '',
    `do ${PL_DATE.format(at(end))} włącznie jestem poza biurem i mam ograniczony dostęp do poczty.`,
    delegate ? `W pilnych sprawach proszę pisać do: ${delegate.name}, ${delegate.email}.` : 'Odpowiem po powrocie.',
  ];
  const en = [
    'Hello,',
    '',
    `I am out of the office until ${EN_DATE.format(at(end))} with limited access to e-mail.`,
    delegate ? `For anything urgent, please write to ${delegate.name}, ${delegate.email}.` : 'I will reply when I am back.',
  ];
  return [...pl, '', ...en, '', 'Pozdrawiam / Best regards', name, 'Nutri Partners'].join('\n');
}

/** What is wrong with the out-of-office part of a request, or null. */
export function awayProblem(opts: { type: LeaveType; autoReply: boolean; message: string | null; delegateId: string | null; ownerId: string }): string | null {
  if (!awayAllowed(opts.type) && (opts.autoReply || opts.delegateId)) return 'Remote work needs no out-of-office reply.';
  if (opts.delegateId && opts.delegateId === opts.ownerId) return 'Choose a colleague, not yourself.';
  if (opts.autoReply && !opts.message?.trim()) return 'Write the out-of-office reply.';
  if ((opts.message?.length ?? 0) > AWAY_MESSAGE_MAX) return `The out-of-office reply is too long (up to ${AWAY_MESSAGE_MAX} characters).`;
  return null;
}

/**
 * Which approved leave of a person the reply in the mailbox should show: the earliest one that has not ended (the mail
 * server holds one reply per mailbox). Ties: the one created first.
 */
export function awayTarget<T extends { start: string; end: string; createdAt: string }>(approved: readonly T[], today: string): T | null {
  const open = approved.filter((r) => r.end >= today).sort((a, b) => a.start.localeCompare(b.start) || a.createdAt.localeCompare(b.createdAt));
  return open[0] ?? null;
}

/** Where the reply stands, for the person: set in the mailbox, failed (an administrator sees why), switched off. */
export type AwayState = 'set' | 'failed' | 'off';
