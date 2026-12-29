// Monthly reports of Sales performance (/sales/reports; stage 3 of the sales reports plan, owner's decision of
// 4.12.2026: every month on the 1st for the month before, plus "Generate now"; the board corrects and approves them,
// then downloads PDFs). The facts come from the central database (dashboard_api.sales_report_facts and
// sales_report_team_facts, db/central/sales_monthly_reports.sql); Claude writes the text in Polish (the reports are for
// the board and the traders, like the e-mails); the tables of numbers are drawn from the facts, never from the text.

import type { InquiryLost, InquiryStats, InquiryWaiting, TraderInquiries } from './salesApi.js';

/** The text of a trader's report (Polish). */
export interface TraderReportText {
  /** One line: the verdict on the month. */
  rating: string;
  summary: { contracts: string; customers: string; market: string; emails: string; risks: string };
  /** Things in the contracts worth checking (a missing value, an unusual price, a client of another trader). */
  contractNotes: string[];
  /** What the e-mails show (speed, structure, follow-ups). */
  emailNotes: string;
  /** The BID SELL proposals from Apex and what came of them. */
  apexNotes: string;
  pipeline: PipelineRow[];
  lost: LostRow[];
  risks: string[];
  recommendations: string[];
}

export interface PipelineRow {
  client: string;
  country: string;
  topic: string;
  stage: string;
}

export interface LostRow {
  client: string;
  topic: string;
  reason: string;
}

/** The text of the team's report (Polish). */
export interface TeamReportText {
  rating: string;
  intro: string;
  conclusions: string[];
  opportunities: OpportunityRow[];
  risks: string[];
  recommendations: string[];
}

export interface OpportunityRow {
  client: string;
  trader: string;
  topic: string;
  value: string;
  stage: string;
}

export type ReportScope = 'trader' | 'team';
export type ReportStatus = 'draft' | 'approved';

// The facts (what the database returned when the report was written). Only what the page draws is typed.

export interface FactsPeriod {
  month: string;
  from: string;
  to: string;
  /** False while the month is still running. */
  complete: boolean;
}

export interface MonthPoint {
  month: string;
  eur: number;
  contracts: number;
  teamAvgEur?: number | null;
}

export interface EmailFacts {
  sent: number | null;
  ext_addresses: number | null;
  threads_out: number | null;
  threads_replied: number | null;
  replied_pct: number | null;
  customer_msgs: number | null;
  answered: number | null;
  answered_pct: number | null;
  median_reply_h: number | null;
  within24h_pct: number | null;
}

/**
 * Customer inquiries from the sales case history (db/central/sales_inquiries.sql), the same numbers as on the Sales
 * performance screens: the month's inquiries per person with the reasons of no contract; in a trader's report also
 * the cases waiting for our reply and those closed without a contract in the last listDays days.
 */
export interface CaseFacts {
  dataSince: string;
  team: InquiryStats | null;
  unassigned: number;
  traders: TraderInquiries[];
  listDays: number;
  waiting: InquiryWaiting[];
  lost: InquiryLost[];
}

export interface TraderFacts {
  period: FactsPeriod;
  inquiries?: CaseFacts | null;
  trader: { employeeId: number; fullName: string; level: string | null; ownedCustomers: number; emailDataSince: string | null; mailboxes: number } | null;
  month: { contracts: number; eur: number; kg: number; customers: number; ownCustomersEur: number; otherCustomersEur: number; linesWithoutValue: number; targetEur: number | null } | null;
  previousMonth: { contracts: number; eur: number; customers: number } | null;
  monthly: MonthPoint[] | null;
  customers: { name: string | null; country: string | null; contracts: number; kg: number | null; eur: number | null; sharePct: number | null; owned: boolean }[];
  contracts: { id: string; closedOn: string; customer: string | null; country: string | null; kg: number | null; eur: number | null }[];
  email: EmailFacts | null;
  teamEmail: { sent: number | null; extAddresses: number | null; repliedPct: number | null; answeredPct: number | null; medianReplyH: number | null; within24hPct: number | null; traders: number } | null;
  emailCategories: Record<string, number>;
  threads: unknown[];
  apex: { company: string | null; product: string | null; reaction: string | null; boughtAny: boolean; boughtSameProduct: boolean }[];
  alerts: unknown[];
}

export interface TeamTraderFacts {
  employeeId: number;
  fullName: string;
  level: string | null;
  contracts: number;
  eur: number;
  customers: number;
  previousEur: number;
  targetEur: number | null;
  ownedCustomers: number;
  email: Pick<EmailFacts, 'sent' | 'ext_addresses' | 'replied_pct' | 'answered_pct' | 'median_reply_h' | 'within24h_pct'> | null;
  rating: string | null;
  reportStatus: ReportStatus | null;
}

export interface TeamFacts {
  period: FactsPeriod;
  inquiries?: CaseFacts | null;
  team: { contracts: number; eur: number; customers: number; previousEur: number; previousContracts: number; targetEur: number | null; traders: number } | null;
  monthly: MonthPoint[] | null;
  traders: TeamTraderFacts[];
  customers: { name: string | null; country: string | null; contracts: number; eur: number | null; traders: string | null }[];
  openOffers: unknown[];
  apex: unknown[];
  alerts: unknown[];
}

interface ReportBase {
  id: number;
  month: string;
  employeeId: number | null;
  fullName: string | null;
  status: ReportStatus;
  model: string | null;
  generatedAt: string | null;
  generatedBy: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
}

export type SalesReport =
  | (ReportBase & { scope: 'trader'; metrics: TraderFacts; report: TraderReportText })
  | (ReportBase & { scope: 'team'; metrics: TeamFacts; report: TeamReportText });

export interface ReportListItem {
  id: number;
  scope: ReportScope;
  employeeId: number | null;
  fullName: string | null;
  status: ReportStatus;
  rating: string | null;
  generatedAt: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
}

/** GET ?resource=sales&view=reports[&month=YYYY-MM-01] */
export interface SalesReports {
  month: string;
  months: string[];
  reports: ReportListItem[];
  /** The traders a generation covers (those in the ranking). */
  traders: { employeeId: number; fullName: string }[];
}

/** POST ?resource=sales sections of the reports. */
export const REPORT_SECTIONS = ['report-generate', 'report-edit', 'report-approve'] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

// ---- Shape checks (Claude's answer and the board's corrections go through the same ones) ----

const LIMITS = { line: 600, paragraph: 2000, short: 160, list: 12, rows: 20 };

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim().slice(0, max) : '';
}

function lines(value: unknown, max = LIMITS.line, count = LIMITS.list): string[] {
  return Array.isArray(value) ? value.map((v) => text(v, max)).filter(Boolean).slice(0, count) : [];
}

function rows<K extends string>(value: unknown, keys: readonly K[]): Record<K, string>[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
    .map((v) => Object.fromEntries(keys.map((k) => [k, text(v[k], k === 'topic' || k === 'reason' ? LIMITS.line : LIMITS.short)])) as Record<K, string>)
    .filter((r) => keys.some((k) => r[k]))
    .slice(0, LIMITS.rows);
}

const PIPELINE_KEYS = ['client', 'country', 'topic', 'stage'] as const;
const LOST_KEYS = ['client', 'topic', 'reason'] as const;
const OPPORTUNITY_KEYS = ['client', 'trader', 'topic', 'value', 'stage'] as const;

/** A trader's report text with every field present and clipped, or null when it has no verdict. */
export function toTraderText(value: unknown): TraderReportText | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const s = (v.summary && typeof v.summary === 'object' ? v.summary : {}) as Record<string, unknown>;
  const out: TraderReportText = {
    rating: text(v.rating, LIMITS.line),
    summary: {
      contracts: text(s.contracts, LIMITS.paragraph),
      customers: text(s.customers, LIMITS.paragraph),
      market: text(s.market, LIMITS.paragraph),
      emails: text(s.emails, LIMITS.paragraph),
      risks: text(s.risks, LIMITS.paragraph),
    },
    contractNotes: lines(v.contractNotes),
    emailNotes: text(v.emailNotes, LIMITS.paragraph),
    apexNotes: text(v.apexNotes, LIMITS.paragraph),
    pipeline: rows(v.pipeline, PIPELINE_KEYS),
    lost: rows(v.lost, LOST_KEYS),
    risks: lines(v.risks),
    recommendations: lines(v.recommendations),
  };
  return out.rating ? out : null;
}

/** The team's report text with every field present and clipped, or null when it has no verdict. */
export function toTeamText(value: unknown): TeamReportText | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const out: TeamReportText = {
    rating: text(v.rating, LIMITS.line),
    intro: text(v.intro, LIMITS.paragraph),
    conclusions: lines(v.conclusions),
    opportunities: rows(v.opportunities, OPPORTUNITY_KEYS),
    risks: lines(v.risks),
    recommendations: lines(v.recommendations),
  };
  return out.rating ? out : null;
}

/** JSON schemas for Claude's structured output (every field required, nothing extra). */
const str = { type: 'string' } as const;
const strList = { type: 'array', items: str } as const;
const table = (keys: readonly string[]) =>
  ({ type: 'array', items: { type: 'object', properties: Object.fromEntries(keys.map((k) => [k, str])), required: [...keys], additionalProperties: false } }) as const;

export const TRADER_SCHEMA = {
  type: 'object',
  properties: {
    rating: str,
    summary: {
      type: 'object',
      properties: { contracts: str, customers: str, market: str, emails: str, risks: str },
      required: ['contracts', 'customers', 'market', 'emails', 'risks'],
      additionalProperties: false,
    },
    contractNotes: strList,
    emailNotes: str,
    apexNotes: str,
    pipeline: table(PIPELINE_KEYS),
    lost: table(LOST_KEYS),
    risks: strList,
    recommendations: strList,
  },
  required: ['rating', 'summary', 'contractNotes', 'emailNotes', 'apexNotes', 'pipeline', 'lost', 'risks', 'recommendations'],
  additionalProperties: false,
} as const;

export const TEAM_SCHEMA = {
  type: 'object',
  properties: {
    rating: str,
    intro: str,
    conclusions: strList,
    opportunities: table(OPPORTUNITY_KEYS),
    risks: strList,
    recommendations: strList,
  },
  required: ['rating', 'intro', 'conclusions', 'opportunities', 'risks', 'recommendations'],
  additionalProperties: false,
} as const;

// ---- Months ----

/** "2026-11-01" for a valid first day of a month, or null. */
export function reportMonth(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(value)) return null;
  return value;
}

/** The month before the given day (YYYY-MM-DD) as YYYY-MM-01: the month a run on the 1st reports on. */
export function previousMonth(day: string): string {
  const [y, m] = day.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 2, 1));
  return date.toISOString().slice(0, 10);
}

/** The months the board may generate: from January 2026 to the current one. */
export function monthChoices(today: string): string[] {
  const out: string[] = [];
  let month = `${today.slice(0, 7)}-01`;
  while (month >= '2026-01-01' && out.length < 24) {
    out.push(month);
    month = previousMonth(month);
  }
  return out;
}

const PL_MONTHS = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];

/** "listopad 2026" (the reports are Polish). */
export function monthNamePl(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${PL_MONTHS[m - 1]} ${y}`;
}

/** "November 2026" (the page is English). */
export function monthNameEn(month: string): string {
  return new Date(`${month.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** A file name for the PDF: "2026-11 Jan Kowalski.pdf", "2026-11 Zespol.pdf". */
export function reportFileName(month: string, fullName: string | null): string {
  const name = (fullName ?? 'Zespol')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .replace(/[^A-Za-z0-9 .-]/g, '')
    .trim();
  return `${month.slice(0, 7)} ${name || 'Raport'}.pdf`;
}
