// Sales performance (/sales): the board's view of the sales team (administrators; people with the permission
// "Sales performance", 'sales', read the team, the traders and the monthly reports, from 29.12.2026).
// Served by api/admin/users.ts with ?resource=sales, because the Hobby plan allows 12 functions and all are used.
//
//   GET  ?resource=sales[&from=YYYY-MM-DD&to=YYYY-MM-DD]              → SalesBoard  (shared/salesApi.ts; default 90 days)
//   GET  ?resource=sales&trader=<id>[&from=…&to=…]                    → SalesTrader (id = core.employees.id of the central database)
//   GET  ?resource=sales&view=settings   → SalesSettings  (Settings tab)
//   GET  ?resource=sales&view=levels     → { levels: TraderLevel[] } (position by e-mail, User management)
//   POST ?resource=sales { section: SettingsSection, data } → SalesSettings (saves one section of Settings)
//   POST ?resource=sales { section: 'level', data: { userId } } → { level } (User management: the position from the job title)
//   GET  ?resource=sales&view=reports[&month=YYYY-MM-01] → SalesReports   (Reports tab, shared/salesReports.ts)
//   GET  ?resource=sales&view=report&id=<id>             → SalesReport
//   POST ?resource=sales { section: 'report-generate', data: { month, employeeId | null } } → SalesReport
//   POST ?resource=sales { section: 'report-edit', data: { id, report } } → SalesReport (a draft only)
//   POST ?resource=sales { section: 'report-approve', data: { id, approved } } → SalesReport
//
// The numbers and settings live in the central database (schema reports) and are read and written only through the
// dashboard_api functions of db/central/sales_board_period.sql, db/central/sales_settings_api.sql and
// db/central/sales_inquiries.sql (customer inquiries from the sales case history). The central
// database is shared by dev and production, so a setting saved in dev is the production setting too. The answers name
// clients, contracts and salaries: they never leave the server for anyone but an administrator, and nothing of them
// goes to the logs or Sentry.

import { canUse, isAvailable } from '../../shared/access.js';
import {
  DEFAULT_PRESET,
  SETTINGS_SECTIONS,
  isoDate,
  periodProblem,
  presetRange,
  todayInPoland,
  traderIdOf,
  type IctLevel,
  type LinkedinLatest,
  type InquiryLost,
  type InquiryWaiting,
  type LinkedinPoint,
  type MissingCosts,
  type SalesBoard,
  type SalesInquiries,
  type SalesSettings,
  type SalesTrader,
  type SettingsSection,
  type TraderLevel,
} from '../../shared/salesApi.js';
import { levelOfTitle } from '../../shared/jobTitles.js';
import { isUuid } from '../../shared/profile.js';
import { REPORT_SECTIONS, reportMonth, type ReportSection } from '../../shared/salesReports.js';
import { approveReport, editReport, generateReport, getReport, listReports } from './salesReports.js';
import { requireAdmin, requireUser } from './auth.js';
import { centralDb } from './central.js';
import { HttpError, handle, json, readJson } from './http.js';
import { logError } from './monitoring.js';
import { activityOf } from './myResults.js';
import { logProfileEvent } from './profiles.js';
import { db } from './supabase.js';

export const isSalesRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'sales';

/** Whether the module is on here (VITE_HUB_MODULES): User management shows the ICT level only where it is. */
export const salesAvailable = () => isAvailable('sales', process.env.VITE_HUB_MODULES);

/** A minute of caching per server instance for the reports (not for settings): the views are computed live. */
const CACHE_MS = 60 * 1000;
const cache = new Map<string, { at: number; value: unknown }>();

type Fn =
  | 'sales_board_period'
  | 'sales_trader_period'
  | 'sales_settings'
  | 'sales_settings_save'
  | 'trader_levels'
  | 'set_trader_level'
  | 'sales_linkedin'
  | 'sales_inquiries'
  | 'sales_missing_costs'
  | 'my_results'
  | 'commission_quarter'
  | 'commission_trader'
  | 'commission_act'
  | 'commission_new_closures';

type LinkedinData = { latest: LinkedinLatest[]; history: LinkedinPoint[] };

/** LinkedIn connections (db/central/sales_linkedin.sql). Extra information: without it the report still opens. */
async function linkedin(employeeId: number | null): Promise<LinkedinData | null> {
  try {
    return await call<LinkedinData>('sales_linkedin', { p_employee_id: employeeId }, true);
  } catch {
    return null;
  }
}

type InquiryData = SalesInquiries & { waiting: InquiryWaiting[] | null; lost: InquiryLost[] | null };

/**
 * Customer inquiries from the sales case history (db/central/sales_inquiries.sql): the same cases the AI Assistant
 * reads, so both say the same. Extra information: without it the report still opens.
 */
export async function inquiries(employeeId: number | null, period: { p_from: string; p_to: string }): Promise<InquiryData | null> {
  try {
    return await call<InquiryData>('sales_inquiries', { p_employee_id: employeeId, ...period }, true);
  } catch {
    return null;
  }
}

/** Invoices without costs in NutriFlow (Paweł 30.12.2026): the results they are missing from get a flag. */
export async function missingCosts(period: { p_from: string; p_to: string }): Promise<MissingCosts | null> {
  try {
    return await call<MissingCosts>('sales_missing_costs', period, true);
  } catch {
    return null;
  }
}

/**
 * This version counts 20% of the purchase margin in a trader's result (Paweł 30.12.2026). The database is shared with
 * production, so it uses the new rule only for a server that asks for it (reports.f_purchase_weight).
 */
const PURCHASE_WEIGHT = ['x-purchase-weight', 'on'] as const;

export async function call<T>(fn: Fn, args: Record<string, unknown>, cached = false): Promise<T> {
  const key = `${fn}:${JSON.stringify(args)}`;
  const hit = cached ? cache.get(key) : undefined;
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T;
  const { data, error } = await centralDb().schema('dashboard_api').rpc(fn, args).setHeader(...PURCHASE_WEIGHT);
  if (error) {
    // P0001: a check of the database function failed; its message is written for the person (English).
    if (error.code === 'P0001') throw new HttpError(400, error.message);
    logError(`sales.${fn}`, new Error(`dashboard_api.${fn} failed (${error.code ?? 'unknown'})`), { code: error.code });
    throw new HttpError(
      error.code?.startsWith('PGRST') ? 503 : 500,
      error.code?.startsWith('PGRST')
        ? 'The central database is not ready for Sales performance yet (dashboard_api). Tell your administrator.'
        : 'The central database did not answer. Try again in a moment.',
    );
  }
  if (cached) cache.set(key, { at: Date.now(), value: data });
  return data as T;
}

/** After a change of settings the reports show it at once. */
const forgetReports = () => cache.clear();

function requireSales(): void {
  if (!salesAvailable()) throw new HttpError(404, 'Sales performance is not available yet.');
}

/**
 * Reading: administrators and people with "Sales performance" ('sales', 29.12.2026). Settings (pay, targets), the
 * positions of accounts and every change stay with administrators.
 */
async function requireReader(request: Request, adminOnly: boolean) {
  const person = await requireUser(request);
  if (adminOnly ? person.role !== 'admin' : !canUse(person, 'sales')) throw new HttpError(403, "You don't have access to this part of Sales performance. Ask your administrator.");
  return person;
}

const PAY_FIELDS = ['salary_cost_eur_q', 'org_cost_eur_q', 'zero_level_eur_q', 'activity_bonus_eur', 'base_salary_pln', 'activity_bonus_pln', 'commission_pct', 'commission_pct_reduced'] as const;

/** A position without what it is paid (the board's screen does not show it; Settings do, for administrators). */
export function withoutPay(level: IctLevel): IctLevel {
  return { ...level, ...Object.fromEntries(PAY_FIELDS.map((field) => [field, null])) };
}

export function salesGet(request: Request): Promise<Response> {
  return handle(async () => {
    requireSales();
    const params = new URL(request.url).searchParams;
    const view = params.get('view');
    const reader = await requireReader(request, view === 'settings' || view === 'levels');
    if (view === 'settings') return json(await call<SalesSettings>('sales_settings', {}));
    if (view === 'reports') {
      const month = params.get('month');
      if (month && !reportMonth(month)) throw new HttpError(400, 'Choose a month.');
      return json(await listReports(month || null));
    }
    if (view === 'report') {
      const id = Number(params.get('id'));
      if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Unknown report.');
      return json(await getReport(id));
    }
    if (view === 'levels') return json({ levels: (await call<TraderLevel[] | null>('trader_levels', {})) ?? [] });
    if (params.has('trader')) {
      const id = traderIdOf(params.get('trader'));
      if (id == null) throw new HttpError(400, 'Unknown trader.');
      const period = periodArgs(params);
      const [trader, li, inq, activity] = await Promise.all([
        call<SalesTrader | null>('sales_trader_period', { p_employee_id: id, ...period }, true),
        linkedin(id),
        inquiries(id, period),
        activityOf(id, period),
      ]);
      if (!trader) throw new HttpError(404, 'This person is not in the sales reports.');
      return json({
        ...trader,
        ...(activity ? { activity } : {}),
        ...(li ? { linkedin: { latest: li.latest[0] ?? null, history: li.history } } : {}),
        ...(inq
          ? {
              inquiries: {
                dataSince: inq.dataSince,
                own: inq.traders.find((t) => Number(t.employeeId) === id) ?? null,
                team: inq.team,
                waiting: inq.waiting ?? [],
                lost: inq.lost ?? [],
              },
            }
          : {}),
      });
    }
    const period = periodArgs(params);
    const [board, li, inq, missing] = await Promise.all([
      call<SalesBoard | null>('sales_board_period', period, true),
      linkedin(null),
      inquiries(null, period),
      missingCosts(period),
    ]);
    if (!board) throw new HttpError(500, 'The central database returned no report.');
    const byId = new Map((li?.latest ?? []).map((l) => [Number(l.employeeId), l]));
    return json({
      ...board,
      // Pay and commission of the positions are Settings: a reader gets the KPIs, the break-even and the target only.
      ...(reader.role === 'admin' ? {} : { ictLevels: (board.ictLevels ?? []).map(withoutPay) }),
      ...(li ? { traders: board.traders.map((t) => ({ ...t, linkedin: byId.get(Number(t.employee_id)) ?? null })) } : {}),
      ...(missing ? { missingCosts: missing } : {}),
      ...(inq ? { inquiries: { dataSince: inq.dataSince, team: inq.team, unassigned: inq.unassigned, traders: inq.traders } } : {}),
    });
  });
}

/** The period of the request (both days included); without one, the default shortcut (90 days). */
function periodArgs(params: URLSearchParams): { p_from: string; p_to: string } {
  if (!params.has('from') && !params.has('to')) {
    const { from, to } = presetRange(DEFAULT_PRESET, todayInPoland());
    return { p_from: from, p_to: to };
  }
  const from = isoDate(params.get('from'));
  const to = isoDate(params.get('to'));
  const problem = periodProblem(from, to);
  if (problem) throw new HttpError(400, problem);
  return { p_from: from!, p_to: to! };
}

export function salesPost(request: Request): Promise<Response> {
  return handle(async () => {
    requireSales();
    const admin = await requireAdmin(request);
    const body = await readJson<{ section?: unknown; data?: unknown }>(request);
    if (body.section === 'level') return json(await saveLevel(body.data, admin));
    if (REPORT_SECTIONS.includes(body.section as ReportSection)) return json(await reportAction(body.section as ReportSection, body.data, admin.email));
    if (typeof body.section !== 'string' || !SETTINGS_SECTIONS.includes(body.section as SettingsSection)) throw new HttpError(400, 'Unknown settings section.');
    if (body.data === null || typeof body.data !== 'object') throw new HttpError(400, 'Nothing to save.');
    const settings = await call<SalesSettings>('sales_settings_save', { p_section: body.section, p_data: body.data, p_actor: admin.email });
    forgetReports();
    return json(settings);
  });
}

/**
 * The position of a person in Sales performance follows the job title (Paweł, 30.12.2026). Called where a title is
 * saved; titles outside the sales team before and after change nothing. The database keeps the day it applies from.
 */
export async function savePosition(person: { id: string; email: string; name: string | null }, from: string | null, to: string | null, actor: { id: string; email: string }): Promise<void> {
  const level = levelOfTitle(to);
  if (!salesAvailable() || levelOfTitle(from) === level) return;
  await setLevel(person, level, actor);
}

async function setLevel(person: { id: string; email: string; name: string | null }, level: string | null, actor: { id: string; email: string }) {
  await call('set_trader_level', { p_email: person.email, p_full_name: person.name, p_level: level, p_actor: actor.email });
  forgetReports();
  await logProfileEvent(person.id, actor.id, 'ict_level', { to: level });
}

/** User management → Edit, when the two differ (a position set before the list): count the person by the job title. */
async function saveLevel(data: unknown, admin: { id: string; email: string }) {
  const { userId } = (data ?? {}) as { userId?: unknown };
  if (typeof userId !== 'string' || !isUuid(userId)) throw new HttpError(400, 'User ID is invalid.');
  const { data: person, error } = await db().from('profiles').select('id, email, full_name, job_title').eq('id', userId).maybeSingle();
  if (error) throw error;
  if (!person) throw new HttpError(404, 'User not found.');
  const level = levelOfTitle(person.job_title);
  await setLevel({ id: userId, email: person.email, name: person.full_name }, level, admin);
  return { level };
}

/** The Reports tab: generate (one trader or the team), correct a draft, approve or reopen. */
async function reportAction(section: ReportSection, data: unknown, actor: string) {
  const d = (data ?? {}) as Record<string, unknown>;
  if (section === 'report-generate') {
    const month = reportMonth(d.month);
    if (!month || month > new Date().toISOString().slice(0, 10)) throw new HttpError(400, 'Choose a month.');
    const employeeId = d.employeeId == null ? null : traderIdOf(String(d.employeeId));
    if (d.employeeId != null && employeeId == null) throw new HttpError(400, 'Unknown trader.');
    return generateReport(month, employeeId, actor);
  }
  const id = Number(d.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Unknown report.');
  if (section === 'report-edit') return editReport(id, d.report, actor);
  if (typeof d.approved !== 'boolean') throw new HttpError(400, 'Approve or reopen the report.');
  return approveReport(id, d.approved, actor);
}
