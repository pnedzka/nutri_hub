// Made-up answers of the Sales performance API for the functional tests (e2e/sales.spec.ts). The repo is public:
// no real names or numbers here.

import type { LinkedinLatest, QuarterPace, SalesBoard, SalesTrader, TraderMargin } from '../shared/salesApi.ts';
import { teamResultsOf } from '../shared/teamResults.ts';

const margin = (eur: number, extra: Partial<TraderMargin> = {}): TraderMargin => ({
  eur,
  prevEur: eur / 2,
  purchaseEur: 2_000,
  purchaseCountedEur: 400,
  purchaseWeightPct: 20,
  transactions: 4,
  breakEvenEur: 20_000,
  targetEur: 36_000,
  ...extra,
});

// Q4 2026, day 66 of 92: Alice is ahead of her break-even, Bob far behind (alert break_even_pace).
const PACE: QuarterPace = {
  day: '2026-12-05',
  quarterFrom: '2026-10-01',
  quarterTo: '2026-12-31',
  dayOfQuarter: 66,
  daysInQuarter: 92,
  traders: [
    { employeeId: 1, fullName: 'Alice Alpha', eur: 25_000, breakEvenEur: 20_000, targetEur: 36_000 },
    { employeeId: 2, fullName: 'Bob Beta', eur: 4_000, breakEvenEur: 20_000, targetEur: 36_000 },
  ],
};
const trader = (id: number, name: string, extra: Partial<SalesBoard['traders'][number]> = {}): SalesBoard['traders'][number] => ({
  employee_id: id,
  full_name: name,
  ict_level: null,
  in_ranking: true,
  territory: 'XX',
  contracts: 10,
  eur: 100_000,
  prev_contracts: 12,
  prev_eur: 125_000,
  median_eur: 9_000,
  customers: 5,
  contracts_own_market: 9,
  own_market_pct: 90,
  last_contract_at: '2026-11-20T10:00:00Z',
  days_since_last_contract: 5,
  emails_sent_6w: 120,
  ext_addresses_6w: 30,
  threads_replied_pct_6w: 40,
  customer_answered_pct_6w: 70,
  median_reply_h_6w: 3,
  within24h_pct_6w: 60,
  email_history_gap: false,
  email_data_since: '2026-09-01T00:00:00Z',
  monthly: Array.from({ length: 12 }, (_, i) => i * 1000),
  customersOwned: 4,
  targetEur: null,
  ...extra,
});

const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}-01`);

export const PERIOD = { from: '2026-09-05', to: '2026-12-03', days: 90, prevFrom: '2026-06-07', prevTo: '2026-09-04' };

const LINKEDIN_2: LinkedinLatest = {
  employeeId: 2,
  checkedOn: '2026-12-07',
  connections: 640,
  connections500: true,
  followers: 210,
  reached500On: '2026-11-02',
  connections30d: 12,
  followers30d: 3,
  profileUrl: 'https://www.linkedin.com/in/example',
};

export const BOARD_DATA: SalesBoard = {
  generatedAt: '2026-12-03T12:00:00Z',
  period: PERIOD,
  team: { contracts: 30, eur: 400_000, prev_contracts: 25, prev_eur: 320_000, median_eur: 9_000, customers: 12, own_market_pct: 95, top3_customers_pct: 50, traders_in_ranking: 2 },
  teamMonthly: months.map((month, i) => ({ month, eur: 10_000 * (i + 1), contracts: i + 1, marginEur: 1_000 * (i + 1) })),
  traders: [
    {
      ...trader(1, 'Alice Alpha', { eur: 300_000, ict_level: 'ICT', margin: margin(30_000) }),
      linkedin: { ...LINKEDIN_2, employeeId: 1, connections: 312, connections500: false, reached500On: null, connections30d: null },
    },
    {
      ...trader(2, 'Bob Beta', { eur: 100_000, prev_eur: 200_000, days_since_last_contract: 35, emails_sent_6w: 60, threads_replied_pct_6w: 25, ict_level: 'Junior ICT', margin: margin(5_000) }),
      linkedin: LINKEDIN_2,
    },
  ],
  alerts: [
    { code: 'drop_30d', label: 'x', employee_id: 2, full_name: 'Bob Beta', subject: null, value: -100, threshold: 30, detail: null },
    { code: 'no_contract', label: 'x', employee_id: 2, full_name: 'Bob Beta', subject: null, value: 35, threshold: 21, detail: null },
    { code: 'break_even_pace', label: 'x', employee_id: 2, full_name: 'Bob Beta', subject: null, value: 27.9, threshold: 100, detail: null },
  ],
  concentration: [
    { customer_id: 11, customer_name: 'Example Foods Ltd', buyer_country: 'XX', contracts: 3, eur: 150_000, traders: 1, trader_names: 'Alice Alpha', rank: 1, share_pct: 37.5, cumulative_pct: 37.5 },
  ],
  apex: [{ employeeId: 1, fullName: 'Alice Alpha', proposals: 10, withReaction: 4, boughtAny: 2, boughtSameProduct: 1 }],
  ownership: { customers: 20, auto: 20, toReview: 2 },
  thresholds: { drop_30d: 30, client_share: 25, no_contract: 21, complaints: 1 },
  target: { fromMonth: '2026-09-01', toMonth: '2026-12-01', targetEur: null, eurWithTarget: 0, tradersWithTarget: 0 },
  ictLevels: [
    { level: 'Junior ICT', sort: 1, calls_target: null, meetings_target: null, salary_cost_eur_q: null, org_cost_eur_q: null, zero_level_eur_q: null, activity_bonus_eur: null, calls_per_day: 11, meetings_in_person: 1, meetings_video: 7, active_customers_q: 4, transactions_q: 9, base_salary_pln: null, activity_bonus_pln: null, break_even_eur_q: 20000, target_eur_q: null, commission_pct: null, commission_pct_reduced: null, activity_period: 'month', result_period: 'quarter' },
  ],
  margin: { eur: 35_000, prevEur: 17_500, purchaseEur: 4_000, purchaseCountedEur: 800, purchaseWeightPct: 20, eurWithPosition: 35_000, breakEvenEur: 40_000, targetEur: 72_000, tradersWithPosition: 2, syncedAt: '2026-12-05T18:17:00Z' },
  pace: PACE,
  // Purchases in full + 20% of the margin of sales someone else bought for.
  purchaseManagers: [{ employeeId: 3, fullName: 'Pat Purchase', position: 'Purchase Manager', margin: margin(17_400, { purchaseEur: 17_000, purchaseCountedEur: 17_000, purchaseWeightPct: 100, weightedSalesEur: 2_000, salesCountedEur: 400, salesWeightPct: 20 }) }],
  inquiries: {
    dataSince: '2026-10-20',
    team: { inquiries: 50, fromForms: 10, replied: 35, offers: 25, contracts: 4, medianReplyH: 16.5, medianOfferH: 23, open: 20, waitingOnUs: 9, closed: 26 },
    unassigned: 3,
    traders: [
      { employeeId: 2, fullName: 'Bob Beta', inquiries: 20, fromForms: 4, replied: 11, offers: 8, contracts: 1, medianReplyH: 30, medianOfferH: 41, open: 9, waitingOnUs: 6, closed: 10, reasons: { we_did_not_reply: 9, customer_silent: 4, in_progress: 5, price: 1 } },
      { employeeId: 1, fullName: 'Alice Alpha', inquiries: 18, fromForms: 2, replied: 17, offers: 14, contracts: 3, medianReplyH: 4, medianOfferH: 9, open: 7, waitingOnUs: 1, closed: 8, reasons: { customer_silent: 6, price: 2 } },
    ],
  },
};

export const TRADER_DATA: SalesTrader = {
  generatedAt: '2026-12-03T12:00:00Z',
  period: PERIOD,
  summary: BOARD_DATA.traders[1],
  teamMedianEur: 200_000,
  monthly: months.map((month, i) => ({ month, eur: 1000 * i, contracts: i, ownEur: 1000 * i, marginEur: 500 * i, breakEvenEur: 6666.67, targetEur: null, teamAvgEur: 5000 })),
  emailWeekly: [
    { week_start: '2026-11-16', sent: 20, ext_addresses: 5, threads_out: 10, threads_replied: 4, replied_pct: 40, customer_msgs: 5, answered: 4, answered_pct: 80, median_reply_h: 2, within24h_pct: 60 },
    { week_start: '2026-11-23', sent: 25, ext_addresses: 6, threads_out: 12, threads_replied: 6, replied_pct: 50, customer_msgs: 6, answered: 6, answered_pct: 100, median_reply_h: 1, within24h_pct: 80 },
  ],
  customers: [{ customerId: 21, name: 'Sample Nutrition', country: 'XX', contracts: 2, eur: 60_000, sharePct: 60, lastAt: '2026-10-29T10:00:00Z', owned: true }],
  contracts: [{ contractId: '1-S-BB-2026', closedOn: '2026-10-29', customer: 'Sample Nutrition', country: 'XX', kg: 1000, eur: 30_000, products: 'Whey 80', newIntranet: true }],
  contractsTotal: 1,
  alerts: BOARD_DATA.alerts,
  apex: [],
  ownedCustomers: 6,
  margin: { ...margin(5_000), syncedAt: '2026-12-05T18:17:00Z' },
  pace: { ...PACE, traders: [PACE.traders[1]] },
  linkedin: {
    latest: LINKEDIN_2,
    history: [
      { checkedOn: '2026-11-30', connections: 636, connections500: true, followers: 209 },
      { checkedOn: '2026-12-07', connections: 640, connections500: true, followers: 210 },
    ],
  },
  inquiries: {
    dataSince: '2026-10-20',
    own: BOARD_DATA.inquiries!.traders[0],
    team: BOARD_DATA.inquiries!.team,
    waiting: [{ customer: 'Sample Nutrition', product: 'whey, isolate', openedAt: '2026-11-20T09:00:00Z', stage: 'reply_no_offer', daysSinceLast: 12.4 }],
    lost: [
      { customer: 'Example Foods Ltd', product: 'creatine', openedAt: '2026-10-28T09:00:00Z', stage: 'offer_no_contract', reason: 'price', confidence: 'high' },
      { customer: 'private address', product: null, openedAt: '2026-10-25T09:00:00Z', stage: 'no_reply', reason: 'we_did_not_reply', confidence: 'medium' },
    ],
  },
};


/** The widget "Team results" (home page), built by the server's own rules; Cara's margin is not connected yet. */
export const TEAM_RESULTS = teamResultsOf(
  {
    alerts: BOARD_DATA.alerts,
    margin: BOARD_DATA.margin,
    pace: { ...PACE, traders: [...PACE.traders, { employeeId: 3, fullName: 'Cara Gamma', eur: 0, breakEvenEur: 20_000, targetEur: 36_000 }] },
  },
  { invoices: 5, unlinked: 2, traders: [{ employeeId: 2, invoices: 3 }] },
  BOARD_DATA.inquiries!,
  new Set([3]),
);
