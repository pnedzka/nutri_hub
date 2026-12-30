/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import type { ReportListItem, SalesReport, SalesReports, TeamFacts, TraderFacts } from '../shared/salesReports';
import { BOARD, startBackend, type Backend } from './backend';
import { BOARD_DATA } from './sales.fixture';

// Sales performance → Reports (4.12.2026): the board writes the monthly reports, corrects one, approves it and
// downloads the PDF. The repo is public: every name and number here is made up. The fake API below keeps the reports
// as the database functions do (a new generation replaces the text and goes back to draft).

let backend: Backend;
/** Holds the answer of report-generate back until the test lets it go. */
let hold: Promise<void> | null;
let posts: { section: string; data: Record<string, unknown> }[];

const TRADERS = [
  { employeeId: 1, fullName: 'Alice Alpha' },
  { employeeId: 2, fullName: 'Bob Beta' },
];

const period = { month: '2026-11-01', from: '2026-10-31T23:00:00Z', to: '2026-11-30T23:00:00Z', complete: true };

function traderFacts(employeeId: number, fullName: string): TraderFacts {
  return {
    period,
    trader: { employeeId, fullName, level: 'ICT', ownedCustomers: 12, emailDataSince: '2026-10-01', mailboxes: 1 },
    month: { contracts: 3, eur: 45000, kg: 6000, customers: 2, ownCustomersEur: 40000, otherCustomersEur: 5000, linesWithoutValue: 0, targetEur: null },
    previousMonth: { contracts: 2, eur: 30000, customers: 2 },
    monthly: [{ month: '2026-10-01', eur: 30000, contracts: 2, teamAvgEur: 28000 }, { month: '2026-11-01', eur: 45000, contracts: 3, teamAvgEur: 33000 }],
    customers: [
      { name: 'Example Foods Ltd', country: 'DE', contracts: 2, kg: 5000, eur: 40000, sharePct: 88.9, owned: true },
      { name: 'Sample Feed BV', country: 'NL', contracts: 1, kg: 1000, eur: 5000, sharePct: 11.1, owned: false },
    ],
    contracts: [],
    email: { sent: 120, ext_addresses: 40, threads_out: 60, threads_replied: 30, replied_pct: 50, customer_msgs: 50, answered: 40, answered_pct: 80, median_reply_h: 2.5, within24h_pct: 70 },
    teamEmail: { sent: 100, extAddresses: 35, repliedPct: 45, answeredPct: 75, medianReplyH: 4, within24hPct: 60, traders: 2 },
    emailCategories: {},
    threads: [],
    apex: [],
    alerts: [],
  };
}

const teamFacts: TeamFacts = {
  period,
  team: { contracts: 5, eur: 70000, customers: 4, previousEur: 50000, previousContracts: 4, targetEur: null, traders: 2 },
  monthly: [],
  traders: [],
  customers: [{ name: 'Example Foods Ltd', country: 'DE', contracts: 2, eur: 40000, traders: 'Alice Alpha' }],
  openOffers: [],
  apex: [],
  alerts: [],
};

function written(id: number, month: string, employeeId: number | null): SalesReport {
  const base = {
    id, month, employeeId, status: 'draft' as const, model: 'test', generatedAt: '2026-12-01T06:00:00Z', generatedBy: 'board@example.com',
    updatedAt: '2026-12-01T06:00:00Z', updatedBy: 'board@example.com', approvedAt: null, approvedBy: null,
  };
  if (employeeId == null) {
    return {
      ...base, scope: 'team', fullName: null, metrics: teamFacts,
      report: { rating: 'Dobry miesiąc zespołu.', intro: 'Zespół sprzedał więcej niż w październiku.', conclusions: ['Wniosek testowy.'], opportunities: [{ client: 'Sample Feed BV', trader: 'Bob Beta', topic: 'Białko, 5 t', value: '–', stage: 'Oferta wysłana' }], risks: ['Ryzyko testowe.'], recommendations: ['Krok testowy.'] },
    };
  }
  const name = TRADERS.find((t) => t.employeeId === employeeId)!.fullName;
  return {
    ...base, scope: 'trader', fullName: name, metrics: traderFacts(employeeId, name),
    report: {
      rating: `Dobry miesiąc: ${name} zamknął 3 kontrakty.`,
      summary: { contracts: '3 kontrakty za 45 000 EUR.', customers: 'Dwóch klientów.', market: 'Niemcy i Holandia.', emails: 'Szybkie odpowiedzi.', risks: 'Koncentracja na jednym kliencie.' },
      contractNotes: [],
      emailNotes: 'Odpowiada szybciej niż średnia zespołu.',
      apexNotes: 'Brak propozycji BID SELL w tym miesiącu.',
      pipeline: [{ client: 'Sample Feed BV', country: 'NL', topic: 'Białko, 5 t', stage: 'Oferta wysłana' }],
      lost: [],
      risks: ['Jeden klient to 89% sprzedaży.'],
      recommendations: ['Zadzwonić do Sample Feed BV w sprawie oferty.'],
    },
  };
}

async function fakeReports(page: Page) {
  posts = [];
  hold = null;
  const reports: SalesReport[] = [];
  let nextId = 1;
  await page.route(/\/api\/admin\/users\?resource=sales/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const reply = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (request.method() === 'GET') {
      const view = url.searchParams.get('view');
      if (view === 'reports') {
        const month = url.searchParams.get('month') ?? reports.at(-1)?.month ?? '2026-11-01';
        const list: ReportListItem[] = reports
          .filter((r) => r.month === month)
          .map((r) => ({ id: r.id, scope: r.scope, employeeId: r.employeeId, fullName: r.fullName, status: r.status, rating: r.report.rating, generatedAt: r.generatedAt, updatedAt: r.updatedAt, updatedBy: r.updatedBy, approvedAt: r.approvedAt, approvedBy: r.approvedBy }));
        const body: SalesReports = { month, months: [...new Set(reports.map((r) => r.month))], reports: list, traders: TRADERS };
        return reply(body);
      }
      if (view === 'report') {
        const r = reports.find((x) => x.id === Number(url.searchParams.get('id')));
        return r ? reply(r) : reply({ error: 'Report not found.' }, 404);
      }
      return reply(BOARD_DATA);
    }
    const body = request.postDataJSON() as { section: string; data: Record<string, unknown> };
    posts.push(body);
    if (body.section === 'report-generate') {
      await hold;
      const month = String(body.data.month);
      const employeeId = (body.data.employeeId as number | null) ?? null;
      const i = reports.findIndex((r) => r.month === month && r.employeeId === employeeId);
      const r = written(i >= 0 ? reports[i].id : nextId++, month, employeeId);
      if (i >= 0) reports[i] = r;
      else reports.push(r);
      return reply(r);
    }
    const r = reports.find((x) => x.id === Number(body.data.id))!;
    if (body.section === 'report-edit') Object.assign(r, { report: body.data.report, updatedBy: 'board@example.com' });
    if (body.section === 'report-approve') Object.assign(r, body.data.approved ? { status: 'approved', approvedBy: 'board@example.com', approvedAt: '2026-12-02T08:00:00Z' } : { status: 'draft', approvedBy: null, approvedAt: null });
    return reply(r);
  });
}

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  await fakeReports(page);
});

test('the board writes the month, corrects a report, approves it and downloads the PDF', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/sales');
  await page.getByRole('navigation', { name: 'Sales performance' }).getByRole('link', { name: 'Reports' }).click();
  await expect(page).toHaveURL(/\/sales\/reports$/);
  await expect(page.getByRole('heading', { name: 'Monthly reports' })).toBeVisible();
  await page.getByLabel('Month', { exact: true }).selectOption('2026-11-01');

  await page.getByRole('button', { name: 'Generate now' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Write' }).click();
  const table = page.getByRole('table');
  await expect(table.getByRole('link', { name: 'Team' })).toBeVisible();
  // Traders first, the team last (its report reads the traders' ratings).
  expect(posts.map((p) => p.data.employeeId)).toEqual([1, 2, null]);

  await table.getByRole('link', { name: 'Alice Alpha' }).click();
  // The rating is also in the list of reports (a table, on a phone a card); here the line at the top of the report.
  await expect(page.locator('p.font-semibold', { hasText: 'Dobry miesiąc: Alice Alpha zamknął 3 kontrakty.' })).toBeVisible();
  await expect(page.getByText('45 000 EUR').first()).toBeVisible();

  await page.getByRole('button', { name: 'Correct' }).click();
  await page.getByLabel('Rating (one line)').fill('Bardzo dobry miesiąc.');
  await page.getByLabel('Recommendations').fill('Pierwszy krok.\nDrugi krok.');
  await page.getByRole('button', { name: 'Save corrections' }).click();
  await expect(page.getByText('Bardzo dobry miesiąc.')).toBeVisible();
  const edit = posts.find((p) => p.section === 'report-edit')!;
  expect((edit.data.report as { recommendations: string[] }).recommendations).toEqual(['Pierwszy krok.', 'Drugi krok.']);

  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Approved', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Correct' })).toHaveCount(0);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PDF' }).click();
  expect((await download).suggestedFilename()).toBe('2026-11 Alice Alpha.pdf');
  // pdfmake writes into what it gets: the page keeps showing the report.
  await expect(page.getByText('Drugi krok.')).toBeVisible();
});

test('the month\'s reports download as one ZIP', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/sales/reports?month=2026-11-01');
  await page.getByRole('row', { name: /Bob Beta/ }).getByRole('button', { name: 'Generate' }).click();
  await expect(page.getByRole('table').getByRole('link', { name: 'Bob Beta' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'All as ZIP' }).click();
  expect((await download).suggestedFilename()).toBe('Raporty 2026-11.zip');
});

test('@phone the Reports tab fits a phone', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout only.');
  await backend.as(BOARD);
  await page.goto('/sales/reports?month=2026-11-01');
  await expect(page.getByRole('button', { name: 'Generate now' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});

// Review on a phone (29.12.2026, Paweł: "tables into cards"): the list of reports and the tables inside a report
// are cards on a phone, so nothing is cut off at the side.
test('@phone the list of reports and a report are cards on a phone', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout only.');
  await backend.as(BOARD);
  const cutOff = () =>
    page.evaluate(() => [...document.querySelectorAll('main .overflow-x-auto')].filter((e) => e.getClientRects().length > 0 && e.scrollWidth > e.clientWidth + 1).length);
  await page.goto('/sales/reports?month=2026-11-01');
  await page.getByRole('button', { name: 'Generate now' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Write' }).click();
  const alice = page.getByRole('listitem').filter({ hasText: 'Alice Alpha' });
  await expect(alice.getByText('Draft')).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  expect(await cutOff()).toBe(0);
  await alice.getByRole('link', { name: 'Alice Alpha' }).click();
  await expect(page.getByRole('heading', { name: /Alice Alpha/ }).first()).toBeVisible();
  await expect(page.getByText('Kontrakty i wyniki')).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  expect(await cutOff()).toBe(0);
  // A row of a table is a card: the client, then the numbers under their labels.
  const client = page.getByRole('listitem').filter({ hasText: 'Example Foods Ltd' }).first();
  await expect(client.getByText('Wolumen')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});

// 29.12.2026 (Paweł): while a report is written, a panel shows the progress, the part in hand and loading lines like in
// The Sims. The clock of the page is moved by hand, so the test does not wait a real minute.
test('@phone a report being written shows its progress next to the person', async ({ page }) => {
  await page.clock.install();
  await backend.as(BOARD);
  await page.goto('/sales/reports?month=2026-11-01');
  let answer = () => {};
  hold = new Promise((resolve) => (answer = resolve));
  await page.getByRole('button', { name: 'Generate', exact: true }).last().click();

  const bar = page.getByRole('progressbar', { name: 'Writing: Bob Beta' });
  await expect(bar).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('status').filter({ hasText: 'Writing the report: Bob Beta' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: /^Contracts and customers$/ })).toHaveAttribute('aria-current', 'step');
  await page.clock.runFor(36_000);
  await expect(bar).toHaveAttribute('aria-valuetext', /Apex proposals/);
  // Longer than expected: the bar waits below 100% for the answer.
  await page.clock.runFor(200_000);
  await expect(bar).toHaveAttribute('aria-valuenow', '98');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

  answer();
  await expect(bar).toHaveAttribute('aria-valuenow', '100');
  await page.clock.runFor(2_000);
  await expect(bar).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Bob Beta' })).toBeVisible();
});

test('writing the whole month counts the finished reports', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/sales/reports?month=2026-11-01');
  let answer = () => {};
  hold = new Promise((resolve) => (answer = resolve));
  await page.getByRole('button', { name: 'Generate now' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Write' }).click();
  await expect(page.getByText('Report 1 of 3: Alice Alpha')).toBeVisible();
  const first = answer;
  hold = new Promise((resolve) => (answer = resolve));
  first();
  await expect(page.getByText('Report 2 of 3: Bob Beta')).toBeVisible();
  expect(Number(await page.getByRole('progressbar').getAttribute('aria-valuenow'))).toBeGreaterThanOrEqual(33);
  answer();
  await expect(page.getByText('All reports are ready')).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveCount(0);
});

// 30.12.2026 (Paweł): the rating on the list did not suggest that there is a whole report to open.
test('@phone a written report has a visible way in, one not written has none', async ({ page }) => {
  await backend.as(BOARD);
  await page.goto('/sales/reports?month=2026-11-01');
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toHaveCount(3);
  await expect(page.getByRole('link', { name: 'Open report' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Generate', exact: true }).last().click();
  await expect(page.getByRole('link', { name: 'Open report' })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.getByRole('link', { name: 'Open report' }).click();
  await expect(page).toHaveURL(/\/sales\/reports\/\d+$/);
  await expect(page.getByText('Kontrakty i wyniki')).toBeVisible();
});
