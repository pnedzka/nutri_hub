import type { CalendarItem, NewCalendarEvent } from '../../../shared/dashboard';
import { api } from '../../lib/api';

// The company calendar's events from the calendar widget (api/_lib/dashboard.ts, dashboardPost and dashboardDelete).
const CALENDAR = '/api/people?resource=dashboard&widget=calendar';

export const addEvent = (body: NewCalendarEvent) => api<{ event: CalendarItem }>(CALENDAR, { method: 'POST', body });

/** Deletes an event added in the hub (its author or an administrator). */
export const deleteEvent = (id: string) => api<{ ok: true }>(CALENDAR, { method: 'DELETE', body: { id } });

export interface EventToEdit {
  /** The event to change: the series of a repeating event. */
  id: string;
  form: Required<NewCalendarEvent> & { repeatsOther: boolean };
}

/** The form of an event added in the hub, to change it (its author or an administrator). */
export const eventToEdit = (id: string) => api<EventToEdit>(`${CALENDAR}&event=${encodeURIComponent(id)}`);

/** Saves "Edit event": the whole series of a repeating event. */
export const updateEvent = (id: string, body: NewCalendarEvent) => api<{ event: CalendarItem }>(CALENDAR, { method: 'PATCH', body: { ...body, id } });
