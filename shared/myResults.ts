// "My results" (Paweł 30.12.2026, "Moje wyniki" for the whole of Trade): a trader's own results on the home page (the
// widget) and on /results. Only the person's own numbers; of the team only the place and averages, never names. Pay stays
// in Sales performance → Settings; of commission only the person's own (30.12.2026). Served by api/people.ts?resource=dashboard&widget=results.

import { dayOf, isDay, shiftDay } from './dashboard.js';
import type { MyCommission } from './commissions.js';
import type { ClientMeeting } from './clientMeetings.js';
import type { InquiryStats, SalesAlert, TraderCustomer, TraderInquiries, TraderMonth, InquiryWaiting } from './salesApi.js';

export interface MyMargin {
  /** The result: the sales side + purchaseCountedEur. */
  eur: number;
  prevEur: number;
  /** The part (purchaseWeightPct, 20%) of the margin of purchases for another trader that is in the result. */
  purchaseCountedEur: number;
  purchaseWeightPct: number;
  /** Only a Purchase Manager: the part (salesWeightPct, 20%) of the margin of sales that is in the result. */
  salesCountedEur?: number;
  salesWeightPct?: number;
  transactions: number;
  /** For the whole quarter; null without a position. */
  breakEvenEur: number | null;
  targetEur: number | null;
  syncedAt: string | null;
}

export interface ResultGoals {
  callsPerDay: number | null;
  meetingsInPerson: number | null;
  meetingsVideo: number | null;
  activeCustomersQ: number | null;
  transactionsQ: number | null;
}

/**
 * Calls are known only after T-Mobile settles a billing period and its invoice is imported (Paweł 30.12.2026), so the
 * running month is never zero or a missed threshold. Traders read only this sentence, nothing about invoices or T-Mobile.
 */
export const CALLS_NOTE = 'Calls are counted after the month is closed.';

/** Calls of one phone invoice (Phone calls analyser), the newest first in a list. */
export interface CallsOfPeriod {
  from: string;
  to: string;
  calls: number;
  /** Working days of the period without the person's leave. */
  days: number;
  perDay: number | null;
}

export interface QuarterResult {
  margin: MyMargin | null;
  /** false: the person is not in NutriFlow yet, so there is no margin to show. */
  inNutriflow: boolean;
  /** The person's sales invoices of the quarter whose costs have not been added in NutriFlow yet. */
  missingCosts: number;
  /** Invoices of the company without costs that are matched to no trader yet: some may be theirs. */
  missingUnlinked: number;
  /** The place among the traders by the share of break-even; null when it cannot be told. */
  place: number | null;
  placeOf: number;
}

export interface MyResults {
  /** The person is in the sales ranking or a Purchase Manager; without it the widget is not shown. */
  inRanking: boolean;
  /** The central database did not answer: the meetings still show. */
  unavailable?: boolean;
  name: string;
  position: string | null;
  quarter: { from: string; to: string; day: number; days: number };
  result: QuarterResult | null;
  goals: ResultGoals;
  /** The newest invoices first; empty when the person's phone is on none. */
  calls: CallsOfPeriod[];
  meetings: {
    month: string;
    inPerson: number;
    video: number;
    /** The widget: waiting for the tick, coming and this month's; the page: also earlier ones of the quarter. */
    list: ClientMeeting[];
  };
  /** Someone with Sales performance looks at a trader's results: nothing can be ticked or added. */
  preview?: boolean;
  /** The person's own commission of the quarter, from Q1 2027 (30.12.2026); never of someone else, except for administrators. */
  commission?: MyCommission;
  /** Only on the page /results. */
  details?: ResultDetails;
}

export interface ResultDetails {
  monthly: Pick<TraderMonth, 'month' | 'eur' | 'contracts' | 'marginEur' | 'breakEvenEur' | 'teamAvgEur'>[];
  contracts: number;
  contractsEur: number;
  customers: TraderCustomer[];
  alerts: SalesAlert[];
  inquiries: { own: TraderInquiries | null; team: InquiryStats | null; waiting: InquiryWaiting[] } | null;
}

const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** The first day of the quarter of a day. */
export const quarterStart = (day: string) => `${day.slice(0, 4)}-${String(Math.floor((Number(day.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;

export function shiftQuarter(from: string, by: number): string {
  const date = new Date(`${from}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 3 * by);
  return date.toISOString().slice(0, 10);
}

/** A quarter and how much of it has passed by `today`. */
export function quarterOf(from: string, today: string): MyResults['quarter'] {
  const to = shiftDay(shiftQuarter(from, 1), -1);
  const days = Math.round((utc(to) - utc(from)) / 86_400_000) + 1;
  const day = Math.min(Math.max(Math.round((utc(today) - utc(from)) / 86_400_000) + 1, 1), days);
  return { from, to, day, days };
}

/** The first day of a quarter from the address, not in the future; else the current quarter. */
export function quarterParam(value: string | null, today = dayOf(new Date())): string {
  const current = quarterStart(today);
  return value && isDay(value) && quarterStart(value) === value && value <= current && value >= '2026-01-01' ? value : current;
}

/**
 * What the trader reads (Paweł 30.12.2026): one sentence without numbers or details. Invoices matched to no trader
 * yet may or may not be theirs, so alone they only give "may".
 */
export function costsPendingText(r: { missingCosts: number; missingUnlinked: number }): string | null {
  if (r.missingCosts) return 'The Financial Department has not counted all the costs of your transactions yet.';
  return r.missingUnlinked ? 'The Financial Department may not have counted all the costs of your transactions yet.' : null;
}

/** The same flag in Sales performance, with the number of invoices: a fact, nobody's fault. null = nothing missing. */
export function missingCostsText(invoices: number, whose: 'their' | 'the team’s'): string | null {
  if (!invoices) return null;
  return `${invoices} of ${whose} invoices ${invoices === 1 ? 'has' : 'have'} no costs added yet, so ${invoices === 1 ? 'its' : 'their'} margin is not in this result. It will change when the costs are in.`;
}
