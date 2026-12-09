import { describe, expect, it } from 'vitest';
import { deliveryGroup, deliveryPlan, deliveryWindow, shippedShare, weekStart, type DeliveryItem } from './deliveries';
import { contractsReadOnly, viewsAllContracts } from './contractsApi';

const list = (status: 'draft' | 'issued' | 'cancelled', kg: number) =>
  ({ id: `PL-${kg}`, status, data: { lines: [{ contractLine: 0, packages: kg / 25, netPerPackageKg: 25 }] } }) as unknown as DeliveryItem['packingLists'][number];

const item = (patch: Partial<DeliveryItem> = {}): DeliveryItem => ({
  id: '1-S-TT-2026', type: 'S', status: 'signed', ownerName: 'Tom Trader', companyName: 'Acme', submissionDate: '2026-12-01', enovaOrder: null,
  delivery: { incoterm: 'DAP', city: 'Berlin', country: 'DE', dateFrom: '2026-12-10', dateTo: '2026-12-12' },
  products: [{ name: 'Whey', quantity: 2, unit: 'MT' }],
  packingLists: [],
  ...patch,
});

describe('deliveries (Contracts → Deliveries)', () => {
  it('starts weeks on Monday', () => {
    expect(weekStart('2026-12-09')).toBe('2026-12-07'); // Wednesday
    expect(weekStart('2026-12-13')).toBe('2026-12-07'); // Sunday
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
  });

  it('measures the shipped share of a sales contract from packing lists that are not cancelled', () => {
    expect(shippedShare(item())).toBe(0);
    expect(shippedShare(item({ packingLists: [list('issued', 1000)] }))).toBe(0.5);
    expect(shippedShare(item({ packingLists: [list('issued', 1000), list('draft', 1000)] }))).toBe(1);
    expect(shippedShare(item({ packingLists: [list('cancelled', 2000)] }))).toBe(0);
    expect(shippedShare(item({ type: 'P' }))).toBeNull();
  });

  it('puts a contract in the plan by its delivery window', () => {
    const today = '2026-12-09';
    expect(deliveryGroup(item(), today)).toBe('week');
    expect(deliveryGroup(item({ delivery: { ...item().delivery, dateFrom: '2026-12-01', dateTo: '2026-12-08' } }), today)).toBe('overdue');
    expect(deliveryGroup(item({ type: 'P', delivery: { ...item().delivery, dateFrom: '2026-12-01', dateTo: '2026-12-08' } }), today)).toBe('done');
    expect(deliveryGroup(item({ delivery: { ...item().delivery, dateFrom: '2026-12-14', dateTo: '2026-12-20' } }), today)).toBe('next');
    expect(deliveryGroup(item({ delivery: { ...item().delivery, dateFrom: '2027-02-01', dateTo: '' } }), today)).toBe('later');
    expect(deliveryGroup(item({ delivery: { ...item().delivery, dateFrom: '', dateTo: '' } }), today)).toBe('undated');
    expect(deliveryGroup(item({ packingLists: [list('issued', 2000)] }), today)).toBe('done');
  });

  it('sorts each group by the start of the window', () => {
    const a = item({ id: 'a', delivery: { ...item().delivery, dateFrom: '2026-12-11', dateTo: '2026-12-11' } });
    const b = item({ id: 'b', delivery: { ...item().delivery, dateFrom: '2026-12-09', dateTo: '2026-12-10' } });
    expect(deliveryPlan([a, b], '2026-12-09')).toEqual([{ group: 'week', items: [b, a] }]);
  });

  it('writes the delivery window shortly', () => {
    expect(deliveryWindow({ dateFrom: '2026-12-10', dateTo: '2026-12-12' })).toBe('10.12–12.12.2026');
    expect(deliveryWindow({ dateFrom: '2026-12-30', dateTo: '2027-01-02' })).toBe('30.12.2026–02.01.2027');
    expect(deliveryWindow({ dateFrom: '2026-12-10', dateTo: '' })).toBe('10.12.2026');
    expect(deliveryWindow({ dateFrom: '', dateTo: '' })).toBe('–');
  });
});

describe('View contracts (read only)', () => {
  it('sees every contract and is read only only without other permissions of Contracts', () => {
    expect(viewsAllContracts({ role: 'user', apps: ['contracts-view'] })).toBe(true);
    expect(viewsAllContracts({ role: 'user', apps: ['contracts'] })).toBe(false);
    expect(viewsAllContracts({ role: 'admin', apps: [] })).toBe(true);
    expect(contractsReadOnly({ role: 'user', apps: ['contracts-view', 'news'] })).toBe(true);
    expect(contractsReadOnly({ role: 'user', apps: ['contracts-view', 'contracts'] })).toBe(false);
    expect(contractsReadOnly({ role: 'user', apps: ['contracts-view', 'contracts-packing'] })).toBe(false);
    expect(contractsReadOnly({ role: 'admin', apps: ['contracts-view'] })).toBe(false);
  });
});
