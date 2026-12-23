/// <reference lib="dom" />
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { ADMINISTRATION, BOARD, TRADER, startBackend, type Backend } from './backend';

// Tablets and phones, stage 2 of the review of the views (23.12.2026, Claude Doc "Przegląd widoków Intranetu", points
// T1–T11 and S1–S11). The sizes are set here, with a touch screen, so the tests run in the desktop project.

test.use({ hasTouch: true });

const PHONE = { width: 390, height: 844 };
const SMALL_PHONE = { width: 360, height: 740 };
const TABLET = { width: 820, height: 1180 };
const TABLET_SIDEWAYS = { width: 1180, height: 820 };

let backend: Backend;
test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const box = async (l: Locator) => (await l.boundingBox())!;
const noSidewaysScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
/** The answers of one resource, by its view. */
const answer = (page: Page, resource: string, views: Record<string, unknown>) =>
  page.route((url) => url.searchParams.get('resource') === resource, (route) => json(route, views[new URL(route.request().url()).searchParams.get('view') ?? ''] ?? {}));
/** A screenshot for people to look at (SMOKE_SHOTS=folder). */
const shot = async (page: Page, name: string) => {
  if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` });
};

const at = '2026-12-20T09:00:00Z';
const bid = (id: number, stage: string) => ({
  id, ticket: `BID-0${id}`, stage, status: 'pending_review', stageChangedAt: at, stageChangedBy: 'system', lostReason: null, productId: id,
  product: `Product ${id} with quite a long name`, category: null, bidBuyAt: at, openUntil: null, salesRep: 'Tom Trader', customer: null, requestedKg: 1000,
  requestedIncoterms: 'DAP', requestedLocation: 'PL', targetPriceEurPerKg: null, targetPrice: null, targetCurrency: null, targetPriceUnit: null,
  optionsCount: 2, chosen: null, sold: null, notes: 0,
});
const offer = (id: number, supplier: string, priceEurPerKg: number) => ({
  id, rank: id, supplier, priceEurPerKg, incoterms: 'FCA', location: 'Shanghai, China', leadTime: '2 weeks', quantityKg: 1000 * id, offeredAt: at, source: 'airtable', productName: 'Creatine monohydrate 200 mesh',
});
async function purchase(page: Page) {
  await backend.as(BOARD);
  await answer(page, 'purchase', {
    board: { days: 30, items: [bid(587, 'new'), bid(588, 'sourcing'), bid(589, 'offered'), bid(590, 'won'), bid(591, 'lost')], older: {} },
    card: {
      card: {
        id: 587, status: 'pending_review', generatedAt: at, productId: 587, product: 'Product 587', category: null, bidBuyAt: at, salesRep: 'Tom Trader', customer: null, requestedKg: 1000,
        targetPriceEurPerKg: null, requestedIncoterms: 'DAP', requestedLocation: 'PL', bidBuyText: 'BID BUY test', reviewedBy: null, reviewedAt: null, reviewNote: null, chosenOptionId: null, rejected: [],
        options: [offer(1, 'Supplier with a long name International Co., Ltd.', 5.25), offer(2, 'Another Supplier', 4.1)],
      },
    },
    history: { history: [] }, lastDecision: { last: null }, regulatory: { ready: true, regulatory: null },
  });
}

test('T1, T10: on a tablet the board has readable columns that scroll sideways, the page does not', async ({ page }) => {
  await page.setViewportSize(TABLET);
  await purchase(page);
  await page.goto('/purchase');
  for (const id of ['BID-0587', 'BID-0588', 'BID-0591']) await expect(page.locator(`li[data-ticket="${id}"]`)).toBeVisible();
  expect((await box(page.locator('section[data-stage="new"]'))).width).toBeGreaterThanOrEqual(280);
  await noSidewaysScroll(page);
  await shot(page, 'board-820');
  await page.setViewportSize(TABLET_SIDEWAYS);
  expect((await box(page.locator('section[data-stage="new"]'))).width).toBeGreaterThanOrEqual(280);
  await noSidewaysScroll(page);
  await shot(page, 'board-1180');
});

test('S2: on a phone the offers of a card are whole, sorted with a list, and "Copy link" is in the menu', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await purchase(page);
  await page.goto('/purchase?card=BID-0587');
  const panel = page.getByRole('dialog', { name: /BID-0587/ });
  const rows = panel.locator('tbody tr');
  await expect(rows).toHaveCount(2);
  for (const text of ['Supplier with a long name International Co., Ltd.', 'Another Supplier']) {
    const place = await box(panel.getByText(text));
    expect(place.x + place.width, `${text} ends on the screen`).toBeLessThanOrEqual(PHONE.width);
  }
  expect(await panel.locator('table').evaluate((el) => el.scrollWidth <= el.parentElement!.clientWidth)).toBe(true);
  await rows.first().scrollIntoViewIfNeeded();
  await shot(page, 'offers-390');
  await panel.getByRole('combobox', { name: /^Sort/ }).selectOption('price');
  await expect(rows.first()).toContainText('Another Supplier');
  // Back to the ranking: the best offer first again, not the worst.
  await panel.getByRole('combobox', { name: /^Sort/ }).selectOption('rank');
  await expect(rows.first()).toContainText('Supplier with a long name');
  await panel.getByRole('button', { name: /^More actions/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Copy link' })).toBeVisible();
});

test('S5: on a phone the menu is in the top bar and the page starts near the top', async ({ page }) => {
  await page.setViewportSize(SMALL_PHONE);
  await backend.as({ ...TRADER, apps: ['contracts'] });
  await page.goto('/contracts/mine');
  const menu = page.locator('header').getByRole('button', { name: 'Menu' });
  await expect(menu).toBeVisible();
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toBeVisible();
  expect((await box(title)).y).toBeLessThan(150);
  await noSidewaysScroll(page);
  await shot(page, 'header-360');
  await menu.click();
  await expect(page.getByRole('dialog', { name: 'Apps' }).getByRole('link', { name: 'Contracts' })).toBeVisible();
});

test('S7: an arrow shows that there are more tabs and brings them closer', async ({ page }) => {
  await page.setViewportSize(SMALL_PHONE);
  await backend.as(BOARD);
  await page.goto('/contracts');
  const more = page.getByTestId('scroll-more').first();
  await expect(more).toHaveCSS('opacity', '1');
  await expect(more.locator('svg')).toBeVisible();
  await more.click();
  await expect(page.getByTestId('scroll-back').first()).toHaveCSS('opacity', '1');
});

test('S4: on a phone only the newest post has a large photo', async ({ page }) => {
  await page.setViewportSize(PHONE);
  const posts = [1, 2, 3].map((i) => ({ id: `post-${i}`, title: `Post number ${i} with a title that takes two lines on a phone`, excerpt: '', author: null, createdAt: at, cover: null, imageCount: 0, likeCount: 2, commentCount: 1, likedByMe: false }));
  await page.route((url) => url.pathname === '/api/news', (route) => json(route, { posts, nextCursor: null, canPublish: false, isAdmin: false }));
  await backend.as({ ...TRADER, apps: ['news'] });
  await page.goto('/');
  const post = (i: number) => page.getByRole('link', { name: new RegExp(`Post number ${i}`) });
  expect((await box(post(1))).height).toBeGreaterThan(250);
  for (const i of [2, 3]) expect((await box(post(i))).height).toBeLessThanOrEqual(130);
  await noSidewaysScroll(page);
  await post(1).scrollIntoViewIfNeeded();
  await shot(page, 'news-390');
});

test('T9: on a tablet the calendar is a month, on a phone a list of days', async ({ page }) => {
  await backend.as(BOARD);
  await page.setViewportSize(TABLET);
  await page.goto('/calendar');
  const month = page.getByTestId('calendar-month');
  await expect(month.locator('li[data-kind]').first()).toBeVisible();
  const columns = () => month.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  expect(await columns()).toBe(7);
  await noSidewaysScroll(page);
  await shot(page, 'calendar-820');
  await page.setViewportSize(PHONE);
  expect(await columns()).toBe(1);
});

test('T5, S3: accounts are cards on an upright tablet; Access on a phone lists what each person has', async ({ page }) => {
  await backend.as(BOARD);
  await page.setViewportSize(TABLET);
  await page.goto('/users');
  await expect(page.getByText(TRADER.email).locator('visible=true').first()).toBeVisible();
  await expect(page.locator('table')).toBeHidden();
  await shot(page, 'users-820');
  await page.setViewportSize(PHONE);
  await page.getByRole('tab', { name: 'Access' }).or(page.getByRole('button', { name: 'Access', exact: true })).first().click();
  const list = page.getByRole('list', { name: 'People and their access' });
  await expect(list.getByRole('link', { name: new RegExp(BOARD.name) })).toContainText('Everything');
  await expect(list.getByRole('link', { name: new RegExp(TRADER.name) })).toContainText('Contracts');
  await noSidewaysScroll(page);
  await shot(page, 'access-390');
});

test('S1: on a phone the name of a contest is whole', async ({ page }) => {
  await page.setViewportSize(PHONE);
  const name = 'Winter race for the most contracts signed before the end of the quarter';
  await page.route((url) => url.searchParams.get('resource') === 'contests', (route) =>
    json(route, { contests: [{ id: 'k1', name, startsOn: '2027-01-01', endsOn: '2027-03-31', weightCount: 70, prize: '', participantIds: [], createdAt: at, status: 'upcoming' }], people: [] }));
  await backend.as(BOARD);
  await page.goto('/contests');
  const label = page.getByText(name);
  await expect(label).toBeVisible();
  expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth && getComputedStyle(el).whiteSpace !== 'nowrap')).toBe(true);
  expect((await box(label)).width).toBeGreaterThan(250);
  await noSidewaysScroll(page);
  await shot(page, 'contest-390');
});

test('T7: on a tablet the flag of a delivery stays with the company, the town is under it', async ({ page }) => {
  await page.setViewportSize(TABLET);
  backend.seed({ id: '61-S-TT-2026', status: 'signed', companyName: 'Acme Foods International GmbH' });
  const contract = backend.contracts.get('61-S-TT-2026')!;
  const soon = new Date(Date.now() + 3 * 86_400_000).toLocaleDateString('sv-SE');
  contract.data = { ...contract.data, delivery: { ...contract.data.delivery, dateFrom: soon, dateTo: soon } };
  await backend.as(BOARD);
  await page.goto('/contracts/deliveries');
  const row = page.locator('main p').filter({ hasText: 'Acme Foods International GmbH' }).filter({ hasText: /^To/ }).first();
  await expect(row).toBeVisible();
  const [label, value] = [await box(row.locator('> span').first()), await box(row.locator('> span').nth(1))];
  expect(value.x).toBeGreaterThanOrEqual(label.x + label.width);
  const [company, town] = [await box(row.locator('> span').nth(1).locator('> span').first()), await box(row.locator('> span').nth(1).locator('> span').nth(1))];
  expect(town.y).toBeGreaterThanOrEqual(company.y + company.height - 2);
  await noSidewaysScroll(page);
  await shot(page, 'deliveries-820');
});

test('S6: on a phone the details of a contract are two columns', async ({ page }) => {
  await page.setViewportSize(PHONE);
  backend.seed({ id: '12-S-TT-2026', status: 'admin_review' });
  await backend.as(ADMINISTRATION);
  await page.goto('/contracts/12-S-TT-2026');
  const dl = page.locator('dl').first();
  await expect(dl).toBeVisible();
  const [name, value] = [await box(dl.locator('dt').first()), await box(dl.locator('dd').first())];
  expect(value.x).toBeGreaterThan(name.x + name.width - 1);
  expect(Math.abs(value.y - name.y)).toBeLessThan(4);
  await noSidewaysScroll(page);
  await dl.scrollIntoViewIfNeeded();
  await shot(page, 'contract-390');
});
