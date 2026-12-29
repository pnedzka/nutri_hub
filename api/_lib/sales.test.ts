import { describe, expect, it } from 'vitest';
import type { IctLevel } from '../../shared/salesApi.js';
import { withoutPay } from './sales.js';

describe('Sales performance for a reader (permission "sales", 29.12.2026)', () => {
  it('keeps the KPIs, the break-even and the target of a position and drops what it is paid', () => {
    const level = {
      level: 'ICT', sort: 2, calls_target: 30, meetings_target: 3, salary_cost_eur_q: 1, org_cost_eur_q: 2, zero_level_eur_q: 3, activity_bonus_eur: 4,
      calls_per_day: 30, meetings_in_person: 3, meetings_video: 6, active_customers_q: 10, transactions_q: 20, base_salary_pln: 5, activity_bonus_pln: 6,
      break_even_eur_q: 100, target_eur_q: 200, commission_pct: 7, commission_pct_reduced: 8, activity_period: 'month', result_period: 'quarter',
    } as IctLevel;
    const seen = withoutPay(level);
    expect(seen).toMatchObject({ level: 'ICT', calls_per_day: 30, active_customers_q: 10, break_even_eur_q: 100, target_eur_q: 200 });
    for (const field of ['salary_cost_eur_q', 'org_cost_eur_q', 'zero_level_eur_q', 'activity_bonus_eur', 'base_salary_pln', 'activity_bonus_pln', 'commission_pct', 'commission_pct_reduced'] as const) {
      expect(seen[field]).toBeNull();
    }
  });
});
