// The morning look at the day (decision of 25.11.2026): on working days at 7:00 the bell tells each person who is
// away today and, to those who see the company's Google Calendar, today's events. Only the bell, no e-mail (Google
// reminds the invited people itself). Who sees what is the same as in the dashboard's calendar widget
// (shared/dashboard.ts): absences to people with Leave (in the bell only as "away", without the type), every event to
// administrators and "Full calendar", the events marked "Visible to everyone" (and those they are invited to, 9.12.2026) to the others who see the widget. Pure, tested in dayNotices.test.ts; runDaily (daily.ts) sends it.

import { canUse } from '../../shared/access.js';
import { canSeeWidget, seesFullCalendar, type Viewer } from '../../shared/dashboard.js';
import type { CalendarEventRow } from './googleCalendar.js';
import type { Notice, Recipient } from './notifications.js';

export interface DigestPerson extends Recipient, Viewer {}

export interface AwayToday {
  userId: string;
  name: string;
  halfDay: boolean;
  /** Remote work (9.12.2026): the person works, so the digest lists them apart, as "Remote". */
  remote?: boolean;
}

const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Warsaw' });
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' });

/** "09:30 Board meeting", "All day: Training", "Until 11:00: Trip" (started on an earlier day). */
export function eventLine(event: CalendarEventRow, day: string): string {
  if (event.allDay) return `All day: ${event.title}`;
  const start = new Date(event.start);
  if (DAY.format(start) === day) return `${TIME.format(start)} ${event.title}`;
  return `Until ${TIME.format(new Date(event.end))}: ${event.title}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The notification for one person, or null when there is nothing to tell. `leaveOn`: the Leave module is on;
 * `events`: today's events of the company calendar (null when it could not be read). The person's own absence is
 * left out, and a person who is away all day gets nothing (working remotely is not away). `invited`: the events
 * (series ids) this person is invited to in the Intranet.
 */
export function morningDigest(person: DigestPerson, away: AwayToday[], events: CalendarEventRow[] | null, day: string, leaveOn: boolean, invited: ReadonlySet<string> = new Set()): Notice | null {
  if (away.some((a) => a.userId === person.id && !a.halfDay && !a.remote)) return null;
  const seen = leaveOn && canUse(person, 'leave') ? away.filter((a) => a.userId !== person.id) : [];
  const others = seen.filter((a) => !a.remote);
  const remote = seen.filter((a) => a.remote);
  const today = seesFullCalendar(person)
    ? events ?? []
    : canSeeWidget(person, 'calendar', leaveOn) ? (events ?? []).filter((e) => e.everyone || invited.has(e.series ?? e.id)) : [];
  if (!others.length && !remote.length && !today.length) return null;
  const head = [
    others.length ? `${plural(others.length, 'person', 'people')} away` : '',
    remote.length ? `${plural(remote.length, 'person', 'people')} remote` : '',
    today.length ? plural(today.length, 'event', 'events') : '',
  ]
    .filter(Boolean)
    .join(', ');
  const body = [
    others.length ? `Away: ${others.map((a) => (a.halfDay ? `${a.name} (half day)` : a.name)).join(', ')}.` : '',
    remote.length ? `Remote: ${remote.map((a) => (a.halfDay ? `${a.name} (half day)` : a.name)).join(', ')}.` : '',
    today.length ? `Events: ${today.map((e) => eventLine(e, day)).join('; ')}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    module: 'calendar',
    kind: 'calendar.today',
    to: [person],
    title: `Today: ${head}`,
    body,
    link: '/',
  };
}
