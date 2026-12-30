// Totals of complaints for the AI Assistant (30.12.2026, Paweł): how many, of what kind, with whom, for how much and how
// long they took. Rows come from complaints_api.stats_rows, already limited to what the asker may see.

import { ACTIVE_STATUSES, OUTCOME_LABELS, SETTLEMENT_LABELS, STATUS_LABELS, TYPE_LABELS, answerOverdue, type Complaint } from './complaintsApi.js';

export type ComplaintRow = Pick<
  Complaint,
  | 'id' | 'status' | 'type' | 'clientName' | 'supplierName' | 'productName' | 'outcome' | 'settlement' | 'quantityKg' | 'clientResponseDue'
  | 'clientClaimed' | 'clientAgreed' | 'clientCurrency' | 'supplierClaimed' | 'supplierAccepted' | 'supplierCurrency' | 'createdAt' | 'resolvedAt'
> & { handler: string; trader: string | null };

export const COMPLAINT_GROUPS = ['supplier', 'client', 'product', 'type', 'status', 'handler', 'trader', 'outcome', 'settlement', 'month'] as const;
export type ComplaintGroup = (typeof COMPLAINT_GROUPS)[number];

const groupName: Record<ComplaintGroup, (r: ComplaintRow) => string | null> = {
  supplier: (r) => r.supplierName,
  client: (r) => r.clientName,
  product: (r) => r.productName,
  type: (r) => TYPE_LABELS[r.type],
  status: (r) => STATUS_LABELS[r.status],
  handler: (r) => r.handler,
  trader: (r) => r.trader,
  outcome: (r) => r.outcome && OUTCOME_LABELS[r.outcome],
  settlement: (r) => r.settlement && SETTLEMENT_LABELS[r.settlement],
  month: (r) => new Date(r.createdAt).toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' }).slice(0, 7),
};

type Amount = 'clientClaimed' | 'clientAgreed' | 'supplierClaimed' | 'supplierAccepted';

/** Sums per currency, never added across currencies; undefined when no complaint has this amount. */
function sum(rows: readonly ComplaintRow[], field: Amount) {
  const known = rows.filter((r) => r[field] !== null);
  if (!known.length) return undefined;
  const total: Record<string, number> = {};
  for (const r of known) {
    const currency = field.startsWith('client') ? r.clientCurrency : r.supplierCurrency;
    total[currency] = Math.round(((total[currency] ?? 0) + r[field]!) * 100) / 100;
  }
  return { total, complaintsWithThisAmount: known.length };
}

function totals(rows: readonly ComplaintRow[], now: Date) {
  const days = rows.filter((r) => r.resolvedAt).map((r) => Math.max(0, (Date.parse(r.resolvedAt!) - Date.parse(r.createdAt)) / 86_400_000));
  const kg = rows.filter((r) => r.quantityKg !== null);
  return {
    complaints: rows.length,
    stillOpen: rows.filter((r) => ACTIVE_STATUSES.includes(r.status)).length,
    answerOverdue: rows.filter((r) => answerOverdue(r, now)).length,
    quantityKg: kg.length ? { total: kg.reduce((s, r) => s + r.quantityKg!, 0), complaintsWithThisAmount: kg.length } : undefined,
    claimedByClients: sum(rows, 'clientClaimed'),
    agreedWithClients: sum(rows, 'clientAgreed'),
    claimedFromSuppliers: sum(rows, 'supplierClaimed'),
    acceptedBySuppliers: sum(rows, 'supplierAccepted'),
    daysToResolve: days.length ? { average: Math.round((days.reduce((s, d) => s + d, 0) / days.length) * 10) / 10, complaintsWithDates: days.length } : undefined,
  };
}

/** Everything, and split by one thing (largest group first). Cancelled complaints are only counted. */
export function complaintStats(all: readonly ComplaintRow[], by: ComplaintGroup | null, now = new Date()) {
  const rows = all.filter((r) => r.status !== 'cancelled');
  const groups = new Map<string, { name: string; rows: ComplaintRow[] }>();
  if (by) {
    for (const r of rows) {
      const name = groupName[by](r)?.trim() || 'Not given';
      const group = groups.get(name.toLowerCase()) ?? { name, rows: [] };
      group.rows.push(r);
      groups.set(name.toLowerCase(), group);
    }
  }
  const sorted = [...groups.values()].sort((a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name));
  return {
    ...totals(rows, now),
    cancelledNotCounted: all.length - rows.length,
    ...(by ? { by, groupCount: sorted.length, groups: sorted.slice(0, 30).map((g) => ({ name: g.name, numbers: g.rows.slice(0, 10).map((r) => r.id), ...totals(g.rows, now) })) } : {}),
  };
}
