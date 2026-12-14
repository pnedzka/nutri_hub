// AI Assistant (14.12.2026, Paweł: "rób 1 i 2"): tools that read the Intranet's own data, Leave and the company
// calendar; then (Paweł: "5") the statuses of contracts from the Contract generator, with the same rule as My contracts. They see exactly what the person sees in Leave and in the Calendar widget, because they call the same code
// (balances and requests of the person; calendarWeek with its rules on leave types, "Full calendar", "Visible to
// everyone" and invitations). In "Ask as" they answer as the chosen person.

import type Anthropic from '@anthropic-ai/sdk';
import { canUse, isAvailable, toApps, type Role } from '../../shared/access.js';
import { STATUS_LABELS, STATUSES, todoStatuses, viewsAllContracts, type ContractList, type ContractStatus } from '../../shared/contractsApi.js';
import { centralDb } from './central.js';
import { CALENDAR_MAX_DAYS, canSeeWidget, type CalendarItem, type Viewer } from '../../shared/dashboard.js';
import { LEAVE_STATUS_NAMES, LEAVE_TYPE_NAMES, type LeaveStatus, type LeaveType } from '../../shared/leave.js';
import { calendarWeek, leaveOn } from './dashboard.js';
import { allSettings, balances, todayInPoland } from './leave.js';
import { db } from './supabase.js';

/** The person the Intranet tools answer for: the asker, or the person an administrator asks as. */
export type IntranetPerson = Viewer & { id: string; name: string; email: string };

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
    email: email.trim().toLowerCase(),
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
  {
    name: 'my_contracts',
    description:
      'Contracts from the Intranet Contract generator (from 1.12.2026; older ones are in client_history) with their status: waiting for administration, waiting for signature, waiting for the board, signed by Nutri Partners, signed by the client, returned for corrections, cancelled. The asker\'s own contracts, or all for people who see every contract. Use it for "where is my contract", "what is waiting for signature", "which contracts were returned". The query searches every field (number, client, product, enova order).',
    input_schema: {
      type: 'object',
      properties: {
        query: str('Optional words to look for: contract number (e.g. S/2026/0012), client, product.'),
        status: { type: 'string', enum: ['open', 'waiting_for_me', ...STATUSES], description: 'Optional: open = not yet signed by the client and not cancelled; waiting_for_me = what the asker has to accept or sign.' },
        limit: int('How many, 1–50 (default 20), newest first.'),
      },
    },
  },
];

/** Contract statuses that still need someone (not signed by the client, not cancelled). */
export const OPEN_CONTRACT_STATUSES: ContractStatus[] = ['admin_review', 'signature', 'board', 'signed', 'returned'];

/** Whether the person uses the Contract generator (the same permissions as the module). */
const usesContracts = (p: IntranetPerson) =>
  canUse(p, 'contracts') || canUse(p, 'contracts-admin') || canUse(p, 'contracts-sign') || canUse(p, 'contracts-view');

/** What the person sees of contracts, as in the Contracts module: every contract, or their own (and made for others). */
export function contractScope(p: IntranetPerson): { all: boolean; createdBy: boolean; waiting: ContractStatus[] } {
  const isContractAdmin = canUse(p, 'contracts-admin');
  const canSign = canUse(p, 'contracts-sign');
  const isBoard = p.role === 'admin' && (p.department ?? '').toLowerCase() === 'board';
  return {
    all: isContractAdmin || canSign || viewsAllContracts(p),
    createdBy: canUse(p, 'contracts-for-others'),
    waiting: todoStatuses({ email: '', isContractAdmin, canSign, isBoard }),
  };
}

/** The statuses to ask for: null = every status, [] = nothing (nothing waits for this person). */
export function contractStatuses(asked: unknown, waiting: ContractStatus[]): ContractStatus[] | null {
  if (asked === 'open') return OPEN_CONTRACT_STATUSES;
  if (asked === 'waiting_for_me') return waiting;
  return typeof asked === 'string' && (STATUSES as readonly string[]).includes(asked) ? [asked as ContractStatus] : null;
}

export const isIntranetTool = (name: string) => INTRANET_TOOLS.some((t) => t.name === name);

/** Whether the person may use the tool at all (the same rules as the Leave module and the Calendar widget). */
export function intranetToolAllowed(name: string, person: IntranetPerson | null, leaveModule = leaveOn()): boolean {
  if (!person) return false;
  if (name === 'my_leave') return leaveModule && canUse(person, 'leave');
  if (name === 'company_calendar') return canSeeWidget(person, 'calendar', leaveModule);
  if (name === 'my_contracts') return isAvailable('contracts', process.env.VITE_HUB_MODULES) && usesContracts(person);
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
    const why: Record<string, string> = {
      my_leave: 'This person has no access to Leave in the Intranet.',
      company_calendar: 'This person does not see the company calendar in the Intranet.',
      my_contracts: 'This person has no access to Contracts in the Intranet.',
    };
    return { text: why[name] ?? 'Not available.', isError: true };
  }
  if (name === 'my_contracts') return { text: JSON.stringify(await contractsOf(person!, input)), isError: false };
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

/** my_contracts: the contracts the person sees, with status, newest first (contracts_api.list, like My contracts). */
async function contractsOf(person: IntranetPerson, input: Record<string, unknown>) {
  const scope = contractScope(person);
  const statuses = contractStatuses(input.status, scope.waiting);
  const limit = typeof input.limit === 'number' && Number.isFinite(input.limit) ? Math.min(Math.max(Math.round(input.limit), 1), 50) : 20;
  if (statuses && !statuses.length) return { scope: scope.all ? 'all contracts' : 'own contracts', total: 0, items: [], note: 'Nothing waits for this person to accept or sign.' };
  const { data, error } = await centralDb().schema('contracts_api').rpc('list', {
    p_owner: scope.all ? null : person.email,
    ...(!scope.all && scope.createdBy ? { p_created_by: person.email } : {}),
    p_statuses: statuses,
    p_q: typeof input.query === 'string' && input.query.trim() ? input.query.trim().slice(0, 100) : null,
    p_limit: limit,
    p_offset: 0,
  });
  if (error) throw new Error(`contracts_api.list failed (${error.code ?? 'unknown'})`);
  const found = data as ContractList;
  return {
    scope: scope.all ? 'all contracts' : 'own contracts',
    total: found.total,
    items: found.items.map((c) => ({
      number: c.id,
      kind: c.type === 'S' ? 'sale' : 'purchase',
      status: STATUS_LABELS[c.status] ?? c.status,
      client: c.companyName,
      ...(scope.all ? { trader: c.ownerName } : {}),
      amountNet: c.amountNet,
      currency: c.currency,
      ...(c.boardRequired ? { boardSigns: true } : {}),
      submitted: c.submissionDate,
      lastChange: c.updatedAt,
    })),
  };
}
