// Clashes in the calendar (Paweł 30.12.2026: "konflikty wydarzeń w całym kalendarzu"): one check for company events,
// meetings with clients, interviews and requests for leave (api/_lib/calendarConflicts.ts finds them). A clash is a
// warning ("Add anyway"); only two meetings with clients at once are refused (shared/clientMeetings.ts).

import { dayOf, dayStart, shiftDay } from './dashboard.js';

/** A clash found for a person (or for everyone: a company event visible to everyone). */
export interface CalendarConflict {
  /** null: the whole company (an event visible to everyone). */
  userId: string | null;
  name: string | null;
  kind: 'event' | 'company' | 'leave' | 'remote' | 'interview' | 'meeting';
  title: string;
  start: string;
  end: string;
  allDay: boolean;
}

export interface ConflictCheck {
  conflicts: CalendarConflict[];
  /** The company calendar could be read (it is set up in production only). */
  calendarChecked: boolean;
  /** A meeting with a client that cannot be saved at this time, with the reason for the person. */
  blocked?: string | null;
}

/** Two time ranges overlap (the end is not part of the range: 10:00–11:00 and 11:00–12:00 do not clash). */
export const overlaps = (aStart: string, aEnd: string, bStart: string, bEnd: string) =>
  new Date(aStart).getTime() < new Date(bEnd).getTime() && new Date(bStart).getTime() < new Date(aEnd).getTime();

/** The time range of whole days (YYYY-MM-DD, the last day included), in Polish time. */
export const daysRange = (first: string, last: string) => ({ start: dayStart(first), end: dayStart(shiftDay(last, 1)) });

/** The days (Polish time) a time range touches: for the leave check. */
export const touchedDays = (startsAt: string, endsAt: string) => ({ first: dayOf(new Date(startsAt)), last: dayOf(new Date(new Date(endsAt).getTime() - 1)) });

const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Warsaw' });
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Warsaw' });

/** One line of the alert: "Anna Nowak: Team meeting, 10:00–11:00"; `withDay` when the range covers more days. */
export function conflictText(c: CalendarConflict, withDay = false): string {
  const who = c.userId ? (c.name ?? 'Someone') : 'Everyone';
  const when = c.allDay ? 'all day' : `${TIME.format(new Date(c.start))}–${TIME.format(new Date(c.end))}`;
  return `${who}: ${c.title}, ${withDay ? `${DAY.format(new Date(c.start))}, ` : ''}${when}`;
}
