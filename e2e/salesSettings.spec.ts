/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import type { SalesSettings, TraderLevel } from '../shared/salesApi';
import { BOARD, TRADER, startBackend, type Backend } from './backend';
import { BOARD_DATA } from './sales.fixture';

// Sales performance → Settings and the position (ICT level) in User management (3.12.2026). The repo is public:
// every name and number here is made up. The fake API below saves what it gets, as the database functions do.

let backend: Backend;
let saved: { section: string; data: unknown }[];

const SETTINGS: SalesSettings = {
  levels: ['Junior ICT', 'ICT', 'Senior ICT', 'Business Development Manager'].map((level) => ({
    level, calls_target: null, meetings_target: null, salary_cost_eur_q: null, org_cost_eur_q: null, zero_level_eur_q: null, activity_bonus_eur: null, updated_at: null, updated_by: null,
  })),
  traders: [
    { employee_id: 1, full_name: 'Alice Alpha', email: 'alice@example.com', active: true, in_ranking: true, ict_level: null, level_since: null, salary_cost_eur_q: null },
    { employee_id: 2, full_name: 'Bob Beta', email: 'bob@example.com', active: true, in_ranking: true, ict_level: 'ICT', level_since: '2026-10-01', salary_cost_eur_q: null },
  ],
  months: ['2026-11-01', '2026-12-01', '2027-01-01', '2027-02-01', '2027-03-01'],
  targets: [],
  alerts: [
    { code: 'client_share', threshold: 25, unit: '%', is_active: true },
    { code: 'complaints', threshold: 1, unit: 'emails', is_active: true },
    { code: 'drop_30d', threshold: 30, unit: '%', is_active: true },
    { code: 'no_contract', threshold: 21, unit: 'days', is_active: true },
  ],
  general: { auto_publish_trader_comment: false, min_call_seconds: 40, meetings_individual_only: true },
};

async function fakeSales(page: Page) {
  saved = [];
  const settings: SalesSettings = structuredClone(SETTINGS);
  const levels: TraderLevel[] = [];
  await page.route(/\/api\/admin\/users\?resource=sales/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const reply = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (request.method() === 'GET') {
      if (url.searchParams.get('view') === 'settings') return reply(settings);
      if (url.searchParams.get('view') === 'levels') return reply({ levels });
      return reply(BOARD_DATA);
    }
    const body = request.postDataJSON() as { section: string; data: Record<string, unknown> & unknown[] };
    saved.push(body);
    if (body.section === 'level') {
      const person = backend.people.find((p) => p.id === body.data.userId);
      const i = levels.findIndex((l) => l.email === person?.email);
      const row = { email: person!.email, employee_id: 9, ict_level: (body.data.level as string | null) ?? null, level_since: '2026-12-03', in_ranking: true };
      if (i >= 0) levels[i] = row;
      else levels.push(row);
      return reply({ level: row.ict_level, created: i < 0 });
    }
    if (body.section === 'levels') {
      for (const l of body.data as unknown as SalesSettings['levels']) {
        const level = settings.levels.find((x) => x.level === l.level)!;
        Object.assign(level, l, { zero_level_eur_q: l.salary_cost_eur_q != null && l.org_cost_eur_q != null ? l.salary_cost_eur_q + l.org_cost_eur_q : null });
      }
    }
    return reply(settings);
  });
}

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  await fakeSales(page);
});

test('the board sets the KPIs of a position and sees the break-even', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/sales');
  await page.getByRole('navigation', { name: 'Sales performance' }).getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/sales\/settings$/);

  const levels = page.getByRole('form', { name: 'Positions and KPIs' });
  await expect(levels.getByRole('button', { name: 'Save' })).toBeDisabled();
  await levels.getByLabel('Calls / month').nth(1).fill('120');
  await levels.getByLabel('Meetings / month').nth(1).fill('8');
  await levels.getByLabel('Salary / quarter (EUR)').nth(1).fill('15 000');
  await levels.getByLabel('Running costs / quarter (EUR)').nth(1).fill('6000');
  await expect(levels.getByText('21,000 EUR')).toBeVisible();

  // A wrong value is not sent.
  await levels.getByLabel('Activity bonus (EUR)').nth(1).fill('a lot');
  await levels.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Activity bonus must be a number.')).toBeVisible();
  expect(saved).toHaveLength(0);

  await levels.getByLabel('Activity bonus (EUR)').nth(1).fill('500');
  await levels.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0].section).toBe('levels');
  expect((saved[0].data as { level: string }[]).find((l) => l.level === 'ICT')).toEqual({
    level: 'ICT', calls_target: 120, meetings_target: 8, salary_cost_eur_q: 15000, org_cost_eur_q: 6000, activity_bonus_eur: 500,
  });
  await expect(levels.getByRole('button', { name: 'Save' })).toBeDisabled();
});

test('the board sets a monthly target and an alert threshold', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/sales/settings');
  const targets = page.getByRole('form', { name: 'Monthly targets' });
  await targets.getByLabel('Month').selectOption('2027-01-01');
  await targets.getByLabel('Alice Alpha').fill('150,000');
  await expect(targets.getByText('150,000 EUR')).toBeVisible();
  await targets.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => saved.at(-1)?.section).toBe('targets');
  expect(saved.at(-1)?.data).toEqual({ month: '2027-01-01', targets: [{ employee_id: 1, target_eur: 150000 }, { employee_id: 2, target_eur: null }] });

  const alerts = page.getByRole('form', { name: 'Alerts' });
  await alerts.getByLabel('Threshold (days)').fill('14');
  await alerts.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => saved.at(-1)?.section).toBe('alerts');
  expect((saved.at(-1)?.data as { code: string; threshold: number }[]).find((a) => a.code === 'no_contract')?.threshold).toBe(14);
});

test('an administrator sets a trader\'s position under Edit', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto(`/users/${backend.people.find((p) => p.email === TRADER.email)!.id}`);
  const card = page.getByRole('region', { name: 'Position' });
  await expect(card.getByLabel('Position')).toHaveValue('');
  await card.getByLabel('Position').selectOption('Business Development Manager');
  await card.getByRole('button', { name: 'Save position' }).click();
  await expect.poll(() => saved.at(-1)).toEqual({ section: 'level', data: { userId: backend.people.find((p) => p.email === TRADER.email)!.id, level: 'Business Development Manager' } });
  await expect(card.getByRole('button', { name: 'Save position' })).toBeDisabled();
});

test('a new account gets its position right after it is created', async ({ page }) => {
  await backend.as(BOARD);
  await page.route('/api/admin/users', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ user: { id: backend.people.find((p) => p.email === TRADER.email)!.id }, invited: true }) })
      : route.fallback(),
  );
  await page.goto('/users/new');
  await page.getByLabel('E-mail', { exact: true }).fill('new.trader@example.com');
  await page.getByLabel('Position', { exact: true }).selectOption('Junior ICT');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect.poll(() => saved.at(-1)?.section).toBe('level');
  expect((saved.at(-1)?.data as { level: string }).level).toBe('Junior ICT');
});

test('@phone the Settings tab fits a phone', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout only.');
  await backend.as(BOARD);
  await page.goto('/sales/settings');
  await expect(page.getByRole('form', { name: 'General' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});
