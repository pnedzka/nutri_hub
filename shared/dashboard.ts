// The hub's home page: a dashboard of widgets. Who sees which widget, the months they show and the sums behind the
// sales widgets. Shared by the page (what to show) and the server (what to send): the server checks again and never
// sends a widget's data to someone who may not see it.

import { canUse, type Role } from './access.js';
import type { ClientMeeting } from './clientMeetings.js';

export type WidgetId = 'news' | 'contracts' | 'leaderboard' | 'contest' | 'calendar' | 'deliveries' | 'results' | 'team' | 'recruitment';

/** Departments of `profiles.department` that the widgets look at (set in User management and My profile). */
export const BOARD = 'Board';
export const TRADE = 'Trade';
export const ADMINISTRATION = 'Administration';

export interface Viewer {
  role: Role;
  apps: readonly string[];
  department: string | null;
}

const isIn = (department: string | null, ...names: string[]) => !!department && names.some((n) => n.toLowerCase() === department.trim().toLowerCase());

/**
 * Who sees a widget (decisions of 23.11.2026):
 * - news: people with News;
 * - contracts (the company's contracts and turnover in EUR): administrators, Board and Administration;
 * - leaderboard: administrators and the sales side, as in the old intranet (Admin, Sales Rep, Sales Support): Trade,
 *   Administration and Board;
 * - contest: everyone may ask; the server answers only with a contest the person takes part in (administrators: any);
 * - calendar (decision of 24.11.2026): people with Leave see who is away and the public holidays (moduleAvailable =
 *   Leave is on) and the events of the company's Google Calendar marked "Visible to everyone"; administrators and
 *   people with "Full calendar" (seesFullCalendar, decision of 9.12.2026) see every event, which holds private entries
 *   too (doctor's visits, training).
 */
export function canSeeWidget(viewer: Viewer, widget: WidgetId, moduleAvailable = true): boolean {
  if (widget === 'news') return moduleAvailable && canUse(viewer, 'news');
  if (widget === 'calendar') return (moduleAvailable && canUse(viewer, 'leave')) || seesFullCalendar(viewer) || addsCalendarEvents(viewer);
  if (widget === 'contest') return true;
  if (widget === 'deliveries') return moduleAvailable && seesDeliveries(viewer);
  // "My results" (30.12.2026): Trade; the server shows it only to those in the sales ranking.
  if (widget === 'results') return moduleAvailable && isIn(viewer.department, TRADE);
  // "Team results" (30.12.2026): the people with Sales performance (administrators have it anyway).
  if (widget === 'team') return moduleAvailable && canUse(viewer, 'sales');
  // "Recruitment" (31.12.2026): the people who open the module.
  if (widget === 'recruitment') return moduleAvailable && (canUse(viewer, 'recruitment') || canUse(viewer, 'recruitment-admin'));
  if (viewer.role === 'admin') return true;
  if (widget === 'contracts') return isIn(viewer.department, BOARD, ADMINISTRATION);
  return isIn(viewer.department, TRADE, ADMINISTRATION, BOARD);
}

/**
 * Deliveries widget (Paweł 9.12.2026, for logistics): the people who see Contracts → Deliveries. Administrators, View
 * contracts, contract administration and signers see every contract's deliveries; traders (Paweł 10.12.2026) only
 * those of their own contracts (the server filters in view=deliveries).
 */
export const seesDeliveries = (viewer: Pick<Viewer, 'role' | 'apps'>) =>
  viewer.role === 'admin' || ['contracts', 'contracts-for-others', 'contracts-view', 'contracts-admin', 'contracts-sign'].some((app) => viewer.apps.includes(app));

/**
 * "Full calendar" (decision of 9.12.2026, replaces the departments Board and Administration): every event of the
 * company's Google Calendar and the type of everyone's leave in the calendar widget. Others see only the events marked
 * "Visible to everyone" and the type of leave only where Leave shows it to them (seesType), else "Absent".
 */
export const seesFullCalendar = (viewer: Pick<Viewer, 'role' | 'apps'>) => canUse(viewer, 'calendar-all');

/**
 * "Add event" in the calendar widget: the permission "Add calendar events" (decision of 30.11.2026, given to Board
 * and Administration; administrators have it anyway). It does not show the other events of the company calendar to
 * people without seesFullCalendar.
 */
export const addsCalendarEvents = (viewer: Viewer) => canUse(viewer, 'calendar-events');

// ── Labels of events (decision of 9.12.2026) ──────────────────────────────────────────────────────────────────────

/** The colours of Google Calendar's events (colorId → name and hex), so a label has the same colour there. */
export const LABEL_COLORS = {
  '11': { name: 'Tomato', hex: '#D50000' },
  '4': { name: 'Flamingo', hex: '#E67C73' },
  '6': { name: 'Tangerine', hex: '#F4511E' },
  '5': { name: 'Banana', hex: '#F6BF26' },
  '2': { name: 'Sage', hex: '#33B679' },
  '10': { name: 'Basil', hex: '#0B8043' },
  '7': { name: 'Peacock', hex: '#039BE5' },
  '9': { name: 'Blueberry', hex: '#3F51B5' },
  '1': { name: 'Lavender', hex: '#7986CB' },
  '3': { name: 'Grape', hex: '#8E24AA' },
  '8': { name: 'Graphite', hex: '#616161' },
} as const;
export type LabelColor = keyof typeof LABEL_COLORS;
export const isLabelColor = (value: unknown): value is LabelColor => typeof value === 'string' && Object.hasOwn(LABEL_COLORS, value);

/** A label of the company calendar's events: chosen when adding an event, kept by managesCalendarLabels. */
export interface CalendarLabel {
  id: string;
  name: string;
  color: LabelColor;
}

export const LABEL_NAME_MAX = 40;

/** "Manage calendar labels" (decision of 9.12.2026: administrators and administration). */
export const managesCalendarLabels = (viewer: Pick<Viewer, 'role' | 'apps'>) => canUse(viewer, 'calendar-labels');

/** Checks a label from the form; throws CalendarEventError with a message for the person. */
export function cleanLabel(input: unknown): { name: string; color: LabelColor } {
  const body = (input ?? {}) as Record<string, unknown>;
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw new CalendarEventError('Give the label a name.');
  if (name.length > LABEL_NAME_MAX) throw new CalendarEventError(`A label can have up to ${LABEL_NAME_MAX} characters.`);
  if (!isLabelColor(body.color)) throw new CalendarEventError('Choose the colour of the label.');
  return { name, color: body.color };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isLabelId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

// ── Months ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "2026-11" for a date, in Polish time (a contract made at 00:30 on 1 December belongs to December). */
export function monthOf(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit' }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}`;
}

export const isMonth = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

/** The month before or after ("2026-01", -1 → "2025-12"). */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const index = y * 12 + (m - 1) + by;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** Midnight in Warsaw at the start of a day (YYYY-MM-DD), as an ISO time. */
export function dayStart(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  // Warsaw is UTC+1 in winter and UTC+2 in summer; take the offset that this day has there (at noon).
  const probe = new Date(Date.UTC(y, m - 1, d, 12));
  const local = new Date(probe.toLocaleString('en-US', { timeZone: 'Europe/Warsaw' }));
  const utc = new Date(probe.toLocaleString('en-US', { timeZone: 'UTC' }));
  const offsetMinutes = Math.round((local.getTime() - utc.getTime()) / 60000);
  return new Date(Date.UTC(y, m - 1, d) - offsetMinutes * 60000).toISOString();
}

/** "2026-11-24" for a date, in Polish time. */
export function dayOf(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** The day before or after ("2026-11-30", 1 → "2026-12-01"). */
export function shiftDay(day: string, by: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + by);
  return date.toISOString().slice(0, 10);
}

/** Midnight in Warsaw on the first day of the month, as an ISO time (the start of a month's range). */
export const monthStart = (month: string) => dayStart(`${month}-01`);

/** "November 2026". */
export function monthLabel(month: string, style: 'long' | 'short' = 'long'): string {
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', { month: style, year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 15)));
}

// ── Contracts ──────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * One contract, as dashboard_api.contracts returns it (db/central/dashboard_api.sql): from the old intranet or from
 * the hub's Contracts module (source 'hub'), each number once, cancelled ones left out.
 */
export interface ContractRow {
  contract_id: string;
  contract_type: string | null;
  status: string | null;
  owner_name: string | null;
  created_at: string;
  value_eur: number | string | null;
  source?: 'intranet' | 'hub';
}

export interface ContractTotals {
  count: number;
  /** Sum in EUR of the contracts whose value could be converted. */
  eur: number;
}

export interface ContractsSummary {
  month: string;
  sales: ContractTotals;
  purchases: ContractTotals;
  /** Waiting for approval: in the intranet (Pending, Pending Assignment) or in the hub (not signed yet). */
  pending: number;
  /** Contracts left out of the EUR sums (a currency without a rate). */
  withoutEur: number;
  previous: { month: string; sales: ContractTotals; purchases: ContractTotals };
}

/** Intranet: Pending, Pending Assignment. Hub (contracts.contracts): every step before the signature. */
const PENDING = ['pending', 'pending assignment', 'admin_review', 'signature', 'board', 'returned'];

function totals(rows: ContractRow[], type: 'S' | 'P'): ContractTotals {
  const of = rows.filter((r) => r.contract_type === type);
  const eur = of.reduce((sum, r) => sum + (r.value_eur === null ? 0 : Number(r.value_eur) || 0), 0);
  return { count: of.length, eur: Math.round(eur) };
}

/** The widget "Contracts this month": counts and EUR turnover of sales (S) and purchases (P). */
export function summarize(month: string, rows: ContractRow[], previousRows: ContractRow[]): ContractsSummary {
  return {
    month,
    sales: totals(rows, 'S'),
    purchases: totals(rows, 'P'),
    pending: rows.filter((r) => PENDING.includes((r.status ?? '').toLowerCase())).length,
    withoutEur: rows.filter((r) => r.value_eur === null).length,
    previous: { month: shiftMonth(month, -1), sales: totals(previousRows, 'S'), purchases: totals(previousRows, 'P') },
  };
}

// ── Sales leaderboard ──────────────────────────────────────────────────────────────────────────────────────────────

export interface LeaderboardPerson {
  id: string;
  name: string;
  department: string | null;
  jobTitle: string | null;
  avatarUrl: string | null;
}

export interface LeaderboardEntry extends LeaderboardPerson {
  contracts: number;
}

export interface Leaderboard {
  month: string;
  entries: LeaderboardEntry[];
}

const nameKey = (name: string) => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Who takes part: active people of Trade, and anyone else with a contract that month, except the Board (the old
 * intranet left out the management and the office by name). Contracts count by their owner's name, as the
 * intranet stores it; owners without an account in the hub are left out, as in the intranet.
 */
export function isParticipant(person: Pick<LeaderboardPerson, 'department'>, contracts: number): boolean {
  if (isIn(person.department, BOARD)) return false;
  return contracts > 0 || isIn(person.department, TRADE);
}

/**
 * The ranking as in the old intranet: every contract that is not cancelled (sales and purchases), most contracts
 * first, then by name. Administrators see everyone; others see the people with contracts and always the top three.
 * (The intranet meant the same but picked "the top three" before sorting, so people saw three random colleagues.)
 */
export function rank(people: LeaderboardPerson[], rows: ContractRow[], viewerIsAdmin: boolean, month: string): Leaderboard {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!row.owner_name) continue;
    const key = nameKey(row.owner_name);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const entries = people
    .map((p) => ({ ...p, contracts: counts.get(nameKey(p.name)) ?? 0 }))
    .filter((e) => isParticipant(e, e.contracts))
    .sort((a, b) => b.contracts - a.contracts || a.name.localeCompare(b.name, 'pl'));
  return { month, entries: viewerIsAdmin ? entries : entries.filter((e, index) => e.contracts > 0 || index < 3) };
}

// ── Calendar ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** How many days the calendar widget shows at a time. */
export const CALENDAR_DAYS = 7;
/** The most days one request may ask for: six weeks, the month view of the Calendar module (9.12.2026). */
export const CALENDAR_MAX_DAYS = 42;

/**
 * One entry of the calendar widget:
 * - event: from the company's Google Calendar (title, time, place, the description as text; no attendees);
 * - absence: approved leave from Leave (title = the person; detail = the type for those who may see it, else "Absent");
 * - remote: approved remote work from Leave (not an absence, 9.12.2026; detail "Remote work" for everyone);
 * - holiday: a Polish public holiday;
 * - meeting: a trader's meeting with a client (30.12.2026, clientMeetings.ts), kept in the Intranet, not in Google.
 */
export interface CalendarItem {
  id: string;
  kind: 'event' | 'absence' | 'remote' | 'holiday' | 'meeting';
  title: string;
  detail: string | null;
  /** All-day entries: YYYY-MM-DD and the day after the last day (as Google keeps them); others: ISO times. */
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  /** An event added in the hub that this person may delete (its author or an administrator). */
  canDelete?: boolean;
  /** One occurrence of a repeating event (deleting it deletes the whole series). */
  recurring?: boolean;
  /** Events: the description from Google as plain text, without the line the Intranet adds (eventDescription). */
  description?: string | null;
  /** Events added in the Intranet: who added them (from that line). */
  addedBy?: string | null;
  /** Events: marked "Visible to everyone" (in the Intranet, or as Public in Google). */
  everyone?: boolean;
  /** Events added in the Intranet: the id of their label (CalendarWeek.labels), if any. */
  label?: string | null;
  /** Events: the people invited in the Intranet (9.12.2026) and their answers. */
  guests?: CalendarGuest[];
  /** The end of a document from Employee files (29.12.2026): whose file it is. Only people with "Employee files" get such entries. */
  employeeFile?: string;
  /** Events this person is invited to: their own answer (they may change it in the details). */
  myResponse?: GuestResponse;
  /** A meeting with a client: everything about it (only its traders, administrators and "Full calendar" get it). */
  meeting?: ClientMeeting;
}

/** An answer to an invitation to an event (9.12.2026, owner's decision: Going / Not going). */
export const GUEST_RESPONSES = ['pending', 'going', 'not_going'] as const;
export type GuestResponse = (typeof GUEST_RESPONSES)[number];
export const isGuestResponse = (value: unknown): value is GuestResponse => typeof value === 'string' && (GUEST_RESPONSES as readonly string[]).includes(value);

/** A person invited to an event of the company calendar. */
export interface CalendarGuest {
  id: string;
  name: string;
  response: GuestResponse;
}

/** Someone who can be invited: an active account that sees the company calendar (canSeeWidget 'calendar'). */
export interface CalendarPerson {
  id: string;
  name: string;
}

/** The most people one event may have invited. */
export const GUESTS_MAX = 50;

/** The invited people of the form (ids, without duplicates); undefined when the form does not say (keep them). */
export function cleanGuests(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string' || !UUID.test(id))) throw new CalendarEventError('The invited people are invalid.');
  const ids = [...new Set(value.map((id: string) => id.toLowerCase()))];
  if (ids.length > GUESTS_MAX) throw new CalendarEventError(`You can invite up to ${GUESTS_MAX} people.`);
  return ids;
}

const STAMP = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/**
 * "Add to my Google Calendar" for an invited person (the company calendar cannot send Google invitations: its service
 * account is not in Google Workspace): Google's form for a new event in one's own calendar, filled in.
 */
export function googleCalendarLink(event: { title: string; allDay: boolean; start: string; end: string; location?: string | null; description?: string | null; recurrence?: string[] }): string {
  const dates = event.allDay ? `${event.start.replace(/-/g, '')}/${event.end.replace(/-/g, '')}` : `${STAMP(event.start)}/${STAMP(event.end)}`;
  const query = new URLSearchParams({ action: 'TEMPLATE', text: event.title, dates, ctz: 'Europe/Warsaw' });
  if (event.location) query.set('location', event.location);
  if (event.description) query.set('details', event.description);
  const rule = event.recurrence?.find((r) => r.startsWith('RRULE:'));
  if (rule) query.set('recur', rule);
  return `https://calendar.google.com/calendar/render?${query}`;
}

export interface CalendarWeek {
  from: string;
  /** How many days from `from` (7 in the widget, up to CALENDAR_MAX_DAYS in the Calendar module). */
  days?: number;
  /**
   * The company's Google Calendar: 'on', 'off' (not set up, e.g. in Preview: GOOGLE_CALENDAR_ID,
   * GOOGLE_SERVICE_ACCOUNT), 'error' (Google did not answer) or null (this person does not see it).
   */
  google: 'on' | 'off' | 'error' | null;
  /** May add events to the company calendar (who sees it, when it is connected). */
  canAdd?: boolean;
  /** With canAdd: the people who can be invited to an event (9.12.2026). */
  people?: CalendarPerson[];
  /** The labels of events (9.12.2026), and whether this person keeps their list. */
  labels?: CalendarLabel[];
  canManageLabels?: boolean;
  /** May add meetings with clients (Trade and administrators, 30.12.2026). */
  canAddMeeting?: boolean;
  items: CalendarItem[];
}

/**
 * The days the month view of the Calendar module shows: whole weeks from the Monday on or before the 1st to the Sunday
 * on or after the last day (35 or 42 days, 28 for a February that starts on a Monday).
 */
export function monthGrid(month: string): { from: string; days: number } {
  const first = `${month}-01`;
  const weekday = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday 0 … Sunday 6
  const from = shiftDay(first, -weekday(first));
  const last = shiftDay(`${shiftMonth(month, 1)}-01`, -1);
  const to = shiftDay(last, 6 - weekday(last));
  return { from, days: Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1 };
}

const KIND_ORDER: Record<CalendarItem['kind'], number> = { holiday: 0, absence: 1, remote: 2, meeting: 3, event: 3 };
const startTime = (item: CalendarItem) => new Date(item.allDay ? `${item.start}T00:00:00Z` : item.start).getTime();

/** The days from `from` with their entries (one lasting several days is on each of them): holidays, all-day, by time. */
export function calendarDays(from: string, items: CalendarItem[], days = CALENDAR_DAYS): { day: string; items: CalendarItem[] }[] {
  return Array.from({ length: days }, (_, i) => {
    const day = shiftDay(from, i);
    const begins = new Date(dayStart(day)).getTime();
    const ends = new Date(dayStart(shiftDay(day, 1))).getTime();
    const on = items
      .filter((e) => (e.allDay ? e.start <= day && day < e.end : new Date(e.start).getTime() < ends && new Date(e.end).getTime() > begins))
      .sort((a, b) =>
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || Number(b.allDay) - Number(a.allDay) || startTime(a) - startTime(b) || a.title.localeCompare(b.title, 'pl'));
    return { day, items: on };
  });
}

// ── New events of the company calendar (decision of 30.11.2026) ────────────────────────────────────────────────────

/** "Add event" in the calendar widget, as the form sends it. */
export interface NewCalendarEvent {
  title: string;
  /** YYYY-MM-DD, the first and the last day. */
  date: string;
  endDate?: string;
  allDay: boolean;
  /** HH:MM in Polish time; only without allDay. */
  startTime?: string;
  endTime?: string;
  location?: string;
  description?: string;
  /** Repeats (decision of 30.11.2026); 'none' or missing = once. */
  repeat?: Repeat;
  /** YYYY-MM-DD, the last day it may happen; empty = no end. */
  repeatUntil?: string;
  /** Shown to everyone who sees the calendar widget, not only to "Full calendar" (decision of 9.12.2026). */
  everyone?: boolean;
  /** The id of a label (CalendarLabel); empty = none. */
  label?: string;
  /** The people invited (profiles ids, 9.12.2026); missing = no change when editing. */
  guests?: string[];
}

export const REPEATS = {
  none: 'Does not repeat',
  daily: 'Every day',
  weekdays: 'Every working day (Mon–Fri)',
  weekly: 'Every week',
  biweekly: 'Every 2 weeks',
  monthly: 'Every month (same day of the month)',
  yearly: 'Every year',
} as const;
export type Repeat = keyof typeof REPEATS;

const RULES: Record<Exclude<Repeat, 'none'>, string> = {
  daily: 'FREQ=DAILY',
  weekdays: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
  weekly: 'FREQ=WEEKLY',
  biweekly: 'FREQ=WEEKLY;INTERVAL=2',
  monthly: 'FREQ=MONTHLY',
  yearly: 'FREQ=YEARLY',
};

/**
 * The RRULE of Google Calendar (RFC 5545). UNTIL: the last day itself for all-day events, else the end of that day in
 * Poland, in UTC (as the standard asks for events with a time zone).
 */
export function recurrenceRule(repeat: Exclude<Repeat, 'none'>, until: string | null, allDay: boolean): string {
  if (!until) return `RRULE:${RULES[repeat]}`;
  const stamp = allDay
    ? until.replace(/-/g, '')
    : new Date(new Date(dayStart(shiftDay(until, 1))).getTime() - 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return `RRULE:${RULES[repeat]};UNTIL=${stamp}`;
}

/** An event ready for Google: all-day = dates (end = the day after the last day, as Google keeps them); else ISO times. */
export interface CleanCalendarEvent {
  title: string;
  allDay: boolean;
  start: string;
  end: string;
  location: string | null;
  description: string | null;
  /** RRULE lines of a repeating event. */
  recurrence?: string[];
  /** "Visible to everyone". */
  everyone: boolean;
  /** The id of its label; the server checks that it exists. */
  label: string | null;
}

export class CalendarEventError extends Error {}

export const EVENT_LIMITS = { title: 200, location: 200, description: 2000, days: 60 };

const isTime = (value: unknown): value is string => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const text = (value: unknown, max: number, name: string): string | null => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new CalendarEventError(`${name} is invalid.`);
  const clean = value.trim();
  if (clean.length > max) throw new CalendarEventError(`${name} can have up to ${max} characters.`);
  return clean || null;
};
/** A time in Poland on a day, as an ISO string. */
export const warsawTime = (day: string, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(new Date(dayStart(day)).getTime() + (h * 60 + m) * 60_000).toISOString();
};

/** Checks the form; throws CalendarEventError with a message for the person. */
export function cleanEvent(input: unknown): CleanCalendarEvent {
  const body = (input ?? {}) as Record<string, unknown>;
  const title = text(body.title, EVENT_LIMITS.title, 'The title');
  if (!title) throw new CalendarEventError('Give the event a title.');
  if (!isDay(body.date)) throw new CalendarEventError('Choose the day of the event.');
  const date = body.date;
  const endDate = body.endDate === undefined || body.endDate === '' || body.endDate === null ? date : body.endDate;
  if (!isDay(endDate)) throw new CalendarEventError('The last day is invalid.');
  if (endDate < date) throw new CalendarEventError('The event cannot end before it starts.');
  if (endDate > shiftDay(date, EVENT_LIMITS.days - 1)) throw new CalendarEventError(`An event can last up to ${EVENT_LIMITS.days} days.`);
  const location = text(body.location, EVENT_LIMITS.location, 'The place');
  const description = text(body.description, EVENT_LIMITS.description, 'The description');
  const repeat = body.repeat === undefined || body.repeat === null || body.repeat === '' ? 'none' : body.repeat;
  if (typeof repeat !== 'string' || !(repeat in REPEATS)) throw new CalendarEventError('Choose how the event repeats.');
  let recurrence: string[] | undefined;
  if (repeat !== 'none') {
    if (endDate !== date) throw new CalendarEventError('A repeating event has to start and end on the same day.');
    const until = body.repeatUntil === undefined || body.repeatUntil === null || body.repeatUntil === '' ? null : body.repeatUntil;
    if (until !== null && !isDay(until)) throw new CalendarEventError('The last repeat day is invalid.');
    if (until !== null && until < date) throw new CalendarEventError('The repeats cannot end before the event starts.');
    recurrence = [recurrenceRule(repeat as Exclude<Repeat, 'none'>, until, body.allDay === true)];
  }
  const repeats = recurrence ? { recurrence } : {};
  const everyone = body.everyone === true;
  const label = body.label === undefined || body.label === null || body.label === '' ? null : body.label;
  if (label !== null && !isLabelId(label)) throw new CalendarEventError('The label is invalid.');
  if (body.allDay === true) return { title, allDay: true, start: date, end: shiftDay(endDate, 1), location, description, everyone, label, ...repeats };
  if (!isTime(body.startTime) || !isTime(body.endTime)) throw new CalendarEventError('Give the start and end time, or mark the event as all day.');
  const start = warsawTime(date, body.startTime);
  const end = warsawTime(endDate, body.endTime);
  if (end <= start) throw new CalendarEventError('The event has to end after it starts.');
  return { title, allDay: false, start, end, location, description, everyone, label, ...repeats };
}

/** "Dodane w centrum aplikacji Nutri Partners przez …" (googleCalendar.ts): the line the hub adds to the description. */
export const HUB_FOOTER = 'Dodane w Intranecie Nutri Partners przez ';
/** The line events added before the rename (1.12.2026) carry; still cut off in the Edit form. */
const OLD_HUB_FOOTER = 'Dodane w centrum aplikacji Nutri Partners przez ';

/** The longest description the widget gets (the details window); Google allows 8 KB. */
export const DESCRIPTION_MAX = 2000;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

/**
 * The description of a Google event as plain text for the details window (1.12.2026): Google Calendar keeps what is
 * typed there as HTML, so line breaks stay and tags go (the page never shows HTML). The line the Intranet adds
 * ("Dodane w Intranecie Nutri Partners przez <name>: <link>") becomes `addedBy`.
 */
export function eventDescription(raw: string | null | undefined): { text: string | null; addedBy: string | null } {
  if (!raw) return { text: null, addedBy: null };
  let text = raw.replace(/\r\n?/g, '\n');
  if (/<[a-z/][^>]*>/i.test(text)) {
    text = text
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
      .replace(/<li[^>]*>/gi, '• ')
      .replace(/<[^>]*>/g, '');
  }
  text = text.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, name: string) => ENTITIES[name]);
  let addedBy: string | null = null;
  for (const footer of [HUB_FOOTER, OLD_HUB_FOOTER]) {
    const at = text.lastIndexOf(footer);
    if (at === -1 || (at > 0 && !text.slice(0, at).endsWith('\n'))) continue;
    // The line may be followed by the invited people ("Zaproszeni: …", googleCalendar.ts).
    const line = text.slice(at + footer.length).trim().split('\n')[0];
    const name = line.replace(/:\s*https?:\/\/\S*$/, '').trim();
    if (name && !name.includes('\n')) {
      addedBy = name;
      text = text.slice(0, at);
    }
    break;
  }
  text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length > DESCRIPTION_MAX) text = `${text.slice(0, DESCRIPTION_MAX).trimEnd()}…`;
  return { text: text || null, addedBy };
}

const WARSAW_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' });
const WARSAW_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** The repeat of an RRULE line made by recurrenceRule, with its last day; null for rules the hub does not make. */
export function readRecurrence(lines: string[] | undefined, allDay: boolean): { repeat: Repeat; repeatUntil: string } | null {
  if (!lines?.length) return { repeat: 'none', repeatUntil: '' };
  const rule = lines.find((l) => l.startsWith('RRULE:'));
  if (!rule || lines.length > 1) return null;
  const parts = rule.slice(6).split(';');
  const until = parts.find((p) => p.startsWith('UNTIL='))?.slice(6);
  const rest = parts.filter((p) => !p.startsWith('UNTIL=')).join(';');
  const repeat = (Object.keys(RULES) as Exclude<Repeat, 'none'>[]).find((r) => RULES[r] === rest);
  if (!repeat) return null;
  if (!until) return { repeat, repeatUntil: '' };
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z)?$/.exec(until);
  if (!m) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  if (allDay || !m[4]) return { repeat, repeatUntil: day };
  return { repeat, repeatUntil: WARSAW_DAY.format(new Date(`${day}T${m[4]}:${m[5]}:${m[6]}Z`)) };
}

/**
 * An event of the company calendar as the "Edit event" form shows it (start/end: dates, or times with an offset, as
 * Google gives them). `repeatsOther`: it repeats in a way the form cannot show (made or changed in Google).
 */
export function eventForm(event: { title: string; allDay: boolean; start: string; end: string; location: string | null; description: string | null; recurrence?: string[]; everyone?: boolean; label?: string | null; guests?: string[] }): Required<NewCalendarEvent> & { repeatsOther: boolean } {
  const description = (event.description ?? '').split(`\n\n${HUB_FOOTER}`)[0].split(`\n\n${OLD_HUB_FOOTER}`)[0];
  const repeats = readRecurrence(event.recurrence, event.allDay);
  const base = {
    title: event.title,
    location: event.location ?? '',
    description: description.startsWith(HUB_FOOTER) || description.startsWith(OLD_HUB_FOOTER) ? '' : description,
    repeat: repeats?.repeat ?? 'none',
    repeatUntil: repeats?.repeatUntil ?? '',
    repeatsOther: repeats === null,
    everyone: event.everyone === true,
    label: event.label ?? '',
    guests: event.guests ?? [],
  };
  if (event.allDay) {
    return { ...base, allDay: true, date: event.start, endDate: shiftDay(event.end, -1), startTime: '09:00', endTime: '10:00' };
  }
  const start = new Date(event.start);
  const end = new Date(event.end);
  return { ...base, allDay: false, date: WARSAW_DAY.format(start), endDate: WARSAW_DAY.format(end), startTime: WARSAW_TIME.format(start), endTime: WARSAW_TIME.format(end) };
}

/** A link to the place in Google Maps (the widget's events with a place). */
export const mapsLink = (place: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
