import { expect, test, type Page } from '@playwright/test';
import { PARTNER, startBackend, TRADER, userId } from './backend';
import { scoreContest, type Contest } from '../shared/contest';
import type { ContractRow } from '../shared/dashboard';

// The contest card of the home page (Paweł 22.12.2026): announced before the start, no "You lead" before the first
// contract, the final ranking after the end.

const OTHER = '99999999-9999-4999-8999-999999999999';
const ME = userId(TRADER);

async function openHome(page: Page, today: string, owners: string[]) {
  const backend = await startBackend(page);
  await backend.as(TRADER);
  const contest: Contest = { id: 'k1', name: 'Spring race', startsOn: '2027-01-01', endsOn: '2027-03-31', weightCount: 70, prize: 'Dinner', participantIds: [OTHER, ME], createdAt: '' };
  const people = [{ id: OTHER, name: 'Anna Example', avatarUrl: null }, { id: ME, name: 'Tom Trader', avatarUrl: null }];
  const rows: ContractRow[] = owners.map((owner, i) => ({ contract_id: `S${i}`, contract_type: 'S', status: 'signed', owner_name: owner, created_at: '2027-01-10T10:00:00Z', value_eur: 1000 }));
  const result = scoreContest(contest, people, rows, today, { id: ME, isAdmin: false });
  await page.route((url) => url.pathname === '/api/people' && url.searchParams.get('widget') === 'contest', (route) => route.fulfill({ json: { results: [result] } }));
  await page.goto('/');
  const card = page.getByRole('region', { name: 'Spring race' });
  await expect(card).toBeVisible();
  if (process.env.SMOKE_SHOTS) await card.screenshot({ path: `${process.env.SMOKE_SHOTS}/contest-${test.info().project.name}-${today}-${owners.length}.png` });
  return card;
}

test('@phone a contest is announced before it starts', async ({ page }) => {
  const card = await openHome(page, '2026-12-22', []);
  await expect(card.getByText('Starts 1 Jan')).toBeVisible();
  await expect(card.getByText('You take part.')).toBeVisible();
  await expect(card.getByRole('list', { name: 'Participants' }).getByRole('listitem')).toHaveCount(2);
  await expect(card.getByText('Your place')).toHaveCount(0);
});

test('@phone before the first contract nobody leads and nobody has a place', async ({ page }) => {
  const card = await openHome(page, '2027-01-01', []);
  await expect(card.getByText('No contracts yet')).toBeVisible();
  await expect(card.getByText('No value yet')).toBeVisible();
  await expect(card.getByText('You lead')).toHaveCount(0);
  await expect(card.getByRole('listitem').first()).toContainText('–');
});

test('the leader is told so while the contest runs', async ({ page }) => {
  const card = await openHome(page, '2027-02-01', ['Tom Trader', 'Tom Trader', 'Anna Example']);
  await expect(card.getByText('You lead')).toHaveCount(2);
});

test('@phone the final ranking stays after the end', async ({ page }) => {
  const card = await openHome(page, '2027-04-02', ['Anna Example', 'Anna Example', 'Tom Trader']);
  await expect(card.getByText('final ranking')).toBeVisible();
  await expect(card.getByText('1 to the leader')).toBeVisible();
  await expect(card.getByText('days left')).toHaveCount(0);
});

test('@phone an administrator sees whole names beside large amounts, on phones and tablets', async ({ page }) => {
  const backend = await startBackend(page);
  await backend.as(PARTNER);
  const names = ['Maximiliana Example', 'Bartholomew Sample'];
  const people = names.map((name, i) => ({ id: `99999999-9999-4999-8999-99999999999${i}`, name, avatarUrl: null }));
  const contest: Contest = { id: 'k1', name: 'Spring race with a name long enough for two lines', startsOn: '2027-01-01', endsOn: '2027-03-31', weightCount: 70, prize: 'Dinner', participantIds: people.map((p) => p.id), createdAt: '' };
  const rows: ContractRow[] = names.map((owner, i) => ({ contract_id: `S${i}`, contract_type: 'S', status: 'signed', owner_name: owner, created_at: '2027-01-10T10:00:00Z', value_eur: 1234567 + i }));
  const result = scoreContest(contest, people, rows, '2027-02-01', { id: userId(PARTNER), isAdmin: true });
  await page.route((url) => url.pathname === '/api/people' && url.searchParams.get('widget') === 'contest', (route) => route.fulfill({ json: { results: [result] } }));
  await page.goto('/');
  const card = page.getByRole('region', { name: contest.name });
  await expect(card.getByText('1 234 567 EUR')).toBeVisible();
  for (const width of [360, 390, 744, 820, 1180]) {
    await page.setViewportSize({ width, height: 900 });
    for (const name of names) {
      const label = card.getByText(name, { exact: true });
      expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth && el.clientHeight < 30), `${name} at ${width}px`).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `page at ${width}px`).toBe(true);
  }
});
