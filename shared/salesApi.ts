// Sales performance (/sales): the board's view of the sales team, phase 1 of the plan "Moduł „Wyniki handlowców”"
// (administrators only, i.e. the board). The numbers come from the central database (schema reports, functions
// dashboard_api.sales_board and dashboard_api.sales_trader, db/central/sales_reports_api.sql); the hub only shows them.
//
//   GET /api/admin/users?resource=sales            → SalesBoard
//   GET /api/admin/users?resource=sales&trader=<id> → SalesTrader
//   GET /api/admin/users?resource=sales&view=settings → SalesSettings
//   POST /api/admin/users?resource=sales { section, data } → SalesSettings (saves one section of Settings)
//   GET /api/admin/users?resource=sales&view=levels → { levels: TraderLevel[] } (position by e-mail, User management)
//   POST /api/admin/users?resource=sales { section: 'level', data: { email, fullName, level } } → { level }
//
// Field names follow the database (snake_case in the views, camelCase in what the functions build).

export interface TeamKpi {
  contracts_90d: number;
  eur_90d: number | null;
  contracts_30d: number;
  eur_30d: number | null;
  median_eur_90d: number | null;
  /** % of contracts with the trader's own (assigned) customers. */
  own_market_pct_90d: number | null;
  top3_customers_pct_90d: number | null;
  traders_in_ranking: number;
}

export interface MonthTotal {
  month: string;
  eur: number;
  contracts: number;
}

export interface TraderRow {
  employee_id: number;
  full_name: string;
  ict_level: string | null;
  in_ranking: boolean;
  /** Countries assigned to the trader (information only since 3.12.2026). */
  territory: string | null;
  contracts_90d: number;
  eur_90d: number;
  contracts_30d: number;
  eur_30d: number;
  eur_prev_30d: number;
  median_eur_90d: number | null;
  customers_90d: number;
  contracts_own_market_90d: number;
  own_market_pct_90d: number | null;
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

export type AlertCode = 'drop_30d' | 'client_share' | 'no_contract' | 'complaints';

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

export interface SalesBoard {
  generatedAt: string;
  team: TeamKpi | null;
  teamMonthly: MonthTotal[];
  traders: (TraderRow & { monthly: number[]; customersOwned: number; targetMonthEur: number | null; eurMonth: number })[];
  alerts: SalesAlert[];
  concentration: ConcentrationRow[];
  apex: ApexRow[];
  ownership: { customers: number; auto: number; toReview: number };
  thresholds: Partial<Record<AlertCode, number>>;
  /** Sales against the targets this month: only the traders who have a target; targetEur null = no targets set. */
  targetMonth: { month: string; targetEur: number | null; eurWithTarget: number; tradersWithTarget: number } | null;
  ictLevels: IctLevel[];
}

export interface TraderMonth {
  month: string;
  eur: number;
  contracts: number;
  ownEur: number;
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
  summary: TraderRow | null;
  teamMedianEur90d: number | null;
  monthly: TraderMonth[];
  emailWeekly: EmailWeek[];
  customers: TraderCustomer[];
  contracts: TraderContract[];
  alerts: SalesAlert[];
  apex: TraderApex[];
  ownedCustomers: number;
}

// ---- Formatting and small rules, shared by the page and the tests ----

const EUR0 = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

/** "1 234 567 EUR" style, compact for big numbers: 1.2M EUR, 345k EUR. */
export function eur(value: number | null | undefined, compact = false): string {
  if (value == null || !Number.isFinite(Number(value))) return '–';
  const v = Number(value);
  if (compact) {
    const abs = Math.abs(v);
    if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M EUR`;
    if (abs >= 1_000) return `${Math.round(v / 1_000)}k EUR`;
  }
  return `${EUR0.format(Math.round(v))} EUR`;
}

export function pct(value: number | null | undefined, digits = 0): string {
  if (value == null || !Number.isFinite(Number(value))) return '–';
  return `${Number(value).toFixed(digits)}%`;
}

/** Change of the last 30 days against the 30 days before, in %; null when there was nothing before. */
export function change30d(row: Pick<TraderRow, 'eur_30d' | 'eur_prev_30d'>): number | null {
  const before = Number(row.eur_prev_30d) || 0;
  if (before <= 0) return null;
  return Math.round(((Number(row.eur_30d) || 0) / before - 1) * 1000) / 10;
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
    case 'complaints':
      return `${v ?? 0} e-mail${v === 1 ? '' : 's'} about a complaint or dispute with ${alert.subject ?? 'a client'} in 14 days.`;
    default:
      return alert.label;
  }
}

/** Alerts that need the board most first: complaints, no contract, drops (biggest first), then concentration. */
export function sortAlerts(alerts: SalesAlert[]): SalesAlert[] {
  const order: Record<string, number> = { complaints: 0, no_contract: 1, drop_30d: 2, client_share: 3 };
  return [...alerts].sort(
    (a, b) => (order[a.code] ?? 9) - (order[b.code] ?? 9) || Math.abs(Number(b.value) || 0) - Math.abs(Number(a.value) || 0),
  );
}

export type SortKey =
  | 'full_name'
  | 'eur_90d'
  | 'contracts_90d'
  | 'eur_30d'
  | 'change'
  | 'median_eur_90d'
  | 'customers_90d'
  | 'own_market_pct_90d'
  | 'days_since_last_contract'
  | 'emails_sent_6w'
  | 'threads_replied_pct_6w'
  | 'within24h_pct_6w'
  | 'target_pct';

type RankedRow = TraderRow & { eurMonth?: number; targetMonthEur?: number | null };

const sortValue = (row: RankedRow, key: SortKey): number | string | null => {
  if (key === 'full_name') return row.full_name;
  if (key === 'change') return change30d(row);
  if (key === 'target_pct') return targetPct(row.eurMonth, row.targetMonthEur);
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

// ---- Settings (administrators) ----

/** The positions of the sales team (owner's decisions of 3.12.2026: three ICT levels, then Business Development Manager). */
export const ICT_LEVELS = ['Junior ICT', 'ICT', 'Senior ICT', 'Business Development Manager'] as const;
export type IctLevelName = (typeof ICT_LEVELS)[number];
export const isIctLevel = (value: unknown): value is IctLevelName => typeof value === 'string' && (ICT_LEVELS as readonly string[]).includes(value);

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
  general: { auto_publish_trader_comment?: boolean; min_call_seconds?: number; meetings_individual_only?: boolean; eur_pln_rate?: number };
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
