// Quarterly commissions in the Intranet (Paweł 30.12.2026, README "Prowizje kwartalne"): traders see an estimate of
// their own; administration closes the quarter in NutriFlow ("Prowizje 2027"); an administrator checks every trader's
// transactions here, asks administration about them and approves. From Q1 2027; the quarters of 2026 stay with the old
// module of NutriFlow. All amounts are in cents. The amounts of a closed quarter are NutriFlow's, never counted again.

import { quarterStart } from './myResults.js';

export const FIRST_COMMISSION_QUARTER = '2027-01-01';
/** Outside production administrators may look at the last quarters of 2026 by the rules of 2027, to try the screens. */
export const FIRST_TRIAL_QUARTER = '2026-07-01';

export type QuarterStatus = 'estimate' | 'review' | 'returned' | 'approved';

export interface CommissionAmounts {
  position: string;
  /** What counts in full; the other side counts at weightPct. */
  mainRole: 'sales' | 'purchase';
  salesMargin: number;
  salesCounted: number;
  purchaseMargin: number;
  purchaseCounted: number;
  result: number;
  breakEven: number;
  target: number;
  ratePct: number;
  eur: number;
  pln: number;
  weightPct: number;
  eurPln: number;
}

export interface CommissionLine {
  traderId: string;
  employeeId: number | null;
  name: string;
  transactions: number;
  /** Closed quarter: the sum of the transactions copied at the closing. */
  counted: number | null;
  /** Closed quarter: the result as NutriFlow's data give it now. */
  live: number | null;
  approvedAt: string | null;
  approvedBy: string | null;
  /** Open questions, and those of them that wait for administration. */
  questions: number;
  waiting: number;
  /** Their sales invoices of the quarter without costs in NutriFlow. */
  missingCosts?: number;
  amounts: CommissionAmounts;
}

export interface CommissionQuarter {
  quarter: string;
  to: string;
  status: QuarterStatus;
  closedAt: string | null;
  closedBy: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  note: string | null;
  /** NutriFlow refused the decision (e.g. a later quarter is closed). */
  error: string | null;
  syncedAt: string | null;
  lines: CommissionLine[];
  /** The first quarter that can be opened here. */
  first?: string;
  /** Outside production: the data are shared with production and an approval goes to NutriFlow, so nothing can be changed. */
  readOnly?: boolean;
}

export interface CommissionCost {
  kind: 'direct' | 'indirect';
  type: string | null;
  label: string | null;
  supplier_name: string | null;
  invoice_number: string | null;
  issue_date: string | null;
  amount_eur_cents: number;
}

export interface CommissionTransaction {
  key: string;
  invoiceNumber: string;
  issueDate: string;
  client: string;
  revenue: number;
  cost: number;
  margin: number;
  costs: CommissionCost[];
  role: 'sales' | 'purchase' | 'linked';
  share: number;
  ownMargin: number;
  counted: number;
}

export interface CommissionAnswer {
  id: number;
  body: string;
  author: string;
  authorEmail: string;
  createdAt: string;
}

export interface CommissionQuestion extends CommissionAnswer {
  /** The transaction it is about; null = the trader's quarter as a whole. */
  key: string | null;
  invoiceNumber: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  answers: CommissionAnswer[];
}

export interface CommissionEvent {
  action: 'closed' | 'approved' | 'unapproved' | 'returned' | 'quarter-approved';
  actor: string | null;
  note: string | null;
  at: string;
}

export interface CommissionTrader {
  quarter: Omit<CommissionQuarter, 'lines'>;
  line: CommissionLine;
  transactions: CommissionTransaction[];
  questions: CommissionQuestion[];
  events: CommissionEvent[];
}

/** What a trader sees of their own quarter on My results: amounts, never transactions' costs or questions. */
export interface MyCommission {
  status: QuarterStatus;
  approvedAt: string | null;
  amounts: CommissionAmounts;
}

export const COMMISSION_ACTIONS = ['approve', 'unapprove', 'return', 'ask', 'answer', 'resolve'] as const;
export type CommissionAction = (typeof COMMISSION_ACTIONS)[number];

/** The steps only administrators take; administration ("Commission settlements") answers the questions. */
export const adminAction = (action: CommissionAction) => action !== 'answer';

/** The quarter to open: the asked one within the limits, else the current one (before the first quarter: the first). */
export function commissionQuarter(value: string | null, today: string, first: string): string {
  const current = quarterStart(today) < first ? first : quarterStart(today);
  return value && /^\d{4}-(01|04|07|10)-01$/.test(value) && value >= first && value <= current ? value : current;
}

export const COST_LABELS: Record<string, string> = {
  direct: 'Purchase of goods',
  transport_purchase: 'Transport (purchase)',
  transport_sales: 'Transport (delivery)',
  customs: 'Customs duty and fees',
  insurance: 'Insurance',
  storage: 'Storage',
  handling: 'Handling and loading',
  indirect: 'Indirect cost',
  manual: 'Manual correction',
};
export const costLabel = (c: Pick<CommissionCost, 'type' | 'label'>): string => (c.type && COST_LABELS[c.type]) || c.label || 'Other cost';

export interface CostSplit {
  direct: number;
  indirect: number;
  /** Cost that has no items yet (NutriFlow has not sent them). */
  unlisted: number;
}

export function costSplit(transactions: Pick<CommissionTransaction, 'cost' | 'costs'>[]): CostSplit {
  const sum: CostSplit = { direct: 0, indirect: 0, unlisted: 0 };
  for (const t of transactions) {
    let listed = 0;
    for (const c of t.costs) {
      sum[c.kind === 'direct' ? 'direct' : 'indirect'] += c.amount_eur_cents;
      listed += c.amount_eur_cents;
    }
    if (t.costs.length === 0) sum.unlisted += t.cost - listed;
  }
  return sum;
}

/** Cents that rounding of single transactions may leave between their sum and the result. */
const tolerance = (transactions: number) => transactions + 2;

export type CheckCode = 'sum' | 'changed' | 'missing-costs';

/** What an administrator should look at before approving. Empty = nothing found, not a proof that all is right. */
export function checksOf(line: Pick<CommissionLine, 'counted' | 'live' | 'transactions' | 'missingCosts' | 'amounts'>): CheckCode[] {
  const checks: CheckCode[] = [];
  const result = line.amounts.result;
  if (line.counted != null && Math.abs(line.counted - result) > tolerance(line.transactions)) checks.push('sum');
  if (line.live != null && Math.abs(line.live - (line.counted ?? result)) > tolerance(line.transactions)) checks.push('changed');
  if (line.missingCosts) checks.push('missing-costs');
  return checks;
}

export function totals(lines: CommissionLine[]): { eur: number; pln: number; approved: number } {
  return {
    eur: lines.reduce((s, l) => s + l.amounts.eur, 0),
    pln: lines.reduce((s, l) => s + l.amounts.pln, 0),
    approved: lines.filter((l) => l.approvedAt).length,
  };
}

/** One sentence for the trader; never a promise before the approval. */
export function myCommissionNote(status: QuarterStatus): string {
  if (status === 'approved') return 'Approved for payment.';
  if (status === 'review') return 'The Financial Department has closed the quarter. The amount waits for approval and may still change.';
  if (status === 'returned') return 'The quarter is being corrected, so the amount may still change.';
  return 'An estimate: it changes with your result until the Financial Department closes the quarter.';
}
