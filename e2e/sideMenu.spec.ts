/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { BOARD, startBackend } from './backend';

// The side menu has a scroll of its own (Paweł, 28.12.2026): the page and the menu move independently.

test.beforeEach(async ({ page }) => {
  const backend = await startBackend(page);
  await backend.as(BOARD);
  // A laptop: the admin's menu is longer than the window.
  await page.setViewportSize({ width: 1280, height: 640 });
});

test('the menu scrolls without the page and the page without the menu', async ({ page }) => {
  await page.goto('/');
  const menu = page.getByTestId('side-menu');
  const links = menu.getByRole('link');
  await expect(page.getByRole('region', { name: 'Sales leaderboard', exact: true })).toBeVisible();
  const pageY = () => page.evaluate(() => window.scrollY);
  const menuY = () => menu.evaluate((el) => el.scrollTop);

  // Far more than the menu's length: the rest of the wheel must not move the page.
  await menu.hover();
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 1000);
  await expect.poll(menuY).toBeGreaterThan(0);
  await expect(links.last()).toBeInViewport({ ratio: 1 });
  expect(await pageY()).toBe(0);

  // The page to its very end: the menu stays, and the footer does not cover its last item.
  const before = await menuY();
  await page.mouse.move(800, 400);
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 1000);
  await expect(page.getByRole('contentinfo')).toBeInViewport({ ratio: 1 });
  expect(await menuY()).toBe(before);
  const last = (await links.last().boundingBox())!;
  const footer = (await page.getByRole('contentinfo').boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual(footer.y);

  // And back to Home in the menu, still at the end of the page.
  await menu.hover();
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -1000);
  await expect.poll(menuY).toBe(0);
  await expect(links.first()).toBeInViewport({ ratio: 1 });
  expect(await pageY()).toBeGreaterThan(0);
});

test('a module far down the menu is in sight after opening its link', async ({ page }) => {
  await page.goto('/users');
  const active = page.getByTestId('side-menu').getByRole('link', { name: 'User management' });
  await expect(active).toHaveAttribute('aria-current', 'page');
  await expect(active).toBeInViewport({ ratio: 1 });
});

// Paweł's iPad, 30.12.2026: the room for the assistant's button lay under the footer and the side menu showed there.
test.describe('the end of the page on a tablet', () => {
  test.use({ hasTouch: true, viewport: { width: 1210, height: 834 } });
  for (const size of [
    { width: 1210, height: 834 },
    { width: 834, height: 1210 },
  ]) {
    test(`the footer closes the page, with the assistant beside it (${size.width} px)`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto('/');
      const ask = page.getByRole('button', { name: 'Ask AI Assistant' });
      await expect(ask).toBeVisible();
      await expect(page.getByRole('region', { name: 'Sales leaderboard', exact: true })).toBeVisible();
      const footer = page.getByRole('contentinfo');
      await expect(async () => {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        const box = (await footer.boundingBox())!;
        expect(Math.round(box.y + box.height)).toBe(size.height);
      }).toPass();
      await expect(ask).toBeInViewport({ ratio: 1 });
      const button = (await ask.boundingBox())!;
      const version = (await footer.getByText(/^(Local)?\s*Version/).boundingBox())!;
      expect(version.x + version.width).toBeLessThanOrEqual(button.x);
    });
  }
});
