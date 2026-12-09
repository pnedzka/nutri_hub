import { dayOf, type CalendarItem } from '../../../shared/dashboard';

const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Warsaw' });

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
