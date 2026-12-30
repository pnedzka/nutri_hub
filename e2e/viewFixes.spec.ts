/// <reference lib="dom" />
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { ADMINISTRATION, BOARD, SIGNER, TRADER, startBackend, type Backend } from './backend';

// Errors found in the review of every view on a computer, a tablet and a phone (23.12.2026, Claude Doc "Przegląd widoków
// Intranetu", points B1–B14). Each test shows one of them; the sizes are set here, so they run in the desktop project.

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 820, height: 1180 };
const LAPTOP = { width: 1280, height: 800 };
const LONG_NAME = 'Aleksandra Wielkopolska-Domaradzka-Brzęczyszczykiewicz';

let backend: Backend;
test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const section = (page: Page, title: string) => page.locator('section').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
const noSidewaysScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
const box = async (l: Locator) => (await l.boundingBox())!;

/** Whether the chosen option of a select fits between its paddings (a narrow one shows only the arrow). */
const showsItsValue = (select: Locator) =>
  select.evaluate((el: HTMLSelectElement) => {
    const style = getComputedStyle(el);
    const canvas = document.createElement('canvas').getContext('2d')!;
    canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const text = canvas.measureText(el.selectedOptions[0].text).width;
    // Chromium draws the arrow (about 16 px) inside the padding box when the select has no own arrow.
    const arrow = style.appearance === 'none' ? 0 : 16;
    return el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - arrow >= text;
  });

test('B1: on a phone a contract in the list shows its company and number, with the amount and status below', async ({ page }) => {
  await page.setViewportSize(PHONE);
  backend.seed({ id: '12-S-TT-2026', status: 'signature', companyName: 'Acme Foods International GmbH', amountNet: 1234567.5, amountEur: 1234567.5, boardRequired: true });
  await backend.as(TRADER);
  await page.goto('/contracts/mine');
  const row = page.getByRole('link', { name: /Acme Foods International/ });
  const name = row.getByText('Acme Foods International GmbH');
  expect((await box(name)).width).toBeGreaterThan(250);
  expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth), 'the name is not cut').toBe(true);
  const amount = await box(row.getByText(/1.234.567/));
  expect(amount.y).toBeGreaterThan((await box(row.getByText(/12-S-TT-2026/))).y);
  await noSidewaysScroll(page);
});

for (const [device, size] of [['a tablet', TABLET], ['a small laptop', LAPTOP]] as const) {
  test(`B2: on ${device} the units of a product in a new contract are readable`, async ({ page }) => {
    await page.setViewportSize(size);
    await backend.as(TRADER);
    await page.goto('/contracts/new');
    const unit = page.getByRole('combobox', { name: 'Unit', exact: true });
    const per = page.getByRole('combobox', { name: 'Price per' });
    await expect(unit).toHaveValue('KG');
    expect(await showsItsValue(unit)).toBe(true);
    await unit.selectOption('PCS');
    await per.selectOption('1000PCS');
    expect(await showsItsValue(unit)).toBe(true);
    expect(await showsItsValue(per)).toBe(true);
  });
}

test('B4: an untouched product row does not complain about its units; a real mismatch does', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/contracts/new');
  await expect(page.getByRole('textbox', { name: 'Quantity' })).toBeVisible();
  await expect(page.getByText('Units do not match')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Quantity' }).fill('10');
  await page.getByRole('textbox', { name: 'Unit price' }).fill('2');
  await page.getByRole('combobox', { name: 'Unit', exact: true }).selectOption('PCS');
  await page.getByRole('combobox', { name: 'Price per' }).selectOption('KG');
  await expect(page.getByText('Units do not match')).toBeVisible();
});

test('B3: "Ask AI Assistant" leaves room at the end of the page and hides under an open window', async ({ page }) => {
  await page.setViewportSize(TABLET);
  await backend.as({ ...TRADER, apps: ['contracts', 'apex-chat'] });
  await page.goto('/contracts/new');
  const ask = page.getByRole('button', { name: /Ask AI Assistant/ });
  await expect(ask).toBeVisible();
  const size = await box(ask);
  expect(size.width, 'only the icon').toBeLessThanOrEqual(56);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const [button, content] = [await box(ask), await box(page.locator('main > div'))];
  const version = await box(page.locator('footer').getByText(/Version/));
  expect(content.y + content.height, 'the content ends above the button').toBeLessThanOrEqual(button.y);
  expect(version.x + version.width, 'and beside its text').toBeLessThanOrEqual(button.x);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('dialog', { name: 'Apps' })).toBeVisible();
  await expect(ask).toBeHidden();
  await page.getByRole('button', { name: 'Close menu' }).click();
  await expect(ask).toBeVisible();
});

test('B5: "Your step" names the people who sign, as the approval path', async ({ page }) => {
  backend.seed({ id: '12-S-TT-2026', status: 'admin_review' });
  backend.seed({ id: '13-S-TT-2026', status: 'admin_review', boardRequired: true, amountNet: 250000, amountEur: 250000 });
  await backend.as(ADMINISTRATION);
  await page.goto('/contracts/12-S-TT-2026');
  await expect(section(page, 'Your step')).toContainText(`It goes to ${SIGNER.name} for signature.`);
  await page.goto('/contracts/13-S-TT-2026');
  await expect(section(page, 'Your step')).toContainText(`It goes to ${SIGNER.name} for approval, then ${BOARD.name} signs it.`);
  await expect(page.getByText('Marcin Niećko')).toHaveCount(0);
});

test('B7: a delivery across the new year does not run into the contract number', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const next = new Date().getFullYear();
  backend.seed({ id: '60-S-TT-2026', status: 'signed', companyName: 'Late Foods' });
  const contract = backend.contracts.get('60-S-TT-2026')!;
  contract.data = { ...contract.data, delivery: { ...contract.data.delivery, dateFrom: `${next - 1}-12-27`, dateTo: `${next}-01-02` } };
  await backend.as(BOARD);
  await page.goto('/');
  const row = page.getByRole('region', { name: 'Deliveries' }).getByRole('link', { name: /Late Foods/ });
  const dates = row.getByText(`27 Dec ${next - 1} – 2 Jan ${next}`);
  await expect(dates).toBeVisible();
  expect(await dates.evaluate((el) => el.scrollWidth <= el.clientWidth), 'the dates fit their column').toBe(true);
});

test('B8: a very long name does not widen the pages on a phone', async ({ page }) => {
  await page.setViewportSize(PHONE);
  const people = [{ id: 'p1', name: LONG_NAME, email: 'aleksandra.wielkopolska-domaradzka@example.com' }];
  const balance = { year: 2026, carriedOver: 4, allowance: 26, used: 10, pending: 2, available: 18, limited: {} };
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const resource = url.searchParams.get('resource');
    if (resource === 'dashboard' && url.searchParams.get('widget') === 'leaderboard') {
      return json(route, { month: url.searchParams.get('month'), entries: [{ ...people[0], department: 'Trade', jobTitle: 'International Commodity Trader', avatarUrl: null, contracts: 4 }] });
    }
    if (url.pathname === '/api/leave') {
      return json(route, { year: 2026, today: '2026-12-23', balance, requests: [], approvals: [], isApprover: true, managesLeave: true, noApproval: false, people, colleagues: people, autoReplyAvailable: false });
    }
    if (url.pathname === '/api/leave/employees') {
      return json(route, { year: 2026, nextYear: null, employees: [{ person: people[0], isAdmin: false, managesLeave: true, configured: true, settings: { managerId: null, annualDays: 26, carriedOver: 4, startYear: 2026 }, manager: people[0], balance, approvesTrips: false, noApproval: false, nextAllowance: null }] });
    }
    if (resource === 'apex') {
      return json(route, { total: 1, page: 1, pageSize: 25, items: [], people });
    }
    return route.fallback();
  });
  await backend.as({ ...BOARD, apps: ['leave', 'leave-admin', 'contracts', 'apex-chat'] });
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Sales leaderboard' }).getByText(LONG_NAME)).toBeVisible();
  await noSidewaysScroll(page);
  await page.goto('/leave/employees');
  await expect(page.getByRole('heading', { name: LONG_NAME })).toBeVisible();
  await noSidewaysScroll(page);
  await page.goto('/apex/history');
  await expect(page.getByLabel('Person').locator('option')).toHaveCount(2);
  await noSidewaysScroll(page);
});

test('B9: Client transfers is in the menu for people who ask or decide, not for the others', async ({ page }) => {
  await backend.as({ ...TRADER, apps: ['contracts'] });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Apps' }).getByRole('link', { name: 'Client transfers' }).click();
  await expect(page).toHaveURL(/\/client-transfers$/);
  await expect(page).toHaveTitle('Client transfers – Nutri Partners');
  await backend.as({ ...TRADER, apps: ['news'] });
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Apps' }).getByRole('link', { name: 'News' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Client transfers' })).toHaveCount(0);
});
