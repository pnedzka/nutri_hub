// "My results" (Paweł 30.12.2026, README "My results"): a trader's own results for the widget on the home page and the
// page /results.
//
//   GET /api/people?resource=dashboard&widget=results                                  → MyResults (the current quarter)
//   GET …&widget=results&view=page[&quarter=YYYY-MM-01]                                → with `details`
//   GET …&widget=results&view=page&trader=<employee id>  (people with Sales performance) → the trader's page as they see it
//
// The person is always the signed-in one (their e-mail in the central database); another trader only for those who
// read Sales performance anyway. The answer has the person's own numbers and the place among the traders, never names or
// numbers of colleagues or pay; the commission only of the person themselves (administrators see it on a trader's page too).

import { canUse } from '../../shared/access.js';
import { heldInMonth, sortMeetings, type ClientMeeting } from '../../shared/clientMeetings.js';
import { canSeeWidget, dayOf, dayStart, monthOf, shiftDay, shiftMonth, monthStart } from '../../shared/dashboard.js';
import { quarterOf, quarterParam, type CallsOfPeriod, type MyResults, type QuarterResult, type ResultDetails, type ResultGoals } from '../../shared/myResults.js';
import { traderIdOf, type SalesTrader, type TraderActivity, type TraderMargin } from '../../shared/salesApi.js';
import { requireUser } from './auth.js';
import { myCommission } from './commissions.js';
import { callsOf } from './calls.js';
import { meetingsBetween } from './clientMeetings.js';
import { HttpError, handle, json } from './http.js';
import { logError } from './monitoring.js';
import { call, inquiries, salesAvailable } from './sales.js';
import { db } from './supabase.js';

export const isResultsRequest = (request: Request) => new URL(request.url).searchParams.get('widget') === 'results';

/** What dashboard_api.my_results returns (db/central/my_results.sql); null = not in the sales ranking. */
interface CentralResult {
  employeeId: number;
  fullName: string;
  email: string | null;
  position: string | null;
  kpis: ResultGoals | null;
  inNutriflow: boolean;
  place: number | null;
  placeOf: number | null;
  missingCosts: number;
  missingUnlinked: number;
  margin: TraderMargin | null;
}

const NO_GOALS: ResultGoals = { callsPerDay: null, meetingsInPerson: null, meetingsVideo: null, activeCustomersQ: null, transactionsQ: null };
const goalsOf = (kpis: ResultGoals | null | undefined): ResultGoals =>
  Object.fromEntries(Object.keys(NO_GOALS).map((k) => [k, kpis?.[k as keyof ResultGoals] ?? null])) as unknown as ResultGoals;

/** The trader's own numbers; of purchases only the part counted in the result. Exported for the tests. */
export function resultOf(r: CentralResult): QuarterResult {
  const m = r.margin;
  return {
    margin: m && r.inNutriflow ? { eur: m.eur, prevEur: m.prevEur, purchaseCountedEur: m.purchaseCountedEur ?? 0, purchaseWeightPct: m.purchaseWeightPct ?? 0, ...(m.salesWeightPct != null ? { salesCountedEur: m.salesCountedEur ?? 0, salesWeightPct: m.salesWeightPct } : {}), transactions: m.transactions, breakEvenEur: m.breakEvenEur, targetEur: m.targetEur, syncedAt: m.syncedAt ?? null } : null,
    inNutriflow: r.inNutriflow,
    missingCosts: r.missingCosts,
    missingUnlinked: r.missingUnlinked,
    place: r.place,
    placeOf: r.placeOf ?? 0,
  };
}

const central = (args: { p_email: string | null; p_employee_id: number | null; p_from: string; p_to: string }) => call<CentralResult | null>('my_results', args, true);

async function profileIdOf(email: string | null): Promise<string | null> {
  if (!email) return null;
  const { data, error } = await db().from('profiles').select('id').ilike('email', email.replace(/[\\%_]/g, '\\$&')).maybeSingle();
  if (error) throw error;
  return data ? String(data.id) : null;
}

/** Calls and meetings of a trader for the board's report; extra information, so null when it cannot be read. */
export async function activityOf(employeeId: number, period: { p_from: string; p_to: string }): Promise<TraderActivity | null> {
  try {
    const r = await central({ p_email: null, p_employee_id: employeeId, ...period });
    if (!r) return null;
    const id = await profileIdOf(r.email);
    const [calls, meetings] = id
      ? await Promise.all([callsOf(id), meetingsBetween(dayStart(period.p_from), dayStart(shiftDay(period.p_to, 1)), id)])
      : [[] as CallsOfPeriod[], [] as ClientMeeting[]];
    return { goals: goalsOf(r.kpis), calls, meetings: meetings.reverse(), missingCosts: r.missingCosts };
  } catch (error) {
    logError('sales.activity', new Error('The activity of a trader could not be read'), { code: (error as { code?: string }).code });
    return null;
  }
}

/** The page's further numbers of the quarter (never the names or numbers of colleagues). */
async function detailsOf(employeeId: number, from: string, to: string): Promise<ResultDetails | null> {
  const period = { p_from: from, p_to: to };
  const [t, inq] = await Promise.all([call<SalesTrader | null>('sales_trader_period', { p_employee_id: employeeId, ...period }, true), inquiries(employeeId, period)]);
  if (!t) return null;
  return {
    monthly: t.monthly.map((m) => ({ month: m.month, eur: m.eur, contracts: m.contracts, marginEur: m.marginEur, breakEvenEur: m.breakEvenEur, teamAvgEur: m.teamAvgEur })),
    contracts: t.contractsTotal,
    contractsEur: Number(t.summary?.eur ?? 0),
    customers: t.customers,
    // The database's own text of a complaint comes from the e-mails: the title and the client are enough here.
    alerts: t.alerts.map((a) => ({ ...a, detail: null })),
    inquiries: inq ? { own: inq.traders.find((x) => Number(x.employeeId) === employeeId) ?? null, team: inq.team, waiting: inq.waiting ?? [] } : null,
  };
}

/** Results of the signed-in trader (also for the AI Assistant), or of `employeeId` for a reader of Sales performance. */
export async function myResults(who: { id: string; email: string; name: string }, options: { page?: boolean; quarter?: string | null; employeeId?: number | null; commission?: boolean } = {}): Promise<MyResults> {
  const today = dayOf(new Date());
  const month = monthOf(new Date());
  const from = quarterParam(options.quarter ?? null, today);
  const quarter = quarterOf(from, today);
  const other = options.employeeId ?? null;
  let r: CentralResult | null = null;
  let unavailable = false;
  try {
    // The whole quarter, so the break-even and the target are the quarter's.
    r = await central({ p_email: other ? null : who.email, p_employee_id: other, p_from: quarter.from, p_to: quarter.to });
  } catch (error) {
    if (other) throw error;
    unavailable = true;
  }
  if (other && !r) throw new HttpError(404, 'This person is not in the sales ranking.');
  const profileId = other ? await profileIdOf(r!.email) : who.id;
  // The widget: this month, earlier meetings that wait for the tick (up to two months back) and the coming ones.
  const start = [quarter.from, shiftMonth(month, -2) + '-01'].sort()[0];
  const [calls, all, details, commission] = await Promise.all([
    profileId && (r || unavailable) ? callsOf(profileId).catch((error) => (logError('results.calls', error), [] as CallsOfPeriod[])) : Promise.resolve([]),
    profileId ? meetingsBetween(dayStart(start), dayStart(shiftDay(today, 400)), profileId) : Promise.resolve([]),
    options.page && r ? detailsOf(Number(r.employeeId), quarter.from, quarter.to < today ? quarter.to : today) : Promise.resolve(null),
    // Extra information: without it the results still open.
    options.commission && r ? myCommission({ email: null, employeeId: Number(r.employeeId) }, quarter.from).catch(() => null) : Promise.resolve(null),
  ]);
  const monthFrom = monthStart(month);
  const list = sortMeetings(all).filter((m) => !m.heldAt || m.startsAt >= (options.page ? dayStart(quarter.from) : monthFrom));
  return {
    inRanking: Boolean(r) || unavailable,
    ...(unavailable ? { unavailable } : {}),
    name: r?.fullName ?? who.name,
    position: r?.position ?? null,
    quarter,
    result: r ? resultOf(r) : null,
    goals: goalsOf(r?.kpis),
    calls,
    meetings: { month, ...heldInMonth(all, month), list },
    ...(other ? { preview: true } : {}),
    ...(commission ? { commission } : {}),
    ...(details ? { details } : {}),
  };
}

export function resultsGet(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await requireUser(request);
    if (!salesAvailable()) throw new HttpError(404, 'My results are not available yet.');
    const params = new URL(request.url).searchParams;
    const page = params.get('view') === 'page';
    if (params.has('trader')) {
      if (!canUse(viewer, 'sales')) throw new HttpError(403, 'You can see only your own results.');
      const employeeId = traderIdOf(params.get('trader'));
      if (employeeId == null) throw new HttpError(400, 'Unknown trader.');
      return json(await myResults({ id: viewer.id, email: viewer.email, name: '' }, { page, quarter: params.get('quarter'), employeeId, commission: page && viewer.role === 'admin' }));
    }
    const { data, error } = await db().from('profiles').select('full_name, department').eq('id', viewer.id).maybeSingle();
    if (error) throw error;
    if (!canSeeWidget({ role: viewer.role, apps: viewer.apps, department: (data?.department as string | null) ?? null }, 'results')) throw new HttpError(403, 'My results are for the Trade department.');
    return json(await myResults({ id: viewer.id, email: viewer.email, name: (data?.full_name as string | null)?.trim() || viewer.email }, { page, quarter: params.get('quarter'), commission: page }));
  });
}
