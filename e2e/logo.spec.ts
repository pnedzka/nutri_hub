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
