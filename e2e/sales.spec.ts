/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import type { SalesBoard, SalesTrader, TraderRow } from '../shared/salesApi';
import { BOARD, TRADER, startBackend, type Backend } from './backend';

// Sales performance (/sales): the board's view of the sales team. The repo is public, so every name and number here
// is made up. The API answers are fixed below (the numbers come from the central database in reality).

let backend: Backend;

const trader = (id: number, name: string, extra: Partial<TraderRow> = {}): SalesBoard['traders'][number] => ({
  employee_id: id,
  full_name: name,
  ict_level: null,
  in_ranking: true,
  territory: 'XX',
  contracts_90d: 10,
  eur_90d: 100_000,
  contracts_30d: 3,
  eur_30d: 30_000,
  eur_prev_30d: 40_000,
  median_eur_90d: 9_000,
  customers_90d: 5,
  contracts_own_market_90d: 9,
  own_market_pct_90d: 90,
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
  ...extra,
});

const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}-01`);

const BOARD_DATA: SalesBoard = {
  generatedAt: '2026-12-03T12:00:00Z',
  team: { contracts_90d: 30, eur_90d: 400_000, contracts_30d: 9, eur_30d: 120_000, median_eur_90d: 9_000, own_market_pct_90d: 95, top3_customers_pct_90d: 50, traders_in_ranking: 2 },
  teamMonthly: months.map((month, i) => ({ month, eur: 10_000 * (i + 1), contracts: i + 1 })),
  traders: [trader(1, 'Alice Alpha', { eur_90d: 300_000 }), trader(2, 'Bob Beta', { eur_90d: 100_000, eur_30d: 0, eur_prev_30d: 5_000, days_since_last_contract: 35, emails_sent_6w: 60, threads_replied_pct_6w: 25 })],
  alerts: [
    { code: 'drop_30d', label: 'x', employee_id: 2, full_name: 'Bob Beta', subject: null, value: -100, threshold: 30, detail: null },
    { code: 'no_contract', label: 'x', employee_id: 2, full_name: 'Bob Beta', subject: null, value: 35, threshold: 21, detail: null },
  ],
  concentration: [
    { customer_id: 11, customer_name: 'Example Foods Ltd', buyer_country: 'XX', contracts: 3, eur: 150_000, traders: 1, trader_names: 'Alice Alpha', rank: 1, share_pct: 37.5, cumulative_pct: 37.5 },
  ],
  apex: [{ employeeId: 1, fullName: 'Alice Alpha', proposals: 10, withReaction: 4, boughtAny: 2, boughtSameProduct: 1 }],
  ownership: { customers: 20, auto: 20, toReview: 2 },
  thresholds: { drop_30d: 30, client_share: 25, no_contract: 21, complaints: 1 },
  ictLevels: [
    { level: 'Junior ICT', sort: 1, calls_target: null, meetings_target: null, salary_cost_eur_q: null, org_cost_eur_q: null, zero_level_eur_q: null, activity_bonus_eur: null, activity_period: 'month', result_period: 'quarter' },
  ],
};

const TRADER_DATA: SalesTrader = {
  generatedAt: '2026-12-03T12:00:00Z',
  summary: BOARD_DATA.traders[1],
  teamMedianEur90d: 200_000,
  monthly: months.map((month, i) => ({ month, eur: 1000 * i, contracts: i, ownEur: 1000 * i, targetEur: null, teamAvgEur: 5000 })),
  emailWeekly: [
    { week_start: '2026-11-16', sent: 20, ext_addresses: 5, threads_out: 10, threads_replied: 4, replied_pct: 40, customer_msgs: 5, answered: 4, answered_pct: 80, median_reply_h: 2, within24h_pct: 60 },
    { week_start: '2026-11-23', sent: 25, ext_addresses: 6, threads_out: 12, threads_replied: 6, replied_pct: 50, customer_msgs: 6, answered: 6, answered_pct: 100, median_reply_h: 1, within24h_pct: 80 },
  ],
  customers: [{ customerId: 21, name: 'Sample Nutrition', country: 'XX', contracts: 2, eur: 60_000, sharePct: 60, lastAt: '2026-10-29T10:00:00Z', owned: true }],
  contracts: [{ contractId: '1-S-BB-2026', closedOn: '2026-10-29', customer: 'Sample Nutrition', country: 'XX', kg: 1000, eur: 30_000, products: 'Whey 80', newIntranet: true }],
  alerts: BOARD_DATA.alerts,
  apex: [],
  ownedCustomers: 6,
};

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  await page.route(/\/api\/admin\/users\?resource=sales/, (route) => {
    const url = new URL(route.request().url());
    const body = url.searchParams.has('trader') ? TRADER_DATA : BOARD_DATA;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
});

test('the board sees alerts, the ranking and opens a trader report', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/sales');
  await expect(page.getByRole('heading', { name: 'Sales performance' })).toBeVisible();
  await expect(page.getByText('No sales contract for 35 days (alert after 21).')).toBeVisible();
  await expect(page.getByText('-100% in the last 30 days against the 30 days before (alert from −30%).')).toBeVisible();

  const ranking = page.getByRole('table').first();
  await expect(ranking.getByRole('row').nth(1)).toContainText('Alice Alpha');
  // Clicking the sorted column again turns the order round: Bob first.
  await ranking.getByRole('button', { name: 'Sales 90 d' }).click();
  await expect(ranking.getByRole('row').nth(1)).toContainText('Bob Beta');

  await expect(page.getByText('Example Foods Ltd')).toBeVisible();
  await ranking.getByRole('link', { name: 'Bob Beta' }).click();
  await expect(page).toHaveURL(/\/sales\/2$/);
  await expect(page.getByRole('heading', { name: 'Bob Beta' })).toBeVisible();
  await expect(page.getByText('1-S-BB-2026')).toBeVisible();
  await expect(page.getByText('Sample Nutrition').first()).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Sales performance' }).click();
  await expect(page).toHaveURL(/\/sales$/);
});

test('a trader cannot open Sales performance', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/sales');
  await expect(page.getByRole('heading', { name: 'Sales performance' })).toHaveCount(0);
});
