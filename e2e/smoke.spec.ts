/// <reference lib="dom" />
import { expect, test, type Page, type Route } from '@playwright/test';
import { ADMINISTRATION, BOARD, TRADER, startBackend, type TestPerson } from './backend';

// Smoke test (W5 of the UI audit, 26.11.2026): every page of the hub opens on a computer and on a phone without an
// error, without the "Something went wrong" message and without sideways scrolling, and names itself in the browser
// tab. The modules without their own scenarios (Leave, News, Purchase, Notifications, Contests, Calls) get small,
// made-up answers here; the scenarios in the other files test what the pages do.

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const person = (name: string, i: number) => ({ id: `p${i}`, name, email: `${name.split(' ')[0].toLowerCase()}@example.com` });
const people = [person('Bo Board', 1), person('Tom Trader', 2), person('Ada Admin', 3)];
const balance = { year: 2026, carriedOver: 4, allowance: 26, used: 10, pending: 2, available: 18, limited: {} };
const request = (i: number, status: string, type = 'annual') => ({
  id: `r${i}`, person: people[1], type, start: '2026-12-21', end: '2026-12-23', halfDay: false, days: 3, status, note: 'Christmas',
  createdAt: '2026-11-20T10:00:00Z', enteredBy: null, decidedBy: null, decidedAt: null,
});

async function moduleStubs(page: Page) {
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const resource = url.searchParams.get('resource');
    const view = url.searchParams.get('view');
    if (route.request().method() !== 'GET') return route.fallback();
    if (url.pathname === '/api/leave') {
      return json(route, {
        year: 2026, today: '2026-11-26', balance, requests: [request(1, 'pending'), request(2, 'approved', 'on_demand')],
        approvals: [{ request: request(3, 'pending'), balance }], isApprover: true, managesLeave: true, noApproval: false, people, colleagues: people, autoReplyAvailable: false,
      });
    }
    if (url.pathname === '/api/leave/calendar') {
      const month = url.searchParams.get('month') ?? '2026-11';
      return json(route, {
        month, today: `${month}-26`, people, holidays: [`${month}-11`],
        entries: [
          { personId: 'p2', start: `${month}-26`, end: `${month}-28`, halfDay: false, status: 'approved', type: 'annual' },
          { personId: 'p3', start: `${month}-10`, end: `${month}-10`, halfDay: true, status: 'pending', type: null },
        ],
      });
    }
    if (url.pathname === '/api/leave/employees') {
      return json(route, {
        year: 2026, nextYear: null,
        employees: people.map((p, i) => ({
          person: p, isAdmin: i === 0, managesLeave: i === 0, configured: i > 0, settings: { managerId: null, annualDays: 26, startYear: 2026, carriedOver: 4 },
          manager: i ? people[0] : null, balance, approvesTrips: false, noApproval: i === 0, nextAllowance: null,
        })),
      });
    }
    if (url.pathname === '/api/news' && (url.searchParams.has('status') || view === 'manage')) return json(route, { posts: [], isAdmin: true, authors: people });
    if (url.pathname === '/api/news/editors') return json(route, { people: people.map((p, i) => ({ ...p, isAdmin: i === 0, isEditor: i === 1 })) });
    if (resource === 'purchase') {
      if (view === 'proposals') return json(route, { total: 0, counts: {}, items: [] });
      if (view === 'board') return json(route, { days: 30, items: [], older: {} });
      if (view === 'summary') return json(route, { open: 0, newProducts: 0, mappings: 0, decidedToday: 0, approvedProducts: 1700, categories: [], openByCategory: {} });
      if (view === 'review') return json(route, { total: 0, items: [] });
      if (view === 'lastDecision') return json(route, { last: null });
    }
    if (resource === 'complaints') {
      if (view === 'setup') return json(route, { me: { email: BOARD.email, name: BOARD.name, isComplaintAdmin: true }, handlers: people });
      if (view === 'list') return json(route, { total: 0, items: [] });
    }
    if (resource === 'contests') return json(route, { contests: [], people: [] });
    if (resource === 'calls') return json(route, { periods: [], period: null, people: [], comparison: [] });
    return route.fallback();
  });
}

const EVERYTHING: TestPerson = {
  ...BOARD,
  apps: ['news', 'leave', 'leave-admin', 'purchase', 'contracts', 'complaints', 'complaints-admin', 'calls', 'create-users'],
};
const TRADER_APPS: TestPerson = { ...TRADER, apps: ['contracts', 'news', 'leave', 'complaints'] };

const PAGES: [string, string][] = [
  ['/', 'Home'], ['/news', 'News'], ['/news/manage', 'News'], ['/news/editors', 'News'], ['/leave', 'Leave'],
  ['/leave/approvals', 'Leave'], ['/leave/calendar', 'Leave'], ['/leave/employees', 'Leave'], ['/team', 'Team'],
  ['/profile', 'My profile'], ['/notifications', 'Notifications'], ['/users', 'User management'],
  ['/users/new', 'User management'], ['/contests', 'Sales contests'], ['/calls', 'Phone calls analyser'], ['/ai-costs', 'AI costs'], ['/ai-costs/setup', 'AI costs'],
  ['/purchase', 'Purchase'], ['/purchase/products', 'Purchase'], ['/contracts', 'Contracts'],
  ['/contracts/new', 'Contracts'], ['/contracts/archive', 'Contracts'], ['/contracts/settings', 'Contracts'],
  ['/complaints', 'Complaints'], ['/complaints/new', 'Complaints'],
];

async function opens(page: Page, who: TestPerson, path: string, title: string) {
  const backend = await startBackend(page);
  await moduleStubs(page);
  await backend.as(who);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(path);
  await expect(page).toHaveTitle(`${title} – Nutri Partners`);
  await expect(page.locator('main')).not.toBeEmpty();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('alert').filter({ hasText: 'Something went wrong' })).toHaveCount(0);
  // Apple-style version in the footer, without the build: "Version 26.1".
  await expect(page.locator('footer')).toContainText(/Version \d+\.\d+/);
  await expect(page.locator('footer')).not.toContainText(/Version [\d.]+ \(/);
  const [width, viewport] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(width, 'no sideways scrolling').toBeLessThanOrEqual(viewport);
  expect(errors).toEqual([]);
  if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${test.info().project.name}${path.replace(/\//g, '_')}.png` });
}

for (const [path, title] of PAGES) {
  test(`@phone ${path} opens without an error`, async ({ page }) => {
    await opens(page, EVERYTHING, path, title);
  });
}

for (const [path, title] of PAGES.filter(([p]) => ['/', '/news', '/leave', '/contracts', '/contracts/new', '/complaints', '/team', '/profile'].includes(p))) {
  test(`@phone a trader opens ${path} without an error`, async ({ page }) => {
    await opens(page, TRADER_APPS, path, title);
  });
}

test('@phone administration with "Phone calls analyser" opens it from the menu; without it /calls goes home (12.12.2026)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const backend = await startBackend(page);
  await moduleStubs(page);
  await backend.as({ ...ADMINISTRATION, apps: ['leave', 'news', 'phone-calls'] });
  await page.goto('/team');
  await page.getByRole('link', { name: 'Phone calls analyser' }).first().click();
  await expect(page).toHaveURL(/\/calls$/);
  await expect(page).toHaveTitle('Phone calls analyser – Nutri Partners');
  await expect(page.getByRole('alert').filter({ hasText: 'Something went wrong' })).toHaveCount(0);

  await backend.as({ ...ADMINISTRATION, apps: ['leave', 'news'] });
  await page.goto('/calls');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'Phone calls analyser' })).toHaveCount(0);
});

test('@phone administration with "Sales contests" opens it from the menu; without it /contests goes home (22.12.2026)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const backend = await startBackend(page);
  await moduleStubs(page);
  await backend.as({ ...ADMINISTRATION, apps: ['leave', 'news', 'contests'] });
  await page.goto('/team');
  await page.getByRole('link', { name: 'Sales contests' }).first().click();
  await expect(page).toHaveURL(/\/contests$/);
  await expect(page).toHaveTitle('Sales contests – Nutri Partners');
  await expect(page.getByRole('alert').filter({ hasText: 'Something went wrong' })).toHaveCount(0);

  await backend.as({ ...ADMINISTRATION, apps: ['leave', 'news'] });
  await page.goto('/contests');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('link', { name: 'Sales contests' })).toHaveCount(0);
});

test('@phone the leave calendar starts at today, also when the month does not fit the screen', async ({ page }) => {
  const backend = await startBackend(page);
  await moduleStubs(page);
  await backend.as(EVERYTHING);
  await page.goto('/leave/calendar');
  const grid = page.getByTestId('leave-calendar');
  const today = grid.locator('th[data-today]');
  await expect(today).toBeVisible();
  const [box, cell] = [await grid.boundingBox(), await today.boundingBox()];
  expect(cell!.x).toBeGreaterThanOrEqual(box!.x);
  expect(cell!.x + cell!.width).toBeLessThanOrEqual(box!.x + box!.width);
});

test('@phone the menu and the bell keep the keyboard inside and give the focus back when they close', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const backend = await startBackend(page);
  await moduleStubs(page);
  await backend.as(EVERYTHING);
  await page.goto('/team');

  const menuButton = page.getByRole('button', { name: 'Menu' });
  await menuButton.click();
  const drawer = page.getByRole('dialog', { name: 'Apps' });
  await expect(page.getByRole('button', { name: 'Close menu' })).toBeFocused();
  for (let i = 0; i < 40; i++) await page.keyboard.press('Tab');
  expect(await drawer.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Shift+Tab');
  expect(await drawer.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(menuButton).toBeFocused();

  const bell = page.getByRole('button', { name: /^Notifications/ });
  await bell.click();
  const panel = page.getByRole('dialog', { name: 'Notifications' });
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
  expect(await panel.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(bell).toBeFocused();
});

// 1.12.2026: on an iPad in Safari the "First day" and "Last day" fields of a new leave request overlapped and the
// second one ran out of the card, because Safari's date fields do not shrink to their column. Chromium does not
// reproduce Safari's minimum size, so the test checks the layout and that the fields and their wrappers may shrink.
test('@phone two date fields side by side stay in their columns and inside the card', async ({ page }) => {
  await page.setViewportSize({ width: 1210, height: 834 });
  const backend = await startBackend(page);
  await moduleStubs(page);
  await backend.as(EVERYTHING);
  await page.goto('/leave');
  const first = page.locator('#leave-start');
  const last = page.locator('#leave-end');
  await expect(last).toBeVisible();
  const card = first.locator('xpath=ancestor::form[1]');
  const [a, b, c] = [await first.boundingBox(), await last.boundingBox(), await card.boundingBox()];
  expect(a!.x + a!.width, 'the fields do not overlap').toBeLessThanOrEqual(b!.x);
  expect(b!.x + b!.width, 'the last field stays inside the card').toBeLessThanOrEqual(c!.x + c!.width);
  for (const field of [first, last]) {
    const [own, wrapper] = await field.evaluate((el) => [getComputedStyle(el).minWidth, getComputedStyle(el.closest('.flex-col')!).minWidth]);
    expect([own, wrapper]).toEqual(['0px', '0px']);
  }
});

test.describe('on an iPad (13.12.2026)', () => {
  // Touch screens wider than a phone: buttons and fields at least 44 px high, fields with 16 px text (iPad Safari zooms in
  // on smaller text). Before, `sm:min-h-0` and `text-sm` made them 34–38 px and 14 px from 640 px up.
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true });

  test('buttons and fields of Recruitment, Leave and two-step verification are touch-sized', async ({ page }) => {
    const backend = await startBackend(page);
    await moduleStubs(page);
    const sizes = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll('main button, main select, main input, main textarea, form button'))
          .filter((el) => el.getBoundingClientRect().height > 0 && !['checkbox', 'radio', 'file'].includes((el as HTMLInputElement).type))
          .filter((el) => el.getBoundingClientRect().height < 44 || (el.matches('input, select, textarea') && parseFloat(getComputedStyle(el).fontSize) < 16))
          .map((el) => `${el.tagName} "${((el as HTMLElement).innerText || el.id).trim().slice(0, 30)}"`),
      );
    await backend.as(EVERYTHING);
    for (const path of ['/recruitment', '/recruitment/new', '/leave']) {
      await page.goto(path);
      await expect(page.locator('main').getByRole('heading').first()).toBeVisible();
      expect(await sizes(), path).toEqual([]);
    }
    await backend.as(BOARD, 'aal1');
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Set up two-step verification' })).toBeVisible();
    expect(await sizes(), 'two-step verification').toEqual([]);
  });
});
