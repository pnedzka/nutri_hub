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

// Hand over own clients (Paweł, 17.12.2026: Michał Roman gives his clients to traders himself, without approval).
test.describe('hand over own clients', () => {
  const GIVER: TestPerson = { ...TRADER_TWO, apps: ['owner-lookup', 'client-handover'] };

  test.beforeEach(() => {
    backend.hubspotCompanies.set(778, {
      companyId: 6, hubspotCompanyId: 778, companyName: 'Acme Proteins GmbH', country: 'DE', ownerEmail: TRADER_TWO.email, ownerName: TRADER_TWO.name, open: null,
    });
    backend.hubspotOwners.push(TRADER.email, TRADER_TWO.email);
  });

  test('the owner picks clients and the new owner; the move is approved at once', async ({ page }) => {
    await backend.as(GIVER);
    await page.goto('/client-transfers');
    const card = page.getByLabel('Hand over your clients');
    await expect(card.getByText('Puls Nutrition Oy')).toBeVisible();
    await page.getByLabel('Your clients', { exact: true }).fill('acme');
    await expect(card.getByText('Puls Nutrition Oy')).toHaveCount(0);
    await card.getByText('Acme Proteins GmbH').click();
    await page.getByLabel('Your clients', { exact: true }).fill('');
    await card.getByText('Puls Nutrition Oy').click();
    const send = card.getByRole('button', { name: 'Hand over 2 clients' });
    await expect(send).toBeDisabled();
    await page.getByLabel('New owner', { exact: true }).selectOption({ label: TRADER.name });
    await page.getByLabel('Note for the new owner (optional)').fill('They order every quarter');
    await send.click();
    await page.getByRole('button', { name: 'Hand over', exact: true }).click();
    expect(backend.clientTransferPosts.at(-1)).toEqual({ action: 'handover', hubspotCompanyIds: [778, 777], toEmail: TRADER.email, reason: 'They order every quarter' });
    const row = page.getByRole('listitem', { name: 'Request for Puls Nutrition Oy' });
    await expect(row).toContainText('Approved, HubSpot within 15 min');
    await expect(row).toContainText('handed over by the owner');
    await expect(row).toContainText(`Handed over by ${TRADER_TWO.name}`);
    // Already moving: it cannot be chosen again.
    await expect(card.getByText(`Moving to ${TRADER.name}`).first()).toBeVisible();
  });

  test('without the permission there is no hand-over, and the owner\'s link says so', async ({ page }) => {
    await backend.as({ ...TRADER_TWO, apps: ['owner-lookup'] });
    await page.goto('/client-transfers?company=777');
    await expect(page.getByRole('status', { name: 'Request' })).toContainText('You are already the owner of this client.');
    await expect(page.getByLabel('New owner', { exact: true })).toHaveCount(0);
  });

  test('the owner\'s link from HubSpot owner lookup finds the client in the hand-over', async ({ page }) => {
    await backend.as(GIVER);
    await page.goto('/client-transfers?company=778');
    await expect(page.getByRole('status', { name: 'Request' })).toContainText('This is your client');
    await expect(page.getByLabel('Your clients', { exact: true })).toHaveValue('Acme Proteins GmbH');
  });
});
