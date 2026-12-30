import { describe, expect, it } from 'vitest';
import { missingCostsText, quarterOf, quarterParam, shiftQuarter } from './myResults';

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
    expect(missingCostsText(0)).toBeNull();
    expect(missingCostsText(1)).toContain('1 of your invoices has no costs added yet');
    expect(missingCostsText(3, 'the team’s')).toContain('3 of the team’s invoices have no costs');
  });
});
