import { Check, CircleHelp, X } from 'lucide-react';
import { dayOf, shiftDay, type CalendarItem, type GuestResponse } from '../../../shared/dashboard';

const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Warsaw' });
const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const LOCAL_DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Warsaw' });

/** "09:00–10:00" (or "All day") of an entry on one of its days, in Polish time. */
export function when(item: CalendarItem, day: string): string {
  if (item.allDay) return 'All day';
  const start = new Date(item.start);
  const end = new Date(item.end);
  // An event that started on an earlier day or ends on a later one shows its time on that day only.
  const from = dayOf(start) === day ? TIME.format(start) : '00:00';
  const to = dayOf(end) === day ? TIME.format(end) : '24:00';
  return `${from}–${to}`;
}

/** "Mon, 1 Dec 2026, 09:00–10:00", "Mon, 1 Dec 2026 – Wed, 3 Dec 2026 · all day" and so on (Polish time). */
export function eventWhen(item: Pick<CalendarItem, 'allDay' | 'start' | 'end'>): string {
  if (item.allDay) {
    const last = shiftDay(item.end, -1);
    const first = DAY.format(new Date(`${item.start}T00:00:00Z`));
    return last === item.start ? `${first} · all day` : `${first} – ${DAY.format(new Date(`${last}T00:00:00Z`))} · all day`;
  }
  const start = new Date(item.start);
  const end = new Date(item.end);
  const day = LOCAL_DAY.format(start);
  const endDay = LOCAL_DAY.format(end);
  return day === endDay
    ? `${day}, ${TIME.format(start)}–${TIME.format(end)}`
    : `${day}, ${TIME.format(start)} – ${endDay}, ${TIME.format(end)}`;
}

/** An invited person's answer as the details and the card on hover show it. */
export const ANSWER: Record<GuestResponse, { text: string; icon: typeof Check; className: string }> = {
  going: { text: 'Going', icon: Check, className: 'text-green-700' },
  not_going: { text: 'Not going', icon: X, className: 'text-red-700' },
  pending: { text: 'No answer yet', icon: CircleHelp, className: 'text-gray-400' },
};
