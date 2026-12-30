// R5 (30.12.2026, Paweł): reminders about complaints that are not closed and where nothing happens. Every working day
// the daily run looks at them; the people of the complaint and the module's administration get a bell and an e-mail,
// the handler as a to-do. Again every REMIND_EVERY working days until someone does something in the complaint.
// Pure, tested in complaintReminders.test.ts; api/_lib/complaints.ts reads the data and sends.

import { ACTIVE_STATUSES, STATUS_LABELS, participants, type Complaint, type ComplaintStatus, type ComplaintSummary } from '../../shared/complaintsApi.js';
import { STATUS_PL, details } from './complaintNotices.js';
import { workingDaysSince } from './contractReminders.js';
import type { Notice, Recipient } from './notifications.js';

/** Not closed and not cancelled: only these are reminded about. */
export const REMINDED_STATUSES: readonly ComplaintStatus[] = [...ACTIVE_STATUSES, 'resolved'];

/** Working days without any change before the first reminder (the list flags the same week: STALE_DAYS). */
export const QUIET_AFTER = 5;
/** Working days between two reminders about the same complaint. */
export const REMIND_EVERY = 5;

export const complaintSubject = (id: string) => `complaint:${id}`;

export interface ReminderReason {
  /** The date to answer the client has passed (YYYY-MM-DD). */
  overdue: string | null;
  /** Working days without any change. */
  quiet: number;
  /** Resolved, only not closed yet. */
  resolved: boolean;
}

type Waiting = Pick<ComplaintSummary, 'status' | 'updatedAt' | 'clientResponseDue'>;

const POLAND = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' });

/** Why a complaint needs a reminder on `today` (YYYY-MM-DD), whoever was reminded before; null when it does not. */
export function waitingOn(c: Waiting, today: string): ReminderReason | null {
  if (!REMINDED_STATUSES.includes(c.status)) return null;
  const resolved = c.status === 'resolved';
  const quiet = workingDaysSince(c.updatedAt, today);
  const overdue = !resolved && c.clientResponseDue && c.clientResponseDue < today ? c.clientResponseDue : null;
  return overdue || quiet >= QUIET_AFTER ? { overdue, quiet, resolved } : null;
}

/** The reminder to send today, given the last one (a timestamp): not again within REMIND_EVERY working days. */
export function complaintReminder(c: Waiting, last: string | null, today: string): ReminderReason | null {
  const reason = waitingOn(c, today);
  if (!reason || !last) return reason;
  // A deadline that passed after the last reminder is news: it does not wait for the next round.
  if (reason.overdue && POLAND.format(new Date(last)) <= reason.overdue) return reason;
  return workingDaysSince(last, today) >= REMIND_EVERY ? reason : null;
}

const datePl = (iso: string) => iso.split('-').reverse().join('.');

/**
 * The notices of one reminder: the handler gets a to-do, everyone else concerned the same news as an update. When the
 * handler cannot open the complaint any more (left, lost access), administration gets the to-do instead.
 */
export function planReminders(c: Complaint, reason: ReminderReason, people: (Recipient & { canSee: boolean })[], admins: string[]): Notice[] {
  const wanted = new Set([...participants(c), ...admins].map((e) => e.toLowerCase()));
  const all = people.filter((p) => p.canSee && wanted.has(p.email.toLowerCase()));
  const isAdmin = (p: Recipient) => admins.some((e) => e.toLowerCase() === p.email.toLowerCase());
  const handler = all.filter((p) => p.email.toLowerCase() === c.handler.email.toLowerCase());
  const act = handler.length ? handler : all.filter(isAdmin);
  const rest = all.filter((p) => !act.includes(p));

  const { overdue, quiet, resolved } = reason;
  const isQuiet = quiet >= QUIET_AFTER;
  const client = c.clientName ? ` (${c.clientName})` : '';
  const title = resolved ? `Complaint ${c.id} is resolved but not closed` : overdue ? `Complaint ${c.id}: the answer to the client is overdue` : `Complaint ${c.id}: nothing happened for ${quiet} working days`;
  const body = [c.clientName, STATUS_LABELS[c.status], overdue && `answer due ${overdue}`, isQuiet && `no change for ${quiet} working days`, `handled by ${c.handler.name}`].filter(Boolean).join(' · ');
  const mailTitle = resolved ? `Reklamacja ${c.id} czeka na zamknięcie` : overdue ? `Reklamacja ${c.id}: minął termin odpowiedzi klientowi` : `Reklamacja ${c.id}: nic się nie dzieje`;
  const lead = resolved
    ? `Reklamacja ${c.id}${client} jest rozwiązana, ale od ${quiet} dni roboczych nikt jej nie zamknął.`
    : [
        `Reklamacja ${c.id}${client} jest wciąż niezamknięta.`,
        overdue && `Termin odpowiedzi klientowi minął ${datePl(overdue)}.`,
        isQuiet && `Od ${quiet} dni roboczych nikt nic w niej nie zapisał.`,
      ].filter(Boolean).join(' ');
  const todo = resolved
    ? 'Jeśli wszystko jest rozliczone, zmień status na Closed. Jeśli nie, dopisz w komentarzu, na co czekamy.'
    : `Dopisz w reklamacji, co się dzieje, albo zmień jej status.${overdue ? ' Jeśli klient dostał już odpowiedź, usuń termin odpowiedzi w danych reklamacji; jeśli nie, odpowiedz mu i ustaw nowy termin.' : ''}`;

  const notice = (to: Recipient[], mine: boolean): Notice => ({
    module: 'complaints',
    kind: mine ? 'complaints.reminder.turn' : 'complaints.reminder',
    to: to.map(({ id, email, name }) => ({ id, email, name })),
    actorId: null,
    title,
    body,
    link: `/complaints/${encodeURIComponent(c.id)}`,
    subject: complaintSubject(c.id),
    email: {
      module: 'Reklamacje',
      title: mailTitle,
      lead,
      todo: mine ? todo : null,
      details: [...details(c), ['Status', STATUS_PL[c.status]]],
      button: 'Otwórz reklamację',
    },
  });
  return [...(act.length ? [notice(act, true)] : []), ...(rest.length ? [notice(rest, false)] : [])];
}
