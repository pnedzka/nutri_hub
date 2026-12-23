/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test';
import { BOARD, TRADER, startBackend, type Backend } from './backend';

// One pattern for the same thing on every screen (stage 3 of the review of the views, 23.12.2026, Claude Doc "Przegląd
// widoków Intranetu"; decisions D1–D4): amounts, page titles, filters, buttons, links and the switch of months.

let backend: Backend;
test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

const DESKTOP = { width: 1440, height: 900 };
const CANDIDATE = '/recruitment/00000000-0000-4000-8000-00000000c001';
const box = async (l: Locator) => (await l.boundingBox())!;
const title = (page: Page) => page.getByRole('heading', { level: 1 });
const crumbs = (page: Page) => page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link');

async function shot(page: Page, name: string) {
  if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png`, fullPage: true });
}

test('D1, D2: a contract is titled with its company and number, and its amount reads "17 002.00 EUR"', async ({ page }) => {
  backend.seed({ id: '61-S-TT-2026', status: 'signature', companyName: 'Acme Foods', amountNet: 17002, amountEur: 17002 });
  await backend.as(TRADER);
  await page.goto('/contracts/mine');
  await expect(title(page)).toHaveText('Contracts');
  await expect(page.getByRole('button', { name: 'New contract' })).toBeVisible();
  const row = page.getByRole('link', { name: /Acme Foods/ });
  await expect(row).toContainText('17 002.00 EUR');
  await shot(page, 'patterns-contracts');
  await row.click();
  await expect(title(page)).toHaveText('Acme Foods · 61-S-TT-2026');
  await expect(crumbs(page).first()).toHaveText('Home');
  await expect(crumbs(page).nth(1)).toHaveText('Contracts');
  // "New contract" belongs to the list, not to a contract that is open.
  await expect(page.getByRole('button', { name: 'New contract' })).toHaveCount(0);
  await shot(page, 'patterns-contract');
});

test('K12: the amounts and statuses of the contract list stand in columns', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  backend.seed({ id: '62-S-TT-2026', status: 'signature', companyName: 'Short', amountNet: 5, amountEur: 5 });
  backend.seed({ id: '63-S-TT-2026', status: 'admin_review', companyName: 'A much longer company name', amountNet: 1234567.5, amountEur: 1234567.5 });
  await backend.as(TRADER);
  await page.goto('/contracts/mine');
  const right = async (company: RegExp, text: RegExp) => {
    const b = await box(page.getByRole('link', { name: company }).getByText(text));
    return Math.round(b.x + b.width);
  };
  expect(await right(/62-S/, /5\.00 EUR/)).toBe(await right(/63-S/, /1 234 567\.50 EUR/));
});

test('K5: a candidate is titled with the name and stands in two columns on a computer', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await backend.as(BOARD);
  await page.goto(CANDIDATE);
  await expect(title(page)).toHaveText('Jan Testowy');
  const top = async (name: string | RegExp) => box(page.getByRole('heading', { name }).first());
  const summary = await top('Summary (AI)');
  const history = await top(/^Notes/);
  expect(Math.abs(summary.x - history.x)).toBeGreaterThan(300);
  await shot(page, 'patterns-candidate');
});

test('W8: "Cancel" stands before the main button and the main button ends the form on the right', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await backend.as(BOARD);
  await page.goto('/recruitment/new');
  await expect(title(page)).toHaveText('Add candidate');
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Add candidate' }) });
  const main = await box(form.getByRole('button', { name: 'Add candidate' }));
  const cancel = await box(form.getByRole('button', { name: 'Cancel' }));
  expect(cancel.x + cancel.width).toBeLessThan(main.x);
  const whole = await box(form);
  expect(whole.x + whole.width - (main.x + main.width)).toBeLessThan(2);
});

test('W11: a link in the text is underlined and not red', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/team');
  const link = page.locator('main').getByRole('link', { name: 'My profile' });
  await expect(link).toHaveCSS('text-decoration-line', 'underline');
  await expect(link).toHaveCSS('color', 'rgb(26, 26, 26)');
});

test('W12, K7: Leave and the Calendar switch months the same way and the whole month fits a computer', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  const people = [{ id: 'p1', name: 'Bo Board' }, { id: 'p2', name: 'Tom Trader' }].map((p) => ({ ...p, email: `${p.id}@example.com` }));
  const balance = { year: 2026, carriedOver: 4, allowance: 26, used: 10, pending: 2, available: 18, limited: {} };
  await page.route((url) => url.pathname.startsWith('/api/leave'), (route) => {
    const url = new URL(route.request().url());
    const month = url.searchParams.get('month') ?? '2026-12';
    const body = url.pathname.endsWith('/calendar')
      ? { month, today: new Date().toISOString().slice(0, 10), people, holidays: [], entries: [{ personId: 'p2', start: `${month}-14`, end: `${month}-16`, halfDay: false, status: 'approved', type: 'vacation' }] }
      : { year: 2026, today: '2026-12-23', balance, requests: [], approvals: [], isApprover: true, managesLeave: true, noApproval: false, people, colleagues: people, autoReplyAvailable: false };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await backend.as({ ...BOARD, apps: ['leave'] });
  for (const path of ['/leave/calendar', '/calendar']) {
    await page.goto(path);
    const month = page.locator('main h2[aria-live]');
    const now = await month.innerText();
    await expect(page.getByRole('button', { name: 'Today' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Next month' }).click();
    await expect(month).not.toHaveText(now);
    await shot(page, `patterns${path.replace(/\//g, '-')}`);
    await page.getByRole('button', { name: 'Today' }).click();
    await expect(month).toHaveText(now);
  }
  await page.goto('/leave/calendar');
  const table = page.getByTestId('leave-calendar');
  await expect(table.locator('thead th').nth(28)).toBeVisible();
  expect(await table.evaluate((el) => el.scrollWidth <= el.clientWidth), 'every day of the month is in view').toBe(true);
});

test('K4, K6: a long page lists its parts and goes to them', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await backend.as(BOARD);
  await page.goto('/profile');
  const parts = page.getByRole('navigation', { name: 'Parts of my profile' });
  await expect(parts.getByRole('button').first()).toHaveAttribute('aria-current', 'true');
  await parts.getByRole('button', { name: 'E-mail signature' }).click();
  await expect(page.getByRole('heading', { name: 'E-mail signature' })).toBeInViewport();
  await expect(parts.getByRole('button', { name: 'E-mail signature' })).toHaveAttribute('aria-current', 'true');
  // A part and a field never share an id: the label "Manager" has to lead to the field.
  const repeated = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
    return ids.filter((id, i) => ids.indexOf(id) !== i);
  });
  expect(repeated).toEqual([]);
});

test('W1: a chosen filter has the red frame on a light background, never a red fill', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/notifications');
  const chosen = page.locator('main [aria-pressed="true"]').first();
  await expect(chosen).toHaveCSS('border-top-color', 'rgb(204, 31, 31)');
  await expect(chosen).toHaveCSS('color', 'rgb(204, 31, 31)');
});

test('D4: one name for one thing', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await backend.as({ ...BOARD, apps: ['purchase', 'contracts', 'apex-chat'] });
  await page.goto('/contracts');
  await expect(page.getByRole('link', { name: 'Archive (old intranet)' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask AI Assistant' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Purchase', exact: true })).toBeVisible();
});
