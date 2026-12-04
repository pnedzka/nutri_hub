import { describe, expect, it } from 'vitest';
import { meetingsLabel, meetingsMet, quarterPay, type PayStandard } from './salesPay';

// Made-up standards: the repo is public, so no real pay or thresholds here.
const LEVEL: PayStandard = {
  base_salary_pln: 1000,
  activity_bonus_pln: 100,
  break_even_eur_q: 20000,
  target_eur_q: 40000,
  commission_pct: 10,
  commission_pct_reduced: 8,
};

describe('quarterPay', () => {
  it('pays the full rate on the result above the break-even once the target is reached', () => {
    const pay = quarterPay(LEVEL, 40000, 4.3)!;
    expect(pay.ratePct).toBe(10);
    expect(pay.commissionEur).toBe(2000);
    expect(pay.commissionPln).toBe(8600);
    expect(pay.fixedPln).toBe(3300);
    expect(pay.totalPln).toBe(11900);
    expect(pay.monthlyPln).toBeCloseTo(3966.67, 2);
    expect(pay.targetPct).toBe(100);
  });

  it('uses the reduced rate below the target, also under 80%', () => {
    expect(quarterPay(LEVEL, 32000, 4.3)!.commissionEur).toBe(960); // 80%: (32,000 − 20,000) × 8%
    expect(quarterPay(LEVEL, 24000, 4.3)!.commissionEur).toBe(320); // 60%
    expect(quarterPay(LEVEL, 39999, 4.3)!.ratePct).toBe(8);
  });

  it('keeps the full rate above 120%', () => {
    const pay = quarterPay(LEVEL, 60000, 4.3)!;
    expect(pay.ratePct).toBe(10);
    expect(pay.commissionEur).toBe(4000);
    expect(pay.targetPct).toBe(150);
  });

  it('pays no commission below the break-even, only the fixed part', () => {
    const pay = quarterPay(LEVEL, 15000, 4.3)!;
    expect(pay.commissionEur).toBe(0);
    expect(pay.totalPln).toBe(3300);
  });

  it('pays the activity bonus only for the months that met it', () => {
    expect(quarterPay(LEVEL, 40000, 4.3, 1)!.fixedPln).toBe(3100);
    expect(quarterPay(LEVEL, 40000, 4.3, 0)!.fixedPln).toBe(3000);
  });

  it('needs every value', () => {
    expect(quarterPay({ ...LEVEL, target_eur_q: null }, 40000, 4.3)).toBeNull();
    expect(quarterPay({ ...LEVEL, commission_pct_reduced: null }, 40000, 4.3)).toBeNull();
    expect(quarterPay(LEVEL, 40000, null)).toBeNull();
    expect(quarterPay({ ...LEVEL, activity_bonus_pln: null }, 40000, 4.3)!.fixedPln).toBe(3000);
  });
});

describe('meetings', () => {
  it('counts enough meetings in person or enough video calls', () => {
    const level = { meetings_in_person: 1, meetings_video: 7 };
    expect(meetingsLabel(1, 7)).toBe('1 in person or 7 video');
    expect(meetingsMet(level, 1, 0)).toBe(true);
    expect(meetingsMet(level, 0, 7)).toBe(true);
    expect(meetingsMet(level, 0, 6)).toBe(false);
    expect(meetingsMet({ meetings_in_person: null, meetings_video: null }, 3, 3)).toBeNull();
    expect(meetingsLabel(null, null)).toBeNull();
  });
});
