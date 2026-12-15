import { describe, expect, it } from 'vitest';
import { bellNotices, cardLink, changeBell, hourlyMail, morningMail, polishClock, weeklyMail, type BoardEvent, type DigestCard } from './bidNotices';
import { isActionKind } from './notifications';

const ev = (patch: Partial<BoardEvent> & Pick<BoardEvent, 'kind' | 'id'>): BoardEvent => ({
  ticket: `BID-${String(patch.id).padStart(4, '0')}`, stage: 'new', product: 'Taurine', trader: 'Jakub Chrobak',
  stageChangedAt: '2026-12-15T08:00:00Z', openUntil: '2026-12-20T08:00:00Z', ...patch,
});

describe('bells of the BID BUY board', () => {
  it('one bell per event with the ticket, a link to the card and the card as its subject', () => {
    const [b] = bellNotices([ev({ kind: 'B1', id: 40722, offers: 3 })]);
    expect(b).toEqual({
      kind: 'purchase.bid.new', title: 'New card BID-40722 · Taurine · Jakub Chrobak', body: 'New BID BUY from Apex Bid, 3 supplier offers on the card.',
      link: '/purchase?card=BID-40722', subject: 'bid:BID-40722',
    });
  });

  it('new offers of one card come in one bell', () => {
    const bells = bellNotices([
      ev({ kind: 'B2', id: 5, stage: 'offered', supplier: 'FreshCo', priceEurPerKg: 3.5, rank: 1 }),
      ev({ kind: 'B2', id: 5, stage: 'offered', supplier: 'Other', priceEurPerKg: null, rank: 4 }),
      ev({ kind: 'B2', id: 6, supplier: 'Solo', priceEurPerKg: 10, rank: 2 }),
    ]);
    expect(bells).toHaveLength(2);
    expect(bells[0].title).toBe('2 new offers on BID-0005 · Taurine · Jakub Chrobak');
    expect(bells[0].body).toBe('In the top 5 (Offer sent): FreshCo 3.50 EUR/kg #1, Other #4.');
    expect(bells[1].title).toBe('New offer on BID-0006 · Taurine · Jakub Chrobak');
  });

  it('overdue, sold and maybe sold say what to do; new, overdue and maybe sold are to-dos', () => {
    const [overdue, sold, maybe] = bellNotices([
      ev({ kind: 'B3', id: 7, stage: 'sourcing', hours: 75 }),
      ev({ kind: 'B4', id: 8, stage: 'won' }),
      ev({ kind: 'B5', id: 9, stage: 'offered' }),
    ]);
    expect(overdue.title).toBe('BID-0007 is overdue in Sourcing');
    expect(overdue.body).toContain('3 days in Sourcing');
    expect(sold.title).toBe('BID-0008 won: sold in Apex Bid');
    expect(maybe.title).toBe('BID-0009 may be sold in Apex Bid');
    expect([overdue, sold, maybe].map((b) => isActionKind(b.kind))).toEqual([true, false, true]);
    expect(isActionKind('purchase.bid.new')).toBe(true);
    expect(isActionKind('purchase.bid.offer')).toBe(false);
  });

  it('someone else moved a card or wrote a note (B7)', () => {
    expect(changeBell({ ticket: 'BID-0587', actor: 'Paweł Nędzka', to: 'lost', note: 'Price' }).title).toBe('Paweł Nędzka moved BID-0587 to Lost');
    const note = changeBell({ ticket: 'BID-0587', actor: 'Paweł Nędzka', note: 'Call the supplier' });
    expect(note.title).toBe('Paweł Nędzka wrote a note on BID-0587');
    expect(note.body).toContain('Call the supplier');
    expect(isActionKind(note.kind)).toBe(false);
  });
});

describe('e-mails of the BID BUY board', () => {
  it('the hourly e-mail lists new cards and offers with links, in Polish', () => {
    const mail = hourlyMail([ev({ kind: 'B1', id: 1, offers: 0 }), ev({ kind: 'B2', id: 2, supplier: 'FreshCo', priceEurPerKg: 3.5, rank: 1 }), ev({ kind: 'B2', id: 2, supplier: 'X', rank: 3 })])!;
    expect(mail.lead).toBe('od ostatniej wiadomości na tablicy jest 1 nowa karta i 2 nowe oferty w pierwszej piątce.');
    expect(mail.details[0]).toEqual(['BID-0001', 'nowa karta · Taurine · Jakub Chrobak · ofert: 0']);
    expect(mail.details[1][1]).toBe('nowa oferta · Taurine · FreshCo · 3,50 EUR/kg · miejsce 1');
    expect(mail.links).toEqual([{ label: 'BID-0001', path: cardLink('BID-0001') }, { label: 'BID-0002', path: cardLink('BID-0002') }]);
    expect(hourlyMail([ev({ kind: 'B3', id: 1 })])).toBeNull();
  });

  it('the morning review: overdue and running out, nothing when nothing waits', () => {
    const c = (id: number, patch: Partial<DigestCard> = {}): DigestCard => ({ id, ticket: `BID-${id}`, stage: 'offered', product: 'Whey', trader: 'Ann', stageChangedAt: '2026-12-01T08:00:00Z', openUntil: '2026-12-16T12:00:00Z', ...patch });
    const mail = morningMail({ overdue: [c(1001, { hours: 340 })], expiring: [c(1002, { stage: 'sourcing' })] })!;
    expect(mail.title).toBe('Twoje karty na dziś');
    expect(mail.lead).toBe('1 karta czeka za długo w swojej kolumnie, a 1 karcie w New lub Sourcing kończy się ważność BID BUY. Przesuń je dalej albo zamknij z powodem.');
    expect(mail.details).toEqual([
      ['BID-1001', 'Whey · Ann · 14 dni w Offer sent'],
      ['BID-1002', 'Whey · Ann · BID BUY ważny do 16.12, karta w Sourcing'],
    ]);
    expect(morningMail({ overdue: [], expiring: [] })).toBeNull();
    const many = morningMail({ overdue: Array.from({ length: 40 }, (_, i) => c(2000 + i, { hours: 200 })), expiring: [] })!;
    expect(many.details).toHaveLength(30);
    expect(many.details.at(-1)).toEqual(['…', 'i jeszcze 11 na tablicy']);
    expect(many.lead.startsWith('40 kart czeka')).toBe(true);
  });

  it('the weekly summary for administrators', () => {
    const mail = weeklyMail({ days: 7, openNow: { new: 2, sourcing: 5, offered: 12 }, overdueNow: 9, won: 3, lostByReason: { expired: 20, price: 2 }, medianHoursInColumn: { new: 3, sourcing: 60 }, moves: 41 });
    expect(mail.details).toEqual([
      ['Otwarte teraz', 'New 2 · Sourcing 5 · Offer sent 12'],
      ['Przeterminowane teraz', '9'],
      ['Won (7 dni)', '3'],
      ['Lost (7 dni)', '22: Expired 20, Price too high 2'],
      ['Mediana czasu w kolumnie', 'New 3 h · Sourcing 2 dni'],
      ['Przesunięcia kart', '41'],
    ]);
  });
});

describe('the Polish clock', () => {
  it('day, hour and weekday in Warsaw', () => {
    expect(polishClock(new Date('2026-12-14T07:05:00Z'))).toEqual({ day: '2026-12-14', hour: 8, weekday: 1 });
    expect(polishClock(new Date('2026-12-14T23:30:00Z'))).toEqual({ day: '2026-12-15', hour: 0, weekday: 2 });
    expect(polishClock(new Date('2026-07-06T06:00:00Z')).hour).toBe(8);
  });
});
