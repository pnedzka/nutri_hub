/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { BOARD, startBackend } from './backend';

// The Nutri Partners logo in the top bar leads to the home screen (the dashboard), at the top of the page, from
// every page; on the home screen itself it goes back to the top (Paweł, 3.12.2026).

test('@phone the logo in the top bar leads to the top of the home screen', async ({ page }) => {
  const backend = await startBackend(page);
  await backend.as(BOARD);
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 400 });
  const logo = page.getByRole('banner').getByRole('link', { name: 'Nutri Partners' });
  const scrolled = () => page.evaluate(() => window.scrollY);

  await page.goto('/team');
  await expect(page.getByRole('heading', { name: 'Team' })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  expect(await scrolled()).toBeGreaterThan(0);
  await logo.click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: /Welcome/ })).toBeVisible();
  await expect.poll(scrolled).toBe(0);

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  expect(await scrolled()).toBeGreaterThan(0);
  await logo.click();
  await expect.poll(scrolled).toBe(0);
});

test('a replace on the same page (Team view switch after a link) keeps the scroll position', async ({ page }) => {
  const backend = await startBackend(page);
  await backend.as(BOARD);
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 200 });
  await page.goto('/');
  // Open Team with a link (PUSH), scroll a little, then switch the view, which replaces the address on the same path.
  await page.getByRole('link', { name: 'Team' }).first().click();
  await expect(page.getByRole('heading', { name: 'Team', level: 1 })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 40));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(40);
  await page.getByRole('tab', { name: /Org chart|List/ }).filter({ hasNot: page.locator('[aria-selected="true"]') }).last().click();
  await expect(page).toHaveURL(/view=/);
  await page.waitForTimeout(300);
  // Clicking the tab may scroll it into view; the point is that the page did not jump to the top.
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
});
