// Notifications of the BID BUY board (B1–B8, owner's decisions of 15.12.2026, Claude Doc "Plan: powiadomienia
// tablicy kart BID BUY"). The database finds the events (purchase_api.bid_board_news, db/central/bid_board_notices.sql);
// these rules turn them into bells (English, like the Intranet) and e-mails (Polish, Nutri APEX look).
//   B1 new card, B2 new offer in the top 5, B3 overdue in its column, B4 sold for certain (Won), B5 probably sold:
//      the bell at once; B1 and B2 also in one e-mail an hour.
//   B3 + B6 (the BID BUY runs out in 2 days): the morning review at 8:00 on working days, one e-mail.
//   B7 someone else moved or wrote on a card: the bell (the Intranet sends it when the move is saved).
//   B8 the week in numbers: e-mail to administrators on Monday at 8:00.
// Everything goes to the owners of the queue: people with Purchase Manager who are not administrators (Michał Roman);
// administrators get only the weekly summary. Traders get nothing (decision of 10.11.2026).

import { LOST_REASON_NAMES, STAGE_NAMES, type BidStage, type LostReason } from './bidBoard.js';

export type BoardEventKind = 'B1' | 'B2' | 'B3' | 'B4' | 'B5';

/** One event as purchase_api.bid_board_news returns it: the card in one line, plus what happened. */
export interface BoardEvent {
  kind: BoardEventKind;
  id: number;
  ticket: string;
  stage: BidStage;
  product: string | null;
  trader: string | null;
  stageChangedAt: string;
  openUntil: string | null;
  /** B1: offers on the new card. */
  offers?: number;
  /** B2: the new offer. */
  supplier?: string | null;
  priceEurPerKg?: number | null;
  rank?: number;
  /** B3: hours in the column. */
  hours?: number;
}

/** A card in the morning review (purchase_api.bid_board_digest('morning')). */
export interface DigestCard {
  id: number;
  ticket: string;
  stage: BidStage;
  product: string | null;
  trader: string | null;
  stageChangedAt: string;
  openUntil: string | null;
  hours?: number;
}

export interface MorningDigest {
  overdue: DigestCard[];
  expiring: DigestCard[];
}

/** apex_chat_api.bid_board_stats(7), the weekly summary. */
export interface WeekStats {
  days: number;
  openNow: Partial<Record<BidStage, number>>;
  overdueNow: number;
  won: number;
  lostByReason: Partial<Record<LostReason, number>>;
  medianHoursInColumn: Partial<Record<BidStage, number>> | null;
  moves: number;
}

/** The address of a card on the board. */
export const cardLink = (ticket: string) => `/purchase?card=${encodeURIComponent(ticket)}`;
export const cardSubject = (ticket: string) => `bid:${ticket}`;

/** "BID-0587 · Taurine · Jakub Chrobak" */
export const cardLine = (c: { ticket: string; product?: string | null; trader?: string | null }) =>
  [c.ticket, c.product, c.trader].filter(Boolean).join(' · ');

const eur = (n: number | null | undefined) => (n == null ? null : `${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR/kg`);
const eurPl = (n: number | null | undefined) => (n == null ? null : `${n.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR/kg`);

/** "5 h", "3 days" */
export function waited(hours: number): string {
  return hours < 48 ? `${Math.max(1, Math.round(hours))} h` : `${Math.floor(hours / 24)} days`;
}
/** "5 h", "3 dni" */
export function waitedPl(hours: number): string {
  if (hours < 48) return `${Math.max(1, Math.round(hours))} h`;
  const d = Math.floor(hours / 24);
  return `${d} dni`;
}

export interface BellNotice {
  kind: string;
  title: string;
  body: string;
  link: string;
  subject: string;
}

/**
 * The bells of one run: one per event, the new offers of one card together ("3 new offers on BID-0587").
 * Kinds: purchase.bid.new and purchase.bid.overdue and purchase.bid.maybe-sold ask Michał to act (To do, closed when
 * the card moves); purchase.bid.offer and purchase.bid.sold are updates.
 */
export function bellNotices(events: BoardEvent[]): BellNotice[] {
  const out: BellNotice[] = [];
  const offers = new Map<string, BoardEvent[]>();
  for (const e of events) {
    const base = { link: cardLink(e.ticket), subject: cardSubject(e.ticket) };
    const what = [e.product, e.trader].filter(Boolean).join(' · ');
    switch (e.kind) {
      case 'B1':
        out.push({ ...base, kind: 'purchase.bid.new', title: `New card ${cardLine(e)}`, body: `New BID BUY from Apex Bid, ${e.offers ?? 0} supplier ${e.offers === 1 ? 'offer' : 'offers'} on the card.` });
        break;
      case 'B2':
        offers.set(e.ticket, [...(offers.get(e.ticket) ?? []), e]);
        break;
      case 'B3':
        out.push({ ...base, kind: 'purchase.bid.overdue', title: `${e.ticket} is overdue in ${STAGE_NAMES[e.stage]}`, body: `${what}${what ? ' · ' : ''}${waited(e.hours ?? 0)} in ${STAGE_NAMES[e.stage]}. Move it on or close it.` });
        break;
      case 'B4':
        out.push({ ...base, kind: 'purchase.bid.sold', title: `${e.ticket} won: sold in Apex Bid`, body: `${what}${what ? '. ' : ''}A BID SOLD is linked to this BID BUY, so the card moved to Won by itself.` });
        break;
      case 'B5':
        out.push({ ...base, kind: 'purchase.bid.maybe-sold', title: `${e.ticket} may be sold in Apex Bid`, body: `${what}${what ? '. ' : ''}A BID SOLD probably belongs to this card. Check it and move the card to Won if it does.` });
        break;
    }
  }
  for (const [ticket, list] of offers) {
    const first = list[0];
    const items = list.map((o) => [o.supplier ?? 'Supplier', eur(o.priceEurPerKg), o.rank ? `#${o.rank}` : null].filter(Boolean).join(' '));
    out.push({
      kind: 'purchase.bid.offer',
      link: cardLink(ticket),
      subject: cardSubject(ticket),
      title: list.length === 1 ? `New offer on ${cardLine(first)}` : `${list.length} new offers on ${cardLine(first)}`,
      body: `In the top 5 (${STAGE_NAMES[first.stage]}): ${items.join(', ')}.`,
    });
  }
  return out;
}

export interface BoardMail {
  module: string;
  title: string;
  lead: string;
  details: [string, string][];
  links: { label: string; path: string }[];
  button: { label: string; path: string };
  footer: string;
}

const MAX_LINES = 30;
const MAX_LINKS = 12;
const plural = (n: number, one: string, few: string, many: string) => {
  if (n === 1) return one;
  const t = n % 10;
  const h = n % 100;
  return t >= 2 && t <= 4 && (h < 12 || h > 14) ? few : many;
};
const FOOTER_OWNER = 'Dostajesz tę wiadomość, bo obsługujesz tablicę BID BUY w Purchase Manager.';

/** The hourly e-mail (B1, B2): new cards and offers since the last one; null when there is nothing. */
export function hourlyMail(events: BoardEvent[]): BoardMail | null {
  const cards = events.filter((e) => e.kind === 'B1');
  const offers = events.filter((e) => e.kind === 'B2');
  if (!cards.length && !offers.length) return null;
  const details: [string, string][] = [];
  for (const c of cards) details.push([c.ticket, `nowa karta · ${[c.product, c.trader].filter(Boolean).join(' · ')} · ofert: ${c.offers ?? 0}`]);
  for (const o of offers) {
    details.push([o.ticket, `nowa oferta · ${[o.product, o.supplier, eurPl(o.priceEurPerKg), o.rank ? `miejsce ${o.rank}` : null].filter(Boolean).join(' · ')}`]);
  }
  const tickets = [...new Set(events.map((e) => e.ticket))];
  const parts = [
    cards.length ? `${cards.length} ${plural(cards.length, 'nowa karta', 'nowe karty', 'nowych kart')}` : null,
    offers.length ? `${offers.length} ${plural(offers.length, 'nowa oferta', 'nowe oferty', 'nowych ofert')} w pierwszej piątce` : null,
  ].filter(Boolean);
  return {
    module: 'Purchase',
    title: 'Nowości na tablicy BID BUY',
    lead: `od ostatniej wiadomości na tablicy jest ${parts.join(' i ')}.`,
    details: cut(details),
    links: tickets.slice(0, MAX_LINKS).map((t) => ({ label: t, path: cardLink(t) })),
    button: { label: 'Otwórz tablicę', path: '/purchase' },
    footer: FOOTER_OWNER,
  };
}

/** The morning review (B3 + B6): overdue cards, oldest first, and cards whose BID BUY runs out; null when none. */
export function morningMail(digest: MorningDigest, now = Date.now()): BoardMail | null {
  const { overdue, expiring } = digest;
  if (!overdue.length && !expiring.length) return null;
  const details: [string, string][] = [];
  for (const c of overdue) {
    const hours = c.hours ?? (now - new Date(c.stageChangedAt).getTime()) / 3_600_000;
    details.push([c.ticket, `${[c.product, c.trader].filter(Boolean).join(' · ')} · ${waitedPl(hours)} w ${STAGE_NAMES[c.stage]}`]);
  }
  for (const c of expiring) {
    details.push([c.ticket, `${[c.product, c.trader].filter(Boolean).join(' · ')} · BID BUY ważny do ${c.openUntil ? plDate(c.openUntil) : '?'}, karta w ${STAGE_NAMES[c.stage]}`]);
  }
  const parts = [
    overdue.length ? `${overdue.length} ${plural(overdue.length, 'karta czeka', 'karty czekają', 'kart czeka')} za długo w swojej kolumnie` : null,
    expiring.length ? `${expiring.length} ${plural(expiring.length, 'karcie', 'kartom', 'kartom')} w New lub Sourcing kończy się ważność BID BUY` : null,
  ].filter(Boolean);
  const tickets = [...expiring, ...overdue].map((c) => c.ticket);
  return {
    module: 'Purchase',
    title: 'Twoje karty na dziś',
    lead: `${parts.join(', a ')}. Przesuń je dalej albo zamknij z powodem.`,
    details: cut(details),
    links: [...new Set(tickets)].slice(0, MAX_LINKS).map((t) => ({ label: t, path: cardLink(t) })),
    button: { label: 'Otwórz tablicę', path: '/purchase' },
    footer: `${FOOTER_OWNER} Przegląd przychodzi o 8:00 w dni robocze, gdy coś zalega. Progi: New 4 h, Sourcing 48 h, Offer sent 5 dni.`,
  };
}

/** The weekly summary for administrators (B8). */
export function weeklyMail(stats: WeekStats): BoardMail {
  const open = stats.openNow ?? {};
  const lost = Object.entries(stats.lostByReason ?? {}) as [LostReason, number][];
  const lostTotal = lost.reduce((s, [, n]) => s + n, 0);
  const median = stats.medianHoursInColumn ?? {};
  const details: [string, string][] = [
    ['Otwarte teraz', (['new', 'sourcing', 'offered'] as BidStage[]).map((s) => `${STAGE_NAMES[s]} ${open[s] ?? 0}`).join(' · ')],
    ['Przeterminowane teraz', String(stats.overdueNow ?? 0)],
    [`Won (${stats.days} dni)`, String(stats.won ?? 0)],
    [`Lost (${stats.days} dni)`, lostTotal ? `${lostTotal}: ${lost.sort((a, b) => b[1] - a[1]).map(([r, n]) => `${LOST_REASON_NAMES[r] ?? r} ${n}`).join(', ')}` : '0'],
  ];
  const medians = (['new', 'sourcing', 'offered'] as BidStage[]).filter((s) => median[s] != null).map((s) => `${STAGE_NAMES[s]} ${waitedPl(Number(median[s]))}`);
  if (medians.length) details.push(['Mediana czasu w kolumnie', medians.join(' · ')]);
  details.push(['Przesunięcia kart', String(stats.moves ?? 0)]);
  return {
    module: 'Purchase',
    title: 'Tablica BID BUY: podsumowanie tygodnia',
    lead: `tak wyglądała tablica kart BID BUY w ostatnich ${stats.days} dniach.`,
    details,
    links: [],
    button: { label: 'Otwórz tablicę', path: '/purchase' },
    footer: 'Dostajesz tę wiadomość jako administrator Intranetu. Podsumowanie przychodzi w poniedziałki o 8:00.',
  };
}

/** B7: someone else moved a card or wrote a note on it. */
export function changeBell(change: { ticket: string; product?: string | null; trader?: string | null; actor: string; to?: BidStage | null; note?: string | null }): BellNotice {
  const base = { link: cardLink(change.ticket), subject: cardSubject(change.ticket), kind: 'purchase.bid.changed' };
  const what = [change.product, change.trader].filter(Boolean).join(' · ');
  if (change.to) return { ...base, title: `${change.actor} moved ${change.ticket} to ${STAGE_NAMES[change.to]}`, body: [what, change.note].filter(Boolean).join(' · ') || 'Open the card to see its history.' };
  return { ...base, title: `${change.actor} wrote a note on ${change.ticket}`, body: [what, change.note ? `“${change.note.slice(0, 200)}”` : null].filter(Boolean).join(' · ') };
}

/** Too many lines: the first ones and "… i jeszcze N". */
function cut(lines: [string, string][]): [string, string][] {
  if (lines.length <= MAX_LINES) return lines;
  return [...lines.slice(0, MAX_LINES - 1), ['…', `i jeszcze ${lines.length - MAX_LINES + 1} na tablicy`]];
}

function plDate(iso: string): string {
  const d = new Date(iso);
  return new Intl.DateTimeFormat('pl-PL', { timeZone: 'Europe/Warsaw', day: '2-digit', month: '2-digit' }).format(d);
}

/** When the morning review and the weekly summary are due: 8:00 Polish time or later, once a day (the base keeps it). */
export const DIGEST_HOUR = 8;

/** The day (YYYY-MM-DD), hour and weekday (1 = Monday) in Poland. */
export function polishClock(now: Date): { day: string; hour: number; weekday: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday) + 1;
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), weekday };
}

