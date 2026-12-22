import { expect, test, type Page } from '@playwright/test';
import { startBackend, TRADER, userId } from './backend';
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
