/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { BOARD, TRADER, startBackend, type Backend } from './backend';

// The widget "Team results" (Paweł 30.12.2026) for the board and the C-level: people with Sales performance.

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

test('a person with Sales performance sees the quarter, every trader and what needs a reaction', async ({ page }) => {
  await backend.as({ ...TRADER, name: 'Dana Director', apps: ['sales'], department: 'Board' });
  await page.goto('/');
  const widget = page.getByRole('region', { name: 'Team results' });
  // 29 000 of 72 000 EUR: Cara has no margin data, so neither her zero nor her goals count.
  await expect(widget.getByText('29 000 EUR', { exact: true })).toBeVisible();
  await expect(widget.getByText('40% of target · 73% of break-even')).toBeVisible();
  await expect(widget.getByText('0 of 2 traders are on pace for their target.')).toBeVisible();
  const rows = widget.getByRole('listitem').filter({ has: page.getByRole('link') });
  await expect(rows.nth(0)).toContainText('Alice AlphaBelow target pace69%');
  await expect(rows.nth(1)).toContainText('Bob BetaBelow break-even pace11%');
  await expect(rows.nth(1)).toContainText('3 invoices without costs');
  await expect(rows.nth(1)).toContainText('6 inquiries wait for a reply');
  await expect(rows.nth(2)).toContainText('Margin not connected');
  await expect(rows.nth(2)).not.toContainText('%');
  await expect(widget.getByRole('link', { name: '9 inquiries wait for our reply' })).toBeVisible();
  await expect(widget.getByText('No contract · Bob Beta')).toBeVisible();
  await expect(widget.getByRole('link', { name: 'Sales performance' })).toHaveAttribute('href', '/sales?period=quarter');
  await rows.nth(1).getByRole('link').click();
  await expect(page).toHaveURL(/\/sales\/2\?period=quarter$/);
});

test('others do not have the widget', async ({ page }) => {
  await backend.as({ ...TRADER, department: 'Trade' });
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Sales leaderboard' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Team results' })).toHaveCount(0);
});

test('the widget fits a phone @phone', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Team results' }).getByText('Bob Beta', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
