// "Team results" (Paweł 30.12.2026): the widget of the home page for the board and the C-level, i.e. the people with
// Sales performance. The quarter of Trade against the break-even and the target, one row per trader, and what needs a
// reaction. A short version of /sales with the same numbers and rules. Served by
// api/people.ts?resource=dashboard&widget=team (api/_lib/teamResults.ts).

import {
  FORECAST_FROM_DAY,
  quarterForecast,
  sortAlerts,
  targetPct,
  type InquiryStats,
  type MissingCosts,
  type QuarterPace,
  type SalesAlert,
  type SalesBoard,
  type SalesInquiries,
} from './salesApi.js';

/** Inquiries are counted over the last days, not the quarter: on its first day nothing would wait for a reply. */
export const INQUIRY_DAYS = 90;

/**
 * Where a trader ends the quarter at the pace so far: at the target, between the break-even and the target, or below
 * the break-even. `early`: before the forecast starts; `no_position`: no goals; `no_margin`: not in the margin data yet.
 */
export type PaceState = 'on_target' | 'below_target' | 'below_break_even' | 'early' | 'no_position' | 'no_margin';

export interface TeamTrader {
  employeeId: number;
  fullName: string;
  /** The result of the quarter so far; null when the trader's margin is not connected yet (never zero then). */
  eur: number | null;
  /** Of it the sales side: the team counts every transaction once. */
  salesEur: number | null;
  breakEvenEur: number | null;
  targetEur: number | null;
  pace: PaceState;
  /** Sales invoices of the quarter without costs yet: the margin will grow. */
  missingCosts: number;
  /** Open inquiries where the client wrote last; null when they could not be read. */
  waitingOnUs: number | null;
}

export interface TeamResults {
  quarter: { from: string; to: string; day: number; days: number };
  /** Margin of all traders; the goals and `eurWithGoals` only of those with a position and margin data. */
  eur: number;
  eurWithGoals: number;
  breakEvenEur: number | null;
  targetEur: number | null;
  forecastEur: number | null;
  syncedAt: string | null;
  /** The best share of the target first, then those without one. */
  traders: TeamTrader[];
  /** null: could not be read. */
  missingCosts: { invoices: number; unlinked: number } | null;
  /** Without the break-even pace, which the rows of the traders say, and without the text of e-mails. */
  alerts: SalesAlert[];
  /** null: could not be read. */
  inquiries: (Pick<InquiryStats, 'open' | 'waitingOnUs'> & { unassigned: number }) | null;
}

const numberOf = (v: number | null | undefined) => (v == null ? null : Number(v));

export function paceState(t: Pick<TeamTrader, 'eur' | 'breakEvenEur' | 'targetEur'>, day: number, days: number): PaceState {
  if (t.eur == null) return 'no_margin';
  if (t.breakEvenEur == null || t.targetEur == null) return 'no_position';
  if (day < FORECAST_FROM_DAY) return 'early';
  const forecast = quarterForecast(t.eur, day, days) ?? 0;
  return forecast >= t.targetEur ? 'on_target' : forecast >= t.breakEvenEur ? 'below_target' : 'below_break_even';
}

/** `notConnected`: traders whose margin is not in the source yet (their zero is not a result). */
export function teamResultsOf(
  board: Pick<SalesBoard, 'alerts' | 'margin'> & { pace: QuarterPace },
  missing: MissingCosts | null,
  inquiries: Pick<SalesInquiries, 'team' | 'unassigned' | 'traders'> | null,
  notConnected: ReadonlySet<number>,
): TeamResults {
  const { pace } = board;
  const traders = pace.traders.map((p): TeamTrader => {
    const id = Number(p.employeeId);
    const own = {
      employeeId: id,
      fullName: p.fullName,
      eur: notConnected.has(id) ? null : Number(p.eur),
      salesEur: notConnected.has(id) ? null : Number(p.salesEur ?? p.eur),
      breakEvenEur: numberOf(p.breakEvenEur),
      targetEur: numberOf(p.targetEur),
    };
    return {
      ...own,
      pace: paceState(own, pace.dayOfQuarter, pace.daysInQuarter),
      missingCosts: missing?.traders.find((t) => Number(t.employeeId) === id)?.invoices ?? 0,
      waitingOnUs: inquiries ? (inquiries.traders.find((t) => Number(t.employeeId) === id)?.waitingOnUs ?? 0) : null,
    };
  });
  const share = (t: TeamTrader) => (t.eur == null ? -Infinity : (targetPct(t.eur, t.targetEur) ?? -Infinity));
  traders.sort((a, b) => (share(a) === share(b) ? a.fullName.localeCompare(b.fullName, 'pl') : share(b) - share(a)));
  const withGoals = traders.filter((t) => t.eur != null && t.breakEvenEur != null && t.targetEur != null);
  const sum = (rows: TeamTrader[], key: 'salesEur' | 'breakEvenEur' | 'targetEur') => rows.reduce((total, t) => total + (t[key] ?? 0), 0);
  const eurWithGoals = sum(withGoals, 'salesEur');
  const running = pace.dayOfQuarter < pace.daysInQuarter;
  return {
    quarter: { from: pace.quarterFrom, to: pace.quarterTo, day: pace.dayOfQuarter, days: pace.daysInQuarter },
    eur: sum(traders, 'salesEur'),
    eurWithGoals,
    breakEvenEur: withGoals.length ? sum(withGoals, 'breakEvenEur') : null,
    targetEur: withGoals.length ? sum(withGoals, 'targetEur') : null,
    forecastEur: running && withGoals.length && pace.dayOfQuarter >= FORECAST_FROM_DAY ? quarterForecast(eurWithGoals, pace.dayOfQuarter, pace.daysInQuarter) : null,
    syncedAt: board.margin?.syncedAt ?? null,
    traders,
    missingCosts: missing ? { invoices: missing.invoices, unlinked: missing.unlinked } : null,
    alerts: sortAlerts(board.alerts.filter((a) => a.code !== 'break_even_pace')).map((a) => ({ ...a, detail: null })),
    inquiries: inquiries ? { open: inquiries.team?.open ?? 0, waitingOnUs: inquiries.team?.waitingOnUs ?? 0, unassigned: inquiries.unassigned } : null,
  };
}
