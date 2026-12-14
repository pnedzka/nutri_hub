// AI Assistant (14.12.2026, Paweł: "rób 1 i 2"): tools that read the Intranet's own data, Leave and the company
// calendar. They see exactly what the person sees in Leave and in the Calendar widget, because they call the same code
// (balances and requests of the person; calendarWeek with its rules on leave types, "Full calendar", "Visible to
// everyone" and invitations). In "Ask as" they answer as the chosen person.

import type Anthropic from '@anthropic-ai/sdk';
import { canUse, toApps, type Role } from '../../shared/access.js';
import { CALENDAR_MAX_DAYS, canSeeWidget, type CalendarItem, type Viewer } from '../../shared/dashboard.js';
import { LEAVE_STATUS_NAMES, LEAVE_TYPE_NAMES, type LeaveStatus, type LeaveType } from '../../shared/leave.js';
import { calendarWeek, leaveOn } from './dashboard.js';
import { allSettings, balances, todayInPoland } from './leave.js';
import { db } from './supabase.js';

/** The person the Intranet tools answer for: the asker, or the person an administrator asks as. */
export type IntranetPerson = Viewer & { id: string; name: string };

/** The active account with this e-mail, as the Intranet tools need it; null if there is none. */
export async function intranetPerson(email: string): Promise<IntranetPerson | null> {
  const { data, error } = await db()
    .from('profiles')
    .select('id, full_name, role, apps, department')
    .ilike('email', email)
    .is('deactivated_at', null)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    id: String(data.id),
    name: (data.full_name as string | null)?.trim() || email,
    role: (data.role === 'admin' ? 'admin' : 'user') as Role,
    apps: toApps(data.apps),
    department: (data.department as string | null) ?? null,
  };
}

const str = (description: string) => ({ type: 'string', description });
const int = (description: string) => ({ type: 'integer', description });

export const INTRANET_TOOLS: Anthropic.Tool[] = [
  {
    name: 'my_leave',
    description: "The asker's own leave in a year: days left (annual leave, on demand, childcare), and their requests with type, dates, working days and status (pending, approved, rejected, cancelled).",
    input_schema: { type: 'object', properties: { year: int('The year, default this year.') } },
  },
  {
    name: 'company_calendar',
    description:
      'The company calendar for some days, as the asker sees it in the Intranet: public holidays, who is away or working remotely (the type only where the asker may see it) and the events of the company calendar with time, place and description. Use it for "who is away", "is X in the office", "what is on this week".',
    input_schema: {
      type: 'object',
      properties: { from: str('The first day, YYYY-MM-DD (default today).'), days: int(`How many days, 1–${CALENDAR_MAX_DAYS} (default 7).`) },
    },
  },
];

export const isIntranetTool = (name: string) => INTRANET_TOOLS.some((t) => t.name === name);

/** Whether the person may use the tool at all (the same rules as the Leave module and the Calendar widget). */
export function intranetToolAllowed(name: string, person: IntranetPerson | null, leaveModule = leaveOn()): boolean {
  if (!person) return false;
  if (name === 'my_leave') return leaveModule && canUse(person, 'leave');
  if (name === 'company_calendar') return canSeeWidget(person, 'calendar', leaveModule);
  return false;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** The arguments of company_calendar, checked: a real day and 1–42 days. */
export function calendarArgs(input: Record<string, unknown>, today: string): { from: string; days: number } {
  const from = typeof input.from === 'string' && DAY.test(input.from) && !Number.isNaN(Date.parse(input.from)) ? input.from : today;
  const asked = typeof input.days === 'number' && Number.isFinite(input.days) ? Math.round(input.days) : 7;
  return { from, days: Math.min(Math.max(asked, 1), CALENDAR_MAX_DAYS) };
}

/** A calendar entry as the model needs it: what, when, where (no ids or edit rights). */
export function compactItem(item: CalendarItem) {
  return {
    kind: item.kind,
    title: item.title,
    ...(item.detail ? { detail: item.detail } : {}),
    // All-day entries end on the day after (as Google keeps them): give the last day instead.
    ...(item.allDay ? { firstDay: item.start, lastDay: dayBefore(item.end) } : { start: item.start, end: item.end }),
    ...(item.location ? { location: item.location } : {}),
    ...(item.description ? { description: item.description.slice(0, 500) } : {}),
    ...(item.myResponse ? { myInvitation: item.myResponse } : {}),
  };
}

/** Runs an Intranet tool for the person; the result goes to the model as JSON. */
export async function runIntranetTool(name: string, input: Record<string, unknown>, person: IntranetPerson | null): Promise<{ text: string; isError: boolean }> {
  if (!intranetToolAllowed(name, person)) {
    return { text: name === 'my_leave' ? 'This person has no access to Leave in the Intranet.' : 'This person does not see the company calendar in the Intranet.', isError: true };
  }
  const today = todayInPoland();
  if (name === 'my_leave') {
    const thisYear = Number(today.slice(0, 4));
    const asked = typeof input.year === 'number' ? Math.round(input.year) : thisYear;
    const year = asked >= 2020 && asked <= thisYear + 1 ? asked : thisYear;
    const settings = await allSettings();
    const balance = (await balances([person!.id], year, settings)).get(person!.id);
    const { data, error } = await db()
      .from('leave_requests')
      .select('type, start_date, end_date, half_day, days, status, decision_note')
      .eq('user_id', person!.id)
      .gte('start_date', `${year}-01-01`)
      .lte('start_date', `${year}-12-31`)
      .order('start_date');
    if (error) throw error;
    const requests = (data ?? []).map((r) => ({
      type: LEAVE_TYPE_NAMES[r.type as LeaveType] ?? String(r.type),
      firstDay: String(r.start_date),
      lastDay: String(r.end_date),
      ...(r.half_day ? { halfDay: true } : {}),
      workingDays: Number(r.days),
      status: LEAVE_STATUS_NAMES[r.status as LeaveStatus] ?? String(r.status),
      ...(r.decision_note ? { decisionNote: String(r.decision_note) } : {}),
    }));
    return { text: JSON.stringify({ person: person!.name, year, today, balance, requests }), isError: false };
  }
  const { from, days } = calendarArgs(input, today);
  const week = await calendarWeek(person!, from, days);
  return {
    text: JSON.stringify({
      from,
      days,
      today,
      companyCalendar: week.google === 'on' ? 'connected' : 'not connected here (only holidays and leave)',
      items: week.items.map(compactItem),
    }),
    isError: false,
  };
}
