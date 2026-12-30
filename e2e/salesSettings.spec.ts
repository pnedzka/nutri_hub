/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import type { SalesSettings, TraderLevel } from '../shared/salesApi';
import { BOARD, TRADER, startBackend, type Backend } from './backend';
import { levelOfTitle } from '../shared/jobTitles';
import { BOARD_DATA } from './sales.fixture';

// Sales performance → Settings and the position (ICT level) in User management (3.12.2026). The repo is public:
// every name and number here is made up. The fake API below saves what it gets, as the database functions do.

let backend: Backend;

const EMPTY_STANDARD = {
  calls_per_day: null, meetings_in_person: null, meetings_video: null, active_customers_q: null, transactions_q: null,
  base_salary_pln: null, activity_bonus_pln: null, break_even_eur_q: null, target_eur_q: null, commission_pct: null, commission_pct_reduced: null,
};
let saved: { section: string; data: unknown }[];

const SETTINGS: SalesSettings = {
  levels: ['Junior ICT', 'ICT', 'Senior ICT', 'Business Development Manager'].map((level) => ({
    level, calls_target: null, meetings_target: null, salary_cost_eur_q: null, org_cost_eur_q: null, zero_level_eur_q: null, activity_bonus_eur: null,
    ...EMPTY_STANDARD, updated_at: null, updated_by: null,
  })),
  traders: [
    { employee_id: 1, full_name: 'Alice Alpha', email: 'alice@example.com', active: true, in_ranking: true, ict_level: null, level_since: null, salary_cost_eur_q: null, base_salary_pln: null },
    { employee_id: 2, full_name: 'Bob Beta', email: 'bob@example.com', active: true, in_ranking: true, ict_level: 'ICT', level_since: '2026-10-01', salary_cost_eur_q: null, base_salary_pln: null },
  ],
  months: ['2026-11-01', '2026-12-01', '2027-01-01', '2027-02-01', '2027-03-01'],
  targets: [],
  alerts: [
    { code: 'client_share', threshold: 25, unit: '%', is_active: true },
    { code: 'complaints', threshold: 1, unit: 'emails', is_active: true },
    { code: 'drop_30d', threshold: 30, unit: '%', is_active: true },
    { code: 'no_contract', threshold: 21, unit: 'days', is_active: true },
  ],
  general: { auto_publish_trader_comment: false, min_call_seconds: 40, meetings_individual_only: true, eur_pln_rate: 4.3 },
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
      const row = { email: person!.email, employee_id: 9, ict_level: levelOfTitle(person!.jobTitle), level_since: '2026-12-03', in_ranking: true };
      if (i >= 0) levels[i] = row;
      else levels.push(row);
      return reply({ level: row.ict_level, created: i < 0 });
    }
    if (body.section === 'levels') {
      for (const l of body.data as unknown as SalesSettings['levels']) {
        const level = settings.levels.find((x) => x.level === l.level)!;
        Object.assign(level, l);
      }
    }
    return reply(settings);
  });
}

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  await fakeSales(page);
});

test('the board sets the standards of a position', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/sales');
  await page.getByRole('navigation', { name: 'Sales performance' }).getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/sales\/settings$/);

  const levels = page.getByRole('form', { name: 'Positions and KPIs' });
  await expect(levels.getByRole('button', { name: 'Save' })).toBeDisabled();
  const ict = levels.getByRole('group', { name: 'ICT', exact: true });
  await ict.getByLabel('Calls / day').fill('11');
  await ict.getByLabel('Meetings in person / month').fill('1');
  await ict.getByLabel('Video calls / month').fill('7');
  await ict.getByLabel('Active customers / quarter').fill('4');
  await ict.getByLabel('Transactions / quarter').fill('9');
  await ict.getByLabel('Base salary / month (PLN)').fill('1 000');
  await ict.getByLabel('Activity bonus / month (PLN)').fill('100');
  await ict.getByLabel('Break-even / quarter (EUR)').fill('20000');
  await ict.getByLabel('Commission at or above target (%)').fill('10');
  await ict.getByLabel('Commission below target (%)').fill('8');
  await ict.getByLabel('Target / quarter (EUR)').fill('40,000');


  // A wrong value is not sent.
  await ict.getByLabel('Commission below target (%)').fill('180');
  await levels.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Commission below target must be between 0 and 100.')).toBeVisible();
  expect(saved).toHaveLength(0);

  await ict.getByLabel('Commission below target (%)').fill('8');
  await levels.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0].section).toBe('levels');
  expect((saved[0].data as { level: string }[]).find((l) => l.level === 'ICT')).toEqual({
    level: 'ICT', calls_per_day: 11, meetings_in_person: 1, meetings_video: 7, active_customers_q: 4, transactions_q: 9,
    base_salary_pln: 1000, activity_bonus_pln: 100, break_even_eur_q: 20000, target_eur_q: 40000, commission_pct: 10, commission_pct_reduced: 8,
  });
  await expect(levels.getByRole('button', { name: 'Save' })).toBeDisabled();
});

test('the board sets a monthly target and an alert threshold', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/sales/settings');
  const targets = page.getByRole('form', { name: 'Monthly targets' });
  await targets.getByLabel('Month').selectOption('2027-01-01');
  await targets.getByLabel('Alice Alpha').fill('150,000');
  await expect(targets.getByText('150 000 EUR')).toBeVisible();
  await targets.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => saved.at(-1)?.section).toBe('targets');
  expect(saved.at(-1)?.data).toEqual({ month: '2027-01-01', targets: [{ employee_id: 1, target_eur: 150000 }, { employee_id: 2, target_eur: null }] });

  const alerts = page.getByRole('form', { name: 'Alerts' });
  await alerts.getByLabel('Threshold (days)').fill('14');
  await alerts.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => saved.at(-1)?.section).toBe('alerts');
  expect((saved.at(-1)?.data as { code: string; threshold: number }[]).find((a) => a.code === 'no_contract')?.threshold).toBe(14);
});

test('the position follows the job title chosen under Edit', async ({ page }) => {
  await backend.as(BOARD);
  const trader = backend.people.find((p) => p.email === TRADER.email)!;
  trader.jobTitle = 'International Commodity Trader';
  await page.goto(`/users/${trader.id}`);
  // Counted differently than the title says (a position from before the list): the card offers to follow the title.
  const card = page.getByRole('region', { name: 'Position in Sales performance' });
  await expect(card.getByText('The job title says ICT. Targets and commission still use none.')).toBeVisible();
  await card.getByRole('button', { name: 'Use the job title' }).click();
  await expect.poll(() => saved.at(-1)).toEqual({ section: 'level', data: { userId: trader.id } });
  await expect(card.getByText('Follows the job title in Contact details.')).toBeVisible();

  const title = page.getByLabel('Job title', { exact: true });
  await expect(title).toHaveValue('ICT');
  await title.selectOption({ label: 'Senior International Commodity Trader' });
  await expect(page.getByText('Sets the targets and commission in Sales performance.')).toBeVisible();
  await page.locator('#part-contact').getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => backend.accountChanges.find((c) => c.url === '/api/people')?.body).toMatchObject({ id: trader.id, jobTitle: 'Senior International Commodity Trader' });
});

test('nobody changes their own job title in My profile', async ({ page }) => {
  backend.people.find((p) => p.email === TRADER.email)!.jobTitle = 'International Commodity Trader';
  await backend.as(TRADER);
  await page.goto('/profile');
  const title = page.getByLabel('Job title', { exact: true });
  await expect(title).toHaveValue('International Commodity Trader');
  await expect(title).toBeDisabled();
  await page.getByLabel('Mobile', { exact: true }).fill('+48 600 111 222');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => backend.accountChanges.find((c) => c.url === '/api/people')?.body).toMatchObject({ mobile: '+48 600 111 222' });
  expect(backend.accountChanges.find((c) => c.url === '/api/people')!.body).not.toHaveProperty('jobTitle');
});

test('@phone the Settings tab fits a phone', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout only.');
  await backend.as(BOARD);
  await page.goto('/sales/settings');
  await expect(page.getByRole('form', { name: 'General' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});
