import { describe, expect, it } from 'vitest';
import { checksOf, commissionQuarter, costLabel, costSplit, totals, type CommissionAmounts, type CommissionCost, type CommissionLine } from './commissions';

const amounts = (result: number): CommissionAmounts => ({ position: 'ICT', mainRole: 'sales', salesMargin: result, salesCounted: result, purchaseMargin: 0, purchaseCounted: 0, result, breakEven: 2_000_000, target: 3_600_000, ratePct: 10, eur: 100, pln: 430, weightPct: 20, eurPln: 4.3 });
const line = (extra: Partial<CommissionLine>): CommissionLine => ({ traderId: 't', employeeId: 1, name: 'Tom', transactions: 3, counted: 5_000, live: 5_000, approvedAt: null, approvedBy: null, questions: 0, waiting: 0, amounts: amounts(5_000), ...extra });
const cost = (kind: 'direct' | 'indirect', amount: number): CommissionCost => ({ kind, type: kind, label: null, supplier_name: null, invoice_number: null, issue_date: null, amount_eur_cents: amount });

describe('commissions', () => {
  it('opens a quarter within the limits', () => {
    expect(commissionQuarter(null, '2026-12-30', '2027-01-01')).toBe('2027-01-01');
    expect(commissionQuarter('2026-10-01', '2027-05-02', '2027-01-01')).toBe('2027-04-01');
    expect(commissionQuarter('2027-01-01', '2027-05-02', '2027-01-01')).toBe('2027-01-01');
    expect(commissionQuarter('2027-07-01', '2027-05-02', '2027-01-01')).toBe('2027-04-01');
    expect(commissionQuarter('2026-10-01', '2026-12-30', '2026-07-01')).toBe('2026-10-01');
  });

  it('splits costs and keeps apart what NutriFlow has not listed yet', () => {
    expect(costSplit([{ cost: 100, costs: [cost('direct', 90), cost('indirect', 20), cost('indirect', -10)] }, { cost: 50, costs: [] }])).toEqual({ direct: 90, indirect: 10, unlisted: 50 });
    expect(costLabel({ type: 'customs', label: 'Cło' })).toBe('Customs duty and fees');
    expect(costLabel({ type: 'x', label: 'Badania' })).toBe('Badania');
  });

  it('flags a sum that does not give the closed result, later changes and missing costs', () => {
    expect(checksOf(line({ counted: 5_004 }))).toEqual([]);
    expect(checksOf(line({ counted: 5_100, live: 5_100 }))).toEqual(['sum']);
    expect(checksOf(line({ live: 9_000 }))).toEqual(['changed']);
    expect(checksOf(line({ counted: null, live: null, missingCosts: 2 }))).toEqual(['missing-costs']);
  });

  it('adds up the quarter', () => {
    expect(totals([line({ approvedAt: '2027-04-03' }), line({})])).toEqual({ eur: 200, pln: 860, approved: 1 });
  });
});
