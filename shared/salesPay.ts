// Pay of a sales position (owner's position standards for 2027, 3.12.2026). The values live only in the database.
//
// The quarterly result (the sum of margins on sales contracts; only sales count towards the target, owner's decision
// of 3.12.2026), the target and the break-even are in EUR; everything about pay is in PLN (owner's decision
// of 3.12.2026). The commission is a share of the result above the break-even: the full rate when the result reaches
// the target, the reduced rate otherwise, for any result (below 80% and above 120% too, the same formula). The
// commission in EUR is paid in PLN at the rate from Settings → General. A quarter = commission + three months of
// base salary and activity bonus.

export interface PayStandard {
  base_salary_pln: number | null;
  activity_bonus_pln: number | null;
  break_even_eur_q: number | null;
  target_eur_q: number | null;
  commission_pct: number | null;
  commission_pct_reduced: number | null;
}

export interface QuarterPay {
  /** % of the target reached. */
  targetPct: number;
  /** The commission rate used (full or reduced). */
  ratePct: number;
  commissionEur: number;
  commissionPln: number;
  /** Base salary + activity bonus for three months. */
  fixedPln: number;
  totalPln: number;
  monthlyPln: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The pay for a quarter with a given result (EUR), or null while a value it needs is not set. `activityMonths` = the
 * months of the quarter in which the trader met both activity thresholds (the bonus is paid per month; 3 by default).
 */
export function quarterPay(level: PayStandard, resultEur: number, eurPln: number | null | undefined, activityMonths = 3): QuarterPay | null {
  const { base_salary_pln: base, activity_bonus_pln: bonus, break_even_eur_q: breakEven, target_eur_q: target, commission_pct: full, commission_pct_reduced: reduced } = level;
  if (base == null || breakEven == null || target == null || !(target > 0) || full == null || reduced == null) return null;
  if (eurPln == null || !(eurPln > 0) || !Number.isFinite(resultEur)) return null;
  const months = Math.min(3, Math.max(0, Math.round(activityMonths)));
  const ratePct = resultEur >= target ? full : reduced;
  const commissionEur = round2((Math.max(0, resultEur - breakEven) * ratePct) / 100);
  const commissionPln = round2(commissionEur * eurPln);
  const fixedPln = round2(base * 3 + (bonus ?? 0) * months);
  const totalPln = round2(commissionPln + fixedPln);
  return {
    targetPct: Math.round((resultEur / target) * 1000) / 10,
    ratePct,
    commissionEur,
    commissionPln,
    fixedPln,
    totalPln,
    monthlyPln: round2(totalPln / 3),
  };
}

/** The example results shown in Settings: 80%, 100% and 120% of the target. */
export const EXAMPLE_TARGET_SHARES = [80, 100, 120] as const;

/** Meetings threshold: N meetings in person or M video calls a month. */
export function meetingsLabel(inPerson: number | null, video: number | null): string | null {
  if (inPerson == null && video == null) return null;
  if (inPerson != null && video != null) return `${inPerson} in person or ${video} video`;
  return inPerson != null ? `${inPerson} in person` : `${video} video`;
}

/** True when a month's meetings meet the threshold: enough in person, or enough video calls. */
export function meetingsMet(level: { meetings_in_person: number | null; meetings_video: number | null }, inPerson: number, video: number): boolean | null {
  const a = level.meetings_in_person;
  const b = level.meetings_video;
  if (a == null && b == null) return null;
  return (a != null && inPerson >= a) || (b != null && video >= b);
}

export function pln(value: number): string {
  return `${new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 }).format(Math.round(value))} PLN`;
}
