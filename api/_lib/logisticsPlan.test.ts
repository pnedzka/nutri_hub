import { describe, expect, it } from 'vitest';
import type { DeliveryItem } from '../../shared/deliveries.js';
import { isActionKind } from '../../shared/notifications.js';
import { renderApexMail } from './apexMail.js';
import { hasNews, logisticsPlan, logisticsPlanNotice, shiftWorkingDays } from './logisticsPlan.js';

type List = { id?: string; status: 'draft' | 'signature' | 'issued'; date: string; quantity?: number };
const item = (id: string, from: string, to: string, patch: Partial<Omit<DeliveryItem, 'packingLists'>> & { lists?: List[] } = {}): DeliveryItem => {
  const { lists = [], ...rest } = patch;
  return {
    id, type: 'S', status: 'signed', ownerName: 'Tom Trader', companyName: 'Acme Foods', submissionDate: '2026-11-02', enovaOrder: null,
    delivery: { incoterm: 'DDP', city: 'Berlin', country: 'DE', dateFrom: from, dateTo: to },
    party: { city: 'Berlin', country: 'DE' },
    products: [{ name: 'Whey WPC80', quantity: 1000, unit: 'KG' }],
    packingLists: lists.map((l, n) => ({ id: l.id ?? `PL-${id}-${n + 1}`, status: l.status, data: { shipmentDate: l.date, lines: [{ contractLine: 0, packages: (l.quantity ?? 1000) / 25, netPerPackageKg: 25 }] } })) as unknown as DeliveryItem['packingLists'],
    ...rest,
  };
};
const ids = (items: DeliveryItem[]) => items.map((i) => i.id);
const checks = (items: DeliveryItem[], today: string) => logisticsPlan(items, today).checks.map((c) => `${c.item.id} ${c.why}`);

// 18.11.2026 is a Wednesday, 23.11.2026 a Monday.
const WED = '2026-11-18';
const MON = '2026-11-23';

describe('logisticsPlan', () => {
  it('counts working days both ways, over weekends and holidays', () => {
    expect(shiftWorkingDays('2026-11-20', 1)).toBe('2026-11-23');
    expect(shiftWorkingDays('2026-12-28', -1)).toBe('2026-12-23');
  });

  it('lists a delivery as newly overdue once, then only on the first working day of the week', () => {
    const fresh = item('1-S', '2026-11-10', '2026-11-17');
    const old = item('2-S', '2026-11-02', '2026-11-06');
    const wed = logisticsPlan([fresh, old], WED);
    expect([ids(wed.newOverdue), ids(wed.oldOverdue), wed.listOld]).toEqual([['1-S'], ['2-S'], false]);
    expect(hasNews(logisticsPlan([old], WED))).toBe(false);
    expect(hasNews(logisticsPlan([old], MON))).toBe(true);
    // A window that ended on Saturday is new on Monday.
    expect(ids(logisticsPlan([item('3-S', '2026-11-19', '2026-11-21')], MON).newOverdue)).toEqual(['3-S']);
    // 7.4.2026 is the Tuesday after Easter Monday.
    expect(logisticsPlan([], '2026-04-07').listOld).toBe(true);
  });

  it('leaves out what a signed packing list covers, and keeps partly shipped and unsigned ones', () => {
    const plan = logisticsPlan([
      item('1-S', '2026-11-10', '2026-11-17', { lists: [{ status: 'issued', date: '2026-11-12' }] }),
      item('2-S', '2026-11-10', '2026-11-17', { lists: [{ status: 'issued', date: '2026-11-12', quantity: 400 }] }),
      item('3-S', '2026-11-10', '2026-11-17', { lists: [{ status: 'signature', date: '2026-11-19' }] }),
    ], WED);
    expect(ids(plan.newOverdue)).toEqual(['2-S', '3-S']);
  });

  it('finds deadlines within 3 working days and windows that open in 3 working days, each in one place', () => {
    const plan = logisticsPlan([
      item('1-S', '2026-11-02', '2026-11-18'),
      item('2-S', '2026-11-02', '2026-11-23'),
      item('3-S', '2026-11-02', '2026-11-24'),
      item('4-S', '2026-11-21', '2026-11-30'), // Saturday: with Monday, the third working day
      item('5-P', '2026-11-23', '2026-11-27', { type: 'P' }),
      item('6-S', '2026-11-24', '2026-11-30'),
      item('7-S', '2026-11-23', '2026-11-23'),
    ], WED);
    expect(ids(plan.dueSoon)).toEqual(['1-S', '2-S', '7-S']);
    expect(ids(plan.toOrganise)).toEqual(['4-S', '5-P']);
  });

  it('lists transports of today and the next working day', () => {
    const plan = logisticsPlan([
      item('1-S', '2026-11-16', '2026-12-10', { lists: [{ status: 'draft', date: '2026-11-19' }] }),
      item('2-P', '2026-11-18', '2026-11-27', { type: 'P' }),
      item('3-P', '2026-11-20', '2026-11-27', { type: 'P' }),
      item('4-P', '2026-11-18', '2026-11-27', { type: 'P', status: 'admin_review' }),
    ], WED);
    expect(plan.transports.map((t) => `${t.day} ${t.item.id}`)).toEqual(['2026-11-18 2-P', '2026-11-19 1-S']);
  });

  it('points at problems', () => {
    expect(checks([item('1-P', '2026-11-20', '2026-11-27', { type: 'P', status: 'admin_review' })], WED)).toEqual(['1-P unsigned']);
    expect(checks([item('1-S', '2026-11-02', '2026-12-10', { lists: [{ status: 'signature', date: '2026-11-17' }] })], WED)).toEqual(['1-S list-late']);
    // A purchase whose window ended is a question, once.
    const purchase = item('1-P', '2026-11-10', '2026-11-17', { type: 'P' });
    expect(checks([purchase], WED)).toEqual(['1-P arrived']);
    expect(checks([purchase], '2026-11-19')).toEqual([]);
    // Without a date: only in the weekly look.
    expect(checks([item('1-S', '', '')], WED)).toEqual([]);
    expect(checks([item('1-S', '', '')], MON)).toEqual(['1-S no-date']);
  });

  it('asks for tracking the day after the shipment and on Mondays, not when the client collects', () => {
    const lists: List[] = [{ status: 'issued', date: '2026-11-17' }];
    const shipping = { trackingNumber: '', trackingLink: '', notes: '', customerPickup: false, updatedBy: null, updatedAt: null };
    const sent = item('1-S', '2026-11-10', '2026-11-20', { lists });
    expect(checks([sent], WED)).toEqual(['1-S no-tracking']);
    expect(checks([sent], '2026-11-19')).toEqual([]);
    expect(checks([sent], MON)).toEqual(['1-S no-tracking']);
    expect(checks([sent], '2026-12-07')).toEqual([]);
    expect(checks([{ ...sent, shipping: { ...shipping, trackingNumber: 'T1' } }], WED)).toEqual([]);
    expect(checks([{ ...sent, shipping: { ...shipping, customerPickup: true } }], WED)).toEqual([]);
  });
});

describe('logisticsPlanNotice', () => {
  const to = [{ id: 'u1', email: 'log@example.com', name: 'Lena Log' }];
  const notice = (items: DeliveryItem[], today = WED) => logisticsPlanNotice(logisticsPlan(items, today), to, today, 'https://hub.example');

  it('writes nothing without news or without people', () => {
    expect(notice([])).toBeNull();
    expect(logisticsPlanNotice(logisticsPlan([item('1-S', '2026-11-10', '2026-11-17')], WED), [], WED, '')).toBeNull();
  });

  it('is a to-do only when something needs attention', () => {
    const late = notice([item('1-S', '2026-11-10', '2026-11-17'), item('2-S', '2026-11-02', '2026-11-06')])!;
    expect(isActionKind(late.kind)).toBe(true);
    expect(late.body).toBe('2 overdue (1 new)');
    expect(late.email!.lead).toContain('Starsze zaległości (1)');
    expect(isActionKind(notice([item('5-P', '2026-11-23', '2026-11-27', { type: 'P' })])!.kind)).toBe(false);
  });

  it('writes one e-mail with sections, links and escaped names', () => {
    const n = notice([item('1-S', '2026-11-10', '2026-11-17', { companyName: 'A <b> & Co' }), item('5-P', '2026-11-23', '2026-11-27', { type: 'P', delivery: { incoterm: 'FCA', city: 'Berlin', country: 'DE', dateFrom: '2026-11-23', dateTo: '2026-11-27' } })])!;
    const { button, ...mail } = n.email!;
    const { html, text, subject } = renderApexMail({ ...mail, name: 'Lena Log', button: { label: button, url: 'https://hub.example/contracts/deliveries' } });
    expect(subject).toBe('Nutri APEX – Logistyka: Plan dostaw na 18.11.2026');
    expect(html).toContain('A &lt;b&gt; &amp; Co');
    expect(html).toContain('href="https://hub.example/contracts/1-S"');
    expect(text).toContain('Nowe po terminie (1):');
    expect(text).toContain('brak packing listy');
    expect(text).toContain('odbieramy my (FCA Berlin, Niemcy)');
  });

  it('counts the rows that do not fit', () => {
    const n = notice(Array.from({ length: 18 }, (_, i) => item(`${i + 10}-S`, '2026-11-10', '2026-11-17')))!;
    expect(n.email!.sections![0].rows).toHaveLength(15);
    expect(n.email!.sections![0].note).toContain('I jeszcze 3');
  });
});
