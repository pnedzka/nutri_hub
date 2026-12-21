/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';

// Sign-in screen (21.12.2026, Paweł: spectacular where it shows once, minimal in forms, mobile first): the logo
// assembles from particles, then the card comes out of a blur; a wrong password shakes the card; with reduced motion
// nothing moves and the form is there at once.

async function signedOut(page: Page) {
  await page.route('http://supabase.test/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/auth/v1/token') {
      return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
}

test('@phone the logo assembles, the card comes out of a blur, a wrong password shakes it', async ({ page }) => {
  await signedOut(page);
  await page.goto('/');
  await expect(page.locator('canvas')).toBeAttached();
  const card = page.locator('form').locator('xpath=ancestor::div[contains(@class,"login-reveal")]');
  await expect(card).toHaveCount(1, { timeout: 5000 });
  await expect(page.getByRole('img', { name: 'Nutri Partners' })).toHaveClass(/opacity-100/);
  await expect(page.locator('canvas')).toHaveClass(/opacity-0/);

  // The label sits in the empty field and stays reachable by name.
  await page.getByLabel('E-mail').fill('ada@example.com');
  await page.getByLabel('Password').fill('wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Incorrect e-mail or password.')).toBeVisible();
  await expect(page.locator('.field-shake')).toHaveCount(1);
  // No sideways scrolling on a phone, also with the wide particle canvas.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('@phone with reduced motion the logo and the form are there at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signedOut(page);
  await page.goto('/');
  await expect(page.getByRole('img', { name: 'Nutri Partners' })).toHaveClass(/opacity-100/);
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.getByLabel('E-mail')).toBeVisible();
  expect(await page.locator('.login-blob-a').evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
});
