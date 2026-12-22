// Deliveries (Contracts → Deliveries, Paweł 9.12.2026): the logistics plan of the contracts, by delivery date.
// Outgoing goods are sales contracts (S), incoming goods purchase contracts (P). How far a sales contract has shipped
// comes from its packing lists (shared/packingList.ts). The data is contracts_api.deliveries
// (db/central/contracts_deliveries.sql).

import { STATUS_LABELS, countryName, searchNorm, searchWords, type Contract, type ContractStatus, type Delivery, type ProductLine, type SearchMatch, type ShippingInfo } from './contractsApi.js';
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
  /** The other party's address: the buyer of a sales contract, the supplier of a purchase contract. */
  party: { city: string; country: string };
  products: Pick<ProductLine, 'name' | 'quantity' | 'unit'>[];
  /** Packing lists of a sales contract (without cancelled ones), for the progress. */
  packingLists: Pick<PackingList, 'id' | 'status' | 'data'>[];
  /** Every other searchable field of the contract (contracts_api.search_fields), for the search box. */
  searchFields?: SearchMatch[];
  /** Tracking and notes about the shipment (db/central/contracts_shipping.sql). */
  shipping?: ShippingInfo | null;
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

/** Share of the ordered quantity in packing lists that are not cancelled, drafts too (0–1), or null for a purchase contract. */
export function packedShare(item: Pick<DeliveryItem, 'type' | 'products' | 'packingLists'>): number | null {
  if (item.type !== 'S') return null;
  // Only the name, quantity and unit of the products are read.
  const contract = { data: { products: item.products } } as unknown as Pick<Contract, 'data'>;
  const rows = shipmentProgress(contract, item.packingLists.filter((l) => l.status !== 'cancelled'));
  const shares = rows.filter((r) => r.ordered > 0).map((r) => Math.min(1, r.shippedBefore / r.ordered));
  if (!shares.length) return 0;
  return shares.reduce((s, x) => s + x, 0) / shares.length;
}

/** Share of the ordered quantity in packing lists signed by Nutri Partners (signing issues the list), or null for a purchase contract. */
export const shippedShare = (item: Pick<DeliveryItem, 'type' | 'products' | 'packingLists'>): number | null =>
  packedShare({ ...item, packingLists: item.packingLists.filter((l) => l.status === 'issued') });

/** Whether goods are in a packing list that nobody at Nutri Partners has signed yet. */
export const waitsForSignature = (item: Pick<DeliveryItem, 'packingLists'>) => item.packingLists.some((l) => l.status === 'draft' || l.status === 'signature');

/** Issued packing lists of the contract: the goods that left the warehouse. */
export const issuedLists = (item: Pick<DeliveryItem, 'packingLists'>) => item.packingLists.filter((l) => l.status === 'issued').length;

/**
 * Where the contract goes in the plan. A sales contract counts as shipped when its signed packing
 * lists cover every product (Paweł 22.12.2026: a draft or a list waiting for signature is not enough); until then a
 * delivery window in the past is overdue. A purchase contract has no packing lists, so a past window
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

/** One end of a delivery: who, in which city and country (ISO code); `note` when the contract does not say where. */
export interface Place {
  name: string;
  city: string;
  country: string;
  note?: string;
}

export const OUR_NAME = 'Nutri Partners';

/** Incoterms where the goods change hands at the start (the named place is where they are collected). */
const AT_ORIGIN = ['EXW', 'FCA', 'FAS', 'FOB'];

/** Whether the named place of the Incoterms is where the goods are collected (E and F terms), not where they arrive. */
export const collectedAtNamedPlace = (incoterm: string) => AT_ORIGIN.includes(incoterm.toUpperCase());

/**
 * Where the goods go from and to (Paweł, 9.12.2026: "skąd, dokąd" clear in the list). The contract's delivery address
 * is the Incoterms named place: with E and F terms (EXW, FCA, FAS, FOB) the place where the goods are collected,
 * with C and D terms the place where they arrive (Paweł 9.12.2026: FCA Oosterhout is the supplier's, not our warehouse).
 * Outgoing: from the place of loading of the latest packing list (else Nutri Partners, at the named place with E/F
 * terms) to the buyer (at the named place with C/D terms; with E/F terms the buyer collects).
 * Incoming: from the supplier (at the named place with E/F terms, else at its address) to Nutri Partners (at the named
 * place with C/D terms; with E/F terms we collect and the contract has no destination).
 * Customer pickup (Shipping details, Paweł 18.12.2026): the buyer collects from our warehouse, whatever the Incoterms
 * say, so there is no destination.
 */
export function deliveryRoute(item: Pick<DeliveryItem, 'type' | 'companyName' | 'delivery' | 'party' | 'packingLists' | 'shipping'>): { from: Place; to: Place } {
  const named = { city: item.delivery.city, country: item.delivery.country };
  const atOrigin = collectedAtNamedPlace(item.delivery.incoterm);
  const term = item.delivery.incoterm.toUpperCase();
  if (item.type === 'P') {
    return atOrigin
      ? { from: { name: item.companyName, ...named }, to: { name: OUR_NAME, city: '', country: '', note: `we collect (${term})` } }
      : { from: { name: item.companyName, city: item.party.city, country: item.party.country }, to: { name: OUR_NAME, ...named } };
  }
  const loading = [...item.packingLists].reverse().find((l) => l.status !== 'cancelled' && l.data?.loading?.city)?.data.loading;
  // The customer collects from our warehouse (Paweł 18.12.2026): no destination, and the named place is not ours.
  if (customerPickup(item)) {
    return {
      from: loading ? { name: loading.name || OUR_NAME, city: loading.city, country: loading.country } : { name: OUR_NAME, city: '', country: '', note: 'our warehouse' },
      to: { name: item.companyName, city: '', country: '', note: 'collects from our warehouse' },
    };
  }
  const from: Place = loading
    ? { name: loading.name || OUR_NAME, city: loading.city, country: loading.country }
    : atOrigin ? { name: OUR_NAME, ...named } : { name: OUR_NAME, city: '', country: '', note: 'place of loading not set yet' };
  const to: Place = atOrigin ? { name: item.companyName, city: '', country: '', note: `the buyer collects (${term})` } : { name: item.companyName, ...named };
  return { from, to };
}

/** Whether the customer collects the goods of a sales contract from our warehouse (Shipping details, 18.12.2026). */
export const customerPickup = (item: Pick<DeliveryItem, 'type' | 'shipping'>) => item.type === 'S' && item.shipping?.customerPickup === true;

/** 🇩🇪 for "DE" (regional indicator letters); empty for anything that is not a two-letter code. */
export function flagOf(country: string): string {
  if (!/^[A-Za-z]{2}$/.test(country)) return '';
  return String.fromCodePoint(...country.toUpperCase().split('').map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/** Shipment dates of the packing lists that are not cancelled, oldest first: when goods left or are to leave. */
export function shipments(item: Pick<DeliveryItem, 'packingLists'>): { id: string; date: string; issued: boolean }[] {
  return item.packingLists
    .filter((l) => l.status !== 'cancelled' && l.data?.shipmentDate)
    .map((l) => ({ id: l.id, date: l.data.shipmentDate, issued: l.status === 'issued' }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** "05.12.2026". */
export const dayLabel = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}.${m}.${y}`;
};

/** Every text value inside a packing list (place of loading, carrier, plates, batches…), for the search. */
function texts(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string' || typeof value === 'number') out.push(String(value));
  else if (Array.isArray(value)) value.forEach((v) => texts(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => texts(v, out));
  return out;
}

/** What the row shows, as text: number, enova, both places with countries, dates, goods, trader, status. */
function rowText(item: DeliveryItem): string {
  const { from, to } = deliveryRoute(item);
  return [
    item.id, item.enovaOrder ?? '', item.companyName, item.ownerName, STATUS_LABELS[item.status] ?? item.status,
    item.type === 'S' ? 'Outgoing sales' : 'Incoming purchase',
    ...[from, to].flatMap((p) => [p.name, p.city, p.country, p.country ? countryName(p.country) : '']),
    item.delivery.incoterm, item.delivery.city, deliveryWindow(item.delivery), item.delivery.dateFrom, item.delivery.dateTo,
    ...shipments(item).map((s) => dayLabel(s.date)),
    ...item.products.map((p) => `${p.name} ${p.quantity} ${p.unit}`),
    item.shipping?.trackingNumber ?? '',
    customerPickup(item) ? 'Customer pickup' : '',
  ].join(' ');
}

/**
 * Search of the delivery plan (Paweł, 9.12.2026: "po wszystkich danych, dynamicznie"): every word has to appear
 * somewhere in the contract, its packing lists or the row. When a word is only in a field the row does not show,
 * `match` says which one, as in the contract list.
 */
export function deliverySearch(item: DeliveryItem, q: string): { hit: boolean; match: SearchMatch | null } {
  const words = searchWords(q);
  if (!words.length) return { hit: true, match: null };
  const shown = searchNorm(rowText(item));
  const fields: SearchMatch[] = [
    ...(item.searchFields ?? []),
    ...item.packingLists.map((l) => ({ label: `Packing list ${l.id}`, value: texts(l.data).join(' · ') })),
    ...(item.shipping?.notes ? [{ label: 'Shipping notes', value: item.shipping.notes }] : []),
    ...(item.shipping?.trackingLink ? [{ label: 'Tracking link', value: item.shipping.trackingLink }] : []),
  ];
  const normFields = fields.map((f) => searchNorm(f.value));
  const all = [shown, ...normFields].join(' ');
  if (!words.every((w) => all.includes(w))) return { hit: false, match: null };
  const hidden = words.filter((w) => !shown.includes(w));
  if (!hidden.length) return { hit: true, match: null };
  const i = normFields.findIndex((f) => hidden.some((w) => f.includes(w)));
  return { hit: true, match: i >= 0 ? fields[i] : null };
}
