import type { ConflictCheck } from '../../../shared/calendarConflicts';
import type { ClientMeeting, ClientMeetingForm } from '../../../shared/clientMeetings';
import type { CalendarPerson } from '../../../shared/dashboard';
import type { CalendarGuest, CalendarItem, CalendarLabel, GuestResponse, LabelColor, NewCalendarEvent } from '../../../shared/dashboard';
import { api } from '../../lib/api';

// The company calendar's events from the calendar widget (api/_lib/dashboard.ts, dashboardPost and dashboardDelete).
const CALENDAR = '/api/people?resource=dashboard&widget=calendar';

export const addEvent = (body: NewCalendarEvent) => api<{ event: CalendarItem }>(CALENDAR, { method: 'POST', body });

/** An invited person's answer (9.12.2026). */
export const respondToEvent = (id: string, response: Exclude<GuestResponse, 'pending'>) =>
  api<{ ok: true; guests: CalendarGuest[] }>(CALENDAR, { method: 'POST', body: { action: 'respond', id, response } });

/** Deletes an event added in the hub (its author or an administrator). */
export const deleteEvent = (id: string) => api<{ ok: true }>(CALENDAR, { method: 'DELETE', body: { id } });

export interface EventToEdit {
  /** The event to change: the series of a repeating event. */
  id: string;
  form: Required<NewCalendarEvent> & { repeatsOther: boolean };
  /** Made in Google Calendar (administrators may change it, 9.12.2026): only the changed fields are saved. */
  fromGoogle?: boolean;
}

/** The form of an event added in the hub, to change it (its author or an administrator). */
export const eventToEdit = (id: string) => api<EventToEdit>(`${CALENDAR}&event=${encodeURIComponent(id)}`);

/** Saves "Edit event": the whole series of a repeating event. */
export const updateEvent = (id: string, body: NewCalendarEvent) => api<{ event: CalendarItem }>(CALENDAR, { method: 'PATCH', body: { ...body, id } });

// Labels of events (9.12.2026): administrators and "Manage calendar labels" (api/_lib/calendarLabels.ts).
const LABELS = '/api/people?resource=dashboard&widget=labels';

export const addLabel = (body: { name: string; color: LabelColor }) => api<{ label: CalendarLabel }>(LABELS, { method: 'POST', body });
export const updateLabel = (id: string, body: { name: string; color: LabelColor }) => api<{ label: CalendarLabel }>(LABELS, { method: 'PATCH', body: { ...body, id } });
export const deleteLabel = (id: string) => api<{ ok: true }>(LABELS, { method: 'DELETE', body: { id } });

/** What the author and the invited people already have at the time of an event (30.12.2026). */
export const checkEvent = (body: NewCalendarEvent, id?: string) => api<ConflictCheck>(CALENDAR, { method: 'POST', body: { ...body, action: 'check', ...(id ? { id } : {}) } });

/** What the person has in the calendar on the days they ask leave for. */
export const checkLeave = (start: string, end: string) => api<ConflictCheck>(CALENDAR, { method: 'POST', body: { action: 'check', leave: { start, end } } });

// Meetings with clients (30.12.2026, api/_lib/clientMeetings.ts).
const MEETINGS = '/api/people?resource=dashboard&widget=meetings';

/** The traders one can add and the names of the person's clients. */
export const meetingSetup = () => api<{ people: CalendarPerson[]; clients: string[] }>(MEETINGS);
export const checkMeeting = (body: ClientMeetingForm, id?: string) => api<ConflictCheck>(MEETINGS, { method: 'POST', body: { ...body, action: 'check', ...(id ? { id } : {}) } });
export const saveMeeting = (body: ClientMeetingForm, id?: string) => api<{ meeting: ClientMeeting }>(MEETINGS, { method: id ? 'PATCH' : 'POST', body: { ...body, ...(id ? { id } : {}) } });
export const markMeeting = (id: string, held: boolean) => api<{ meeting: ClientMeeting }>(MEETINGS, { method: 'POST', body: { action: 'held', id, held } });
export const leaveMeeting = (id: string) => api<{ ok: true }>(MEETINGS, { method: 'POST', body: { action: 'leave', id } });
export const deleteMeeting = (id: string) => api<{ ok: true }>(MEETINGS, { method: 'DELETE', body: { id } });
