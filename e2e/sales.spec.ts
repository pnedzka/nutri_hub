/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { BOARD, TRADER, startBackend, type Backend } from './backend';
import { BOARD_DATA, TRADER_DATA } from './sales.fixture';

// Sales performance (/sales): the board's view of the sales team. The repo is public, so every name and number here
// is made up. The API answers are fixed in e2e/sales.fixture.ts (the numbers come from the central database in reality).

let backend: Backend;
let requests: URL[];

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  requests = [];
  await page.route(/\/api\/admin\/users\?resource=sales/, (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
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
  // Sorted by break-even % (owner's decision of 5.12.2026); clicking the sorted column again turns the order round.
  await expect(ranking.getByRole('row').nth(1)).toContainText('Alice Alpha');
  await ranking.getByRole('button', { name: 'Break-even', exact: true }).click();
  await expect(ranking.getByRole('row').nth(1)).toContainText('Bob Beta');
  await ranking.getByRole('button', { name: 'Sales', exact: true }).click();
  await expect(ranking.getByRole('row').nth(1)).toContainText('Alice Alpha');

  // LinkedIn connections: above 500 an estimate, with the change in 30 days; sorting puts the most connected first.
  await ranking.getByRole('button', { name: 'LinkedIn', exact: true }).click();
  await expect(ranking.getByRole('row').nth(1)).toContainText('Bob Beta');
  await expect(ranking.getByRole('row').nth(1)).toContainText('≈ 640');
  await expect(ranking.getByRole('row').nth(1)).toContainText('+12 in 30 d');
  await expect(ranking.getByRole('row').nth(2)).toContainText('312');

  await expect(page.getByText('Example Foods Ltd')).toBeVisible();
  await ranking.getByRole('link', { name: 'Bob Beta' }).click();
  await expect(page).toHaveURL(/\/sales\/2$/);
  await expect(page.getByRole('heading', { name: 'Bob Beta' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '1-S-BB-2026' })).toBeVisible();
  await expect(page.getByText('Sample Nutrition').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'LinkedIn' })).toBeVisible();
  await expect(page.getByText('500+ since 2 Nov 2026')).toBeVisible();
  await expect(page.getByRole('cell', { name: '≈ 636' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Sales performance' }).click();
  await expect(page).toHaveURL(/\/sales$/);
});

test('the board sees the break-even and the target from the margin, with the quarter forecast', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/sales');
  const card = page.getByRole('heading', { name: 'Break-even and target' }).locator('xpath=ancestor::*[contains(@class,"min-w-0")][1]');
  // The team: 35k of 40k break-even (only traders with a position), 72k target; purchases: 20% of them in the traders' results.
  await expect(card.getByText('88%')).toBeVisible();
  await expect(card.getByText('35k EUR of 40k EUR')).toBeVisible();
  await expect(card.getByText(/20% in the traders’ results = 800 EUR/)).toBeVisible();
  // One bar per trader, best first: Alice 150% of break-even, Bob 25%.
  const items = card.getByRole('listitem').filter({ hasText: 'of break-even' });
  await expect(items.nth(0)).toContainText('Alice Alpha');
  await expect(items.nth(0)).toContainText('150% of break-even');
  await expect(items.nth(1)).toContainText('25% of break-even · 14% of target');
  // Q4 2026, day 66 of 92: Bob's 4 000 EUR becomes ~5 576 EUR at the quarter's end, 28% of his break-even.
  await expect(items.nth(1)).toContainText('Q4 2026 at this pace: 28% of break-even, 16% of target');
  await expect(page.getByText("At this quarter's pace the result reaches 28% of the break-even (alert below 100%).")).toBeVisible();

  // The Purchase Manager is under the traders, with the reversed rule, and in neither the team's margin nor the ranking.
  await expect(card.getByRole('heading', { name: 'Purchasing' })).toBeVisible();
  await expect(items.nth(2)).toContainText('Pat Purchase');
  await expect(items.nth(2)).toContainText('87% of break-even · 48% of target');
  await expect(items.nth(2)).toContainText('Result: the margin of the purchases + 20% of the margin of the sales someone else bought for.');

  await card.getByRole('link', { name: 'Bob Beta' }).click();
  await expect(page.getByRole('heading', { name: 'Bob Beta' })).toBeVisible();
  const report = page.getByRole('heading', { name: 'Break-even and target' }).locator('xpath=ancestor::*[contains(@class,"min-w-0")][1]');
  await expect(report.getByText('Q4 2026 so far')).toBeVisible();
  await expect(report.getByText('day 66 of 92')).toBeVisible();
  await expect(report.getByText(/at this pace 5 576 EUR on 31 Dec 2026: 28% of break-even, 16% of target/)).toBeVisible();
  await expect(report.getByText(/20% in the result = 400 EUR/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Result by month' })).toBeVisible();
});

test('the board chooses the period: a shortcut or own dates, kept in the address and in the trader report', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/sales');
  const period = page.getByRole('region', { name: 'Period' });
  // 90 days by default, compared with the 90 days before (the dates come from the answer).
  await expect(period.getByRole('button', { name: '90 days' })).toHaveAttribute('aria-pressed', 'true');
  await expect(period.getByText(/^5 Sept? – 3 Dec 2026 · compared with 7 Jun – 4 Sept? 2026$/)).toBeVisible();
  expect(requests.at(-1)!.searchParams.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  await period.getByRole('button', { name: 'Last month' }).click();
  await expect(page).toHaveURL(/\/sales\?period=last-month$/);
  // The first day first: today's date could pass for the end of a month.
  await expect.poll(() => requests.at(-1)!.searchParams.get('from')?.slice(8)).toBe('01');
  await expect.poll(() => requests.at(-1)!.searchParams.get('to')?.slice(8)).toMatch(/^(28|29|30|31)$/);

  await period.getByRole('button', { name: 'Custom' }).click();
  await period.getByLabel('From').fill('2026-03-01');
  await period.getByLabel('To', { exact: true }).fill('2026-02-01');
  await period.getByRole('button', { name: 'Show' }).click();
  await expect(period.getByRole('alert')).toHaveText('The period must start before it ends.');
  await period.getByLabel('To', { exact: true }).fill('2026-05-31');
  await period.getByRole('button', { name: 'Show' }).click();
  await expect(page).toHaveURL(/\/sales\?from=2026-03-01&to=2026-05-31$/);
  await expect.poll(() => requests.at(-1)!.search).toContain('from=2026-03-01&to=2026-05-31');

  // The trader's report opens for the same period, and the way back keeps it.
  await page.getByRole('table').first().getByRole('link', { name: 'Bob Beta' }).click();
  await expect(page).toHaveURL(/\/sales\/2\?from=2026-03-01&to=2026-05-31$/);
  await expect.poll(() => requests.at(-1)!.search).toContain('trader=2&from=2026-03-01&to=2026-05-31');
  await page.getByRole('main').getByRole('link', { name: 'Sales performance' }).click();
  await expect(page).toHaveURL(/\/sales\?from=2026-03-01&to=2026-05-31$/);
});

test('a trader cannot open Sales performance', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/sales');
  await expect(page.getByRole('heading', { name: 'Sales performance' })).toHaveCount(0);
});

test('@phone the board fits a phone: the ranking is a list of cards and nothing is wider than the screen', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout only.');
  await backend.as(BOARD);
  await page.goto('/sales');
  await expect(page.getByText('Example Foods Ltd')).toBeVisible();
  // On a phone the browser widens the page to its content, so compare with the screen, not with window.innerWidth.
  const screen = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(screen);
  // The ranking table is hidden; each trader is a card with the numbers under labels.
  await expect(page.getByRole('button', { name: 'Sales', exact: true })).toHaveCount(0);
  const first = page.getByRole('listitem').filter({ hasText: '1. Alice Alpha' });
  await expect(first.getByText('Sales', { exact: true })).toBeVisible();
  await expect(first.getByText('300k EUR')).toBeVisible();
  await page.getByLabel('Sort by').selectOption('days_since_last_contract:asc');
  await expect(page.getByRole('link', { name: '1. Alice Alpha' })).toBeVisible();
  await page.getByLabel('Sort by').selectOption('change:desc');
  await page.getByRole('link', { name: '2. Bob Beta' }).click();
  await expect(page.getByRole('heading', { name: 'Bob Beta' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(screen);
});

// Customer inquiries come from the sales case history (the same cases the AI Assistant reads): per person on the
// board, with the reasons of no contract; in the trader report also what waits for our reply and what was lost.
test('the board and the trader report show customer inquiries from the case history', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/sales');
  await expect(page.getByRole('heading', { name: 'Customer inquiries' })).toBeVisible();
  const card = page;
  await expect(card.getByText('Inquiries (Trade)')).toBeVisible();
  await expect(card.getByText('first reply after 16.5 h (median)')).toBeVisible();
  const table = page.getByRole('table').filter({ hasText: 'No contract because' });
  // The person with the most inquiries first; replied share with the median time to the first reply.
  await expect(table.getByRole('row').nth(1)).toContainText('Bob Beta');
  await expect(table.getByRole('row').nth(1)).toContainText('55% · 30 h');
  await expect(table.getByRole('row').nth(1)).toContainText('We did not reply 9');
  // Still in progress is not a reason of no contract.
  await expect(table.getByRole('row').nth(1)).not.toContainText('Still in progress');
  await expect(card.getByText('3 more inquiries have no reply and no owner of the client in HubSpot.')).toBeVisible();

  await table.getByRole('link', { name: 'Bob Beta' }).click();
  await expect(page.getByRole('heading', { name: 'Bob Beta' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Waiting for our reply' })).toBeVisible();
  await expect(page.getByText('whey, isolate · Reply, no offer · from 20 Nov 2026')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Closed without a contract' })).toBeVisible();
  await expect(page.getByText('creatine · Offer, no contract · 28 Oct 2026')).toBeVisible();
  await expect(page.getByText('Product not named · No reply from us · 25 Oct 2026')).toBeVisible();
});

// "Sales performance" as a permission (29.12.2026, Paweł: a sales manager who is not an administrator): reads the
// team, the traders and the monthly reports; Settings and writing or approving reports stay with administrators.
test('a person with the Sales performance permission reads the module without Settings', async ({ page }) => {
  const reader = { ...TRADER, email: 'rita.reader@example.com', name: 'Rita Reader', apps: ['sales'] };
  await backend.as(reader);
  await page.goto('/sales');
  await expect(page.getByRole('heading', { name: 'Sales performance' })).toBeVisible();
  const tabs = page.getByRole('navigation', { name: 'Sales performance' });
  await expect(tabs.getByRole('link', { name: 'Reports' })).toBeVisible();
  await expect(tabs.getByRole('link', { name: 'Settings' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Edit in Settings' })).toHaveCount(0);
  await expect(page.getByRole('table').first().getByRole('row').nth(1)).toContainText('Alice Alpha');

  // The address of Settings leads back to the overview.
  await page.goto('/sales/settings');
  await expect(page).toHaveURL(/\/sales$/);

  // Without the permission the module does not open at all.
  await backend.as(TRADER);
  await page.goto('/sales');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'Sales performance' })).toHaveCount(0);
});

// Review on a phone and a tablet (29.12.2026): no table of the module is cut off at the side (a wide table becomes a
// list of cards, like the ranking), and the axis of a chart never repeats or rounds away a tick ("2.5k", not "3k").
test('@phone the tables of the board and of a trader report fit a phone, and the chart axis has exact ticks', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout only.');
  await backend.as(BOARD);
  const cutOff = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('main .overflow-x-auto')]
        .filter((e) => e.getClientRects().length > 0 && e.scrollWidth > e.clientWidth + 1)
        .map((e) => (e.closest('section, div.min-w-0')?.querySelector('h2')?.textContent ?? '?').trim()),
    );
  const axisTicks = (label: RegExp) =>
    page.getByRole('img', { name: label }).evaluate((svg) => [...svg.querySelectorAll('text[text-anchor="end"]')].map((t) => t.textContent ?? ''));

  await page.goto('/sales');
  await expect(page.getByText('Example Foods Ltd')).toBeVisible();
  expect(await cutOff()).toEqual([]);
  // Customer inquiries: a card per person with the numbers under labels and the reasons.
  const bob = page.getByRole('listitem').filter({ hasText: 'Bob Beta' }).filter({ hasText: 'Waiting for us' });
  await expect(bob.getByText('55% · 30 h')).toBeVisible();
  await expect(bob.getByText('We did not reply 9')).toBeVisible();
  // The note of the ranking does not promise columns the phone does not show.
  await expect(page.getByText('sort by any column')).toBeHidden();
  const ticks = await axisTicks(/^Team margin by month/);
  expect(new Set(ticks).size).toBe(ticks.length);

  await page.goto('/sales/2');
  await expect(page.getByRole('heading', { name: 'Bob Beta' })).toBeVisible();
  expect(await cutOff()).toEqual([]);
  // The contract is a card: number and value on the first line.
  const contract = page.getByRole('listitem').filter({ hasText: '1-S-BB-2026' });
  await expect(contract.getByText('30 000 EUR')).toBeVisible();
  // On the trader's own report the alerts do not repeat the name.
  await expect(page.getByText(/Below break-even pace · Bob Beta/)).toHaveCount(0);
  const traderTicks = await axisTicks(/result by month/);
  expect(traderTicks).toContain('2.5k');
  expect(new Set(traderTicks).size).toBe(traderTicks.length);
});

// Review of Sales performance on a tablet (29.12.2026): the links of the breadcrumbs were 20 px high.
test('@phone on a tablet every link of the breadcrumbs is at least 44 px high', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Touch screens only.');
  await page.setViewportSize({ width: 820, height: 1180 });
  await backend.as(BOARD);
  await page.goto('/sales/2');
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link');
  await expect(crumbs.first()).toBeVisible();
  for (const link of await crumbs.all()) if (await link.isVisible()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

// The round button of the AI Assistant lay on the numbers while reading a long page (29.12.2026): it moves away
// when the page scrolls down and comes back when it scrolls up or reaches the end, where the page leaves room for it.
test('@phone the AI Assistant button moves away while the page scrolls down and returns on the way up', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout only.');
  await backend.as(BOARD);
  await page.goto('/sales');
  await expect(page.getByText('Example Foods Ltd')).toBeVisible();
  const button = page.getByRole('button', { name: 'Ask AI Assistant' });
  await expect(button).toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, 900));
  await expect(button).not.toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, 700));
  await expect(button).toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, 1500));
  await expect(button).not.toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(button).toBeInViewport();
});
