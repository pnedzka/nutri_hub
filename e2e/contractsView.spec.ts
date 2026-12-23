/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { BOARD, TRADER, VIEWER, sampleContract, startBackend, type Backend } from './backend';

// View contracts (read only, Paweł 9.12.2026): logistics sees every contract and its shipments, without files or steps.

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

/** A day counted from today, yyyy-mm-dd (local time, as the page counts it). */
const dayFromToday = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const withDelivery = (dateFrom: string, dateTo: string) => {
  const { data } = sampleContract({ id: 'x' });
  return { ...data, delivery: { ...data.delivery, dateFrom, dateTo } };
};

const section = (page: Page, title: string) => page.locator('section').filter({ has: page.getByRole('heading', { name: title, exact: true }) });

test('logistics with "View contracts" sees every contract without files and changes nothing', async ({ page }) => {
  backend.seed({ id: '12-S-TT-2026', status: 'signed', clientScan: null });
  backend.seed({ id: '13-S-TT-2026', status: 'admin_review', companyName: 'Waiting Ltd' });
  backend.seed({ id: '14-P-TT-2026', type: 'P', status: 'signed', companyName: 'Supplier Ltd' });
  await backend.as(VIEWER);
  await page.goto('/contracts/all');

  // Every contract, also the ones still waiting and the purchases; no new contracts. The archive is there (Paweł
  // 16.12.2026), without files.
  await expect(page.getByRole('link', { name: 'All contracts' })).toBeVisible();
  await expect(page.getByText('Waiting Ltd')).toBeVisible();
  await expect(page.getByText('Supplier Ltd')).toBeVisible();
  await expect(page.getByRole('link', { name: 'My contracts' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Archive (old intranet)' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New contract' })).toHaveCount(0);

  await page.goto('/contracts/12-S-TT-2026');
  await expect(page.getByRole('heading', { name: 'Acme Foods GmbH' })).toBeVisible();
  await expect(section(page, 'Shipments')).toBeVisible();
  // No PDFs, no steps.
  await expect(section(page, 'Documents')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /PDF/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create similar' })).toHaveCount(0);
  await expect(section(page, 'Shipments').getByRole('button', { name: 'New packing list' })).toHaveCount(0);
  expect(backend.posts).toEqual([]);
});

test('logistics starts on the delivery plan: overdue, this week and later, outgoing and incoming', async ({ page }) => {
  backend.seed({ id: '20-S-TT-2026', status: 'signed', companyName: 'Late Foods', enovaOrder: 'ZO/0001/12/2026', data: withDelivery(dayFromToday(-10), dayFromToday(-3)) });
  backend.seed({ id: '21-S-TT-2026', status: 'admin_review', companyName: 'Today Foods', data: withDelivery(dayFromToday(0), dayFromToday(0)) });
  backend.seed({ id: '22-P-TT-2026', type: 'P', status: 'signed', companyName: 'Supplier Ltd', data: withDelivery(dayFromToday(60), dayFromToday(70)) });
  backend.seed({ id: '23-S-TT-2026', status: 'cancelled', companyName: 'Cancelled Ltd', data: withDelivery(dayFromToday(0), dayFromToday(0)) });
  await backend.as(VIEWER);
  await page.goto('/contracts');

  await expect(page.getByRole('link', { name: 'Deliveries' })).toBeVisible();
  const overdue = page.getByRole('region', { name: 'Overdue' });
  await expect(overdue.getByText('Late Foods')).toBeVisible();
  await expect(overdue.getByText('No packing list yet')).toBeVisible();
  // Where from and where to, with the country (Paweł, 9.12.2026).
  await expect(overdue.getByText('Nutri Partners', { exact: true })).toBeVisible();
  await expect(overdue.getByText('· Berlin, Germany')).toBeVisible();
  // The enova order number on the list (Paweł, 9.12.2026).
  await expect(overdue.getByText('Enova ZO/0001/12/2026')).toBeVisible();
  await expect(page.getByRole('region', { name: 'This week' }).getByText('Enova number not entered yet')).toBeVisible();
  await expect(page.getByRole('region', { name: 'This week' }).getByText('Today Foods')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Later' }).getByText('Supplier Ltd')).toBeVisible();
  await expect(page.getByText('Incoming').first()).toBeVisible();
  await expect(page.getByText('Cancelled Ltd')).toHaveCount(0);

  // Only incoming goods; then a search.
  await page.getByRole('button', { name: 'Incoming (purchases)' }).click();
  await expect(page.getByText('Late Foods')).toHaveCount(0);
  await expect(page.getByText('Supplier Ltd')).toBeVisible();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  // The search looks in every field as you type (Paweł, 9.12.2026), and says where a hidden word was found.
  await page.getByLabel('Search deliveries').fill('zo/0001');
  await expect(page.getByText('Late Foods')).toBeVisible();
  await expect(page.getByText('Today Foods')).toHaveCount(0);
  await page.getByLabel('Search deliveries').fill('late big bags');
  await expect(page.getByText('Late Foods')).toBeVisible();
  await expect(page.getByTestId('search-match')).toHaveText('Product notes: Big bags');
  await expect(page.getByText('Today Foods')).toHaveCount(0);
  await page.getByLabel('Search deliveries').fill('today');
  await expect(page.getByText('Today Foods')).toBeVisible();
  await expect(page.getByText('Late Foods')).toHaveCount(0);

  await page.getByText('Today Foods').click();
  await expect(page).toHaveURL(/\/contracts\/21-S-TT-2026$/);
});

test('logistics adds tracking and notes; the trader sees them in the contract and may change them', async ({ page }) => {
  backend.seed({ id: '30-S-TT-2026', status: 'signed', companyName: 'Track Foods', data: withDelivery(dayFromToday(2), dayFromToday(3)) });
  await backend.as(VIEWER);
  await page.goto('/contracts/30-S-TT-2026');

  const shipping = section(page, 'Shipping details');
  await expect(shipping.getByText('No tracking or notes yet.')).toBeVisible();
  await shipping.getByRole('button', { name: 'Add tracking, notes or pickup' }).click();
  await shipping.getByLabel('Tracking link').fill('example.com/track');
  await shipping.getByLabel('Tracking number').fill('1Z999AA10123456784');
  await shipping.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Enter the tracking link as a web address (https://…).')).toBeVisible();
  await shipping.getByLabel('Tracking link').fill('https://track.example.com/1Z999AA10123456784');
  await shipping.getByLabel('Notes').fill('Ramp 3, call the driver an hour before.');
  await shipping.getByRole('button', { name: 'Save' }).click();
  await expect(shipping.getByText('1Z999AA10123456784', { exact: true })).toBeVisible();
  await expect(shipping.getByRole('link', { name: 'https://track.example.com/1Z999AA10123456784' })).toHaveAttribute('href', 'https://track.example.com/1Z999AA10123456784');
  await expect(shipping.getByText('Updated by Vic Viewer')).toBeVisible();
  // Saved apart from the contract: the approval stays.
  await expect(page.getByText('Signed by Nutri Partners').first()).toBeVisible();

  // In the delivery plan, and found by the notes.
  await page.goto('/contracts');
  await expect(page.getByText('Tracking 1Z999AA10123456784')).toBeVisible();
  await page.getByLabel('Search deliveries').fill('ramp');
  await expect(page.getByTestId('search-match')).toContainText('Shipping notes');

  // The trader, author of the contract, sees them and may change them too (Paweł 9.12.2026).
  await backend.as(TRADER);
  await page.goto('/contracts/30-S-TT-2026');
  await expect(section(page, 'Shipping details').getByText('Ramp 3, call the driver an hour before.')).toBeVisible();
  await expect(section(page, 'Shipping details').getByRole('button', { name: 'Edit shipping details' })).toBeVisible();
});

// Customer pickup (Paweł 18.12.2026): the customer collects from our warehouse, so the destination does not matter.
test('logistics marks a sale as collected by the customer; the delivery plan drops the destination', async ({ page }) => {
  backend.seed({ id: '33-S-TT-2026', status: 'signed', companyName: 'Pickup Foods', data: withDelivery(dayFromToday(2), dayFromToday(3)) });
  await backend.as(VIEWER);
  await page.goto('/contracts/33-S-TT-2026');

  const shipping = section(page, 'Shipping details');
  await shipping.getByRole('button', { name: 'Add tracking, notes or pickup' }).click();
  await shipping.getByLabel(/Customer pickup/).check();
  await shipping.getByRole('button', { name: 'Save' }).click();
  await expect(shipping.getByText('Customer pickup from our warehouse')).toBeVisible();
  await expect(page.getByText('Signed by Nutri Partners').first()).toBeVisible();

  await page.goto('/contracts');
  const row = page.getByRole('link', { name: /33-S-TT-2026/ });
  await expect(row.getByText('Customer pickup', { exact: true })).toBeVisible();
  await expect(row.getByText('· collects from our warehouse')).toBeVisible();
  await page.getByLabel('Search deliveries').fill('pickup');
  await expect(page.getByText('Pickup Foods')).toBeVisible();

  // Unticked, the buyer's address is back.
  await page.goto('/contracts/33-S-TT-2026');
  await section(page, 'Shipping details').getByRole('button', { name: 'Edit shipping details' }).click();
  await section(page, 'Shipping details').getByLabel(/Customer pickup/).uncheck();
  await section(page, 'Shipping details').getByRole('button', { name: 'Save' }).click();
  await expect(section(page, 'Shipping details').getByText('No tracking or notes yet.')).toBeVisible();
});

// Deliveries widget on the home page (Paweł 9.12.2026, "widget dla logistyki").
test('logistics sees the overdue and this week\'s deliveries on the home page; traders do not', async ({ page }) => {
  backend.seed({ id: '30-S-TT-2026', status: 'signed', companyName: 'Late Foods', enovaOrder: 'ZO/0030/12/2026', data: withDelivery(dayFromToday(-10), dayFromToday(-3)) });
  backend.seed({ id: '31-S-TT-2026', status: 'signed', companyName: 'Today Foods', data: withDelivery(dayFromToday(0), dayFromToday(0)) });
  backend.seed({ id: '32-P-TT-2026', type: 'P', status: 'signed', companyName: 'Far Supplier', data: withDelivery(dayFromToday(90), dayFromToday(95)) });
  await backend.as(VIEWER);
  await page.goto('/');

  const widget = page.getByRole('region', { name: 'Deliveries' });
  await expect(widget.getByRole('link', { name: /Overdue\s*1\s*delivery/ })).toBeVisible();
  await expect(widget.getByRole('link', { name: /This week\s*1\s*delivery/ })).toBeVisible();
  const list = widget.getByRole('list', { name: 'Overdue and this week' });
  await expect(list.getByText(/Late Foods/)).toBeVisible();
  await expect(list.getByText(/Enova ZO\/0030\/12\/2026/).filter({ visible: true })).toBeVisible();
  await expect(list.getByText(/Today Foods/)).toBeVisible();
  await expect(widget.getByText('Far Supplier')).toHaveCount(0);

  // A row opens the contract; a counter opens Deliveries (for View contracts only: the start of Contracts).
  await list.getByRole('link', { name: /Late Foods/ }).click();
  await expect(page).toHaveURL(/\/contracts\/30-S-TT-2026$/);
  await page.goto('/');
  await widget.getByRole('link', { name: /Overdue/ }).click();
  await expect(page).toHaveURL(/\/contracts$/);
  await expect(page.getByRole('region', { name: 'Overdue' }).getByText('Late Foods')).toBeVisible();

});

// A late sale stays overdue until Nutri Partners signs its packing list (Paweł 22.12.2026).
test('a late sale leaves Overdue once its packing list is signed, not when it is saved or sent for signature', async ({ page }) => {
  backend.seed({ id: '60-S-TT-2026', status: 'signed', companyName: 'Late Foods', data: withDelivery(dayFromToday(-10), dayFromToday(-3)) });
  const data = { shipmentDate: dayFromToday(0), lines: [{ contractLine: 0, packages: 40, netPerPackageKg: 25 }] };
  const list = { id: 'PL-60-S-TT-2026-1', contractId: '60-S-TT-2026', status: 'draft', data } as unknown as Backend['packingLists'][number];
  backend.packingLists.push(list);
  await backend.as(VIEWER);
  const widget = page.getByRole('region', { name: 'Deliveries' });
  const overdue = page.getByRole('region', { name: 'Overdue' });
  for (const status of ['draft', 'signature'] as const) {
    list.status = status;
    await page.goto('/');
    await expect(widget.getByRole('link', { name: /Overdue\s*1\s*delivery/ })).toBeVisible();
    await expect(widget.getByText('Packed 100%, not signed yet')).toBeVisible();
    await page.goto('/contracts');
    await expect(overdue.getByText('Late Foods')).toBeVisible();
    await expect(overdue.getByText('In packing lists 100% · not signed yet')).toBeVisible();
  }
  list.status = 'issued';
  await page.goto('/');
  await expect(widget.getByRole('link', { name: /Overdue\s*0\s*deliveries/ })).toBeVisible();
  await page.goto('/contracts');
  await page.getByRole('button', { name: 'Show shipped and past (1)' }).click();
  await expect(page.getByRole('region', { name: 'Shipped or past' }).getByText('In packing lists 100% · 1 issued')).toBeVisible();
  await expect(overdue).toHaveCount(0);
});

// Traders (Paweł 10.12.2026): the widget and the Deliveries tab, with their own contracts only.
test('a trader sees the deliveries of their own contracts only, on the home page and in Contracts', async ({ page }) => {
  backend.seed({ id: '40-S-TT-2026', status: 'signed', companyName: 'My Late Client', data: withDelivery(dayFromToday(-10), dayFromToday(-3)) });
  backend.seed({ id: '41-S-XX-2026', status: 'signed', companyName: 'Someone Elses Client', ownerEmail: 'x.other@nutripartners.co', ownerName: 'Xavier Other', createdByEmail: 'x.other@nutripartners.co', data: withDelivery(dayFromToday(0), dayFromToday(0)) });
  await backend.as({ ...TRADER, apps: ['contracts', 'leave', 'news'] });
  await page.goto('/');

  const widget = page.getByRole('region', { name: 'My deliveries' });
  await expect(widget.getByText(/My Late Client/)).toBeVisible();
  await expect(widget.getByText('Your contracts only.', { exact: false })).toBeVisible();
  await expect(widget.getByText(/Someone Elses Client/)).toHaveCount(0);
  await expect(widget.getByRole('link', { name: /This week\s*0\s*deliveries/ })).toBeVisible();

  await page.goto('/contracts');
  await page.getByRole('link', { name: 'Deliveries' }).click();
  await expect(page).toHaveURL(/\/contracts\/deliveries$/);
  await expect(page.getByText('Your contracts of the last 12 months', { exact: false })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Overdue' }).getByText('My Late Client')).toBeVisible();
  await expect(page.getByText('Someone Elses Client')).toHaveCount(0);
});

// Phone (Paweł 11.12.2026, "coś się nam rozjechało"): with Contracts and the leaderboard, Deliveries goes under Contracts
// in one column. A long row (company, Enova number) must be cut with "…", not widen the page off the screen.
test('@phone the home page with Deliveries under Contracts is no wider than a phone screen', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phone layout only.');
  backend.seed({
    id: '50-S-TT-2026', status: 'signed', companyName: 'A Very Long Company Name Of A Food Ingredients Distributor GmbH & Co. KG',
    enovaOrder: 'ZO/0050/12/2026', data: withDelivery(dayFromToday(-10), dayFromToday(-3)),
  });
  await backend.as(BOARD);
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Deliveries' }).getByText(/A Very Long Company/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Contracts' })).toBeVisible();
  // The Enova number has its own line on a phone, so the long name does not cut it off.
  await expect(page.getByRole('region', { name: 'Deliveries' }).getByText('Enova ZO/0050/12/2026', { exact: true }).filter({ visible: true })).toBeVisible();
  // On a phone the browser widens the page to its content, so compare with the screen, not with window.innerWidth.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});
