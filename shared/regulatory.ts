// Regulatory status of products (11.12.2026): may the product be placed on the market in Poland? Novel food status from
// the EU (the Commission's Novel Food status Catalogue and the Union list, n8n "Central DB - Novel food sync") and a
// few restrictions entered by hand, matched to the catalogue products automatically by Claude (n8n "Central DB - Novel
// food matching"). Paweł's decisions (11.12.2026): the status is set by the automation alone; a sales contract with a
// product that is not allowed shows a warning and needs a reason, it is never blocked. Data: db/central/regulatory_*.sql.

export const REG_STATUSES = ['forbidden', 'pending', 'conditional', 'unchecked', 'allowed', 'not_applicable'] as const;
export type RegStatus = (typeof REG_STATUSES)[number];

/** One regulatory item that applies to a product (core.reg_items through core.product_regulatory). */
export interface RegItem {
  substance: string;
  part: string;
  /** forbidden | conditional | allowed | pending */
  status: string;
  note: string | null;
  /** eu_catalogue | eu_union_list | manual */
  source: string;
  confidence: number | null;
  reason: string | null;
}

export interface ProductRegulatory {
  productId: number;
  product: string;
  status: RegStatus;
  items: RegItem[];
  /** The automation's note, e.g. which part of the plant to confirm. */
  note: string | null;
  checkedAt: string | null;
}

export interface RegulatoryRow extends ProductRegulatory {
  category: string | null;
  /** Sales contracts with this product in the last 12 months. */
  sold12m: number;
}

export interface RegulatoryBoard {
  counts: Partial<Record<RegStatus, number>>;
  total: number;
  items: RegulatoryRow[];
  /** When the EU data was last fetched. */
  updatedAt: string | null;
}

export interface RegulatoryChange {
  id: number;
  source: 'catalogue' | 'union_list';
  code: string;
  name: string | null;
  change: 'added' | 'changed' | 'removed';
  oldParts: unknown;
  newParts: unknown;
  detectedAt: string;
}

export interface RegulatoryRestriction {
  id: number;
  substance: string;
  status: string;
  note: string | null;
  legalBasis: string | null;
}

/** Kept in a sales contract that has products which are not allowed (data.regulatory). */
export interface RegulatoryNote {
  products: { productId: number; name: string; why: string }[];
  reason: string;
}

export const isRegStatus = (value: unknown): value is RegStatus => typeof value === 'string' && (REG_STATUSES as readonly string[]).includes(value);

/** The status read from the database; anything unknown counts as not checked. */
export const regStatus = (value: unknown): RegStatus => (isRegStatus(value) ? value : 'unchecked');

/** Only in food supplements: the EU catalogue says "not novel only in food supplements". */
export const supplementsOnly = (r: Pick<ProductRegulatory, 'status' | 'items'>) =>
  r.status === 'conditional' && r.items.some((i) => i.status === 'conditional' && /supplement/i.test(i.note ?? ''));

export type Tone = 'red' | 'amber' | 'green' | 'gray';

/** The label and colour of the badge. */
export function badge(r: Pick<ProductRegulatory, 'status' | 'items'>): { label: string; tone: Tone } {
  switch (r.status) {
    case 'forbidden':
      return { label: 'Not allowed in EU', tone: 'red' };
    case 'conditional':
      return { label: supplementsOnly(r) ? 'Supplements only' : 'Conditional', tone: 'amber' };
    case 'pending':
      return { label: 'Unclear', tone: 'gray' };
    case 'unchecked':
      return { label: 'Not checked yet', tone: 'gray' };
    default:
      return { label: 'Allowed', tone: 'green' };
  }
}

/** Whether a warning is worth showing next to the product (allowed and not applicable stay quiet). */
export const warns = (r: Pick<ProductRegulatory, 'status'>) => r.status === 'forbidden' || r.status === 'conditional' || r.status === 'pending';

const SOURCE_NAMES: Record<string, string> = {
  eu_catalogue: 'EU Novel Food status Catalogue',
  eu_union_list: 'Union list of novel foods',
  manual: 'EU restriction',
};
export const sourceName = (source: string) => SOURCE_NAMES[source] ?? source;

const partOf = (i: Pick<RegItem, 'part'>) => (i.part ? ` (${i.part.toLowerCase()})` : '');

/** One sentence per item that decides the status, worst first. */
export function reasons(r: Pick<ProductRegulatory, 'status' | 'items'>): string[] {
  const order = ['forbidden', 'pending', 'conditional', 'allowed'];
  return [...r.items]
    .filter((i) => i.status !== 'allowed' || r.status === 'allowed')
    .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))
    .map((i) => {
      const name = `${i.substance.trim()}${partOf(i)}`;
      if (i.status === 'forbidden') {
        return i.source === 'manual' ? `${name}: banned or restricted in the EU${i.note ? ` (${i.note})` : ''}.` : `${name} is a novel food not authorised in the EU.`;
      }
      if (i.status === 'conditional') {
        if (/supplement/i.test(i.note ?? '')) return `${name} is allowed only in food supplements.`;
        return `${name} is allowed under conditions${i.note ? `: ${i.note}` : ''}.`;
      }
      if (i.status === 'pending') return `${name}: status under consultation.`;
      return `${name} is allowed.`;
    });
}

/** The products of a sales contract that need a reason: those that are not allowed in the EU. */
export function needingReason(type: 'S' | 'P', statuses: ProductRegulatory[]): ProductRegulatory[] {
  if (type !== 'S') return [];
  return statuses.filter((s) => s.status === 'forbidden');
}

/** The note kept in the contract; the reason is required when any product is not allowed. */
export function regulatoryNote(type: 'S' | 'P', statuses: ProductRegulatory[], reason: string | undefined): RegulatoryNote | null | 'missing' {
  const bad = needingReason(type, statuses);
  if (!bad.length) return null;
  const text = (reason ?? '').trim().slice(0, 500);
  if (!text) return 'missing';
  return { products: bad.map((s) => ({ productId: s.productId, name: s.product, why: reasons(s)[0] ?? 'Not allowed in the EU.' })), reason: text };
}

/** Product ids of the lines (catalogue products only), without duplicates. */
export const productIds = (lines: { productId: number | null }[]) =>
  [...new Set(lines.map((l) => l.productId).filter((id): id is number => Number.isInteger(id) && (id as number) > 0))];

/** A date as "11 Dec 2026". */
export const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** Where the status comes from: the sources of the items and when the automation checked the product. */
export function sourceLine(r: Pick<ProductRegulatory, 'items' | 'checkedAt'>) {
  const sources = [...new Set(r.items.filter((i) => i.status !== 'allowed').map((i) => sourceName(i.source)))];
  return [sources.join(', '), r.checkedAt ? `checked ${day(r.checkedAt)}` : ''].filter(Boolean).join(' · ');
}
