import { describe, expect, it } from 'vitest';
import { overviewName, ratingProgress, sortWaiting, type OverviewCard, type WaitingItem } from './recruitmentOverview';

const NOW = new Date('2027-01-15T09:00:00Z');
const card = (more: Partial<OverviewCard> = {}): OverviewCard => ({ positionId: 'a', status: 'new', rating: null, receivedAt: '2026-12-01T10:00:00Z', lastReceivedAt: null, ...more });
const POSITIONS = [
  { id: 'a', title: 'Trader', open: true },
  { id: 'b', title: 'Logistics', open: true },
  { id: 'c', title: 'Old advert', open: false },
  { id: 'd', title: 'Older advert', open: false },
  { id: 'e', title: 'No candidates yet', open: true },
];

describe('ratingProgress', () => {
  it('counts who is left to rate by position, and adds up to the total', () => {
    const p = ratingProgress(
      [
        card(),
        card({ rating: 5 }),
        card({ rating: 2, status: 'rejected' }),
        card({ status: 'rejected' }), // closed without a rating: nothing to rate
        card({ positionId: 'b', status: 'screening' }),
        card({ positionId: 'b', lastReceivedAt: '2027-01-12T10:00:00Z' }),
        card({ positionId: 'c' }),
        card({ positionId: 'd', rating: 3 }),
        card({ positionId: null, receivedAt: '2027-01-14T10:00:00Z' }),
        card({ positionId: 'gone' }),
      ],
      POSITIONS,
      NOW,
    );
    expect(p.positions.map((x) => [x.title, x.toRate, x.yes, x.maybe, x.no])).toEqual([
      ['Logistics', 2, 0, 0, 0],
      ['Old advert', 1, 0, 0, 0],
      ['Trader', 1, 1, 0, 1],
      ['No position', 2, 0, 0, 0],
    ]);
    expect(p.toRate).toBe(6);
    expect(p.newToRate).toBe(2);
  });

  it('is empty without candidates', () => {
    expect(ratingProgress([], POSITIONS, NOW)).toEqual({ toRate: 0, newToRate: 0, positions: [] });
  });
});

it('puts the longest waiting first, an unanswered candidate before the others', () => {
  const w = (kind: WaitingItem['kind'], name: string, days: number): WaitingItem => ({ kind, name, days, candidateId: name });
  expect(sortWaiting([w('step', 'A', 3), w('reply', 'B', 0), w('rate', 'C', 3), w('reply', 'D', 3), w('step', 'E', 5)]).map((x) => x.name)).toEqual(['E', 'D', 'C', 'A', 'B']);
});

it('never shows an e-mail address as the name', () => {
  expect(overviewName(' Jan Testowy ')).toBe('Jan Testowy');
  expect(overviewName(null)).toBe('Name not read');
});
