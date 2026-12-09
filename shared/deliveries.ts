// Deliveries (Contracts → Deliveries, Paweł 9.12.2026): the logistics plan of the contracts, by delivery date.
// Outgoing goods are sales contracts (S), incoming goods purchase contracts (P). How far a sales contract has shipped
// comes from its packing lists (shared/packingList.ts). The data is contracts_api.deliveries
// (db/central/contracts_deliveries.sql).

import type { Contract, ContractStatus, Delivery, ProductLine } from './contractsApi.js';
import { shipmentProgress, type PackingList } from './packingList.js';

export interface DeliveryItem {
  id: string;
  type: 'S' | 'P';
  status: ContractStatus;
  ownerName: string;
  companyName: string;
  submissionDate: string;
  enovaOrder: string | null;
  delivery: Pick<Delivery, 'incoterm' | 'city' | 'country' | 'dateFrom' | 'dateTo'>;
  products: Pick<ProductLine, 'name' | 'quantity' | 'unit'>[];
  /** Packing lists of a sales contract (without cancelled ones), for the progress. */
  packingLists: Pick<PackingList, 'id' | 'status' | 'data'>[];
}

export const DELIVERY_GROUPS = ['overdue', 'week', 'next', 'later', 'undated', 'done'] as const;
export type DeliveryGroup = (typeof DELIVERY_GROUPS)[number];

export const DELIVERY_GROUP_LABELS: Record<DeliveryGroup, string> = {
  overdue: 'Overdue',
  week: 'This week',
  next: 'Next 4 weeks',
  later: 'Later',
  undated: 'No delivery date',
  done: 'Shipped or past',
};

const DAY = 86_400_000;
const day = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Monday of the week of a day (yyyy-mm-dd). */
export function weekStart(today: string): string {
  const t = day(today);
  const weekday = (new Date(t).getUTCDay() + 6) % 7; // Monday = 0
  return isoDay(t - weekday * DAY);
}

/** Share of the ordered quantity in packing lists that are not cancelled (0–1), or null for a purchase contract. */
export function shippedShare(item: Pick<DeliveryItem, 'type' | 'products' | 'packingLists'>): number | null {
  if (item.type !== 'S') return null;
  // Only the name, quantity and unit of the products are read.
  const contract = { data: { products: item.products } } as unknown as Pick<Contract, 'data'>;
  const rows = shipmentProgress(contract, item.packingLists.filter((l) => l.status !== 'cancelled'));
  const shares = rows.filter((r) => r.ordered > 0).map((r) => Math.min(1, r.shippedBefore / r.ordered));
  if (!shares.length) return 0;
  return shares.reduce((s, x) => s + x, 0) / shares.length;
}

/** Issued packing lists of the contract: the goods that left the warehouse. */
export const issuedLists = (item: Pick<DeliveryItem, 'packingLists'>) => item.packingLists.filter((l) => l.status === 'issued').length;

/**
 * Where the contract goes in the plan. A sales contract counts as shipped when its packing lists cover every product;
 * until then a delivery window in the past is overdue. A purchase contract has no packing lists, so a past window
 * moves it to "Shipped or past".
 */
export function deliveryGroup(item: Pick<DeliveryItem, 'type' | 'delivery' | 'products' | 'packingLists'>, today: string): DeliveryGroup {
  const shipped = item.type === 'S' && (shippedShare(item) ?? 0) >= 1 - 1e-9;
  if (shipped) return 'done';
  const from = item.delivery.dateFrom || item.delivery.dateTo;
  const to = item.delivery.dateTo || item.delivery.dateFrom;
  if (!from) return 'undated';
  const now = day(today);
  if (day(to) < now) return item.type === 'S' ? 'overdue' : 'done';
  const nextWeek = day(weekStart(today)) + 7 * DAY;
  if (day(from) < nextWeek) return 'week';
  if (day(from) < nextWeek + 28 * DAY) return 'next';
  return 'later';
}

/** The plan in groups, each sorted by the start of the delivery window (the latest first among the past ones). */
export function deliveryPlan<T extends DeliveryItem>(items: T[], today: string): { group: DeliveryGroup; items: T[] }[] {
  const start = (i: T) => i.delivery.dateFrom || i.delivery.dateTo || i.submissionDate;
  return DELIVERY_GROUPS.map((group) => ({
    group,
    items: items
      .filter((i) => deliveryGroup(i, today) === group)
      .sort((a, b) => (group === 'done' ? start(b).localeCompare(start(a)) : start(a).localeCompare(start(b))) || a.id.localeCompare(b.id)),
  })).filter((g) => g.items.length > 0);
}

/** "12.12–19.12.2026", "12.12.2026" or "–". */
export function deliveryWindow(d: Pick<Delivery, 'dateFrom' | 'dateTo'>): string {
  const fmt = (iso: string, year: boolean) => {
    const [y, m, dd] = iso.slice(0, 10).split('-');
    return year ? `${dd}.${m}.${y}` : `${dd}.${m}`;
  };
  const from = d.dateFrom || d.dateTo;
  const to = d.dateTo || d.dateFrom;
  if (!from) return '–';
  if (from === to) return fmt(from, true);
  return `${fmt(from, from.slice(0, 4) !== to.slice(0, 4))}–${fmt(to, true)}`;
}
