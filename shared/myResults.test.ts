import { describe, expect, it } from 'vitest';
import { costsPendingText, missingCostsText, quarterOf, quarterParam, shiftQuarter } from './myResults';

describe('My results', () => {
  it('knows quarters', () => {
    expect(quarterOf('2026-10-01', '2026-12-05')).toEqual({ from: '2026-10-01', to: '2026-12-31', day: 66, days: 92 });
    expect(quarterOf('2026-10-01', '2027-02-01').day).toBe(92);
    expect(shiftQuarter('2026-10-01', 1)).toBe('2027-01-01');
  });
  it('takes only a real, not a future quarter from the address', () => {
    expect(quarterParam('2026-10-01', '2027-02-03')).toBe('2026-10-01');
    for (const bad of [null, 'x', '2026-11-01', '2027-04-01']) expect(quarterParam(bad, '2027-02-03')).toBe('2027-01-01');
  });
  it('flags invoices without costs, and says nothing when all are in', () => {
    expect(missingCostsText(0, 'their')).toBeNull();
    expect(missingCostsText(1, 'their')).toContain('1 of their invoices has no costs added yet');
    expect(missingCostsText(3, 'the team’s')).toContain('3 of the team’s invoices have no costs');
  });
  it('tells a trader in one sentence, without numbers', () => {
    expect(costsPendingText({ missingCosts: 0, missingUnlinked: 0 })).toBeNull();
    expect(costsPendingText({ missingCosts: 3, missingUnlinked: 23 })).toBe('The Financial Department has not counted all the costs of your transactions yet.');
    expect(costsPendingText({ missingCosts: 0, missingUnlinked: 23 })).toContain('may not have counted');
  });
});
