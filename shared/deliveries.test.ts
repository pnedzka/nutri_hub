import { describe, expect, it } from 'vitest';
import { deliveryRoute, deliverySearch, flagOf, shipments, deliveryGroup, deliveryPlan, deliveryWindow, packedShare, shippedShare, waitsForSignature, weekStart, type DeliveryItem } from './deliveries';
import { contractsReadOnly, viewsAllContracts } from './contractsApi';

const list = (status: 'draft' | 'signature' | 'issued' | 'cancelled', kg: number) =>
  ({ id: `PL-${kg}`, status, data: { lines: [{ contractLine: 0, packages: kg / 25, netPerPackageKg: 25 }] } }) as unknown as DeliveryItem['packingLists'][number];

const item = (patch: Partial<DeliveryItem> = {}): DeliveryItem => ({
  id: '1-S-TT-2026', type: 'S', status: 'signed', ownerName: 'Tom Trader', companyName: 'Acme', submissionDate: '2026-12-01', enovaOrder: null,
  delivery: { incoterm: 'DAP', city: 'Berlin', country: 'DE', dateFrom: '2026-12-10', dateTo: '2026-12-12' },
  party: { city: 'Hamburg', country: 'DE' },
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

  it('measures the shipped share from signed packing lists and the packed share from all that are not cancelled', () => {
    expect(shippedShare(item())).toBe(0);
    expect(shippedShare(item({ packingLists: [list('issued', 1000)] }))).toBe(0.5);
    expect(shippedShare(item({ packingLists: [list('issued', 1000), list('draft', 1000)] }))).toBe(0.5);
    expect(packedShare(item({ packingLists: [list('issued', 1000), list('draft', 1000)] }))).toBe(1);
    expect(packedShare(item({ packingLists: [list('cancelled', 2000)] }))).toBe(0);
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

  it('keeps a late sale overdue until Nutri Partners signs packing lists for every product (Paweł 22.12.2026)', () => {
    const late = (...packingLists: DeliveryItem['packingLists']) =>
      item({ delivery: { ...item().delivery, dateFrom: '2026-12-01', dateTo: '2026-12-08' }, packingLists });
    const group = (i: DeliveryItem) => deliveryGroup(i, '2026-12-09');
    expect(group(late(list('draft', 2000)))).toBe('overdue');
    expect(group(late(list('signature', 2000)))).toBe('overdue');
    expect(group(late(list('issued', 1000), list('signature', 1000)))).toBe('overdue');
    expect(group(late(list('issued', 2000)))).toBe('done');
    expect(waitsForSignature(late(list('signature', 2000)))).toBe(true);
    expect(waitsForSignature(late(list('issued', 2000), list('cancelled', 100)))).toBe(false);
  });

  it('sorts each group by the start of the window', () => {
    const a = item({ id: 'a', delivery: { ...item().delivery, dateFrom: '2026-12-11', dateTo: '2026-12-11' } });
    const b = item({ id: 'b', delivery: { ...item().delivery, dateFrom: '2026-12-09', dateTo: '2026-12-10' } });
    expect(deliveryPlan([a, b], '2026-12-09')).toEqual([{ group: 'week', items: [b, a] }]);
  });

  it('writes the delivery window shortly', () => {
    expect(deliveryWindow({ dateFrom: '2026-12-10', dateTo: '2026-12-12' })).toBe('10–12 Dec 2026');
    expect(deliveryWindow({ dateFrom: '2026-12-30', dateTo: '2027-01-02' })).toBe('30 Dec 2026 – 2 Jan 2027');
    expect(deliveryWindow({ dateFrom: '2026-12-10', dateTo: '' })).toBe('10 Dec 2026');
    expect(deliveryWindow({ dateFrom: '', dateTo: '' })).toBe('–');
  });
});

describe('where from and where to', () => {
  it('sends a sale from the place of loading (or Nutri Partners) to the buyer at the delivery address', () => {
    expect(deliveryRoute(item())).toEqual({ from: { name: 'Nutri Partners', city: '', country: '', note: 'place of loading not set yet' }, to: { name: 'Acme', city: 'Berlin', country: 'DE' } });
    const pl = { id: 'PL-1', status: 'draft', data: { shipmentDate: '2026-12-08', loading: { name: 'Example Warehouse', city: 'Rzeszów', country: 'PL' }, lines: [] } } as unknown as DeliveryItem['packingLists'][number];
    expect(deliveryRoute(item({ packingLists: [pl] })).from).toEqual({ name: 'Example Warehouse', city: 'Rzeszów', country: 'PL' });
    expect(shipments(item({ packingLists: [pl] }))).toEqual([{ id: 'PL-1', date: '2026-12-08', issued: false }]);
  });

  it('brings a purchase from the supplier to Nutri Partners', () => {
    const p = item({ type: 'P', companyName: 'Supplier', delivery: { ...item().delivery, city: 'Rzeszów', country: 'PL' } });
    expect(deliveryRoute(p)).toEqual({ from: { name: 'Supplier', city: 'Hamburg', country: 'DE' }, to: { name: 'Nutri Partners', city: 'Rzeszów', country: 'PL' } });
  });

  it('reads the named place of E and F terms as where the goods are collected (Paweł 9.12.2026: FCA Oosterhout)', () => {
    const fca = { ...item().delivery, incoterm: 'FCA' as const, city: 'Oosterhout', country: 'NL' };
    expect(deliveryRoute(item({ type: 'P', companyName: 'Supplier', delivery: fca }))).toEqual({
      from: { name: 'Supplier', city: 'Oosterhout', country: 'NL' },
      to: { name: 'Nutri Partners', city: '', country: '', note: 'we collect (FCA)' },
    });
    const exw = { ...item().delivery, incoterm: 'EXW' as const, city: 'Rzeszów', country: 'PL' };
    expect(deliveryRoute(item({ delivery: exw }))).toEqual({
      from: { name: 'Nutri Partners', city: 'Rzeszów', country: 'PL' },
      to: { name: 'Acme', city: '', country: '', note: 'the buyer collects (EXW)' },
    });
  });

  it('drops the destination when the customer collects from our warehouse (Paweł 18.12.2026)', () => {
    const shipping = { trackingNumber: '', trackingLink: '', notes: '', customerPickup: true, updatedBy: null, updatedAt: null };
    expect(deliveryRoute(item({ shipping }))).toEqual({
      from: { name: 'Nutri Partners', city: '', country: '', note: 'our warehouse' },
      to: { name: 'Acme', city: '', country: '', note: 'collects from our warehouse' },
    });
    const pl = { id: 'PL-1', status: 'draft', data: { shipmentDate: '2026-12-08', loading: { name: 'Example Warehouse', city: 'Rzeszów', country: 'PL' }, lines: [] } } as unknown as DeliveryItem['packingLists'][number];
    expect(deliveryRoute(item({ shipping, packingLists: [pl] })).from).toEqual({ name: 'Example Warehouse', city: 'Rzeszów', country: 'PL' });
    expect(deliverySearch(item({ shipping }), 'pickup').hit).toBe(true);
    // Only sales: a purchase keeps its route.
    expect(deliveryRoute(item({ type: 'P', companyName: 'Supplier', shipping })).to.name).toBe('Nutri Partners');
  });

  it('draws flags from country codes', () => {
    expect(flagOf('DE')).toBe('🇩🇪');
    expect(flagOf('pl')).toBe('🇵🇱');
    expect(flagOf('')).toBe('');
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

describe('deliverySearch', () => {
  const base: DeliveryItem = {
    id: '5-S-AB-2026', type: 'S', status: 'signed', ownerName: 'Anna Nowak', companyName: 'Müller Foods', submissionDate: '2026-12-01',
    enovaOrder: 'ZO/0016/12/2026', delivery: { incoterm: 'DAP', city: 'Berlin', country: 'DE', dateFrom: '2026-12-10', dateTo: '2026-12-12' },
    party: { city: 'Hamburg', country: 'DE' }, products: [{ name: 'Whey 80', quantity: 1000, unit: 'KG' }],
    packingLists: [{ id: 'PL-1', status: 'issued', data: { shipmentDate: '2026-12-08', loading: { name: 'Warehouse', street: '', postalCode: '', city: 'Rzeszów', country: 'PL' }, transport: { carrier: 'Raben' } } as never }],
    searchFields: [{ label: 'Delivery instructions', value: 'Call before unloading' }],
  };
  it('finds words the row shows without a match line, also without Polish letters and by country name', () => {
    expect(deliverySearch(base, 'muller germany rzeszow')).toEqual({ hit: true, match: null });
    expect(deliverySearch(base, 'zo/0016 10.12')).toEqual({ hit: true, match: null });
    expect(deliverySearch(base, '')).toEqual({ hit: true, match: null });
  });
  it('finds hidden fields and the packing lists and says where', () => {
    expect(deliverySearch(base, 'unloading')).toEqual({ hit: true, match: { label: 'Delivery instructions', value: 'Call before unloading' } });
    expect(deliverySearch(base, 'raben').match?.label).toBe('Packing list PL-1');
  });
  it('needs every word', () => {
    expect(deliverySearch(base, 'muller lublin').hit).toBe(false);
  });
});
