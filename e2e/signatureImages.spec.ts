import { expect, test } from '@playwright/test';
import { readdirSync } from 'node:fs';

// Signatures in mail programs and sent e-mails link to these files for years (shared/emailSignature.ts).
test('the images of e-mail signatures are served by the Intranet without signing in', async ({ request }) => {
  const files = ['logo.png', ...readdirSync('public/signature/icons').map((f) => `icons/${f}`)];
  expect(files.length).toBeGreaterThan(8);
  for (const file of files) {
    const answer = await request.get(`/signature/${file}`);
    expect(answer.status(), file).toBe(200);
    expect(answer.headers()['content-type'], file).toBe('image/png');
  }
});
