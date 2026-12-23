/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { LOGISTICS, PACKING_SIGNER, SIGNER, TRADER, VIEW_PACKER, startBackend, type Backend } from './backend';

// Packing lists of sales contracts (Contracts → a contract → Shipments), in a real browser (see e2e/backend.ts).

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

const section = (page: Page, title: string) => page.locator('section').filter({ has: page.getByRole('heading', { name: title, exact: true }) });

async function completeIt(page: Page) {
  const loading = section(page, 'Place of loading');
  await loading.getByLabel('Name').fill('Example Warehouse');
  await loading.getByLabel('Street').fill('Magazynowa 1');
  await loading.getByLabel('City').fill('Rzeszów');
  await loading.getByLabel('Country').selectOption('PL');
  const transport = section(page, 'Transport');
  await transport.getByLabel('Carrier').fill('Example Logistics');
  await transport.getByLabel('Truck plate').fill('rz 12345');
  const goods = section(page, 'Goods');
  await goods.getByLabel('Country of origin').selectOption('NL');
  await goods.getByLabel('Batch (lot)').fill('LOT-1');
  await section(page, 'Pallets and marks').getByLabel('Pallets', { exact: true }).fill('0');
}

test('the trader prepares a packing list from the contract and the signer issues it', async ({ page }) => {
  backend.seed({ id: '12-S-TT-2026', status: 'signed', enovaOrder: 'ZK/1/2026' });
  await backend.as(TRADER);
  await page.goto('/contracts/12-S-TT-2026');
  const shipments = section(page, 'Shipments');
  await expect(shipments.getByText('No packing lists yet.')).toBeVisible();
  await shipments.getByRole('button', { name: 'New packing list' }).click();

  // The consignee is the buyer by name at the delivery address (the old intranet printed the city instead).
  const consignee = section(page, 'Consignee');
  await expect(consignee.getByLabel('Name')).toHaveValue('Acme Foods GmbH');
  await expect(consignee.getByLabel('City')).toHaveValue('Berlin');
  // What is left to ship: 1000 kg in 25 kg bags; the gross weight is suggested from the tare.
  const goods = section(page, 'Goods');
  await expect(goods.getByLabel('Packages', { exact: true })).toHaveValue('40');
  await expect(goods.getByLabel('Gross weight (kg)')).toHaveValue('1010');
  // What is missing shows after the first attempt to save, as in a contract (W13, 23.12.2026).
  await expect(page.getByText('Before it can be issued:')).toHaveCount(0);

  // A draft is saved without what is needed only to issue it.
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('heading', { name: 'Packing list PL-12-S-TT-2026-1' })).toBeVisible();
  await expect(page.getByText('Before it can be issued:')).toBeVisible();
  await completeIt(page);
  await expect(page.getByText('Before it can be issued:')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send for signature' }).last().click();
  await expect(page.getByText('Waiting for signature').first()).toBeVisible();
  expect(backend.packingLists[0].data.transport.vehiclePlate).toBe('RZ 12345');
  // The people who sign come from the server, not from the text (review of the views, 23.12.2026, B5).
  await expect(page.getByText(`Waiting for a signature: ${SIGNER.name} or ${PACKING_SIGNER.name}.`)).toBeVisible();

  await backend.as(SIGNER);
  await page.goto('/contracts/12-S-TT-2026/packing-lists/PL-12-S-TT-2026-1');
  await expect(section(page, 'Transport').getByLabel('Carrier')).toBeDisabled();
  await page.getByRole('button', { name: 'Sign and issue' }).click();
  await expect(page.getByText('Issued', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Download PDF' }).click();
  expect((await download).suggestedFilename()).toBe('PL-12-S-TT-2026-1.pdf');

  await page.goto('/contracts/12-S-TT-2026');
  await expect(section(page, 'Shipments').getByText('PL-12-S-TT-2026-1')).toBeVisible();
  await expect(section(page, 'History').getByText('Packing list signed and issued')).toBeVisible();
});

test('a packing list cannot ship far more than the contract', async ({ page }) => {
  backend.seed({ id: '12-S-TT-2026', status: 'signed' });
  await backend.as(TRADER);
  await page.goto('/contracts/12-S-TT-2026/packing-lists/new');
  await section(page, 'Goods').getByLabel('Packages', { exact: true }).fill('50');
  await section(page, 'Goods').getByLabel('Gross weight (kg)').fill('1265');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText(/more than the contract/).first()).toBeVisible();
  expect(backend.packingLists).toHaveLength(0);
});

test('packing lists wait for administration, and purchase contracts have none', async ({ page }) => {
  backend.seed({ id: '12-S-TT-2026', status: 'admin_review' });
  backend.seed({ id: '13-P-TT-2026', type: 'P', status: 'signed' });
  await backend.as(TRADER);
  await page.goto('/contracts/12-S-TT-2026');
  await expect(section(page, 'Shipments').getByText('once administration accepts the contract')).toBeVisible();
  await expect(page.getByRole('button', { name: 'New packing list' })).toHaveCount(0);
  await page.goto('/contracts/13-P-TT-2026');
  await expect(page.getByRole('heading', { name: 'Goods' })).toBeVisible();
  await expect(section(page, 'Shipments')).toHaveCount(0);
});

test('logistics with "Prepare packing lists" finds accepted sales contracts and prepares their packing lists', async ({ page }) => {
  backend.seed({ id: '12-S-TT-2026', status: 'signed' });
  backend.seed({ id: '13-S-TT-2026', status: 'admin_review', companyName: 'Waiting Ltd' });
  backend.seed({ id: '14-P-TT-2026', type: 'P', status: 'signed', companyName: 'Supplier Ltd' });
  await backend.as(LOGISTICS);
  await page.goto('/contracts');
  await page.getByRole('link', { name: 'To ship' }).click();
  await expect(page.getByText('12-S-TT-2026')).toBeVisible();
  await expect(page.getByText('Waiting Ltd')).toHaveCount(0);
  await expect(page.getByText('Supplier Ltd')).toHaveCount(0);
  await page.goto('/contracts/12-S-TT-2026');
  await section(page, 'Shipments').getByRole('button', { name: 'New packing list' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('heading', { name: 'Packing list PL-12-S-TT-2026-1' })).toBeVisible();
  expect(backend.packingLists[0].preparedBy.email).toBe(LOGISTICS.email);
  // Logistics corrects it, but does not sign it.
  await completeIt(page);
  await page.getByRole('button', { name: 'Send for signature' }).last().click();
  await expect(page.getByText('Waiting for signature').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Correct' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign and issue' })).toHaveCount(0);
});

test('logistics with "View contracts" and "Prepare packing lists" prepares packing lists, still without files', async ({ page }) => {
  backend.seed({ id: '12-S-TT-2026', status: 'signed' });
  await backend.as(VIEW_PACKER);
  await page.goto('/contracts');
  // It makes no contracts: it starts on the delivery plan, without My contracts or New contract.
  await expect(page.getByRole('link', { name: 'Deliveries' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'My contracts' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New contract' })).toHaveCount(0);
  await page.getByRole('link', { name: 'To ship' }).click();
  await expect(page.getByText('12-S-TT-2026')).toBeVisible();
  await page.goto('/contracts/12-S-TT-2026');
  await expect(section(page, 'Documents')).toHaveCount(0);
  await section(page, 'Shipments').getByRole('button', { name: 'New packing list' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('heading', { name: 'Packing list PL-12-S-TT-2026-1' })).toBeVisible();
  expect(backend.packingLists[0].preparedBy.email).toBe(VIEW_PACKER.email);
});

test('"Sign packing lists" finds accepted sales contracts and signs their packing lists, not the contracts', async ({ page }) => {
  backend.seed({ id: '12-S-TT-2026', status: 'signed' });
  backend.seed({ id: '13-S-TT-2026', status: 'signature', companyName: 'Unsigned Ltd' });
  await backend.as(TRADER);
  await page.goto('/contracts/12-S-TT-2026/packing-lists/new');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('heading', { name: 'Packing list PL-12-S-TT-2026-1' })).toBeVisible();
  await completeIt(page);
  await page.getByRole('button', { name: 'Send for signature' }).last().click();
  await expect(page.getByText('Waiting for signature').first()).toBeVisible();

  await backend.as(PACKING_SIGNER);
  await page.goto('/contracts');
  await page.getByRole('link', { name: 'To ship' }).click();
  await expect(page.getByText('12-S-TT-2026')).toBeVisible();
  // Settings: their own signature image for the PDF.
  await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible();
  await page.goto('/contracts/12-S-TT-2026/packing-lists/PL-12-S-TT-2026-1');
  await page.getByRole('button', { name: 'Sign and issue' }).click();
  await expect(page.getByText('Issued', { exact: true })).toBeVisible();
  // A contract waiting for a signature has no signing step for them.
  await page.goto('/contracts/13-S-TT-2026');
  await expect(page.getByRole('heading', { name: 'Goods' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign the contract' })).toHaveCount(0);
});

// Customer pickup (Paweł 18.12.2026): the buyer collects from our warehouse, so the packing list says EXW at the place
// of loading, without the delivery address and our transport.
test('a packing list of a customer pickup prints EXW at the place of loading, without the delivery address', async ({ page }) => {
  backend.seed({ id: '12-S-TT-2026', status: 'signed', enovaOrder: 'ZK/1/2026' });
  await backend.as(TRADER);
  await page.goto('/contracts/12-S-TT-2026');
  const shipping = section(page, 'Shipping details');
  await shipping.getByRole('button', { name: 'Add tracking, notes or pickup' }).click();
  await shipping.getByLabel(/Customer pickup/).check();
  await shipping.getByRole('button', { name: 'Save' }).click();
  await expect(shipping.getByText('Customer pickup from our warehouse')).toBeVisible();

  await section(page, 'Shipments').getByRole('button', { name: 'New packing list' }).click();
  await expect(section(page, 'Shipment').getByLabel(/Customer pickup/)).toBeChecked();
  const consignee = section(page, 'Consignee');
  await expect(consignee.getByLabel('Name')).toHaveValue('Acme Foods GmbH');
  await expect(consignee.getByLabel('City')).toHaveValue('');

  const loading = section(page, 'Place of loading');
  await loading.getByLabel('Name').fill('Example Warehouse');
  await loading.getByLabel('Street').fill('Magazynowa 1');
  await loading.getByLabel('City').fill('Rzeszów');
  await loading.getByLabel('Country').selectOption('PL');
  await expect(section(page, 'Shipment').getByText(/Incoterms 2020: EXW Rzeszów \(collected by the buyer\)/)).toBeVisible();
  const goods = section(page, 'Goods');
  await goods.getByLabel('Country of origin').selectOption('NL');
  await goods.getByLabel('Batch (lot)').fill('LOT-1');
  await section(page, 'Pallets and marks').getByLabel('Pallets', { exact: true }).fill('0');
  // No carrier, truck plate or delivery address needed.
  await expect(page.getByText('Before it can be issued:')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('heading', { name: 'Packing list PL-12-S-TT-2026-1' })).toBeVisible();
  expect(backend.packingLists[0].data.pickup).toBe(true);
});
