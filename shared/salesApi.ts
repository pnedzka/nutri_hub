// Sales performance (/sales): the board's view of the sales team, phase 1 of the plan "Moduł „Wyniki handlowców”"
// (administrators only, i.e. the board). The numbers come from the central database (schema reports, functions
// dashboard_api.sales_board_period and sales_trader_period, db/central/sales_board_period.sql); the hub only shows them.
// Every number of a period is compared with the period of the same length right before it (owner's decision of
// 4.12.2026: shortcuts and a custom range).
//
//   GET /api/admin/users?resource=sales[&from=YYYY-MM-DD&to=YYYY-MM-DD]             → SalesBoard (default: 90 days)
//   GET /api/admin/users?resource=sales&trader=<id>[&from=…&to=…]                   → SalesTrader
//   GET /api/admin/users?resource=sales&view=settings → SalesSettings
//   POST /api/admin/users?resource=sales { section, data } → SalesSettings (saves one section of Settings)
//   GET /api/admin/users?resource=sales&view=levels → { levels: TraderLevel[] } (position by e-mail, User management)
//   POST /api/admin/users?resource=sales { section: 'level', data: { userId } } → { level } (from the job title)
//
// Field names follow the database (snake_case in the views, camelCase in what the functions build).
//
// Margin, break-even and target (owner's decisions of 4–5.12.2026, db/central/sales_break_even.sql): a trader's result is
// the margin of their sales transactions (NutriFlow, roles sales and linked) + 20% (purchase_weight_pct) of the margin
// of what they bought for another trader (30.12.2026). The team's margin counts every transaction once: sales only. The break-even and the target are per position and
// quarter, prorated to the period by days of each month. 100% break-even = the trader earns their own cost.

import type { ClientMeeting } from './clientMeetings.js';
import { formatNumber, formatWholeMoney } from './format.js';
import type { CallsOfPeriod, ResultGoals } from './myResults.js';

/** The chosen period (both ends included) and the period of the same length before it. */
export interface SalesPeriod {
  from: string;
  to: string;
  days: number;
  prevFrom: string;
  prevTo: string;
}

/** The team's numbers in the period (traders in the ranking). */
export interface TeamKpi {
  contracts: number;
  eur: number | null;
  prev_contracts: number;
  prev_eur: number | null;
  median_eur: number | null;
  customers: number;
  /** % of contracts with the trader's own (assigned) customers. */
  own_market_pct: number | null;
  top3_customers_pct: number | null;
  traders_in_ranking: number;
}

export interface MonthTotal {
  month: string;
  eur: number;
  contracts: number;
  /** Margin of the traders in the ranking (sales side). */
  marginEur?: number;
}

/** A trader's margin in the period; breakEvenEur and targetEur prorated to the period, null without a position. */
export interface TraderMargin {
  /** The result: the sales side + purchaseCountedEur. */
  eur: number;
  prevEur: number;
  /** The whole margin of the transactions where the trader bought for another trader. */
  purchaseEur: number;
  /** The part of it in the result, and the share in % (20). */
  purchaseCountedEur?: number;
  purchaseWeightPct?: number;
  /**
   * Only a Purchase Manager (Paweł 30.12.2026: the traders' rules reversed): purchases count in full, and of the margin
   * of what they sold and someone else bought (weightedSalesEur) only salesWeightPct (20%) is in the result.
   */
  weightedSalesEur?: number;
  salesCountedEur?: number;
  salesWeightPct?: number;
  transactions: number;
  breakEvenEur: number | null;
  targetEur: number | null;
  /** When the margins were last copied from NutriFlow (trader report only). */
  syncedAt?: string | null;
}

/** The team (traders in the ranking): break-even % and target % only over the traders with a position. */
export interface TeamMargin {
  eur: number;
  prevEur: number;
  purchaseEur: number;
  purchaseCountedEur?: number;
  purchaseWeightPct?: number | null;
  eurWithPosition: number;
  breakEvenEur: number | null;
  targetEur: number | null;
  tradersWithPosition: number;
  syncedAt: string | null;
}

export interface PaceTrader {
  employeeId: number;
  fullName: string;
  /** The result from the quarter's first day to `day`. */
  eur: number;
  /** Of it the sales side: what the team's margin is summed from. */
  salesEur?: number;
  /** The whole quarter's break-even and target of the position. */
  breakEvenEur: number | null;
  targetEur: number | null;
}

/** The quarter of the period's end (or of today) so far. */
export interface QuarterPace {
  day: string;
  quarterFrom: string;
  quarterTo: string;
  dayOfQuarter: number;
  daysInQuarter: number;
  traders: PaceTrader[];
}

export interface TraderRow {
  employee_id: number;
  full_name: string;
  ict_level: string | null;
  in_ranking: boolean;
  /** Countries assigned to the trader (information only since 3.12.2026). */
  territory: string | null;
  /** In the period. */
  contracts: number;
  eur: number;
  /** In the period of the same length before. */
  prev_contracts: number;
  prev_eur: number;
  median_eur: number | null;
  customers: number;
  contracts_own_market: number;
  own_market_pct: number | null;
  last_contract_at: string | null;
  days_since_last_contract: number | null;
  emails_sent_6w: number | null;
  ext_addresses_6w: number | null;
  threads_replied_pct_6w: number | null;
  customer_answered_pct_6w: number | null;
  median_reply_h_6w: number | null;
  within24h_pct_6w: number | null;
  email_history_gap: boolean | null;
  email_data_since: string | null;
}

/** LinkedIn measurement of a trader (weekly, reports.linkedin_snapshots). Above 500 the count is an estimate (about ±10). */
export interface LinkedinLatest {
  employeeId: number;
  checkedOn: string;
  /** null = the trader hides the list of connections. */
  connections: number | null;
  /** The profile shows "500+". */
  connections500: boolean | null;
  followers: number | null;
  reached500On: string | null;
  /** Change against the measurement about 30 days before; null = no measurement that old yet. */
  connections30d: number | null;
  followers30d: number | null;
  profileUrl: string | null;
}

export interface LinkedinPoint {
  checkedOn: string;
  connections: number | null;
  connections500: boolean | null;
  followers: number | null;
}

/** The number shown in the ranking: the count, or 500 when only "500+" is known. */
export function linkedinCount(l: Pick<LinkedinLatest, 'connections' | 'connections500'> | null | undefined): number | null {
  if (!l) return null;
  if (l.connections != null) return Number(l.connections);
  return l.connections500 ? 500 : null;
}

/** "312", "≈ 640", "500+" or "hidden". */
export function linkedinLabel(l: Pick<LinkedinLatest, 'connections' | 'connections500'> | null | undefined): string {
  if (!l) return '–';
  if (l.connections != null) return `${l.connections > 500 ? '≈ ' : ''}${formatNumber(Number(l.connections))}`;
  return l.connections500 ? '500+' : 'hidden';
}

export type AlertCode = 'drop_30d' | 'client_share' | 'no_contract' | 'complaints' | 'break_even_pace';

export interface SalesAlert {
  code: AlertCode | string;
  label: string;
  employee_id: number | null;
  full_name: string | null;
  subject: string | null;
  value: number | null;
  threshold: number | null;
  detail: string | null;
}

export interface ConcentrationRow {
  customer_id: number;
  customer_name: string;
  buyer_country: string | null;
  contracts: number;
  eur: number;
  traders: number;
  trader_names: string | null;
  rank: number;
  share_pct: number;
  cumulative_pct: number;
}

export interface ApexRow {
  employeeId: number;
  fullName: string;
  proposals: number;
  withReaction: number;
  boughtAny: number;
  boughtSameProduct: number;
}

export interface IctLevel {
  level: string;
  sort: number;
  calls_target: number | null;
  meetings_target: number | null;
  salary_cost_eur_q: number | null;
  org_cost_eur_q: number | null;
  zero_level_eur_q: number | null;
  activity_bonus_eur: number | null;
  calls_per_day: number | null;
  meetings_in_person: number | null;
  meetings_video: number | null;
  active_customers_q: number | null;
  transactions_q: number | null;
  /** Pay is in PLN per month (owner's decision of 3.12.2026). */
  base_salary_pln: number | null;
  activity_bonus_pln: number | null;
  /** Result, target and break-even are in EUR per quarter. */
  break_even_eur_q: number | null;
  target_eur_q: number | null;
  /** Commission % at or above the target, and below it. */
  commission_pct: number | null;
  commission_pct_reduced: number | null;
  activity_period: string;
  result_period: string;
}

// ---------------------------------------------------------------- customer inquiries (the sales case history)
// From the schema `cases` of the central database (db/central/sales_inquiries.sql): one row per need of a client, across
// threads and mailboxes, so a reply in a new thread or from a colleague's mailbox still counts. The e-mail numbers above
// (replied_pct, median_reply_h) are per message in one thread of one mailbox; these are per inquiry.

export interface InquiryStats {
  inquiries: number;
  fromForms: number;
  /** We wrote back at all. */
  replied: number;
  offers: number;
  contracts: number;
  /** Hours from the inquiry to our first reply / first offer (median of those that got one). */
  medianReplyH: number | null;
  medianOfferH: number | null;
  /** No contract yet, a mail in the last 30 days. */
  open: number;
  /** Open, and the last word was the client's. */
  waitingOnUs: number;
  /** No contract and 30 days of silence. */
  closed: number;
}

/** Traders of the ranking (department Trade) with an inquiry in the period; other people are left out (30.12.2026). */
export type TraderInquiries = InquiryStats & { employeeId: number; fullName: string; reasons: Record<string, number> };

export interface InquiryWaiting {
  customer: string;
  product: string | null;
  openedAt: string;
  stage: string;
  daysSinceLast: number;
}

export interface InquiryLost {
  customer: string;
  product: string | null;
  openedAt: string;
  stage: string;
  reason: string;
  confidence: string | null;
}

export interface SalesInquiries {
  /** The mail history starts here, so earlier inquiries are not known. */
  dataSince: string;
  /** The traders of the ranking together. */
  team: InquiryStats | null;
  /** Inquiries of the period that nobody answered and nobody owns in HubSpot (not in `team`). */
  unassigned: number;
  traders: TraderInquiries[];
}

/** Why an inquiry has no contract (set by AI from the summaries of the e-mails, db/central/sales_case_outcomes.sql). */
export const INQUIRY_REASONS: Record<string, string> = {
  in_progress: 'Still in progress',
  price: 'Price',
  we_declined: 'We declined',
  not_available: 'Product not available',
  customer_silent: 'Client went silent',
  customer_postponed: 'Client postponed',
  customer_resigned: 'Client resigned',
  we_did_not_reply: 'We did not reply',
  not_an_inquiry: 'Not an inquiry',
  unclear: 'Unclear',
  not_judged: 'Not assessed yet',
};

export const INQUIRY_STAGES: Record<string, string> = {
  no_reply: 'No reply from us',
  reply_no_offer: 'Reply, no offer',
  offer_no_contract: 'Offer, no contract',
  contract: 'Contract',
};

export const inquiryReason = (code: string) => INQUIRY_REASONS[code] ?? code;
export const inquiryStage = (code: string) => INQUIRY_STAGES[code] ?? code;

/** Share in whole percent; null when there is nothing to divide by. */
export function sharePct(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((100 * part) / whole) : null;
}

/** The reasons of a trader from the most frequent, without the inquiries still in progress. */
export function topReasons(reasons: Record<string, number>, limit = 3): { code: string; count: number }[] {
  return Object.entries(reasons)
    .filter(([code, count]) => code !== 'in_progress' && count > 0)
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code))
    .slice(0, limit);
}

/** Sales invoices of the period without costs in NutriFlow yet (Paweł 30.12.2026): their margin is not in the results. */
export interface MissingCosts {
  /** All of them, also those not matched to a trader. */
  invoices: number;
  unlinked: number;
  traders: { employeeId: number; invoices: number }[];
}

/** Calls and meetings of a trader, from the Intranet (30.12.2026). */
export interface TraderActivity {
  goals: ResultGoals;
  calls: CallsOfPeriod[];
  /** Of the period, the newest first. */
  meetings: ClientMeeting[];
  missingCosts: number;
}

export interface SalesBoard {
  generatedAt: string;
  period: SalesPeriod;
  team: TeamKpi | null;
  /** At least 12 months, ending with the month of the period's end. */
  teamMonthly: MonthTotal[];
  /** targetEur: the trader's targets of the months the period touches. */
  traders: (TraderRow & { monthly: number[]; customersOwned: number; targetEur: number | null; margin?: TraderMargin; linkedin?: LinkedinLatest | null })[];
  alerts: SalesAlert[];
  concentration: ConcentrationRow[];
  apex: ApexRow[];
  ownership: { customers: number; auto: number; toReview: number };
  /** Missing when the case history could not be read. */
  inquiries?: SalesInquiries;
  /** Missing when it could not be read. */
  missingCosts?: MissingCosts;
  thresholds: Partial<Record<AlertCode, number>>;
  /** Sales of the period against the targets of its months: only traders with a target; targetEur null = none set. */
  target: { fromMonth: string; toMonth: string; targetEur: number | null; eurWithTarget: number; tradersWithTarget: number } | null;
  ictLevels: IctLevel[];
  margin?: TeamMargin | null;
  pace?: QuarterPace | null;
  /** Outside the ranking and the team's margin. */
  purchaseManagers?: { employeeId: number; fullName: string; position: string; margin: TraderMargin }[];
}

export interface TraderMonth {
  month: string;
  eur: number;
  contracts: number;
  ownEur: number;
  marginEur?: number;
  /** A third of the position's quarterly break-even. */
  breakEvenEur?: number | null;
  targetEur: number | null;
  teamAvgEur: number | null;
}

export interface EmailWeek {
  week_start: string;
  sent: number;
  ext_addresses: number;
  threads_out: number;
  threads_replied: number;
  replied_pct: number | null;
  customer_msgs: number;
  answered: number;
  answered_pct: number | null;
  median_reply_h: number | null;
  within24h_pct: number | null;
}

export interface TraderCustomer {
  customerId: number | null;
  name: string | null;
  country: string | null;
  contracts: number;
  eur: number | null;
  sharePct: number | null;
  lastAt: string;
  /** The customer is assigned to this trader (reports.customer_owners). */
  owned: boolean;
}

export interface TraderContract {
  contractId: string;
  closedOn: string;
  customer: string | null;
  country: string | null;
  kg: number | null;
  eur: number | null;
  products: string | null;
  newIntranet: boolean;
}

export interface TraderApex {
  company: string | null;
  product: string | null;
  sentAt: string;
  reaction: string | null;
  boughtAny: boolean;
  boughtSameProduct: boolean;
}

export interface SalesTrader {
  generatedAt: string;
  period: SalesPeriod;
  summary: TraderRow | null;
  /** Median sales of the traders in the ranking, in the period. */
  teamMedianEur: number | null;
  monthly: TraderMonth[];
  emailWeekly: EmailWeek[];
  customers: TraderCustomer[];
  /** The newest 50 contracts of the period; contractsTotal = all of them. */
  contracts: TraderContract[];
  contractsTotal: number;
  alerts: SalesAlert[];
  apex: TraderApex[];
  ownedCustomers: number;
  margin?: TraderMargin | null;
  pace?: QuarterPace | null;
  /** Missing when it could not be read. */
  activity?: TraderActivity;
  /** Missing when the LinkedIn data could not be read. */
  linkedin?: { latest: LinkedinLatest | null; history: LinkedinPoint[] };
  /** Missing when the case history could not be read. own null = no inquiry of this trader in the period. */
  inquiries?: { dataSince: string; own: TraderInquiries | null; team: InquiryStats | null; waiting: InquiryWaiting[]; lost: InquiryLost[] };
}

// ---- Formatting and small rules, shared by the page and the tests ----

/** "1 234 567 EUR" style, compact for big numbers: 1.2M EUR, 345k EUR. */
export function eur(value: number | null | undefined, compact = false): string {
  if (value == null || !Number.isFinite(Number(value))) return '–';
  const v = Number(value);
  if (compact) {
    const abs = Math.abs(v);
    if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M EUR`;
    if (abs >= 1_000) return `${Math.round(v / 1_000)}k EUR`;
  }
  return formatWholeMoney(v);
}

export function pct(value: number | null | undefined, digits = 0): string {
  if (value == null || !Number.isFinite(Number(value))) return '–';
  return `${Number(value).toFixed(digits)}%`;
}

/** Change of the period against the period before, in %; null when there was nothing before. */
export function periodChange(row: { eur: number | null; prev_eur: number | null }): number | null {
  const before = Number(row.prev_eur) || 0;
  if (before <= 0) return null;
  return Math.round(((Number(row.eur) || 0) / before - 1) * 1000) / 10;
}

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' });
const MONTH_YEAR = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** "2026-11-01" → "Nov" (or "Nov 2026"). */
export function monthLabel(month: string, withYear = false): string {
  const date = new Date(`${month.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return month;
  return (withYear ? MONTH_YEAR : MONTH).format(date);
}

export const ALERT_TITLES: Record<AlertCode, string> = {
  drop_30d: 'Sales drop',
  client_share: 'One client too big',
  no_contract: 'No contract',
  complaints: 'Complaint or dispute in e-mails',
  break_even_pace: 'Below break-even pace',
};

/** One line for an alert, in English; the database's own text (Polish) stays only for e-mail signals. */
export function alertLine(alert: SalesAlert): string {
  const v = alert.value == null ? null : Number(alert.value);
  const t = alert.threshold == null ? null : Number(alert.threshold);
  switch (alert.code) {
    case 'drop_30d':
      return `${pct(v, 0)} in the last 30 days against the 30 days before (alert from −${t ?? 30}%).`;
    case 'no_contract':
      return `No sales contract for ${v ?? '?'} days (alert after ${t ?? 21}).`;
    case 'client_share':
      return `${alert.subject ?? 'A client'} is ${pct(v, 1)} of the team's value in 90 days (alert from ${t ?? 25}%).`;
    case 'break_even_pace':
      return `At this quarter's pace the result reaches ${pct(v, 0)} of the break-even (alert below ${t ?? 100}%).`;
    case 'complaints':
      return `${v ?? 0} e-mail${v === 1 ? '' : 's'} about a complaint or dispute with ${alert.subject ?? 'a client'} in 14 days.`;
    default:
      return alert.label;
  }
}

/** Alerts that need the board most first: complaints, no contract, drops (biggest first), then concentration. */
export function sortAlerts(alerts: SalesAlert[]): SalesAlert[] {
  const order: Record<string, number> = { complaints: 0, break_even_pace: 1, no_contract: 2, drop_30d: 3, client_share: 4 };
  return [...alerts].sort(
    (a, b) => (order[a.code] ?? 9) - (order[b.code] ?? 9) || Math.abs(Number(b.value) || 0) - Math.abs(Number(a.value) || 0),
  );
}

export type SortKey =
  | 'full_name'
  | 'eur'
  | 'contracts'
  | 'prev_eur'
  | 'change'
  | 'median_eur'
  | 'customers'
  | 'own_market_pct'
  | 'days_since_last_contract'
  | 'emails_sent_6w'
  | 'threads_replied_pct_6w'
  | 'within24h_pct_6w'
  | 'target_pct'
  | 'margin'
  | 'break_even_pct'
  | 'margin_target_pct'
  | 'linkedin';

type RankedRow = TraderRow & { targetEur?: number | null; margin?: TraderMargin; linkedin?: LinkedinLatest | null };

const sortValue = (row: RankedRow, key: SortKey): number | string | null => {
  if (key === 'full_name') return row.full_name;
  if (key === 'change') return periodChange(row);
  if (key === 'target_pct') return targetPct(row.eur, row.targetEur);
  if (key === 'margin') return row.margin ? Number(row.margin.eur) : null;
  if (key === 'break_even_pct') return row.margin ? targetPct(row.margin.eur, row.margin.breakEvenEur) : null;
  if (key === 'margin_target_pct') return row.margin ? targetPct(row.margin.eur, row.margin.targetEur) : null;
  if (key === 'linkedin') return linkedinCount(row.linkedin);
  const v = row[key];
  return v == null ? null : Number(v);
};

/** Ranking order; empty values always last. */
export function sortTraders<T extends RankedRow>(rows: T[], key: SortKey, descending: boolean): T[] {
  return [...rows].sort((a, b) => {
    const x = sortValue(a, key);
    const y = sortValue(b, key);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    const diff = typeof x === 'string' ? x.localeCompare(String(y), 'pl') : x - Number(y);
    return descending ? -diff : diff;
  });
}

/** A trader id from the address (/sales/<id>), or null. */
export function traderIdOf(value: string | null | undefined): number | null {
  if (!value || !/^\d{1,9}$/.test(value)) return null;
  return Number(value);
}

// ---- Periods (owner's decision of 4.12.2026: shortcuts and a custom range, kept in the address) ----

export const PERIOD_PRESETS = [
  { id: '30d', label: '30 days' },
  { id: '90d', label: '90 days' },
  { id: 'month', label: 'This month' },
  { id: 'last-month', label: 'Last month' },
  { id: 'quarter', label: 'This quarter' },
  { id: 'last-quarter', label: 'Last quarter' },
  { id: 'ytd', label: 'Year to date' },
  { id: '12m', label: '12 months' },
] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number]['id'];
export const DEFAULT_PRESET: PeriodPreset = '90d';
const PRESET_IDS = new Set<string>(PERIOD_PRESETS.map((p) => p.id));
export const isPeriodPreset = (value: unknown): value is PeriodPreset => typeof value === 'string' && PRESET_IDS.has(value);

/** The earliest day a period may start (the database refuses earlier) and the longest period. */
export const PERIOD_MIN_DATE = '2020-01-01';
const MAX_PERIOD_DAYS = 366 * 5;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const toIso = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (iso: string, days: number) => toIso(new Date(toDate(iso).getTime() + days * DAY_MS));
const monthStart = (y: number, m: number) => toIso(new Date(Date.UTC(y, m, 1)));
const monthEnd = (y: number, m: number) => toIso(new Date(Date.UTC(y, m + 1, 0)));

/** A real calendar day "YYYY-MM-DD", or null. */
export function isoDate(value: unknown): string | null {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return null;
  const date = toDate(value);
  return Number.isNaN(date.getTime()) || toIso(date) !== value ? null : value;
}

/** Today in Poland, "YYYY-MM-DD" (the numbers are counted by Polish days). */
export function todayInPoland(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** The days of a shortcut, both ends included, for today (YYYY-MM-DD). */
export function presetRange(preset: PeriodPreset, today: string): { from: string; to: string } {
  const d = toDate(today);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const q = Math.floor(m / 3) * 3;
  switch (preset) {
    case '30d':
      return { from: addDays(today, -29), to: today };
    case '90d':
      return { from: addDays(today, -89), to: today };
    case 'month':
      return { from: monthStart(y, m), to: today };
    case 'last-month':
      return { from: monthStart(y, m - 1), to: monthEnd(y, m - 1) };
    case 'quarter':
      return { from: monthStart(y, q), to: today };
    case 'last-quarter':
      return { from: monthStart(y, q - 3), to: monthEnd(y, q - 1) };
    case 'ytd':
      return { from: monthStart(y, 0), to: today };
    case '12m':
      return { from: addDays(toIso(new Date(Date.UTC(y - 1, m, d.getUTCDate()))), 1), to: today };
  }
}

/** Why a range cannot be shown (a message for the person), or null when it can. */
export function periodProblem(from: string | null, to: string | null): string | null {
  if (!from || !to) return 'Choose the start and the end of the period.';
  if (from > to) return 'The period must start before it ends.';
  if (from < PERIOD_MIN_DATE) return 'The period cannot start before 2020.';
  if ((toDate(to).getTime() - toDate(from).getTime()) / DAY_MS > MAX_PERIOD_DAYS) return 'The period can be at most 5 years.';
  return null;
}

export interface ChosenPeriod {
  /** The shortcut, or 'custom' for own dates. */
  preset: PeriodPreset | 'custom';
  from: string;
  to: string;
}

/**
 * The period from the address: ?period=<shortcut>, or ?from=YYYY-MM-DD&to=YYYY-MM-DD; anything else (or a wrong
 * range) is the default of 90 days.
 */
export function periodFromSearch(params: URLSearchParams, today: string): ChosenPeriod {
  const from = isoDate(params.get('from'));
  const to = isoDate(params.get('to'));
  if (from && to && !periodProblem(from, to)) return { preset: 'custom', from, to };
  const preset = params.get('period');
  const id = isPeriodPreset(preset) ? preset : DEFAULT_PRESET;
  return { preset: id, ...presetRange(id, today) };
}

/** The address part of a period (empty for the default, so plain /sales stays plain). */
export function periodSearch(period: ChosenPeriod): string {
  if (period.preset === 'custom') return `from=${period.from}&to=${period.to}`;
  return period.preset === DEFAULT_PRESET ? '' : `period=${period.preset}`;
}

const DAY_MONTH = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const DAY_MONTH_YEAR = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** "1 Oct – 4 Dec 2026", "1 Dec 2025 – 4 Dec 2026", "4 Dec 2026". */
export function rangeLabel(from: string, to: string): string {
  if (from === to) return DAY_MONTH_YEAR.format(toDate(to));
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${(sameYear ? DAY_MONTH : DAY_MONTH_YEAR).format(toDate(from))} – ${DAY_MONTH_YEAR.format(toDate(to))}`;
}

/** The short name of a period in labels: the shortcut's name, or the dates. */
export function periodName(period: ChosenPeriod): string {
  return period.preset === 'custom' ? rangeLabel(period.from, period.to) : PERIOD_PRESETS.find((p) => p.id === period.preset)!.label;
}

// ---- Settings (administrators) ----

/**
 * The positions with a commission plan (owner's decisions of 3.12.2026: three ICT levels, then Business Development Manager; 30.12.2026: Purchase Manager, the
 * ICT plan reversed). Keys of reports.ict_levels, also read by the commissions in NutriFlow: never rename them. */
export const ICT_LEVELS = ['Junior ICT', 'ICT', 'Senior ICT', 'Business Development Manager', 'Purchase Manager'] as const;
export type IctLevelName = (typeof ICT_LEVELS)[number];

export interface SettingsLevel {
  level: string;
  calls_target: number | null;
  meetings_target: number | null;
  salary_cost_eur_q: number | null;
  org_cost_eur_q: number | null;
  zero_level_eur_q: number | null;
  activity_bonus_eur: number | null;
  calls_per_day: number | null;
  meetings_in_person: number | null;
  meetings_video: number | null;
  active_customers_q: number | null;
  transactions_q: number | null;
  /** Pay is in PLN per month (owner's decision of 3.12.2026). */
  base_salary_pln: number | null;
  activity_bonus_pln: number | null;
  /** Result, target and break-even are in EUR per quarter. */
  break_even_eur_q: number | null;
  target_eur_q: number | null;
  /** Commission % at or above the target, and below it. */
  commission_pct: number | null;
  commission_pct_reduced: number | null;
  updated_at: string | null;
  updated_by: string | null;
}

export interface SettingsTrader {
  employee_id: number;
  full_name: string;
  email: string | null;
  active: boolean;
  in_ranking: boolean;
  ict_level: string | null;
  level_since: string | null;
  salary_cost_eur_q: number | null;
  /** Own base salary in PLN per month, when it differs from the position's. */
  base_salary_pln: number | null;
}

export interface SalesSettings {
  levels: SettingsLevel[];
  traders: SettingsTrader[];
  /** The months whose targets can be set: last month and the next three. */
  months: string[];
  targets: { employee_id: number; month: string; target_eur: number }[];
  alerts: { code: AlertCode | string; threshold: number; unit: string | null; is_active: boolean }[];
  general: { auto_publish_trader_comment?: boolean; min_call_seconds?: number; meetings_individual_only?: boolean; eur_pln_rate?: number; purchase_weight_pct?: number };
}

export type SettingsSection = 'levels' | 'traders' | 'targets' | 'alerts' | 'general';
export const SETTINGS_SECTIONS: readonly SettingsSection[] = ['levels', 'traders', 'targets', 'alerts', 'general'];

/** The position of a person, by e-mail (User management). */
export interface TraderLevel {
  email: string;
  employee_id: number;
  ict_level: string | null;
  level_since: string | null;
  in_ranking: boolean;
}

/**
 * An amount typed in a settings field: '' = not set (null), otherwise a number 0–100,000,000 ("12 500,50" and
 * "12,500.50" both work). Throws with a message for the person.
 */
export function parseAmount(value: string | number | null | undefined, what: string): number | null {
  if (value == null) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0 || value > 100_000_000) throw new Error(`${what} must be between 0 and 100,000,000.`);
    return value;
  }
  let text = value.trim().replace(/[\s\u00a0]/g, '');
  if (!text) return null;
  // "12,500" and "12,500.50": thousands commas; "12500,50": a decimal comma.
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) text = text.replace(/,/g, '');
  else text = text.replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error(`${what} must be a number.`);
  const n = Number(text);
  if (n > 100_000_000) throw new Error(`${what} must be between 0 and 100,000,000.`);
  return n;
}

/** Break-even per quarter: salary + running costs; null until both are set. */
export function zeroLevel(salary: number | null, orgCost: number | null): number | null {
  return salary == null || orgCost == null ? null : salary + orgCost;
}

/** Sales against the target in %, or null without a target. */
export function targetPct(eurValue: number | null | undefined, target: number | null | undefined): number | null {
  if (target == null || !(Number(target) > 0)) return null;
  return Math.round((Number(eurValue ?? 0) / Number(target)) * 1000) / 10;
}

/**
 * The margin on the quarter's last day at the pace so far (straight line from the quarter's first day), or null before
 * the quarter has started.
 */
export function quarterForecast(eurSoFar: number, dayOfQuarter: number, daysInQuarter: number): number | null {
  if (!(dayOfQuarter >= 1) || !(daysInQuarter >= dayOfQuarter)) return null;
  return Math.round((Number(eurSoFar) / dayOfQuarter) * daysInQuarter * 100) / 100;
}

/** The forecast only says something after two weeks of the quarter (as the alert break_even_pace). */
export const FORECAST_FROM_DAY = 14;

/** "Q4 2026" for the first day of a quarter. */
export function quarterLabel(quarterFrom: string): string {
  const [y, m] = quarterFrom.split('-').map(Number);
  if (!y || !m) return quarterFrom;
  return `Q${Math.floor((m - 1) / 3) + 1} ${y}`;
}

/** The same under a Purchase Manager's sales margin. */
export function weightedSalesLine(m: Pick<TraderMargin, 'salesCountedEur' | 'salesWeightPct'>): string {
  return `${pct(m.salesWeightPct ?? 0)} in the result = ${eur(m.salesCountedEur ?? 0, true)}`;
}

/** How the result is counted, for the note under it. */
export function resultRule(m: Pick<TraderMargin, 'purchaseWeightPct' | 'salesWeightPct'>): string {
  return m.salesWeightPct != null
    ? `the margin of the purchases + ${pct(m.salesWeightPct)} of the margin of the sales someone else bought for`
    : `the margin of the sales + ${pct(m.purchaseWeightPct ?? 0)} of the margin of what they bought for another trader`;
}

/** Under the purchase margin: "20% in the result = 20 000 EUR"; `whose` says in whose. */
export function purchaseLine(m: Pick<TraderMargin, 'purchaseCountedEur'> & { purchaseWeightPct?: number | null }, whose = 'the result'): string {
  return m.purchaseWeightPct == null || m.purchaseCountedEur == null ? 'margin' : `${pct(m.purchaseWeightPct)} in ${whose} = ${eur(m.purchaseCountedEur, true)}`;
}
