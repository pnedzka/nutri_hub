/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { ADMINISTRATION, SIGNER, TRADER, TRADER_TWO, startBackend, type Backend, type TestPerson } from './backend';

// Client transfers (/client-transfers): a trader asks to take over a client found in HubSpot owner lookup, and the
// people who decide approve or reject it (Paweł, 7.12.2026: the same flow as in a contract).

let backend: Backend;
const OWNER_LOOKUP_TRADER: TestPerson = { ...TRADER, apps: ['owner-lookup'] };

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
  backend.hubspotCompanies.set(777, {
    companyId: 5, hubspotCompanyId: 777, companyName: 'Puls Nutrition Oy', country: 'FI', ownerEmail: TRADER_TWO.email, ownerName: TRADER_TWO.name, open: null,
  });
});

test('a trader asks from the link of HubSpot owner lookup, with a reason', async ({ page }) => {
  await backend.as(OWNER_LOOKUP_TRADER);
  await page.goto('/client-transfers?company=777');
  await expect(page.getByLabel('Company')).toContainText('Puls Nutrition Oy');
  await expect(page.getByLabel('Company')).toContainText(TRADER_TWO.name);
  const send = page.getByRole('button', { name: 'Send the request' });
  await expect(send).toBeDisabled();
  await page.getByLabel('Why should you take over this client?').fill('Their new buyer worked with me before');
  await send.click();
  await expect(page.getByRole('status', { name: 'Request' })).toContainText('administration or your manager decides');
  expect(backend.clientTransferPosts).toEqual([{ action: 'request', hubspotCompanyId: 777, reason: 'Their new buyer worked with me before' }]);
  // Listed as the trader's own request, without buttons to decide.
  const row = page.getByRole('listitem', { name: 'Request for Puls Nutrition Oy' });
  await expect(row).toContainText('Waiting for decision');
  await expect(row).toContainText('HubSpot owner lookup');
  await expect(row.getByRole('button', { name: 'Approve the move' })).toHaveCount(0);
});

test('a second request for the same client is not offered while one is open', async ({ page }) => {
  await backend.as(OWNER_LOOKUP_TRADER);
  await page.goto('/client-transfers?company=777');
  await page.getByLabel('Why should you take over this client?').fill('Long-time contact');
  await page.getByRole('button', { name: 'Send the request' }).click();
  await page.reload();
  await expect(page.getByRole('status', { name: 'Request' })).toContainText('already asked to take over this client');
  await expect(page.getByRole('button', { name: 'Send the request' })).toHaveCount(0);
});

test('the owner cannot ask for their own client', async ({ page }) => {
  await backend.as({ ...TRADER_TWO, apps: ['owner-lookup'] });
  await page.goto('/client-transfers?company=777');
  await expect(page.getByRole('status', { name: 'Request' })).toContainText('You are already the owner of this client.');
});

test('contract administration and the trader\'s manager approve; the new owner cannot', async ({ page }) => {
  await backend.as(OWNER_LOOKUP_TRADER);
  await page.goto('/client-transfers?company=777');
  await page.getByLabel('Why should you take over this client?').fill('Their new buyer worked with me before');
  await page.getByRole('button', { name: 'Send the request' }).click();
  await expect(page.getByRole('status', { name: 'Request' })).toBeVisible();

  // Tom's manager (Sam Signer) decides.
  await backend.as(SIGNER);
  await page.goto('/client-transfers');
  const row = page.getByRole('listitem', { name: 'Request for Puls Nutrition Oy' });
  await expect(page.getByRole('heading', { name: 'Waiting for your decision' })).toBeVisible();
  await row.getByLabel('Comment (optional)').fill('OK, agreed with Tia');
  await row.getByRole('button', { name: 'Approve the move' }).click();
  await expect(row).toContainText('Approved, HubSpot within 15 min');
  await expect(row).toContainText(`Approved by ${SIGNER.name}`);
  expect(backend.clientTransferPosts.at(-1)).toMatchObject({ action: 'decide', approve: true, comment: 'OK, agreed with Tia' });

  // Contract administration sees every request.
  await backend.as(ADMINISTRATION);
  await page.goto('/client-transfers');
  await expect(page.getByRole('heading', { name: 'All requests' })).toBeVisible();
  await expect(page.getByRole('listitem', { name: 'Request for Puls Nutrition Oy' })).toBeVisible();
});

test('a company not yet in the central database is explained', async ({ page }) => {
  await backend.as(OWNER_LOOKUP_TRADER);
  await page.goto('/client-transfers?company=999');
  await expect(page.getByRole('status', { name: 'Request' })).toContainText('not in the central database yet');
});
