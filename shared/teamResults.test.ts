import { describe, expect, it } from 'vitest';
import type { QuarterPace, SalesAlert } from './salesApi';
import { paceState, teamResultsOf } from './teamResults';

const pace = (traders: [id: number, eur: number, goals?: boolean][], day = 46): QuarterPace => ({
  day: '2026-11-15', quarterFrom: '2026-10-01', quarterTo: '2026-12-31', dayOfQuarter: day, daysInQuarter: 92,
  traders: traders.map(([employeeId, eur, goals = true]) => ({ employeeId, fullName: `Trader ${employeeId}`, eur, breakEvenEur: goals ? 20_000 : null, targetEur: goals ? 36_000 : null })),
});
const alert = (code: string): SalesAlert => ({ code, label: 'x', employee_id: 1, full_name: 'Trader 1', subject: null, value: 1, threshold: 1, detail: 'from an e-mail' });
const of = (p: QuarterPace, notConnected: number[] = []) => teamResultsOf({ alerts: [], margin: null, pace: p }, null, null, new Set(notConnected));

describe('paceState', () => {
  const at = (eur: number | null, day = 46) => paceState({ eur, breakEvenEur: 20_000, targetEur: 36_000 }, day, 92);
  it('compares the forecast of the quarter with the goals', () => {
    expect([at(18_000), at(17_999), at(10_000), at(9_999)]).toEqual(['on_target', 'below_target', 'below_target', 'below_break_even']);
  });
  it('says nothing about the pace too early, without a position or without margin data', () => {
    expect(at(0, 13)).toBe('early');
    expect(at(0, 14)).toBe('below_break_even');
    expect(at(null)).toBe('no_margin');
    expect(paceState({ eur: 5, breakEvenEur: null, targetEur: null }, 46, 92)).toBe('no_position');
  });
});

describe('teamResultsOf', () => {
  it('counts the goals only over traders with a position and margin data', () => {
    const r = of(pace([[1, 0], [2, 30_000], [3, 7_000, false], [4, 9_000]]), [1]);
    expect(r).toMatchObject({ eur: 46_000, eurWithGoals: 39_000, breakEvenEur: 40_000, targetEur: 72_000, forecastEur: 78_000 });
    expect(r.traders.map((t) => [t.employeeId, t.eur])).toEqual([[2, 30_000], [4, 9_000], [1, null], [3, 7_000]]);
  });
  it('counts purchases in the row of the trader, not in the team', () => {
    const p = pace([[1, 40_000], [2, 9_000]]);
    p.traders[0].salesEur = 30_000;
    const r = of(p);
    expect(r).toMatchObject({ eur: 39_000, eurWithGoals: 39_000 });
    expect(r.traders[0]).toMatchObject({ eur: 40_000, pace: 'on_target' });
  });
  it('has no forecast before day 14 and on the last day', () => {
    expect(of(pace([[1, 5]], 13)).forecastEur).toBeNull();
    expect(of(pace([[1, 5]], 92)).forecastEur).toBeNull();
  });
  it('leaves out the alert the rows already say and the text of e-mails', () => {
    const r = teamResultsOf({ alerts: ['break_even_pace', 'client_share', 'complaints'].map(alert), margin: null, pace: pace([[1, 5]]) }, null, null, new Set());
    expect(r.alerts.map((a) => [a.code, a.detail])).toEqual([['complaints', null], ['client_share', null]]);
  });
  it('tells unknown from zero', () => {
    const r = of(pace([[1, 5]]));
    expect([r.missingCosts, r.inquiries, r.traders[0].waitingOnUs]).toEqual([null, null, null]);
  });
});
