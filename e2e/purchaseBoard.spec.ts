/// <reference lib="dom" />
import { expect, test, type Page, type Route } from '@playwright/test';
import type { BidBoard, BidStage, BoardCard, BoardHistoryEntry } from '../shared/bidBoard.ts';
import type { Proposal } from '../shared/purchaseApi.ts';
import type { TicketRegulatory } from '../shared/regulatory.ts';
import { BOARD, startBackend } from './backend';

// The BID BUY board in Purchase (15.12.2026): columns New → Sourcing → Offer sent → Won / Lost, moving a card by
// dragging or with "Move to…", Lost with a reason, Offer sent only with the chosen offer, the ticket ID and the link
// to a card, notes. The purchase API is answered here, as purchase_api.bid_board / bid_proposal_move would.

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();

function card(id: number, stage: BidStage, extra: Partial<BoardCard> = {}): BoardCard {
  return {
    id, ticket: `BID-${String(id).padStart(4, '0')}`, stage, status: stage === 'offered' ? 'approved' : 'pending_review',
    stageChangedAt: ago(1), stageChangedBy: 'system', lostReason: null, productId: id, product: `Product ${id}`, category: null,
    bidBuyAt: ago(2), openUntil: null, salesRep: 'Tom Trader', customer: null, requestedKg: 1000, requestedIncoterms: 'DAP',
    requestedLocation: 'PL', targetPriceEurPerKg: null, targetPrice: null, targetCurrency: null, targetPriceUnit: null,
    optionsCount: 3, chosen: null, sold: null, notes: 0, ...extra,
  };
}

function proposal(c: BoardCard): Proposal {
  return {
    id: c.id, status: c.status, generatedAt: c.bidBuyAt, productId: c.productId, product: c.product, category: null, bidBuyAt: c.bidBuyAt,
    salesRep: c.salesRep, customer: null, requestedKg: c.requestedKg, targetPriceEurPerKg: null, requestedIncoterms: 'DAP', requestedLocation: 'PL',
    bidBuyText: 'BID BUY test', reviewedBy: null, reviewedAt: null, reviewNote: null, chosenOptionId: null, rejected: [],
    options: [{ id: 900 + c.id, rank: 1, supplier: 'Supplier A', priceEurPerKg: 5, incoterms: 'FCA', location: 'CN', leadTime: '2 weeks', quantityKg: 1000,
      offeredAt: ago(5), source: 'airtable', productName: c.product }],
  } as Proposal;
}

interface Fake {
  backend: Awaited<ReturnType<typeof startBackend>>;
  cards: BoardCard[];
  history: Map<number, BoardHistoryEntry[]>;
  regulatory: Map<number, TicketRegulatory>;
  posts: Record<string, unknown>[];
  days: (string | null)[];
}

async function startBoard(page: Page): Promise<Fake> {
  const backend = await startBackend(page);
  await backend.as(BOARD);
  const fake: Fake = {
    backend,
    cards: [
      card(587, 'new', { product: 'Creatine monohydrate', salesRep: 'Tom Trader' }),
      card(588, 'sourcing', { product: 'Beta-Alanine', salesRep: 'Tia Trade', stageChangedAt: ago(60), regulatory: { status: 'pending' } }),
      card(589, 'offered', { product: 'Whey protein 80%', chosen: { optionId: 1, supplier: 'Supplier B', priceEurPerKg: 7, price: 7, currency: 'EUR', priceUnit: 'kg' } }),
    ],
    history: new Map(),
    regulatory: new Map(),
    posts: [],
    days: [],
  };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/admin/users?*resource=purchase*', async (route) => {
    const url = new URL(route.request().url());
    const view = url.searchParams.get('view');
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      fake.posts.push(body);
      const c = fake.cards.find((x) => x.id === body.proposalId);
      if (!c) return json(route, { error: 'Not found' }, 404);
      const log = fake.history.get(c.id) ?? [];
      if (body.action === 'move') {
        log.unshift({ id: log.length + 1, kind: 'stage', fromStage: c.stage, toStage: body.stage as BidStage, lostReason: (body.lostReason as never) ?? null, note: (body.note as string) ?? null, by: BOARD.name, at: new Date().toISOString() });
        Object.assign(c, { stage: body.stage, stageChangedAt: new Date().toISOString(), lostReason: body.lostReason ?? null });
      }
      if (body.action === 'note') {
        log.unshift({ id: log.length + 1, kind: 'note', fromStage: null, toStage: null, lostReason: null, note: body.note as string, by: BOARD.name, at: new Date().toISOString() });
        c.notes += 1;
      }
      if (body.action === 'regulatory') {
        // As the server: Claude's check of the exact form, saved on the ticket with a note in its history.
        const banned = /yohimbe/i.test(String(body.latinName));
        fake.regulatory.set(c.id, {
          latinName: String(body.latinName), plantPart: (body.plantPart as string) || null, standardisation: (body.standardisation as string) || null,
          status: banned ? 'forbidden' : 'pending',
          summary: banned ? 'Yohimbe bark is banned in food in the EU.' : 'No source lists this form: ask the supplier.',
          askSupplier: banned ? [] : ['Which part of the plant is used?'],
          matches: [], checkedAt: new Date().toISOString(), updatedBy: BOARD.email, updatedAt: new Date().toISOString(),
        });
        log.unshift({ id: log.length + 1, kind: 'note', fromStage: null, toStage: null, lostReason: null, note: `Regulatory details: ${String(body.latinName)}.`, by: BOARD.name, at: new Date().toISOString() });
      }
      fake.history.set(c.id, log);
      if (body.action === 'regulatory') return json(route, { result: { ...fake.regulatory.get(c.id), checked: true } });
      return json(route, { ok: true });
    }
    if (view === 'board') {
      fake.days.push(url.searchParams.get('days'));
      const board: BidBoard = { days: 30, items: fake.cards.map((c) => ({ ...c })), older: { lost: 4 } };
      return json(route, board);
    }
    if (view === 'card') {
      const c = fake.cards.find((x) => x.id === Number(url.searchParams.get('proposal')));
      return json(route, { card: c ? proposal(c) : null });
    }
    if (view === 'history') return json(route, { history: fake.history.get(Number(url.searchParams.get('proposal'))) ?? [] });
    if (view === 'lastDecision') return json(route, { last: null });
    if (view === 'regulatorySuggest') return json(route, { latinName: 'Beta-alanine', plantPart: '', standardisation: '', note: 'Ask for the purity and if it is fermented or synthetic.' });
    if (view === 'regulatory') return json(route, { ready: true, regulatory: fake.regulatory.get(Number(url.searchParams.get('proposal'))) ?? null });
    return json(route, {});
  });
  return fake;
}

const column = (page: Page, name: string) => page.locator('section[data-stage]').filter({ has: page.getByRole('heading', { name, exact: true }) });
const ticket = (page: Page, id: string) => page.locator(`li[data-ticket="${id}"]`);

test('a ticket with checked regulatory details shows the result on its tile and in the list (17.12.2026)', async ({ page }) => {
  await startBoard(page);
  await page.goto('/purchase');
  await expect(ticket(page, 'BID-0588').getByText('Regulatory: Unclear')).toBeVisible();
  await expect(ticket(page, 'BID-0587').getByText(/Regulatory:/)).toHaveCount(0);
  await page.goto('/purchase/list');
  await expect(ticket(page, 'BID-0588').getByText('Regulatory: Unclear')).toBeVisible();
});

test('cards stand in their columns, overdue ones are marked, a card is dragged to the next column', async ({ page }) => {
  const fake = await startBoard(page);
  await page.goto('/purchase');
  await expect(column(page, 'New').locator('li[data-ticket]')).toHaveCount(1);
  await expect(column(page, 'Sourcing').getByText(/overdue/)).toBeVisible();
  await expect(column(page, 'Lost')).toContainText('4 older in the list');

  await ticket(page, 'BID-0587').dragTo(column(page, 'Sourcing'));
  await expect(column(page, 'Sourcing').locator('li[data-ticket="BID-0587"]')).toBeVisible();
  expect(fake.posts).toContainEqual({ action: 'move', proposalId: 587, stage: 'sourcing' });
});

test('Lost with an optional reason, Offer sent without a chosen offer opens the card', async ({ page }) => {
  const fake = await startBoard(page);
  await page.goto('/purchase');

  await page.getByRole('combobox', { name: 'Move BID-0588 to' }).selectOption('lost');
  const dialog = page.getByRole('dialog', { name: 'Close BID-0588 as lost' });
  await dialog.getByLabel('Other').check();
  await expect(dialog.getByText('Note (required)')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Move to Lost' })).toBeDisabled();
  await dialog.getByLabel('Price').check();
  await dialog.getByRole('button', { name: 'Move to Lost' }).click();
  await expect(column(page, 'Lost').locator('li[data-ticket="BID-0588"]')).toBeVisible();
  expect(fake.posts).toContainEqual({ action: 'move', proposalId: 588, stage: 'lost', lostReason: 'price' });

  await page.getByRole('combobox', { name: 'Move BID-0587 to' }).selectOption('offered');
  await expect(page).toHaveURL(/card=BID-0587/);
  const panel = page.getByRole('dialog', { name: /BID-0587/ });
  await expect(panel.getByRole('note')).toContainText('Choose the offer that went to the trader');
  expect(fake.posts.some((p) => p.proposalId === 587)).toBe(false);
});

test('the ticket ID and the link to a card are copied, a note goes to the history', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await startBoard(page);
  await page.goto('/purchase');
  await page.getByRole('button', { name: 'Copy ticket BID-0587' }).first().click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('BID-0587 · Creatine monohydrate · Tom Trader');

  // The link opens the card straight away.
  await page.goto('/purchase?card=BID-0589');
  const panel = page.getByRole('dialog', { name: /BID-0589/ });
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Copy link' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/purchase\?card=BID-0589$/);

  await panel.getByLabel('New note').fill('Supplier confirmed the price until Friday');
  await panel.getByRole('button', { name: 'Add note' }).click();
  await expect(panel.getByText('Supplier confirmed the price until Friday')).toBeVisible();
});

test('@phone on a phone one column at a time and Move to…', async ({ page }) => {
  const fake = await startBoard(page);
  await page.goto('/purchase');
  const chips = page.getByRole('navigation', { name: 'Columns' });
  if (await chips.isVisible()) {
    await expect(column(page, 'Sourcing')).toBeHidden();
    await page.getByRole('combobox', { name: 'Move BID-0587 to' }).selectOption('sourcing');
    await chips.getByRole('button', { name: /Sourcing/ }).click();
    await expect(column(page, 'Sourcing').locator('li[data-ticket="BID-0587"]')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  } else {
    await page.getByRole('combobox', { name: 'Move BID-0587 to' }).selectOption('sourcing');
    await expect(column(page, 'Sourcing').locator('li[data-ticket="BID-0587"]')).toBeVisible();
  }
  expect(fake.posts).toContainEqual({ action: 'move', proposalId: 587, stage: 'sourcing' });
});

test('a board notification in the bell opens its card (B1, 15.12.2026)', async ({ page }) => {
  const fake = await startBoard(page);
  fake.backend.notifications.push({
    id: 'b1', module: 'purchase', kind: 'purchase.bid.new', title: 'New card BID-0588 · Beta-Alanine · Tia Trade',
    body: 'New BID BUY from Apex Bid, 3 supplier offers on the card.', link: '/purchase?card=BID-0588', created_at: ago(0.1),
    read_at: null, action: true, subject: 'bid:BID-0588', resolved_at: null, resolved_by: null,
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^Notifications/ }).click();
  await page.getByRole('dialog', { name: 'Notifications' }).getByText('New card BID-0588').click();
  await expect(page).toHaveURL(/\/purchase\?card=BID-0588/);
  await expect(page.getByRole('dialog', { name: /BID-0588/ })).toBeVisible();
});

test('the ticket list shows the board tickets by stage, and Lost from a card asks why, optionally (16.12.2026)', async ({ page }) => {
  const fake = await startBoard(page);
  await page.goto('/purchase/list');
  await expect(page.getByRole('link', { name: 'Ticket list' })).toBeVisible();
  const tickets = page.getByRole('list', { name: 'Tickets' });
  await expect(tickets.locator('li[data-ticket]')).toHaveCount(3);
  expect(fake.days).toContain('365');

  const stages = page.getByRole('navigation', { name: 'Stage' });
  await stages.getByRole('button', { name: /Sourcing/ }).click();
  await expect(tickets.locator('li[data-ticket]')).toHaveCount(1);
  await expect(ticket(page, 'BID-0588')).toContainText(/overdue/);

  // The same card as on the board; "Move to Lost…" opens the dialog with the reason, which may stay empty (16.12.2026).
  await ticket(page, 'BID-0588').getByRole('button', { name: 'Beta-Alanine' }).click();
  await expect(page).toHaveURL(/\/purchase\/list\?card=BID-0588/);
  const panel = page.getByRole('dialog', { name: /BID-0588/ });
  await panel.getByRole('button', { name: 'Move to Lost…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Close BID-0588 as lost' });
  await expect(dialog.getByText('Why? (optional)')).toBeVisible();
  await dialog.getByRole('button', { name: 'Move to Lost' }).click();
  await expect(dialog).toBeHidden();
  expect(fake.posts).toContainEqual({ action: 'move', proposalId: 588, stage: 'lost' });
  expect(fake.posts.some((p) => p.action === 'decide')).toBe(false);
});

test('regulatory details on a ticket: saved, checked and noted in the history (16.12.2026)', async ({ page }) => {
  const fake = await startBoard(page);
  await page.goto('/purchase?card=BID-0588');
  const panel = page.getByRole('dialog', { name: /BID-0588/ });
  const section = panel.getByRole('region', { name: 'Regulatory check' });
  await expect(section.getByRole('button', { name: 'Save and check' })).toBeDisabled();
  await section.getByLabel('Latin name').fill('Pausinystalia yohimbe');
  await section.getByLabel('Part of the plant or organism').fill('bark');
  await section.getByRole('button', { name: 'Save and check' }).click();
  await expect(page.getByText('Saved and checked')).toBeVisible();
  await expect(section.getByTestId('ticket-regulatory')).toContainText('Not allowed');
  await expect(section.getByTestId('ticket-regulatory')).toContainText('Yohimbe bark is banned');
  await expect(section.getByRole('link', { name: /Open in Check/ })).toHaveAttribute('href', '/regulatory?q=Pausinystalia%20yohimbe');
  await expect(panel.getByText('Regulatory details: Pausinystalia yohimbe.')).toBeVisible();
  expect(fake.posts.at(-1)).toMatchObject({ action: 'regulatory', proposalId: 588, latinName: 'Pausinystalia yohimbe', plantPart: 'bark' });
  await expect(section.getByRole('button', { name: 'Save and check again' })).toBeVisible();
});

test('Suggest fills the empty details from the product name, without saving (17.12.2026)', async ({ page }) => {
  const fake = await startBoard(page);
  await page.goto('/purchase?card=BID-0588');
  const section = page.getByRole('dialog', { name: /BID-0588/ }).getByRole('region', { name: 'Regulatory check' });
  await section.getByLabel('Standardisation or form').fill('99% powder');
  await section.getByRole('button', { name: 'Suggest from the product name' }).click();
  await expect(section.getByLabel('Latin name')).toHaveValue('Beta-alanine');
  await expect(section.getByLabel('Standardisation or form')).toHaveValue('99% powder');
  await expect(section.getByTestId('ticket-suggest-hint')).toHaveText('Ask for the purity and if it is fermented or synthetic.');
  expect(fake.posts).toHaveLength(0);
  await expect(section.getByRole('button', { name: 'Save and check' })).toBeEnabled();
});

// Review of the views, 23.12.2026 (B12, B14): the regulatory label ran over "Move to…", and one offer read "1 offers".
test('the ticket list keeps its labels next to "Move to…", and one offer is "1 offer"', async ({ page }) => {
  const fake = await startBoard(page);
  Object.assign(fake.cards[1], { optionsCount: 1, regulatory: { status: 'forbidden' } });
  for (const width of [1440, 1280, 1100]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/purchase/list');
    const row = page.locator('li[data-ticket="BID-0588"]');
    await expect(row.getByText('1 offer', { exact: true })).toBeVisible();
    const label = (await row.getByText('Regulatory: Not allowed').boundingBox())!;
    const move = (await row.getByRole('combobox', { name: 'Move BID-0588 to' }).boundingBox())!;
    const apart = label.x + label.width <= move.x || label.y + label.height <= move.y;
    expect(apart, `at ${width} px the label does not cover "Move to…"`).toBe(true);
  }
  await page.goto('/purchase');
  await expect(column(page, 'Sourcing').getByText('1 offer', { exact: true })).toBeVisible();
});

test('the hint in the search of the BID board fits in the field', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await startBoard(page);
  await page.goto('/purchase');
  const search = page.getByRole('searchbox', { name: 'Search the board' });
  await expect(search).toBeVisible();
  const spare = await search.evaluate((el: HTMLInputElement) => {
    const style = getComputedStyle(el);
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.font = style.font;
    return el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - ctx.measureText(el.placeholder).width;
  });
  expect(spare).toBeGreaterThanOrEqual(0);
});
