/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { BOARD, TRADER, startBackend, type Backend } from './backend';

// One e-mail signature per account (owner's decision of 21.12.2026): made from the profile, corrected and saved in My
// profile and in User management → Edit; the Intranet adds it below the e-mails it sends as the person.

let backend: Backend;

test.beforeEach(async ({ page }) => {
  backend = await startBackend(page);
});

const signatureSaves = () => backend.accountChanges.filter((c) => c.url.endsWith('?resource=signature')).map((c) => c.body);

test('My profile shows the signature from the profile and saves a changed layout', async ({ page }) => {
  await backend.as(TRADER);
  await page.goto('/profile');
  const card = page.getByTestId('signature-editor');
  await expect(card.getByTestId('signature-preview').contentFrame().getByText(TRADER.name)).toBeVisible();
  const save = page.getByRole('button', { name: 'Save signature' });
  await expect(save).toBeDisabled();
  await card.getByRole('radio', { name: 'Banner' }).click();
  await card.getByLabel('Confidentiality note').uncheck();
  await save.click();
  await expect(page.getByText('Signature saved')).toBeVisible();
  expect(signatureSaves().at(-1)).toMatchObject({ choices: { template: 'banner', showDisclaimer: false } });
  await expect(save).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Copy signature' })).toBeVisible();
});

test("an administrator corrects someone's signature under Edit", async ({ page }) => {
  await backend.as(BOARD);
  const trader = backend.people.find((p) => p.email === TRADER.email)!;
  await page.goto(`/users/${trader.id}`);
  const card = page.getByTestId('signature-editor');
  await card.getByRole('button', { name: /Correct the details/ }).click();
  await card.getByLabel('Mobile').fill('+48 600 000 001');
  await page.getByRole('button', { name: 'Save signature' }).click();
  await expect(page.getByText('Signature saved')).toBeVisible();
  expect(signatureSaves().at(-1)).toMatchObject({ id: trader.id, choices: { mobile: '+48 600 000 001' } });
  await expect(card.getByTestId('signature-preview').contentFrame().getByText('+48 600 000 001')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy signature' })).toHaveCount(0);
});
