/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import type { ProductRegulatory } from '../shared/regulatory.ts';
import { PARTNER, TRADER, startBackend, type Backend } from './backend';

// Regulatory status (novel food, 11.12.2026): the warning and the required reason in a sales contract, and the page
// "Can I sell this in Poland?" (see e2e/backend.ts).

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

const section = (page: Page, title: string) => page.locator('section').filter({ has: page.getByRole('heading', { name: title, exact: true }) });

const FORBIDDEN: ProductRegulatory = {
  productId: 11,
  product: 'Whey protein concentrate 80%',
  status: 'forbidden',
  items: [{ substance: 'Cordyceps militaris', part: 'Mycelium and fruiting body', status: 'forbidden', note: null, source: 'eu_catalogue', confidence: 0.9, reason: null }],
  note: null,
  checkedAt: '2026-12-11T15:00:00Z',
};

async function fillSale(page: Page) {
  const buyer = section(page, 'Buyer');
  await buyer.getByLabel('Company name').fill('Acme Foods GmbH');
  await buyer.getByLabel('VAT ID').fill('DE123456789');
  await buyer.getByLabel('Street').fill('Hauptstrasse 1');
  await buyer.getByLabel('Postal code').fill('10115');
  await buyer.getByLabel('City').fill('Berlin');
  await buyer.getByLabel('Country').selectOption('DE');
  await buyer.getByLabel('Contact first name').fill('Anna');
  await buyer.getByLabel('Contact last name').fill('Schmidt');
  await buyer.getByLabel('E-mail').fill('anna@example.com');
  await buyer.getByLabel('Phone').fill('+49 30 123456');
  // A product from the catalogue: the suggestions load first, then the name picks one (productId).
  const product = page.getByRole('combobox', { name: 'Product', exact: true });
  await product.fill('Whey');
  await expect(page.locator('datalist#products-0 option')).toHaveCount(1);
  await product.fill('Whey protein concentrate 80%');
  await page.getByRole('textbox', { name: 'Quantity' }).fill('1000');
  await page.getByRole('textbox', { name: 'Unit price' }).fill('4,25');
  await page.getByRole('button', { name: 'Same address as the buyer' }).click();
  await section(page, 'Delivery').getByLabel('Delivery from').fill('2026-12-01');
}

test('a product not allowed in the EU: the sales contract warns, needs a reason and keeps it', async ({ page }) => {
  // React's duplicate key warning (17.12.2026): the contract page had two blocks with the same empty key.
  const keyWarnings: string[] = [];
  page.on('console', (m) => {
    if (m.text().includes('same key')) keyWarnings.push(m.text());
  });
  backend.regulatory.set(11, FORBIDDEN);
  await backend.as(TRADER);
  await page.goto('/contracts/new');
  await fillSale(page);
  const goods = section(page, 'Goods');
  await expect(goods.getByText('Not allowed in EU')).toBeVisible();
  const alert = goods.getByRole('alert');
  await expect(alert).toContainText('Whey protein concentrate 80% is not allowed in the EU as food');
  await expect(alert).toContainText('Cordyceps militaris (mycelium and fruiting body) is a novel food not authorised in the EU.');

  // Without a reason nothing is sent.
  await page.getByRole('button', { name: 'Generate and send to administration' }).click();
  await expect(alert.getByText('Write the reason before you send the contract.')).toBeVisible();
  expect(backend.posts.some((p) => p.action === 'create')).toBe(false);

  await alert.getByLabel('Why are you making this contract? (required)').fill('Export to the USA');
  await page.getByRole('button', { name: 'Generate and send to administration' }).click();
  await expect(page).toHaveURL(/\/contracts\/\d+-S-TT-2026$/);
  const sent = backend.posts.find((p) => p.action === 'create') as { contract: { regulatoryReason: string } };
  expect(sent.contract.regulatoryReason).toBe('Export to the USA');
  await expect(page.getByRole('note').filter({ hasText: 'not allowed in the EU' })).toContainText('Reason from the trader: Export to the USA');
  expect(keyWarnings).toEqual([]);

  // The product card lists the reason with a link to the contract (17.12.2026).
  const contractUrl = new URL(page.url()).pathname;
  await page.goto('/regulatory/products/11');
  const reasons = page.getByTestId('product-reasons');
  await expect(reasons).toContainText('Export to the USA');
  await expect(reasons.getByRole('link')).toHaveAttribute('href', contractUrl);
});

test('an allowed product shows a green badge and no warning', async ({ page }) => {
  backend.regulatory.set(11, { ...FORBIDDEN, status: 'allowed', items: [] });
  await backend.as(TRADER);
  await page.goto('/contracts/new');
  await fillSale(page);
  const goods = section(page, 'Goods');
  await expect(goods.getByText('Allowed', { exact: true })).toBeVisible();
  await expect(goods.getByRole('alert')).toHaveCount(0);
});

test('Regulatory status: our products with the reason for each', async ({ page }) => {
  backend.regulatory.set(11, FORBIDDEN);
  backend.regulatory.set(12, { ...FORBIDDEN, productId: 12, product: 'Pea protein isolate', status: 'not_applicable', items: [] });
  await backend.as(TRADER);
  await page.goto('/regulatory/products');
  await expect(page.getByRole('heading', { name: 'Regulatory status' })).toBeVisible();
  const rows = page.getByRole('row');
  await expect(rows.filter({ hasText: 'Whey protein concentrate 80%' })).toContainText('Not allowed in EU');
  await expect(rows.filter({ hasText: 'Pea protein isolate' })).toContainText('Allowed');
  await page.getByLabel('Status of our products').fill('pea');
  await expect(rows.filter({ hasText: 'Whey protein' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Restrictions' }).click();
  await expect(page.getByText('Yohimbe bark and its preparations (Pausinystalia yohimbe)')).toBeVisible();
  await expect(page.getByText('Kava (Piper methysticum)')).toBeVisible();
  await expect(page.getByText('Not allowed in Poland')).toBeVisible();
});

test('Check: any ingredient against the sources, banned only in Poland', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/regulatory');
  await page.getByLabel('Can I sell this in Poland?').fill('kava');
  const head = page.getByTestId('reg-headline');
  await expect(head).toContainText('Not allowed in Poland');
  await expect(page.getByText('Dz.U. 2024 poz. 420, annex item 9')).toBeVisible();
  // A ban decides it: no need to ask Claude.
  await expect(head.getByRole('button', { name: /Ask Claude/ })).toHaveCount(0);
});

test('Check: a name no source lists is not "allowed" and Claude can read it', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/regulatory');
  await page.getByLabel('Can I sell this in Poland?').fill('moringa');
  const head = page.getByTestId('reg-headline');
  await expect(head).toContainText('No entry found');
  await expect(head).toContainText('does not mean it is allowed');
  await head.getByRole('button', { name: /Ask Claude/ }).click();
  const reading = page.getByTestId('reg-assessment');
  await expect(reading).toContainText('Unclear');
  await expect(reading).toContainText('Which part of the plant is used?');
});

test('Check: a species with different parts shows each entry', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/regulatory');
  await page.getByLabel('Can I sell this in Poland?').fill('cordyceps');
  await expect(page.getByTestId('reg-headline')).toContainText('Not allowed in EU');
  await expect(page.getByText('Ophiocordyceps sinensis')).toBeVisible();
  await expect(page.getByText('Not novel in food supplements only')).toBeVisible();
});

test('Our products: a row opens the product card with the Latin name finder, the sources and the contracts', async ({ page }) => {
  backend.regulatory.set(11, { ...FORBIDDEN, product: 'L-Theanine 98%', items: [{ ...FORBIDDEN.items[0], substance: 'L-Theanine', reason: 'L-Theanine listed as forbidden' }] });
  backend.productContracts.set(11, [
    { id: '3-S-TT-2026', inHub: true, type: 'S', status: 'client_signed', date: '2026-07-08T10:00:00Z', quantityKg: 75, company: 'Acme Foods GmbH', trader: 'Tom Trader', ownerEmail: TRADER.email },
    { id: '121-P-MN-2025', inHub: false, type: 'P', status: 'Approved', date: '2025-08-03T10:00:00Z', quantityKg: 1800, company: 'Supplier Ltd', trader: 'Tia Trade', ownerEmail: 'tia.trade@example.com' },
  ]);
  await backend.as(TRADER);
  await page.goto('/regulatory/products');
  await page.getByRole('row').filter({ hasText: 'L-Theanine 98%' }).getByText('Not allowed in EU').click();
  await expect(page).toHaveURL(/\/regulatory\/products\/11$/);
  const card = page.getByTestId('product-card');
  await expect(page.getByRole('heading', { level: 1, name: 'L-Theanine 98%' })).toBeVisible();
  await expect(card).toContainText('Not allowed in EU');
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Our products' })).toBeVisible();
  await expect(page.getByTestId('product-sources')).toContainText('L-Theanine listed as forbidden');

  // A trader sees only their own contracts; the others are only counted.
  const contracts = page.getByTestId('product-contracts');
  await expect(contracts.getByRole('link', { name: /3-S-TT-2026/ })).toHaveAttribute('href', '/contracts/3-S-TT-2026');
  await expect(contracts).not.toContainText('121-P-MN-2025');
  await expect(contracts).toContainText('1 contract of other traders with this product is not shown.');

  // Claude suggests the Latin name, then reads exactly that form.
  const latin = page.getByTestId('product-latin');
  await latin.getByRole('button', { name: 'Find the Latin name' }).click();
  await expect(latin.getByLabel('Latin name')).toHaveValue('Camellia sinensis');
  await expect(latin.getByLabel('Part')).toHaveValue('leaf');
  await expect(page.getByTestId('product-suggest-hint')).toContainText('fermentation');
  await latin.getByRole('button', { name: 'Check this form' }).click();
  await expect(page.getByTestId('reg-assessment')).toContainText('Unclear');
  await expect(page.getByTestId('product-codes')).toContainText('no enova code yet');

  // The supplier questions go to the clipboard in one text (17.12.2026).
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByTestId('supplier-questions').getByRole('button', { name: 'Copy questions' }).click();
  await expect(page.getByText('Questions copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    'Questions about L-Theanine 98%:\n1. What is the Latin name of the species?\n2. Which part of the plant is used?',
  );
});

test('Product card: an administrator sees every contract, an old one opens in Archive', async ({ page }) => {
  backend.regulatory.set(11, FORBIDDEN);
  backend.productContracts.set(11, [
    { id: '121-P-MN-2025', inHub: false, type: 'P', status: 'Approved', date: '2025-08-03T10:00:00Z', quantityKg: 1800, company: 'Supplier Ltd', trader: 'Tia Trade', ownerEmail: 'tia.trade@example.com' },
  ]);
  await backend.as(PARTNER);
  await page.goto('/regulatory/products/11');
  const contracts = page.getByTestId('product-contracts');
  await expect(contracts.getByRole('link', { name: /121-P-MN-2025/ })).toHaveAttribute('href', '/contracts/archive/121-P-MN-2025');
  await expect(contracts).toContainText('1.8 t');
  await expect(contracts).toContainText('Purchase');
  await expect(contracts).not.toContainText('not shown');
});

test('Product card: the status history for everyone, open BID BUY tickets only for Purchase (17.12.2026)', async ({ page }) => {
  backend.regulatory.set(11, FORBIDDEN);
  backend.productHistory.set(11, [
    { status: 'forbidden', previousStatus: 'pending', items: FORBIDDEN.items, note: null, at: '2026-12-16T10:00:00Z' },
    { status: 'pending', previousStatus: null, items: [], note: 'Confirm the part of the fungus with the supplier.', at: '2026-12-11T10:00:00Z' },
  ]);
  backend.productTickets.set(11, [{ id: 587, stage: 'sourcing', createdAt: '2026-12-15T09:00:00Z', customer: 'Acme Foods GmbH', quantityKg: 500, check: 'forbidden' }]);

  await backend.as(TRADER);
  await page.goto('/regulatory/products/11');
  const history = page.getByTestId('product-history');
  await expect(history).toContainText('changed 16 Dec 2026');
  await expect(history).toContainText('Cordyceps militaris (mycelium and fruiting body) is a novel food not authorised in the EU.');
  await expect(history).toContainText('first recorded 11 Dec 2026');
  await expect(history).toContainText('Confirm the part of the fungus with the supplier.');
  await expect(page.getByTestId('product-tickets')).toHaveCount(0);

  await backend.as(PARTNER);
  await page.goto('/regulatory/products/11');
  const tickets = page.getByTestId('product-tickets');
  await expect(tickets.getByRole('link', { name: /BID-0587/ })).toHaveAttribute('href', '/purchase?card=BID-0587');
  await expect(tickets).toContainText('Sourcing');
  await expect(tickets).toContainText('Acme Foods GmbH');
  await expect(tickets).toContainText('Regulatory: Not allowed');
});

test('Changes in sources: new acts with what they do and our products (30.12.2026)', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/regulatory/changes');
  const act = page.getByRole('article', { name: 'Reg. (EU) 2026/2761' });
  await expect(act.getByText('Banned', { exact: true })).toBeVisible();
  await expect(act.getByText(/applies from 3 Jan 2027/)).toBeVisible();
  await expect(act.getByRole('link', { name: 'Senna leaf extract' })).toHaveAttribute('href', '/regulatory/products/11');
  await expect(page.getByRole('article', { name: 'Reg. (EU) 2026/2715' }).getByText('None of our products.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'EU novel food catalogue' })).toBeVisible();
});
