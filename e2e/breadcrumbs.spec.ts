/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { TRADER, startBackend } from './backend';

// Breadcrumbs (Paweł 15.12.2026, "full path"): on a computer "Home › Contracts › Archive (old intranet)" above the title,
// on a phone one link a level up. The computer side is checked in the module scenarios (contracts, AI Assistant).

test('@phone on a phone the breadcrumbs are one link a level up', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'phone layout only');
  const backend = await startBackend(page);
  await backend.as(TRADER);
  await page.goto('/contracts/archive/13-S-TT-2026');
  await expect(page.getByText('From the old intranet, read only')).toBeVisible();
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
  const visible = crumbs.getByRole('link').filter({ visible: true });
  await expect(visible).toHaveText(['Archive (old intranet)']);
  const box = await visible.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await visible.click();
  await expect(page).toHaveURL(/\/contracts\/archive$/);
  await expect(crumbs.getByRole('link').filter({ visible: true })).toHaveText(['Home']);
});
