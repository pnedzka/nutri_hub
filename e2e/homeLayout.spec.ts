/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { BOARD, startBackend, type Backend } from './backend';

// Customize home page (Paweł 30.12.2026): add, remove and move widgets, separately for each kind of screen.

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  await backend.as(BOARD);
});

const tiles = (page: Page) => page.getByRole('list', { name: 'Widgets on your home page' });
/** The tiles from top to bottom, left to right, as they stand on the screen. */
const order = (page: Page) =>
  tiles(page).locator('> li').evaluateAll((list) =>
    (list as HTMLElement[]).map((el) => ({ name: el.getAttribute('aria-label'), top: el.offsetTop, left: el.offsetLeft })).sort((a, b) => a.top - b.top || a.left - b.left).map((t) => t.name),
  );
const top = async (page: Page, name: string) => (await page.getByRole('region', { name }).boundingBox())!.y;
const open = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Customize home page' }).click();
  await expect(tiles(page)).toBeVisible();
};
const grip = async (page: Page, name: string) => {
  const box = (await page.getByRole('button', { name: `Move ${name}: drag` }).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test('the usual page has Contracts beside the leaderboard', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  const contracts = (await page.getByRole('region', { name: 'Contracts', exact: true }).boundingBox())!;
  const board = (await page.getByRole('region', { name: 'Sales leaderboard' }).boundingBox())!;
  expect(Math.abs(contracts.y - board.y)).toBeLessThan(2);
  expect(contracts.x + contracts.width).toBeLessThan(board.x);
});

test('removes, adds and resizes widgets, and the page keeps it', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Remove Latest news' }).click();
  await page.getByRole('button', { name: 'Remove Calendar' }).click();
  await page.getByRole('button', { name: 'Add Calendar' }).click();
  await page.getByRole('group', { name: 'Width of Contracts' }).getByRole('button', { name: 'Full' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Latest news' })).toHaveCount(0);
  expect(Object.keys(backend.homeLayouts)).toEqual(['desktop']);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Sales leaderboard' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Latest news' })).toHaveCount(0);
  expect(await top(page, 'Sales leaderboard')).toBeGreaterThan(await top(page, 'Contracts') + 50);

  // Back to the usual page: nothing stored any more.
  await page.getByRole('link', { name: 'Customize home page' }).click();
  await page.getByRole('button', { name: 'Reset' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('region', { name: 'Latest news' })).toBeVisible();
  expect(backend.homeLayouts).toEqual({});
});

test('drags a widget with the mouse, up the page and to the other column', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1200 });
  await open(page);
  const from = await grip(page, 'Calendar');
  const to = await grip(page, 'Latest news');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y - 12, { steps: 25 });
  await expect.poll(async () => (await order(page)).indexOf('Calendar')).toBeLessThan((await order(page)).indexOf('Latest news'));
  await page.mouse.up();
  // The leaderboard onto Contracts: it changes to the left column and stays there while the pointer rests.
  const board = await grip(page, 'Sales leaderboard');
  const contracts = await grip(page, 'Contracts');
  await page.mouse.move(board.x, board.y);
  await page.mouse.down();
  await page.mouse.move(contracts.x + 300, contracts.y - 8, { steps: 25 });
  await expect.poll(() => order(page)).toEqual(['Office door codes', 'Calendar', 'Latest news', 'Team results', 'Sales contests', 'Sales leaderboard', 'Contracts', 'Deliveries', 'Recruitment']);
  await page.waitForTimeout(300);
  expect((await order(page)).slice(5)).toEqual(['Sales leaderboard', 'Contracts', 'Deliveries', 'Recruitment']);
  await page.mouse.up();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Latest news' })).toBeVisible();
  expect(await top(page, 'Calendar')).toBeLessThan(await top(page, 'Latest news'));
});

test('scrolls the page while a widget is dragged to its edge', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Move Calendar: drag' }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const scrolled = await page.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(0);
  const from = await grip(page, 'Calendar');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, 80, { steps: 10 });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.mouse.move(from.x, 230, { steps: 10 });
  await expect.poll(async () => (await order(page)).indexOf('Calendar')).toBeLessThan(2);
  await page.mouse.up();
});

test('works from the keyboard, and Cancel keeps the page', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Move Latest news: drag' }).focus();
  await page.keyboard.press('ArrowUp');
  expect((await order(page))[0]).toBe('Latest news');
  await expect(page.getByRole('button', { name: 'Move Latest news: drag' })).toBeFocused();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: /Welcome/ })).toBeVisible();
  expect(backend.homeLayouts).toEqual({});
});

test('an empty page offers to add widgets, and every screen can get the layout', async ({ page }) => {
  await open(page);
  for (const name of await order(page)) await page.getByRole('button', { name: `Remove ${name}`, exact: true }).click();
  await page.getByLabel(/Use it on my phone and tablet too/).check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('You removed every widget')).toBeVisible();
  expect(Object.keys(backend.homeLayouts).sort()).toEqual(['desktop', 'phone', 'tablet']);
});

test('the home page opens when the layout cannot be read, but it cannot be changed then', async ({ page }) => {
  await page.route(/resource=home-layout/, (route) => route.fulfill({ status: 500, json: { error: 'Down for a moment.' } }));
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  await page.getByRole('link', { name: 'Customize home page' }).click();
  await expect(page.getByText('Down for a moment.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
});

test('drags with a finger on a phone, and saves the phone only @phone', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'touch screens only');
  await open(page);
  const from = await grip(page, 'Office door codes');
  const to = await grip(page, 'Sales contests');
  const touch = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', y: number) =>
    touch.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: from.x, y }] });
  const scrolled = await page.evaluate(() => window.scrollY);
  await send('touchStart', from.y);
  for (let i = 1; i <= 20; i++) {
    await send('touchMove', from.y + ((to.y + 12 - from.y) * i) / 20);
    await page.waitForTimeout(20);
  }
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  await send('touchEnd', to.y);
  expect((await order(page)).slice(0, 4)).toEqual(['Latest news', 'Team results', 'Sales contests', 'Office door codes']);
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  expect(Object.keys(backend.homeLayouts)).toEqual(['phone']);
});
