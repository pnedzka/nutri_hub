/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test';
import { BOARD, startBackend, type Backend } from './backend';

// Finishing touches (stage 4 of the review of the views, 23.12.2026, Claude Doc "Przegląd widoków Intranetu").

let backend: Backend;
test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  await backend.as(BOARD);
});

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const box = async (l: Locator) => (await l.boundingBox())!;

async function shot(page: Page, name: string) {
  if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png`, fullPage: true });
}

test('K9: the month switch of Sales leaderboard stands next to its title', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  for (const name of ['Sales leaderboard', 'Contracts']) {
    const widget = page.getByRole('region', { name, exact: true });
    const heading = await box(widget.getByRole('heading', { name }));
    const arrow = await box(widget.getByRole('button', { name: 'Previous month' }));
    expect(Math.abs(heading.y + heading.height / 2 - arrow.y - arrow.height / 2), name).toBeLessThan(4);
  }
  await shot(page, 'polish-home');
});

test('K13, W15: the menu shows every name whole and its group titles are dark enough', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  const menu = page.getByRole('navigation', { name: 'Apps' }).first();
  await expect(menu.getByRole('link', { name: 'HubSpot owner lookup' })).toBeVisible();
  // The signature generator is gone (Paweł, 23.12.2026): signatures are in My profile and User management.
  await expect(menu.getByRole('link', { name: 'E-mail signatures' })).toHaveCount(0);
  const cut = await menu.locator('span.truncate').evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent));
  expect(cut).toEqual([]);
  // #667080 on #F5F5F5 is 4.59:1; Tailwind's own gray-500 had 4.43:1.
  await expect(menu.locator('p').first()).toHaveCSS('color', 'rgb(102, 112, 128)');
});

test('K14: User management marks only the accounts that are not active', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/users');
  const table = page.getByRole('table');
  await expect(table.getByText(BOARD.name).first()).toBeVisible();
  await expect(table.getByText('Active', { exact: true })).toHaveCount(0);
  await shot(page, 'polish-users');
});

test('S10, K11: the signature preview on a phone shows the whole signature', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/profile');
  const card = page.getByTestId('signature-editor');
  const preview = card.getByTestId('signature-preview');
  await expect(preview.contentFrame().getByText(BOARD.name)).toBeVisible();
  for (const layout of await card.getByRole('radiogroup', { name: 'Signature layout' }).getByRole('radio').all()) {
    await layout.click();
    await expect
      .poll(() => preview.evaluate((el: HTMLIFrameElement) => {
        const width = el.clientWidth;
        return Math.max(...[...el.contentDocument!.body.querySelectorAll('td, img')].map((x) => x.getBoundingClientRect().right)) - width;
      }))
      .toBeLessThanOrEqual(1);
  }
  await expect(card.getByRole('button', { name: /Correct the details/ })).toHaveCSS('text-align', 'left');
  await card.scrollIntoViewIfNeeded();
  await shot(page, 'polish-signature-phone');
});

test('S8: "Import invoices" keeps its name on a phone', async ({ page }) => {
  await page.setViewportSize(PHONE);
  const period = { invoiceId: 'i1', invoiceNumber: 'TEST-1', periodStart: '2026-11-01', periodEnd: '2026-11-30', workingDays: 20, importedAt: '2026-12-01T09:00:00Z', sourceFileName: null };
  await page.route('**/api/admin/users?*resource=calls*', (route) => route.fulfill({ json: { periods: [period], period, people: [], comparison: [] } }));
  await page.goto('/calls');
  const button = page.getByRole('button', { name: 'Import invoices' });
  await expect(button).toBeVisible();
  expect((await box(button)).width).toBeGreaterThan(120);
  await shot(page, 'polish-calls-phone');
});

test('W14: files are chosen with our own button and listed before saving', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/recruitment/new');
  const cv = { name: 'cv-ewa.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') };
  await expect(page.getByText('Add files', { exact: true })).toBeVisible();
  await page.getByLabel('CV and other files').setInputFiles(cv);
  await expect(page.getByText('cv-ewa.pdf')).toBeVisible();
  await shot(page, 'polish-candidate-form');
  await page.getByRole('button', { name: 'Remove cv-ewa.pdf' }).click();
  await expect(page.getByText('cv-ewa.pdf')).toHaveCount(0);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1180, height: 820 } });
  test('T4: the org chart does not talk about the keyboard', async ({ page }) => {
    await page.goto('/team');
    await expect(page.getByText('Drag to move · zoom with the buttons')).toBeVisible();
    await expect(page.getByText(/Ctrl \+ scroll/)).toBeHidden();
    await shot(page, 'polish-orgchart-tablet');
  });
});
