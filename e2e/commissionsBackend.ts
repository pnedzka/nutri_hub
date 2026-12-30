// Quarterly commissions (api/_lib/commissions.ts, db/central/sales_commissions.sql) in memory. The repo is public:
// every person, client, supplier and amount is made up.
import type { Request } from '@playwright/test';
import type { CommissionCost, CommissionLine, CommissionQuarter, CommissionQuestion, CommissionTrader, CommissionTransaction, MyCommission } from '../shared/commissions.ts';

export const ALICE = '00000000-0000-4000-a000-000000000001';
export const BOB = '00000000-0000-4000-a000-000000000002';
const CLOSED = '2027-01-05T09:12:00Z';

interface Viewer { email: string; name: string; role: 'admin' | 'user'; apps: string[] }

export interface CommissionsFake {
  status: CommissionQuarter['status'];
  note: string | null;
  lines: CommissionLine[];
  questions: Record<string, CommissionQuestion[]>;
  events: CommissionTrader['events'];
  posts: Record<string, unknown>[];
}

const cost = (kind: 'direct' | 'indirect', type: string, amount: number, supplier: string, invoice: string): CommissionCost => ({ kind, type, label: null, supplier_name: supplier, invoice_number: invoice, issue_date: '2027-01-04', amount_eur_cents: amount });
const tx = (n: number, client: string, revenue: number, costs: CommissionCost[], role: CommissionTransaction['role'] = 'sales'): CommissionTransaction => {
  const sum = costs.reduce((s, c) => s + c.amount_eur_cents, 0);
  const margin = revenue - sum;
  return { key: `t${n}`, invoiceNumber: `FS/TEST/${n}`, issueDate: `2027-01-${String(n + 10).padStart(2, '0')}`, client, revenue, cost: sum, margin, costs, role, share: 1, ownMargin: margin, counted: role === 'purchase' ? margin / 5 : margin };
};
const TRANSACTIONS: Record<string, CommissionTransaction[]> = {
  [ALICE]: [
    tx(1, 'Sample Nutrition', 9_000_000, [cost('direct', 'direct', 6_200_000, 'Demo Ingredients Ltd', 'D-101'), cost('indirect', 'transport_purchase', 210_000, 'Test Freight', 'TF-7'), cost('indirect', 'customs', 190_000, 'Sample Customs Agency', 'SC-3')]),
    tx(2, 'Example Foods Ltd', 5_000_000, [cost('direct', 'direct', 3_300_000, 'Demo Ingredients Ltd', 'D-102'), cost('indirect', 'transport_sales', 200_000, 'Test Freight', 'TF-9')]),
    tx(3, 'Placeholder Pharma', 4_000_000, [cost('direct', 'direct', 3_000_000, 'Mock Supply', 'M-55')], 'purchase'),
  ],
  [BOB]: [tx(4, 'Trial Brands', 3_000_000, [cost('direct', 'direct', 1_700_000, 'Mock Supply', 'M-60')])],
};

export function commissionsFake(): CommissionsFake {
  const line = (traderId: string, name: string, employeeId: number, sales: number, purchase: number, ratePct: number, extra: Partial<CommissionLine> = {}): CommissionLine => {
    const result = sales + purchase / 5;
    const eur = Math.max(0, Math.round((result - 2_000_000) * (ratePct / 100)));
    return {
      traderId, name, employeeId, transactions: TRANSACTIONS[traderId].length, counted: result, live: result, approvedAt: null, approvedBy: null, questions: 0, waiting: 0, missingCosts: 0,
      amounts: { position: 'ICT', mainRole: 'sales', salesMargin: sales, salesCounted: sales, purchaseMargin: purchase, purchaseCounted: purchase / 5, result, breakEven: 2_000_000, target: 3_600_000, ratePct, eur, pln: Math.round(eur * 4.3), weightPct: 20, eurPln: 4.3 },
      ...extra,
    };
  };
  return {
    status: 'review',
    note: null,
    lines: [line(ALICE, 'Alice Alpha', 1, 3_900_000, 1_000_000, 10), line(BOB, 'Bob Beta', 2, 1_300_000, 0, 8, { missingCosts: 1 })],
    questions: { [ALICE]: [], [BOB]: [] },
    events: [{ action: 'closed', actor: 'Kim Assistant', note: null, at: CLOSED }],
    posts: [],
  };
}

export function commissionsAnswer(fake: CommissionsFake, request: Request, url: URL, me: Viewer): { body: unknown; status?: number } {
  if (me.role !== 'admin' && !me.apps.includes('commissions')) return { status: 403, body: { error: "You don't have access to commissions." } };
  const now = '2027-01-06T10:00:00Z';
  if (request.method() === 'POST') {
    const b = request.postDataJSON() as Record<string, string>;
    fake.posts.push(b);
    if (b.action !== 'answer' && me.role !== 'admin') return { status: 403, body: { error: 'Only administrators can do this.' } };
    const line = fake.lines.find((l) => l.traderId === b.traderId);
    const said = { id: fake.posts.length, body: b.body, author: me.name, authorEmail: me.email, createdAt: now };
    if (b.action === 'ask') {
      const t = TRANSACTIONS[b.traderId].find((x) => x.key === b.key);
      fake.questions[b.traderId].push({ ...said, key: t?.key ?? null, invoiceNumber: t?.invoiceNumber ?? null, resolvedAt: null, resolvedBy: null, answers: [] });
    }
    const question = Object.values(fake.questions).flat().find((q) => q.id === Number(b.id));
    if (b.action === 'answer') question!.answers.push(said);
    if (b.action === 'resolve') Object.assign(question!, { resolvedAt: now, resolvedBy: me.name });
    if (b.action === 'approve') {
      if (b.closedAt !== CLOSED) return { status: 400, body: { error: 'Reload the page.' } };
      Object.assign(line!, { approvedAt: now, approvedBy: me.name });
      if (fake.lines.every((l) => l.approvedAt)) fake.status = 'approved';
    }
    if (b.action === 'return') Object.assign(fake, { status: 'returned', note: b.body });
    for (const l of fake.lines) {
      const open = fake.questions[l.traderId].filter((q) => !q.resolvedAt);
      l.questions = open.length;
      l.waiting = open.filter((q) => (q.answers.at(-1)?.authorEmail ?? q.authorEmail) === q.authorEmail).length;
    }
    return { body: { ok: true } };
  }
  const head = { quarter: '2027-01-01', to: '2027-03-31', status: fake.status, closedAt: CLOSED, closedBy: 'Kim Assistant', decidedAt: fake.status === 'review' ? null : now, decidedBy: null, note: fake.note, error: null, syncedAt: CLOSED, first: '2027-01-01' };
  const id = url.searchParams.get('trader');
  if (!id) return { body: { ...head, lines: fake.lines } satisfies CommissionQuarter };
  const line = fake.lines.find((l) => l.traderId === id);
  return line ? { body: { quarter: head, line, transactions: TRANSACTIONS[id], questions: fake.questions[id], events: fake.events } satisfies CommissionTrader } : { status: 404, body: { error: 'This person has no commission in this quarter.' } };
}

export const myCommissionOf = (fake: CommissionsFake): MyCommission => ({ status: fake.status, approvedAt: null, amounts: fake.lines[0].amounts });
