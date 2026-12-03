/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { BOARD, TRADER, startBackend, type Backend } from './backend';
import { BOARD_DATA, TRADER_DATA } from './sales.fixture';

// Sales performance (/sales): the board's view of the sales team. The repo is public, so every name and number here
// is made up. The API answers are fixed in e2e/sales.fixture.ts (the numbers come from the central database in reality).

let backend: Backend;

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

test('@phone the board fits a phone: the ranking is a list of cards and nothing is wider than the screen', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout only.');
  await backend.as(BOARD);
  await page.goto('/sales');
  await expect(page.getByText('Example Foods Ltd')).toBeVisible();
  // On a phone the browser widens the page to its content, so compare with the screen, not with window.innerWidth.
  const screen = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(screen);
  // The ranking table is hidden; each trader is a card with the numbers under labels.
  await expect(page.getByRole('button', { name: 'Sales 90 d' })).toHaveCount(0);
  const first = page.getByRole('listitem').filter({ hasText: '1. Alice Alpha' });
  await expect(first.getByText('Sales 90 d')).toBeVisible();
  await expect(first.getByText('300k EUR')).toBeVisible();
  await page.getByLabel('Sort by').selectOption('days_since_last_contract:asc');
  await expect(page.getByRole('link', { name: '1. Alice Alpha' })).toBeVisible();
  await page.getByLabel('Sort by').selectOption('eur_30d:desc');
  await page.getByRole('link', { name: '2. Bob Beta' }).click();
  await expect(page.getByRole('heading', { name: 'Bob Beta' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(screen);
});
