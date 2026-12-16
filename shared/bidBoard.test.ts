import { describe, expect, it } from 'vitest';
import { filterCards, isOverdue, moveNeeds, parseTicket, salesReps, sortColumn, ticketId, ticketLine, timeInStage, type BoardCard } from './bidBoard';

const NOW = Date.parse('2026-12-15T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

const card = (over: Partial<BoardCard> = {}): BoardCard => ({
  id: 587,
  ticket: 'BID-0587',
  stage: 'new',
  status: 'pending_review',
  stageChangedAt: hoursAgo(1),
  stageChangedBy: 'system',
  lostReason: null,
  productId: 1,
  product: 'Creatine Monohydrate',
  category: null,
  bidBuyAt: null,
  openUntil: null,
  salesRep: 'Trader A',
  customer: null,
  requestedKg: 1000,
  requestedIncoterms: null,
  requestedLocation: null,
  targetPriceEurPerKg: null,
  targetPrice: null,
  targetCurrency: null,
  targetPriceUnit: null,
  optionsCount: 3,
  chosen: null,
  sold: null,
  notes: 0,
  ...over,
});

describe('ticket', () => {
  it('pads the id to four digits and keeps longer ids', () => {
    expect(ticketId(7)).toBe('BID-0007');
    expect(ticketId(587)).toBe('BID-0587');
    expect(ticketId(12345)).toBe('BID-12345');
  });
  it('reads the id back from what people type', () => {
    expect(parseTicket('BID-0587')).toBe(587);
    expect(parseTicket(' bid 587 ')).toBe(587);
    expect(parseTicket('587')).toBe(587);
    expect(parseTicket('creatine')).toBeNull();
    expect(parseTicket('BID-0')).toBeNull();
    expect(parseTicket(null)).toBeNull();
  });
  it('copies the ticket with the product and the trader', () => {
    expect(ticketLine(card())).toBe('BID-0587 · Creatine Monohydrate · Trader A');
    expect(ticketLine(card({ salesRep: null }))).toBe('BID-0587 · Creatine Monohydrate');
  });
});

describe('overdue', () => {
  it('turns red after the column limit: New 4 h, Sourcing 2 days, Offer sent 5 days', () => {
    expect(isOverdue(card({ stage: 'new', stageChangedAt: hoursAgo(3) }), NOW)).toBe(false);
    expect(isOverdue(card({ stage: 'new', stageChangedAt: hoursAgo(5) }), NOW)).toBe(true);
    expect(isOverdue(card({ stage: 'sourcing', stageChangedAt: hoursAgo(47) }), NOW)).toBe(false);
    expect(isOverdue(card({ stage: 'offered', stageChangedAt: hoursAgo(119) }), NOW)).toBe(false);
    expect(isOverdue(card({ stage: 'offered', stageChangedAt: hoursAgo(121) }), NOW)).toBe(true);
  });
  it('never marks Won or Lost', () => {
    expect(isOverdue(card({ stage: 'won', stageChangedAt: hoursAgo(1000) }), NOW)).toBe(false);
    expect(isOverdue(card({ stage: 'lost', stageChangedAt: hoursAgo(1000) }), NOW)).toBe(false);
  });
  it('says how long the card waits', () => {
    expect(timeInStage(card({ stageChangedAt: hoursAgo(0.5) }), NOW)).toBe('30 min');
    expect(timeInStage(card({ stageChangedAt: hoursAgo(5) }), NOW)).toBe('5 h');
    expect(timeInStage(card({ stageChangedAt: hoursAgo(72) }), NOW)).toBe('3 days');
  });
});

describe('columns', () => {
  it('shows the longest waiting first in Sourcing and the latest first elsewhere, New included (16.12.2026)', () => {
    const old = card({ id: 1, stageChangedAt: hoursAgo(10) });
    const fresh = card({ id: 2, stageChangedAt: hoursAgo(1) });
    expect(sortColumn('sourcing', [fresh, old]).map((c) => c.id)).toEqual([1, 2]);
    expect(sortColumn('new', [old, fresh]).map((c) => c.id)).toEqual([2, 1]);
    expect(sortColumn('won', [old, fresh]).map((c) => c.id)).toEqual([2, 1]);
  });
  it('filters by trader and overdue, and lists the traders once', () => {
    const cards = [card({ id: 1, salesRep: 'B' }), card({ id: 2, salesRep: 'A', stageChangedAt: hoursAgo(10) }), card({ id: 3, salesRep: 'A' })];
    expect(filterCards(cards, { rep: 'A' }, NOW).map((c) => c.id)).toEqual([2, 3]);
    expect(filterCards(cards, { overdueOnly: true }, NOW).map((c) => c.id)).toEqual([2]);
    expect(salesReps(cards)).toEqual(['A', 'B']);
  });
});

describe('moves', () => {
  it('asks for the offer before Offer sent and for the reason before Lost', () => {
    expect(moveNeeds(card(), 'sourcing')).toBeNull();
    expect(moveNeeds(card(), 'offered')).toBe('offer');
    expect(moveNeeds(card({ chosen: { optionId: 1, supplier: null, priceEurPerKg: 3, price: 3, currency: 'EUR', priceUnit: 'kg' } }), 'offered')).toBeNull();
    expect(moveNeeds(card(), 'lost')).toBe('reason');
    expect(moveNeeds(card(), 'won')).toBeNull();
  });
});
