// Approved leave and business trips from Leave, copied to the company's shared Google Calendar (decision of
// 24.11.2026: the calendar the team already has in the company Gmail). One-way: the hub is the source, the calendar
// only shows. A Google service account writes the events; the calendar is shared with its address ("Make changes to
// events"). Without GOOGLE_CALENDAR_ID and GOOGLE_SERVICE_ACCOUNT nothing is sent; outside production (VERCEL_ENV) the
// calendar is only read, for the dashboard's calendar widget.
//
// Also "Add event" in the calendar widget (30.11.2026): createEvent writes an event made by a person in the hub
// (source nutri-hub-event, with its author), also from dev. Its author and administrators change and delete it; events
// made in Google only administrators (9.12.2026, owner's request), and only the fields they changed (googleEventPatch).
//
// Each request has its own event id (lv + the request's uuid without dashes; Google allows a–v and 0–9), so writing
// again only updates it and cancelling deletes it. The daily run (api/_lib/daily.ts) repeats the recent changes, so a
// failed call is corrected the next morning. Privacy: the title says only "urlop" (annual leave, on demand),
// "delegacja", "praca zdalna" (remote work, 9.12.2026: not an absence, everyone sees it) or "nieobecność" (the other
// types, e.g. sick leave), as the hub's calendar shows "Absent" to others; no notes.

import { createSign } from 'node:crypto';
import { HUB_FOOTER, type CleanCalendarEvent } from '../../shared/dashboard.js';
import { parseDate, toIso, type LeaveType } from '../../shared/leave.js';
import { logError } from './monitoring.js';

const API = 'https://www.googleapis.com/calendar/v3';
const SCOPE = 'https://www.googleapis.com/auth/calendar.events';

export interface CalendarLeave {
  id: string;
  type: LeaveType;
  start: string;
  end: string;
  halfDay: boolean;
  status: string;
  personName: string;
  /** Who takes over the e-mails (13.12.2026): in the event description. */
  delegateName?: string | null;
}

/** A leave_requests row as the calendar copy needs it. */
export const calendarLeave = (row: Record<string, unknown>, personName: string, delegateName: string | null = null): CalendarLeave => ({
  id: String(row.id),
  type: row.type as LeaveType,
  start: String(row.start_date),
  end: String(row.end_date),
  halfDay: Boolean(row.half_day),
  status: String(row.status),
  personName,
  delegateName,
});

interface Config {
  calendarId: string;
  email: string;
  key: string;
}

export function calendarConfig(env: Record<string, string | undefined> = process.env): Config | null {
  const calendarId = env.GOOGLE_CALENDAR_ID?.trim();
  const raw = env.GOOGLE_SERVICE_ACCOUNT?.trim();
  if (!calendarId || !raw) return null;
  try {
    const account = JSON.parse(raw) as { client_email?: string; private_key?: string };
    if (!account.client_email || !account.private_key) return null;
    return { calendarId, email: account.client_email, key: account.private_key.replace(/\\n/g, '\n') };
  } catch {
    return null;
  }
}

/** The event id of a leave request in Google Calendar. */
export const eventId = (requestId: string) => `lv${requestId.replace(/-/g, '').toLowerCase()}`;

export function eventTitle(leave: Pick<CalendarLeave, 'type' | 'halfDay' | 'personName'>): string {
  const what =
    leave.type === 'business_trip' ? 'delegacja'
    : leave.type === 'remote_work' ? 'praca zdalna'
    : leave.type === 'vacation' || leave.type === 'on_demand' ? 'urlop'
    : 'nieobecność';
  return `${leave.personName}: ${what}${leave.halfDay ? ' (pół dnia)' : ''}`;
}

/** The event body: a whole-day event (Google's end date is the day after the last day). */
export function toEvent(leave: CalendarLeave, hubUrl: string) {
  const after = parseDate(leave.end)!;
  after.setUTCDate(after.getUTCDate() + 1);
  return {
    id: eventId(leave.id),
    summary: eventTitle(leave),
    description: `${leave.delegateName ? `Zastępuje (maile): ${leave.delegateName}\n\n` : ''}Z Intranetu Nutri Partners (Leave). Zmiany tylko w Intranecie: ${hubUrl}/leave`,
    start: { date: leave.start },
    end: { date: toIso(after) },
    transparency: 'transparent',
    status: 'confirmed',
    extendedProperties: { private: { source: 'nutri-hub-leave', requestId: leave.id } },
  };
}

const base64url = (data: string | Buffer) => Buffer.from(data).toString('base64url');

let cached: { token: string; until: number } | null = null;

async function accessToken(config: Config): Promise<string> {
  if (cached && cached.until > Date.now() + 60_000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({ iss: config.email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(config.key);
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${base64url(signature)}` }),
  });
  if (!response.ok) throw new Error(`Google token: HTTP ${response.status}`);
  const body = (await response.json()) as { access_token: string; expires_in: number };
  cached = { token: body.access_token, until: Date.now() + body.expires_in * 1000 };
  return body.access_token;
}

async function call(config: Config, method: string, path: string, body?: unknown): Promise<number> {
  const response = await fetch(`${API}/calendars/${encodeURIComponent(config.calendarId)}/events${path}`, {
    method,
    headers: { authorization: `Bearer ${await accessToken(config)}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.status;
}

/** Writes (approved) or removes (any other status) the event of one request. Throws on failure. */
async function syncOne(config: Config, leave: CalendarLeave, hubUrl: string): Promise<void> {
  const id = eventId(leave.id);
  if (leave.status === 'approved') {
    const event = toEvent(leave, hubUrl);
    // Update first (also brings back an event deleted earlier); insert when it never existed.
    let status = await call(config, 'PUT', `/${id}`, event);
    if (status === 404) status = await call(config, 'POST', '', event);
    if (status >= 300) throw new Error(`Google Calendar write: HTTP ${status}`);
  } else {
    const status = await call(config, 'DELETE', `/${id}`);
    if (status >= 300 && status !== 404 && status !== 410) throw new Error(`Google Calendar delete: HTTP ${status}`);
  }
}

/** An event of the calendar as the dashboard needs it (api/_lib/dashboard.ts). */
export interface CalendarEventRow {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  /** Who added it in the hub ("Add event"); missing for events made in Google. */
  createdBy?: string | null;
  /** An occurrence of a repeating event. */
  recurring?: boolean;
  /** As kept in Google (may be HTML); the widget gets it as text (eventDescription). */
  description?: string | null;
  /** "Visible to everyone": ticked in the Intranet, or Public in Google (decision of 9.12.2026). */
  everyone?: boolean;
  /** Its label in the Intranet (calendar_labels.id). */
  label?: string;
  /** An occurrence of a repeating event: the id of its series (invitations are kept for the series). */
  series?: string;
}

interface GoogleEvent {
  id?: string;
  recurringEventId?: string;
  recurrence?: string[];
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  visibility?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  extendedProperties?: { private?: { source?: string; createdBy?: string; everyone?: string; label?: string } };
}

/** Events added in the hub (widget "Add event"); the leave copies have their own source. */
const HUB_EVENT = 'nutri-hub-event';

const toRow = (e: GoogleEvent): CalendarEventRow => {
  const hidden = e.visibility === 'private' || e.visibility === 'confidential';
  const allDay = Boolean(e.start!.date);
  const own = e.extendedProperties?.private;
  return {
    id: e.id!,
    title: hidden ? 'Private event' : e.summary?.trim() || '(No title)',
    start: allDay ? e.start!.date! : e.start!.dateTime!,
    end: allDay ? e.end!.date! : e.end!.dateTime!,
    allDay,
    location: hidden ? null : e.location?.trim() || null,
    description: hidden ? null : e.description ?? null,
    ...(own?.source === HUB_EVENT && own.createdBy ? { createdBy: own.createdBy } : {}),
    ...(e.recurringEventId || e.recurrence?.length ? { recurring: true } : {}),
    ...(e.recurringEventId ? { series: e.recurringEventId } : {}),
    ...(own?.everyone === '1' || e.visibility === 'public' ? { everyone: true } : {}),
    // A label: on events added here, and on events made in Google that an administrator labelled here (9.12.2026).
    ...(own?.label ? { label: own.label } : {}),
  };
};

/**
 * The events between two times (repeating ones as single events), for the dashboard's calendar widget; null when the
 * calendar is not set up. Leaves out the copies of Leave (the widget reads leave from the database) and the titles of
 * events marked private in Google. Throws when Google does not answer.
 */
export async function listEvents(timeMin: string, timeMax: string): Promise<CalendarEventRow[] | null> {
  const config = calendarConfig();
  if (!config) return null;
  const query = new URLSearchParams({
    singleEvents: 'true', orderBy: 'startTime', timeMin, timeMax, maxResults: '250', timeZone: 'Europe/Warsaw',
    fields: 'items(id,recurringEventId,status,summary,description,location,visibility,start,end,extendedProperties)',
  });
  const response = await fetch(`${API}/calendars/${encodeURIComponent(config.calendarId)}/events?${query}`, {
    headers: { authorization: `Bearer ${await accessToken(config)}` },
  });
  if (!response.ok) throw new Error(`Google Calendar list: HTTP ${response.status}`);
  const body = (await response.json()) as { items?: GoogleEvent[] };
  return (body.items ?? [])
    .filter((e) => e.id && e.status !== 'cancelled' && e.extendedProperties?.private?.source !== 'nutri-hub-leave')
    .filter((e) => (e.start?.date || e.start?.dateTime) && (e.end?.date || e.end?.dateTime))
    .map(toRow);
}

/**
 * The event body of "Add event": who added it is in the description and in a private property; a label's colour is
 * the event's colour in Google (`color`: its colorId). The people invited in the Intranet (9.12.2026) are named on a
 * line after it, for those who look in Google Calendar (Google guests are not possible: see calendarInvites.ts).
 */
export function newEventBody(event: CleanCalendarEvent, author: { id: string; name: string }, hubUrl: string, color?: string | null, guests: string[] = []) {
  const invited = guests.length ? `\nZaproszeni: ${guests.join(', ')}` : '';
  const footer = `${HUB_FOOTER}${author.name}: ${hubUrl}${invited}`;
  return {
    summary: event.title,
    ...(event.location ? { location: event.location } : {}),
    description: event.description ? `${event.description}\n\n${footer}` : footer,
    start: event.allDay ? { date: event.start } : { dateTime: event.start, timeZone: 'Europe/Warsaw' },
    end: event.allDay ? { date: event.end } : { dateTime: event.end, timeZone: 'Europe/Warsaw' },
    ...(event.recurrence ? { recurrence: event.recurrence } : {}),
    ...(event.label && color ? { colorId: color } : {}),
    extendedProperties: { private: { source: HUB_EVENT, createdBy: author.id, everyone: event.everyone ? '1' : '0', label: event.label ?? '' } },
  };
}

/**
 * Adds an event to the company calendar (also from dev: it is a person's own step, not a copy of test data).
 * Null when the calendar is not set up; throws when Google refuses.
 */
export async function createEvent(event: CleanCalendarEvent, author: { id: string; name: string }, hubUrl: string, color?: string | null, guests: string[] = []): Promise<CalendarEventRow | null> {
  const config = calendarConfig();
  if (!config) return null;
  const response = await fetch(`${API}/calendars/${encodeURIComponent(config.calendarId)}/events`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await accessToken(config)}`, 'content-type': 'application/json' },
    body: JSON.stringify(newEventBody(event, author, hubUrl, color, guests)),
  });
  if (!response.ok) throw new Error(`Google Calendar insert: HTTP ${response.status}`);
  return toRow((await response.json()) as GoogleEvent);
}

/** An event of the company calendar, as "Edit event" needs it (the whole series for a repeating one). */
export interface CalendarEvent {
  /** Who added it in the hub; null for an event made in Google Calendar (administrators may change those, 9.12.2026). */
  author: string | null;
  /** The event to change or delete: for an occurrence of a repeating event, its series. */
  target: string;
  title: string;
  allDay: boolean;
  start: string;
  end: string;
  location: string | null;
  description: string | null;
  recurrence?: string[];
  everyone: boolean;
  label: string | null;
  /** Its visibility in Google ('default', 'public', 'private', 'confidential'). */
  visibility: string | null;
}

/** An event added in the hub. */
export type HubEvent = CalendarEvent & { author: string };

async function getEvent(config: Config, id: string): Promise<GoogleEvent | null> {
  const response = await fetch(`${API}/calendars/${encodeURIComponent(config.calendarId)}/events/${encodeURIComponent(id)}`, {
    headers: { authorization: `Bearer ${await accessToken(config)}` },
  });
  if (response.status === 404 || response.status === 410) return null;
  if (!response.ok) throw new Error(`Google Calendar get: HTTP ${response.status}`);
  return (await response.json()) as GoogleEvent;
}

/**
 * An event of the company calendar, added in the hub or made in Google, or null (cancelled, not found, or a copy of
 * Leave: those follow the leave request).
 */
export async function calendarEvent(id: string): Promise<CalendarEvent | null> {
  const config = calendarConfig();
  if (!config) return null;
  const found = await getEvent(config, id);
  const own = found?.extendedProperties?.private;
  if (!found || found.status === 'cancelled' || own?.source === 'nutri-hub-leave') return null;
  const target = found.recurringEventId || id;
  const series = target === id ? found : await getEvent(config, target);
  if (!series?.start || !series.end || series.status === 'cancelled') return null;
  const allDay = Boolean(series.start.date);
  const props = series.extendedProperties?.private;
  return {
    author: own?.source === HUB_EVENT && own.createdBy ? own.createdBy : null,
    target,
    title: series.summary?.trim() ?? '',
    allDay,
    start: allDay ? series.start.date! : series.start.dateTime!,
    end: allDay ? series.end.date! : series.end.dateTime!,
    location: series.location?.trim() || null,
    description: series.description ?? null,
    ...(series.recurrence?.length ? { recurrence: series.recurrence } : {}),
    everyone: props?.everyone === '1' || series.visibility === 'public',
    label: props?.label || null,
    visibility: series.visibility ?? null,
  };
}

/** An event added in the hub, or null (made in Google, cancelled or not found). */
export async function hubEvent(id: string): Promise<HubEvent | null> {
  const event = await calendarEvent(id);
  return event?.author ? (event as HubEvent) : null;
}

/** Who added an event in the hub and the event to delete (its series), or null. */
export async function hubEventAuthor(id: string): Promise<{ author: string; target: string } | null> {
  const event = await hubEvent(id);
  return event && { author: event.author, target: event.target };
}

/** Google refused a change (e.g. 403: the event belongs to another organiser's calendar). */
export class GoogleRefused extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Google Calendar refused the change: HTTP ${status}`);
    this.status = status;
  }
}

/**
 * The fields of an event made in Google that "Edit event" changed (9.12.2026, administrators): only those go to
 * Google, so what the form does not show (guests, reminders, video call, attachments, a repeat set there) stays.
 * `before` is the form as it opened (eventForm), `after` what was sent, `event` the same checked (cleanEvent).
 */
export function googleEventPatch(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  event: CleanCalendarEvent,
  color: string | null,
  visibility: string | null,
): Record<string, unknown> {
  const sent = (key: string) => (after[key] === undefined || after[key] === null ? '' : after[key]);
  const changed = (...keys: string[]) => keys.some((k) => String(sent(k)) !== String(before[k] ?? ''));
  const allDayChanged = (after.allDay === true) !== (before.allDay === true);
  const patch: Record<string, unknown> = {};
  if (changed('title')) patch.summary = event.title;
  if (allDayChanged || changed('date', 'endDate') || (!event.allDay && changed('startTime', 'endTime'))) {
    patch.start = event.allDay ? { date: event.start, dateTime: null } : { dateTime: event.start, timeZone: 'Europe/Warsaw', date: null };
    patch.end = event.allDay ? { date: event.end, dateTime: null } : { dateTime: event.end, timeZone: 'Europe/Warsaw', date: null };
  }
  if (changed('location')) patch.location = event.location ?? '';
  if (changed('description')) patch.description = event.description ?? '';
  if (changed('repeat', 'repeatUntil')) patch.recurrence = event.recurrence ?? [];
  const everyoneChanged = (after.everyone === true) !== (before.everyone === true);
  if (everyoneChanged || changed('label')) {
    patch.extendedProperties = { private: { everyone: event.everyone ? '1' : '0', label: event.label ?? '' } };
    // Public in Google also means "Visible to everyone": unticking it makes the event the calendar's default again.
    if (everyoneChanged && !event.everyone && visibility === 'public') patch.visibility = 'default';
  }
  if (changed('label')) patch.colorId = event.label && color ? color : null;
  return patch;
}

/** Changes some fields of an event made in Google (the caller checked calendarEvent and the person's rights). */
export async function patchEvent(target: string, patch: Record<string, unknown>): Promise<CalendarEventRow | null> {
  const config = calendarConfig();
  if (!config) return null;
  const response = await fetch(`${API}/calendars/${encodeURIComponent(config.calendarId)}/events/${encodeURIComponent(target)}`, {
    method: 'PATCH',
    headers: { authorization: `Bearer ${await accessToken(config)}`, 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (response.status === 403 || response.status === 404) throw new GoogleRefused(response.status);
  if (!response.ok) throw new Error(`Google Calendar patch: HTTP ${response.status}`);
  return toRow((await response.json()) as GoogleEvent);
}

/** Replaces an event added in the hub (the caller checked hubEvent); the author stays the one who added it. */
export async function updateEvent(target: string, event: CleanCalendarEvent, author: { id: string; name: string }, hubUrl: string, color?: string | null, guests: string[] = []): Promise<CalendarEventRow | null> {
  const config = calendarConfig();
  if (!config) return null;
  const response = await fetch(`${API}/calendars/${encodeURIComponent(config.calendarId)}/events/${encodeURIComponent(target)}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${await accessToken(config)}`, 'content-type': 'application/json' },
    body: JSON.stringify(newEventBody(event, author, hubUrl, color, guests)),
  });
  if (!response.ok) throw new Error(`Google Calendar update: HTTP ${response.status}`);
  return toRow((await response.json()) as GoogleEvent);
}

/** Deletes an event (the caller checked calendarEvent and the person's rights). */
export async function deleteEvent(id: string): Promise<void> {
  const config = calendarConfig();
  if (!config) return;
  const status = await call(config, 'DELETE', `/${encodeURIComponent(id)}`);
  if (status === 403) throw new GoogleRefused(status);
  if (status >= 300 && status !== 404 && status !== 410) throw new Error(`Google Calendar delete: HTTP ${status}`);
}

/** Writes to the calendar only in production (VERCEL_ENV); elsewhere the calendar is only read. */
export const writesCalendar = (env: Record<string, string | undefined> = process.env) => env.VERCEL_ENV === 'production';

/** Copies requests to the calendar. Never throws: errors go to Sentry (without names) and the daily run repeats it. */
export async function syncToCalendar(leaves: CalendarLeave[], hubUrl: string): Promise<{ synced: number; failed: number }> {
  const config = calendarConfig();
  // Only production writes: Preview may have the settings to show the calendar on the dashboard (read only), and its
  // test leave must not reach the company calendar.
  if (!config || !leaves.length || !writesCalendar()) return { synced: 0, failed: 0 };
  let synced = 0;
  let failed = 0;
  for (const leave of leaves) {
    try {
      await syncOne(config, leave, hubUrl);
      synced++;
    } catch (error) {
      failed++;
      logError('leave.googleCalendar', error, { requestId: leave.id, status: leave.status });
    }
  }
  return { synced, failed };
}
