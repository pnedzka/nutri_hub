// The BID BUY board of the Purchase Manager (/purchase, decisions of 15.12.2026): every BID BUY card is a ticket that
// moves through five columns. The database keeps the stage (core.bid_proposals.stage, db/central/bid_board.sql) and
// checks every move again; the rules here are for the screen and the server's input check.

import type { ProposalStatus } from './purchaseApi.js';
import type { TicketRegulatory } from './regulatory.js';

/** Claude's reading of a ticket's details, as saved on the ticket. */
export type TicketCheckStatus = NonNullable<TicketRegulatory['status']>;

export type BidStage = 'new' | 'sourcing' | 'offered' | 'won' | 'lost';
export const BID_STAGES: readonly BidStage[] = ['new', 'sourcing', 'offered', 'won', 'lost'];

export const STAGE_NAMES: Record<BidStage, string> = {
  new: 'New',
  sourcing: 'Sourcing',
  offered: 'Offer sent',
  won: 'Won',
  lost: 'Lost',
};

/** One line under each column's name. */
export const STAGE_HINTS: Record<BidStage, string> = {
  new: 'New BID BUY from Apex Bid',
  sourcing: 'Asking suppliers',
  offered: 'BID SELL sent to the trader',
  won: 'Sold: BID SOLD or contract',
  lost: 'Closed, with the reason',
};

/** Why a card is lost. The first ones are picked on the board; expired and archived come only from the database. */
export type LostReason =
  | 'price'
  | 'no_offer'
  | 'customer_silent'
  | 'bought_elsewhere'
  | 'lead_time'
  | 'quality'
  | 'other'
  | 'expired'
  | 'archived';

export const PICKABLE_LOST_REASONS: readonly LostReason[] = ['price', 'no_offer', 'customer_silent', 'bought_elsewhere', 'lead_time', 'quality', 'other'];

export const LOST_REASON_NAMES: Record<LostReason, string> = {
  price: 'Price too high',
  no_offer: 'No supplier offer',
  customer_silent: 'Customer silent',
  bought_elsewhere: 'Bought elsewhere',
  lead_time: 'Lead time',
  quality: 'Quality or certificates',
  other: 'Other',
  expired: 'Expired',
  archived: 'Closed before the board',
};

/**
 * Hours a card may wait in a column before it is overdue (a red badge; decision of 15.12.2026: cards in Offer sent
 * never close by themselves, they turn red after 5 days). Won and Lost are done.
 */
export const OVERDUE_HOURS: Partial<Record<BidStage, number>> = { new: 4, sourcing: 48, offered: 120 };

/** The ticket number: BID-0587 (the card's id, at least four digits). */
export function ticketId(id: number): string {
  return `BID-${String(id).padStart(4, '0')}`;
}

/** The card id in "BID-0587", "bid 587" or "587"; null for anything else. */
export function parseTicket(value: string | null | undefined): number | null {
  const match = /^\s*(?:bid[\s-]*)?0*(\d{1,9})\s*$/i.exec(value ?? '');
  const id = match ? Number(match[1]) : NaN;
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** A card on the board: the BID BUY and where it stands. The full card (offers) is loaded when it is opened. */
export interface BoardCard {
  id: number;
  ticket: string;
  stage: BidStage;
  status: ProposalStatus;
  stageChangedAt: string;
  stageChangedBy: string | null;
  lostReason: LostReason | null;
  /** Null for a BID BUY not matched to a product yet: the card's name then comes from the BID text (16.12.2026). */
  productId: number | null;
  product: string;
  category: string | null;
  bidBuyAt: string | null;
  openUntil: string | null;
  salesRep: string | null;
  customer: string | null;
  requestedKg: number | null;
  requestedIncoterms: string | null;
  requestedLocation: string | null;
  targetPriceEurPerKg: number | null;
  targetPrice: number | null;
  targetCurrency: string | null;
  targetPriceUnit: string | null;
  optionsCount: number;
  /** The offer that went to the trader. */
  chosen: { optionId: number; supplier: string | null; priceEurPerKg: number | null; price: number | null; currency: string | null; priceUnit: string | null } | null;
  /** A sale from Apex Bid for the BID BUY: certain moves the card to Won by itself. */
  sold: 'certain' | 'probable' | null;
  notes: number;
  /** The ticket's regulatory check (db/central/bid_board_regulatory.sql): undefined when nobody filled in the details. */
  regulatory?: { status: TicketCheckStatus | null };
}

export interface BidBoard {
  /** Won and Lost show the cards of the last `days` days. */
  days: number;
  items: BoardCard[];
  /** Won and Lost cards older than that, in the list. */
  older: Partial<Record<BidStage, number>>;
}

export interface BoardHistoryEntry {
  id: number;
  kind: 'stage' | 'note';
  fromStage: BidStage | null;
  toStage: BidStage | null;
  lostReason: LostReason | null;
  note: string | null;
  by: string;
  at: string;
}

const HOUR = 3_600_000;

/** Hours the card has been in its column. */
export function hoursInStage(card: Pick<BoardCard, 'stageChangedAt'>, now = Date.now()): number {
  return Math.max(0, (now - new Date(card.stageChangedAt).getTime()) / HOUR);
}

export function isOverdue(card: Pick<BoardCard, 'stage' | 'stageChangedAt'>, now = Date.now()): boolean {
  const limit = OVERDUE_HOURS[card.stage];
  return limit !== undefined && hoursInStage(card, now) > limit;
}

/** "35 min", "5 h", "3 days" in the column. */
export function timeInStage(card: Pick<BoardCard, 'stageChangedAt'>, now = Date.now()): string {
  const hours = hoursInStage(card, now);
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.floor(hours)} h`;
  return `${Math.floor(hours / 24)} days`;
}

/** The queue columns show the longest waiting first; the others the latest first. */
export function sortColumn(stage: BidStage, cards: BoardCard[]): BoardCard[] {
  const at = (c: BoardCard) => new Date(c.stageChangedAt).getTime();
  // Sourcing is a queue (longest waiting first); New shows the latest BID BUY on top (Paweł, 16.12.2026).
  const oldestFirst = stage === 'sourcing';
  return [...cards].sort((a, b) => (oldestFirst ? at(a) - at(b) : at(b) - at(a)) || b.id - a.id);
}

/** What the copy button next to the ticket puts on the clipboard: "BID-0587 · Creatine · Anna Nowak". */
export function ticketLine(card: Pick<BoardCard, 'ticket' | 'product' | 'salesRep'>): string {
  return [card.ticket, card.product, card.salesRep].filter(Boolean).join(' · ');
}

export interface BoardFilter {
  rep?: string | null;
  overdueOnly?: boolean;
}

/** The trader filter and "Only overdue" work on the loaded cards; the text search goes to the server. */
export function filterCards(cards: BoardCard[], filter: BoardFilter, now = Date.now()): BoardCard[] {
  return cards.filter((c) => (!filter.rep || c.salesRep === filter.rep) && (!filter.overdueOnly || isOverdue(c, now)));
}

/** The traders on the cards, for the filter. */
export function salesReps(cards: BoardCard[]): string[] {
  return [...new Set(cards.map((c) => c.salesRep).filter((r): r is string => !!r))].sort((a, b) => a.localeCompare(b));
}

/**
 * What a move needs before it can be saved, or null when it can go straight away: Offer sent needs the offer that
 * went to the trader (chosen on the opened card), Lost needs a reason.
 */
export function moveNeeds(card: Pick<BoardCard, 'stage' | 'chosen'>, to: BidStage): 'offer' | 'reason' | null {
  if (to === 'offered' && !card.chosen) return 'offer';
  if (to === 'lost') return 'reason';
  return null;
}

export const isBidStage = (value: unknown): value is BidStage => BID_STAGES.includes(value as BidStage);
export const isPickableLostReason = (value: unknown): value is LostReason => PICKABLE_LOST_REASONS.includes(value as LostReason);
