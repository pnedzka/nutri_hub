/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { BOARD, TRADER, startBackend, type Backend } from './backend';

// Two-step verification (security audit, 12.12.2026): administrators set up an authenticator app after the password
// and enter its code at every sign-in; anyone else may turn it on in My profile; an administrator resets it for a lost phone.

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

test('an administrator without an authenticator sets one up before the Intranet opens', async ({ page }) => {
  await backend.as(BOARD, 'aal1');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Set up two-step verification' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Welcome/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Not now' })).toHaveCount(0);

  await page.getByText("Can't scan? Enter the key by hand").click();
  await expect(page.getByTestId('mfa-secret')).toHaveText('E2ESECRETBASE32');

  await page.getByLabel('Code').fill('000000');
  await page.getByRole('button', { name: 'Turn on and continue' }).click();
  await expect(page.getByText('That code did not work.')).toBeVisible();

  await page.getByLabel('Code').fill('123 456');
  await page.getByRole('button', { name: 'Turn on and continue' }).click();
  await expect(page.getByRole('heading', { name: /Welcome/ })).toBeVisible();
  expect(backend.mfa.codes).toEqual(['000000', '123456']);
  expect(backend.mfa.factors.map((f) => f.status)).toEqual(['verified']);
});

test('an administrator with an authenticator enters the code at sign-in', async ({ page }) => {
  backend.mfa.factors.push({ id: 'factor-1', factor_type: 'totp', status: 'verified', friendly_name: 'Phone' });
  await backend.as(BOARD, 'aal1');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Two-step verification' })).toBeVisible();
  await page.getByLabel('Code').fill('123456');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: /Welcome/ })).toBeVisible();
});

test('anyone else may turn it on in My profile, or leave it for later', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/profile');
  const card = page.getByRole('region', { name: 'Two-step verification' });
  await expect(card.getByText('Off', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByRole('heading', { name: 'Set up two-step verification' })).toBeVisible();
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(card.getByText('Off', { exact: true })).toBeVisible();
});

test('an administrator resets two-step verification for someone who lost their phone', async ({ page }) => {
  backend.mfa.accounts.add(TRADER.email);
  await backend.as(BOARD);
  await page.goto(`/users/${backend.people.find((p) => p.email === TRADER.email)!.id}`);
  await page.getByRole('button', { name: 'Reset two-step verification' }).click();
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reset two-step verification' })).toHaveCount(0);
  expect(backend.accountChanges.at(-1)?.body).toMatchObject({ resetMfa: true });
});
