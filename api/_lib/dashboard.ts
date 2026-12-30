// The widgets of the hub's home page that need the server: "Contracts this month" and "Sales leaderboard".
// Served by api/people.ts with ?resource=dashboard (the Hobby plan allows 12 functions and all are used):
//
//   GET /api/people?resource=dashboard&widget=contracts&month=YYYY-MM   → ContractsSummary   (shared/dashboard.ts)
//   GET /api/people?resource=dashboard&widget=leaderboard&month=YYYY-MM → Leaderboard
//   GET /api/people?resource=dashboard&widget=contest                   → { results: ContestResult[] } (shared/contest.ts)
//   GET /api/people?resource=dashboard&widget=calendar&from=YYYY-MM-DD[&days=N]  → CalendarWeek (7 days, or N ≤ 42 for the Calendar module, from `from`, default today)
//   POST   /api/people?resource=dashboard&widget=calendar  { NewCalendarEvent } → { event: CalendarItem }  (Add event)
//   DELETE /api/people?resource=dashboard&widget=calendar  { id }                → { ok: true }  (an event added in the hub)
//   POST   /api/people?resource=dashboard&widget=calendar  { action: 'respond', id, response } → { ok, response, guests }  (an invited person's answer)
//   POST   /api/people?resource=dashboard&widget=calendar  { action: 'check', … } → ConflictCheck (clashes of an event before it is saved)
//   GET/POST/PATCH/DELETE …&widget=meetings  → meetings with clients (api/_lib/clientMeetings.ts)
//   GET    …&widget=results[&view=page&quarter=…&trader=…]  → MyResults (api/_lib/myResults.ts)
//   GET    …&widget=team  → TeamResults (api/_lib/teamResults.ts)
//   POST/PATCH/DELETE …&widget=labels  → labels of events (api/_lib/calendarLabels.ts)
//
// Who sees which widget is decided by canSeeWidget (shared/dashboard.ts) from the person's role and department; a
// widget the person may not see answers 403 without data. The contracts are those of the old intranet and of the hub's
// Contracts module, read from the central database (dashboard_api.contracts, db/central/dashboard_api.sql). Only sums and counts leave the
// server: no clients, no single contracts.

import { canUse, isAvailable, toApps, type AppId } from '../../shared/access.js';
import {
  CALENDAR_DAYS,
  CALENDAR_MAX_DAYS,
  CalendarEventError,
  canSeeWidget,
  cleanEvent,
  cleanGuests,
  isGuestResponse,
  type CalendarGuest,
  dayOf,
  dayStart,
  eventForm,
  isDay,
  seesFullCalendar,
  managesCalendarLabels,
  addsCalendarEvents,
  shiftDay,
  type CalendarItem,
  type CalendarWeek,
  type Viewer,
  isMonth,
  monthOf,
  monthStart,
  rank,
  eventDescription,
  shiftMonth,
  summarize,
  type LeaderboardPerson,
  type WidgetId,
} from '../../shared/dashboard.js';
import { daysRange } from '../../shared/calendarConflicts.js';
import { eachDate, holidayName, isWorkingType, LEAVE_TYPE_NAMES, type LeaveType } from '../../shared/leave.js';
import { addsClientMeetings } from '../../shared/clientMeetings.js';
import { requireUser } from './auth.js';
import { findConflicts } from './calendarConflicts.js';
import { isMeetingsRequest, meetingItems, meetingsHandler } from './clientMeetings.js';
import { isResultsRequest, resultsGet } from './myResults.js';
import { homeContestsFor } from './contests.js';
import { isLabelsRequest, labelColor, labelsHandler, listLabels } from './calendarLabels.js';
import { seesEmployeeFiles } from '../../shared/employeeFiles.js';
import { answered, changeGuests, checkGuests, dropGuests, eventChanges, guestIds, guestNames, guestsOf, invitablePeople, notifyAuthor, notifyCancelled, notifyChanged, notifyDeclined, notifyInvited, notifyUninvited, respond, setGuests } from './calendarInvites.js';
import { GoogleRefused, calendarConfig, calendarEvent, createEvent, deleteEvent, googleEventPatch, listEvents, patchEvent, updateEvent, type CalendarEventRow } from './googleCalendar.js';
import { fileEnds } from './employeeFiles.js';
import { contractsBetween } from './intranetContracts.js';
import { allSettings, seesType, tripApprovers } from './leave.js';
import { logError } from './monitoring.js';
import { HttpError, appUrl, handle, json, readJson } from './http.js';
import { signAvatars } from './profiles.js';
import { db } from './supabase.js';
import { isTeamResultsRequest, teamResultsGet } from './teamResults.js';

export const isDashboardRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'dashboard';

const contracts = (month: string) => contractsBetween(monthStart(month), monthStart(shiftMonth(month, 1)));

/** Active people of the hub with what the leaderboard shows of them. */
async function people(): Promise<LeaderboardPerson[]> {
  const { data, error } = await db().from('profiles').select('id, email, full_name, department, job_title, avatar_path').is('deactivated_at', null);
  if (error) throw error;
  const rows = data ?? [];
  const avatars = await signAvatars(rows.map((r) => r.avatar_path as string | null));
  return rows
    .filter((r) => typeof r.full_name === 'string' && r.full_name.trim())
    .map((r) => ({
      id: String(r.id),
      name: String(r.full_name).trim(),
      department: (r.department as string | null) || null,
      jobTitle: (r.job_title as string | null) || null,
      avatarUrl: (r.avatar_path && avatars.get(r.avatar_path as string)) || null,
    }));
}

async function departmentOf(id: string): Promise<string | null> {
  const { data, error } = await db().from('profiles').select('department').eq('id', id).maybeSingle();
  if (error) throw error;
  return (data?.department as string | null) ?? null;
}

export const leaveOn = () => isAvailable('leave', process.env.VITE_HUB_MODULES);

/**
 * Approved leave in the days, as the widget shows it: the type to administrators and "Full calendar" (seesFullCalendar) and
 * to those who see it in Leave, else "Absent".
 */
async function absences(viewer: { id: string; isAdmin: boolean; apps: AppId[]; allTypes: boolean }, from: string, to: string): Promise<CalendarItem[]> {
  const [{ data, error }, settings, trips] = await Promise.all([
    db().from('leave_requests').select('id, user_id, type, start_date, end_date, half_day, delegate_id').eq('status', 'approved').lte('start_date', to).gte('end_date', from),
    allSettings(),
    tripApprovers(),
  ]);
  if (error) throw error;
  const rows = data ?? [];
  if (!rows.length) return [];
  const ids = [...new Set(rows.flatMap((r) => [String(r.user_id), ...(r.delegate_id ? [String(r.delegate_id)] : [])]))];
  const { data: people, error: peopleError } = await db().from('profiles').select('id, full_name, email').in('id', ids);
  if (peopleError) throw peopleError;
  const names = new Map((people ?? []).map((p) => [String(p.id), (p.full_name as string | null)?.trim() || String(p.email ?? 'Former user')]));
  return rows.map((r) => {
    const owner = String(r.user_id);
    const detailed = viewer.allTypes || seesType({ id: viewer.id, email: '', name: null, isAdmin: viewer.isAdmin, apps: viewer.apps }, owner, settings.get(owner), { type: String(r.type), tripApprovers: trips });
    // Remote work is not an absence (9.12.2026): everyone sees it, as its own kind.
    const remote = isWorkingType(r.type);
    const what = detailed || remote ? LEAVE_TYPE_NAMES[r.type as LeaveType] ?? 'Absent' : 'Absent';
    return {
      id: `leave-${r.id}`,
      kind: remote ? ('remote' as const) : ('absence' as const),
      title: names.get(owner) ?? 'Former user',
      // Who covers the e-mails (13.12.2026, owner's request): everyone sees it, it is who to ask.
      detail: `${r.half_day ? `${what} (half day)` : what}${r.delegate_id && names.has(String(r.delegate_id)) ? ` · Covered by ${names.get(String(r.delegate_id))}` : ''}`,
      start: String(r.start_date),
      end: shiftDay(String(r.end_date), 1),
      allDay: true,
      location: null,
    };
  });
}

/**
 * An event of the company calendar as the widget shows it; one added in the hub may be changed and deleted by its
 * author or an administrator (decision of 30.11.2026), as long as they keep "Add calendar events"; one made in Google
 * by administrators (9.12.2026, owner's request).
 */
function eventItem({ createdBy, description, ...row }: CalendarEventRow, viewer: Viewer & { id: string }, guests: CalendarGuest[] = []): CalendarItem {
  const canDelete = addsCalendarEvents(viewer) && (viewer.role === 'admin' || (!!createdBy && createdBy === viewer.id));
  const about = eventDescription(description);
  const mine = guests.find((g) => g.id === viewer.id);
  const e = { ...row };
  delete e.series;
  return {
    ...e, id: `event-${e.id}`, kind: 'event', detail: null, description: about.text,
    ...(createdBy && about.addedBy ? { addedBy: about.addedBy } : {}),
    ...(canDelete ? { canDelete } : {}),
    ...(guests.length ? { guests } : {}),
    ...(mine ? { myResponse: mine.response } : {}),
  };
}

/** Invitations belong to the series of a repeating event. */
const seriesOf = (row: CalendarEventRow) => row.series ?? row.id;

/** The invited people of the form, checked (active, see the calendar); undefined = not sent (keep them). */
async function guestsFrom(body: Record<string, unknown>): Promise<string[] | undefined> {
  try {
    const ids = cleanGuests(body.guests);
    return ids === undefined ? undefined : await checkGuests(ids);
  } catch (error) {
    throw new HttpError(400, (error as Error).message);
  }
}

/** Who may add and delete events: people with "Add calendar events" (addsCalendarEvents; administrators too). */
async function calendarEditor(request: Request) {
  const viewer = await requireUser(request);
  if (new URL(request.url).searchParams.get('widget') !== 'calendar') throw new HttpError(400, 'Unknown widget.');
  const who = { id: viewer.id, role: viewer.role, apps: viewer.apps, department: await departmentOf(viewer.id) };
  if (!addsCalendarEvents(who)) throw new HttpError(403, 'You are not allowed to add events to the company calendar.');
  if (!calendarConfig()) throw new HttpError(409, 'The company Google Calendar is not connected here.');
  return { ...who, email: viewer.email };
}

/** "Add event" in the calendar widget (decision of 30.11.2026): straight into the company's Google Calendar. */
export function dashboardPost(request: Request): Promise<Response> {
  if (isLabelsRequest(request)) return labelsHandler(request);
  if (isMeetingsRequest(request)) return meetingsHandler(request);
  return handle(async () => {
    const body = await readJson<Record<string, unknown>>(request);
    if (body?.action === 'respond') return answer(request, body);
    if (body?.action === 'check') return json(await eventConflicts(request, body));
    const viewer = await calendarEditor(request);
    let event;
    try {
      event = cleanEvent(body);
    } catch (error) {
      if (error instanceof CalendarEventError) throw new HttpError(400, error.message);
      throw error;
    }
    const guests = (await guestsFrom(body)) ?? [];
    const name = await authorName(viewer.id, viewer.email);
    const row = await createEvent(event, { id: viewer.id, name }, appUrl(request), await labelColor(event.label), await guestNames(guests));
    if (!row) throw new HttpError(409, 'The company Google Calendar is not connected here.');
    const invited = await setGuests(row.id, guests, viewer.id);
    await notifyInvited(appUrl(request), `event-${row.id}`, event, invited, { id: viewer.id, name });
    return json({ event: eventItem(row, viewer, (await guestsOf([row.id])).get(row.id)) }, 201);
  });
}

/**
 * The clashes of an event before it is saved (Paweł 30.12.2026): what its author and the invited people already have
 * then. A repeating event: its first date only. A request for leave asks the same about the person themselves
 * (`leave: { start, end }`), so nobody forgets a meeting on a day off.
 */
async function eventConflicts(request: Request, body: Record<string, unknown>) {
  const leave = body.leave as { start?: unknown; end?: unknown } | undefined;
  if (leave) {
    const user = await requireUser(request);
    if (!isDay(leave.start) || !isDay(leave.end) || leave.end < leave.start || leave.end > shiftDay(leave.start, 366)) throw new HttpError(400, 'The days are invalid.');
    const range = daysRange(leave.start, leave.end);
    return findConflicts({ startsAt: range.start, endsAt: range.end, people: [user.id], onsite: false, viewer: { id: user.id, full: false }, withoutLeave: true, withoutCompany: true });
  }
  const viewer = await calendarEditor(request);
  let event;
  try {
    event = cleanEvent(body);
  } catch (error) {
    if (error instanceof CalendarEventError) throw new HttpError(400, error.message);
    throw error;
  }
  const guests = (await guestsFrom(body)) ?? [];
  const own = body.id ? await editableEvent(eventIdOf(body.id), viewer) : null;
  const author = own ? own.author : viewer.id;
  const range = event.allDay ? daysRange(event.start, shiftDay(event.end, -1)) : { start: event.start, end: event.end };
  return findConflicts({
    startsAt: range.start,
    endsAt: range.end,
    people: [...new Set([...(author ? [author] : []), ...guests])],
    onsite: Boolean(event.location),
    exclude: { event: own?.target },
    viewer: { id: viewer.id, full: seesFullCalendar(viewer) },
    withoutCompany: event.allDay,
  });
}

const eventIdOf = (value: unknown) => {
  const id = typeof value === 'string' ? value.replace(/^event-/, '') : '';
  if (!/^[a-zA-Z0-9_]{1,1024}$/.test(id)) throw new HttpError(400, 'Event ID is invalid.');
  return id;
};

/**
 * The event this person may change or delete: one added in the hub by its author or an administrator, one made in
 * Google only by an administrator (9.12.2026).
 */
async function editableEvent(id: string, viewer: { id: string; role: string }) {
  const found = await calendarEvent(id);
  if (!found) throw new HttpError(404, 'This event is no longer in the company calendar.');
  if (viewer.role === 'admin') return found;
  if (!found.author) throw new HttpError(403, 'Only administrators can change events made in Google Calendar here. Change it in Google Calendar.');
  if (found.author !== viewer.id) throw new HttpError(403, 'Only the person who added the event or an administrator can change it.');
  return found;
}

/** Google did not let the service account change the event (another organiser's invitation, say). */
function refused(error: unknown): never {
  if (error instanceof GoogleRefused) throw new HttpError(409, 'Google Calendar did not allow this change. The event probably belongs to someone else: change it in Google Calendar.');
  throw error;
}

async function authorName(id: string, fallback: string): Promise<string> {
  const { data } = await db().from('profiles').select('full_name').eq('id', id).maybeSingle();
  return (data?.full_name as string | null)?.trim() || fallback;
}

/**
 * An invited person's answer (9.12.2026): Going or Not going; "Not going" tells who invited them. Anyone invited may
 * answer, also without "Add calendar events".
 */
async function answer(request: Request, body: Record<string, unknown>): Promise<Response> {
  const viewer = await requireUser(request);
  if (new URL(request.url).searchParams.get('widget') !== 'calendar') throw new HttpError(400, 'Unknown widget.');
  if (!isGuestResponse(body.response) || body.response === 'pending') throw new HttpError(400, 'Answer Going or Not going.');
  const found = await calendarEvent(eventIdOf(body.id));
  if (!found) throw new HttpError(404, 'This event is no longer in the company calendar.');
  const saved = await respond(found.target, viewer.id, body.response);
  if (!saved) throw new HttpError(403, 'You are not invited to this event.');
  const name = await authorName(viewer.id, viewer.email);
  await answered(found.target, { id: viewer.id, name });
  if (body.response === 'not_going') {
    await notifyDeclined(appUrl(request), `event-${found.target}`, found, saved.invitedBy, { id: viewer.id, name });
  }
  return json({ ok: true, response: body.response, guests: (await guestsOf([found.target])).get(found.target) ?? [] });
}

/** "Edit event": the form of an event (GET …&widget=calendar&event=<id>); `fromGoogle` for one made in Google. */
async function eventToEdit(request: Request, id: string): Promise<Response> {
  const viewer = await calendarEditor(request);
  const found = await editableEvent(eventIdOf(id), viewer);
  const guests = await guestIds(found.target);
  return json({ id: `event-${found.target}`, form: eventForm({ ...found, guests }), ...(found.author ? {} : { fromGoogle: true }) });
}

/**
 * Saves "Edit event" (decision of 30.11.2026): the whole series of a repeating event; the author stays who added it.
 * An event made in Google (administrators, 9.12.2026) gets only the fields that changed, the rest stays as in Google.
 */
export function dashboardPatch(request: Request): Promise<Response> {
  if (isLabelsRequest(request)) return labelsHandler(request);
  if (isMeetingsRequest(request)) return meetingsHandler(request);
  return handle(async () => {
    const viewer = await calendarEditor(request);
    const body = await readJson<Record<string, unknown>>(request);
    const found = await editableEvent(eventIdOf(body.id), viewer);
    let event;
    try {
      event = cleanEvent(body);
    } catch (error) {
      if (error instanceof CalendarEventError) throw new HttpError(400, error.message);
      throw error;
    }
    const color = event.label && event.label === found.label ? await labelColor(event.label).catch(() => null) : await labelColor(event.label);
    const guests = await guestsFrom(body);
    let row;
    if (found.author) {
      const name = await authorName(found.author, found.author === viewer.id ? viewer.email : 'Nutri Partners');
      const names = await guestNames(guests ?? (await guestIds(found.target)));
      row = await updateEvent(found.target, event, { id: found.author, name }, appUrl(request), color, names);
    } else {
      row = await patchEvent(found.target, googleEventPatch(eventForm(found), body, event, color, found.visibility)).catch(refused);
    }
    if (!row) throw new HttpError(409, 'The company Google Calendar is not connected here.');
    const me = { id: viewer.id, name: await authorName(viewer.id, viewer.email) };
    const eventId = `event-${found.target}`;
    const before = await guestIds(found.target);
    const { added, gone } = guests ? await changeGuests(found.target, guests, viewer.id) : { added: [], gone: [] };
    await notifyInvited(appUrl(request), eventId, event, added, me);
    // 9.12.2026: the guests who stay hear about a new time or place (C1), the ones taken off the list are told (C2),
    // and the author of an event an administrator changed hears about it (C3).
    await notifyChanged(appUrl(request), eventId, event, before.filter((id) => !gone.includes(id)), me, eventChanges(found, event));
    await notifyUninvited(appUrl(request), eventId, found, gone, me);
    await notifyAuthor(appUrl(request), eventId, event, found.author, me, false);
    return json({ event: eventItem(row, viewer, (await guestsOf([found.target])).get(found.target)) });
  });
}

/** Deletes an event (the whole series): one added in the hub by its author or an administrator, one made in Google by an administrator. */
export function dashboardDelete(request: Request): Promise<Response> {
  if (isLabelsRequest(request)) return labelsHandler(request);
  if (isMeetingsRequest(request)) return meetingsHandler(request);
  return handle(async () => {
    const viewer = await calendarEditor(request);
    const body = await readJson<{ id?: unknown }>(request);
    const found = await editableEvent(eventIdOf(body.id), viewer);
    await deleteEvent(found.target).catch(refused);
    const invited = await dropGuests(found.target);
    const me = { id: viewer.id, name: await authorName(viewer.id, viewer.email) };
    await notifyCancelled(appUrl(request), found, invited, viewer.id, found.target, me.name);
    await notifyAuthor(appUrl(request), `event-${found.target}`, found, found.author, me, true);
    return json({ ok: true });
  });
}

/**
 * The calendar widget: holidays, who is away (people with Leave) and the company calendar: every event for
 * administrators and "Full calendar" (seesFullCalendar), else only those marked "Visible to everyone".
 */
export async function calendarWeek(viewer: Viewer & { id: string }, from: string, days = CALENDAR_DAYS): Promise<CalendarWeek> {
  const to = shiftDay(from, days - 1);
  const holidays: CalendarItem[] = eachDate(from, to).flatMap((day) => {
    const name = holidayName(day);
    return name ? [{ id: `holiday-${day}`, kind: 'holiday' as const, title: name, detail: null, start: day, end: shiftDay(day, 1), allDay: true, location: null }] : [];
  });
  const seesLeave = leaveOn() && canUse(viewer, 'leave');
  const [away, google, labels, meetings] = await Promise.all([
    seesLeave ? absences({ id: viewer.id, isAdmin: viewer.role === 'admin', apps: toApps(viewer.apps), allTypes: seesFullCalendar(viewer) }, from, to) : Promise.resolve([]),
    listEvents(dayStart(from), dayStart(shiftDay(to, 1))).then(
      (rows) => ({ state: rows ? ('on' as const) : ('off' as const), rows: rows ?? [] }),
      (error) => {
        logError('dashboard.calendar', error);
        return { state: 'error' as const, rows: [] };
      },
    ),
    listLabels().catch((error) => (logError('dashboard.labels', error), [])),
    meetingItems(viewer, from, to).catch((error) => (logError('dashboard.meetings', error), [] as CalendarItem[])),
  ]);
  const full = seesFullCalendar(viewer);
  const canAdd = addsCalendarEvents(viewer) && google.state === 'on';
  const [guests, people] = await Promise.all([
    guestsOf(google.rows.map(seriesOf)).catch((error) => (logError('dashboard.invites', error), new Map<string, CalendarGuest[]>())),
    canAdd ? invitablePeople().catch((error) => (logError('dashboard.people', error), [])) : Promise.resolve(undefined),
  ]);
  // The ends of employees' contracts and other documents, only for "Employee files" (29.12.2026).
  const ends = seesEmployeeFiles(viewer) ? await fileEnds(from, to, labels).catch((error) => (logError('dashboard.employeeFiles', error), [])) : [];
  // Invited people see the event even when it is not "Visible to everyone" (9.12.2026).
  const invited = (e: CalendarEventRow) => guests.get(seriesOf(e))?.some((g) => g.id === viewer.id) ?? false;
  const events = google.rows.filter((e) => full || e.everyone || invited(e)).map((e) => eventItem(e, viewer, guests.get(seriesOf(e))));
  return { from, days, google: google.state, canAdd, ...(people ? { people } : {}), labels, canManageLabels: managesCalendarLabels(viewer), canAddMeeting: addsClientMeetings(viewer), items: [...holidays, ...away, ...ends, ...meetings, ...events] };
}

export function dashboardGet(request: Request): Promise<Response> {
  if (isMeetingsRequest(request)) return meetingsHandler(request);
  if (isResultsRequest(request)) return resultsGet(request);
  if (isTeamResultsRequest(request)) return teamResultsGet(request);
  return handle(async () => {
    const viewer = await requireUser(request);
    const params = new URL(request.url).searchParams;
    const widget = params.get('widget') as WidgetId | null;
    // The person's contests (administrators: any): running, ended in the last 7 days, next to start.
    if (widget === 'contest') return json({ results: await homeContestsFor({ id: viewer.id, isAdmin: viewer.role === 'admin' }) });
    if (widget === 'calendar' && params.get('event')) return eventToEdit(request, params.get('event')!);
    if (widget === 'calendar') {
      const from = params.get('from') || dayOf(new Date());
      if (!isDay(from)) throw new HttpError(400, 'The day is invalid (expected YYYY-MM-DD).');
      // The Calendar module asks for a whole month (up to six weeks); the widget for a week.
      const days = Number(params.get('days') || CALENDAR_DAYS);
      if (!Number.isInteger(days) || days < 1 || days > CALENDAR_MAX_DAYS) throw new HttpError(400, `The number of days is invalid (1–${CALENDAR_MAX_DAYS}).`);
      const department = await departmentOf(viewer.id);
      const who = { id: viewer.id, role: viewer.role, apps: viewer.apps, department };
      if (!canSeeWidget(who, 'calendar', leaveOn())) throw new HttpError(403, 'This widget is not available to you.');
      return json(await calendarWeek(who, from, days));
    }
    if (widget !== 'contracts' && widget !== 'leaderboard') throw new HttpError(400, 'Unknown widget.');
    const month = params.get('month') || monthOf(new Date());
    if (!isMonth(month)) throw new HttpError(400, 'The month is invalid (expected YYYY-MM).');
    if (month > monthOf(new Date())) throw new HttpError(400, 'This month has not started yet.');

    const department = await departmentOf(viewer.id);
    if (!canSeeWidget({ role: viewer.role, apps: viewer.apps, department }, widget)) {
      throw new HttpError(403, 'This widget is not available to you.');
    }

    if (widget === 'contracts') {
      const [rows, previous] = await Promise.all([contracts(month), contracts(shiftMonth(month, -1))]);
      return json(summarize(month, rows, previous));
    }
    const [rows, everyone] = await Promise.all([contracts(month), people()]);
    return json(rank(everyone, rows, viewer.role === 'admin', month));
  });
}
