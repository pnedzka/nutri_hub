// Regulatory status of products (11.12.2026): may the product be placed on the market in Poland? Novel food status from
// the EU (the Commission's Novel Food status Catalogue and the Union list, n8n "Central DB - Novel food sync") and a
// few restrictions entered by hand, matched to the catalogue products automatically by Claude (n8n "Central DB - Novel
// food matching"). Paweł's decisions (11.12.2026): the status is set by the automation alone; a sales contract with a
// product that is not allowed shows a warning and needs a reason, it is never blocked. Data: db/central/regulatory_*.sql.

import { formatDay, formatNumber } from './format.js';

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

/** A legal act that changes the rules we follow (n8n "Novel food law watch", every Monday; raw.law_acts, 30.12.2026). */
export interface RegulatoryLaw {
  /** CELEX (32026R2761) or ELI (DU/2026/371). */
  id: string;
  /** "Reg. (EU) 2026/2761", "Dz.U. 2026 poz. 371". */
  name: string;
  /** 32006R1925 (Annex III) | 32017R2470 (Union list) | DU/2024/420 (Polish list). */
  baseAct: string;
  title: string | null;
  date: string | null;
  effectiveFrom: string | null;
  url: string | null;
  /** Claude's one or two sentences for a trader; null until it is read. */
  summary: string | null;
  substances: { name: string; effect: LawEffect }[];
  /** Something was lifted or repealed: the automation never removes entries, a person looks at it. */
  needsCheck: boolean;
  read: boolean;
  /** Our products matched to the entries of the act. */
  products: LawProduct[];
}

export type LawEffect = 'banned' | 'restricted' | 'under_scrutiny' | 'authorised' | 'removed' | 'other';

export interface LawProduct {
  productId: number;
  product: string;
  status: RegStatus;
  sold12m: number;
}

export interface RegulatoryLaws {
  /** False until db/central/regulatory_laws.sql is in the database. */
  ready: boolean;
  /** When the law was last checked. */
  checkedAt: string | null;
  acts: RegulatoryLaw[];
}

const EFFECTS: Record<LawEffect, { label: string; tone: Tone }> = {
  banned: { label: 'Banned', tone: 'red' },
  restricted: { label: 'Restricted', tone: 'amber' },
  under_scrutiny: { label: 'Under scrutiny', tone: 'amber' },
  authorised: { label: 'Authorised under conditions', tone: 'amber' },
  removed: { label: 'Lifted', tone: 'gray' },
  other: { label: 'Other change', tone: 'gray' },
};
export const lawEffect = (effect: string) => EFFECTS[effect as LawEffect] ?? EFFECTS.other;

const BASE_ACTS: Record<string, string> = {
  '32006R1925': 'EU Annex III (Reg. 1925/2006)',
  '32017R2470': 'Union list of novel foods',
  'DU/2024/420': 'Polish list of banned substances',
};
export const lawBase = (baseAct: string) => BASE_ACTS[baseAct] ?? baseAct;

export interface RegulatoryRestriction {
  id: number;
  substance: string;
  status: string;
  note: string | null;
  legalBasis: string | null;
  /** eu_annex3 | pl_national | manual */
  source: string;
  url: string | null;
}

/** One entry of a source found by the ingredient search (Check tab, contracts_api.regulatory_search). */
export interface RegSearchItem {
  id: number;
  substance: string;
  part: string;
  /** forbidden | conditional | allowed | pending */
  status: string;
  note: string | null;
  source: string;
  legalBasis: string | null;
  url: string | null;
  /** The name or a synonym contains the search text (otherwise only similar). */
  direct: boolean;
}

export interface RegSearchProduct extends ProductRegulatory {
  category: string | null;
  enovaCode: string | null;
  cnCode: string | null;
}

export interface RegulatorySearch {
  query: string;
  items: RegSearchItem[];
  products: RegSearchProduct[];
  updatedAt: string | null;
}

/** Claude's reading of a name that the sources do not list directly (Check tab, "Ask Claude"). */
export interface RegulatoryAssessment {
  query: string;
  status: Exclude<RegStatus, 'unchecked'>;
  summary: string;
  items: (RegSearchItem & { why: string })[];
  askSupplier: string[];
}

/** JSON schema of Claude's answer in the assessment. */
export const ASSESSMENT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'summary', 'matches', 'askSupplier'],
  properties: {
    status: { type: 'string', enum: ['forbidden', 'conditional', 'pending', 'allowed', 'not_applicable'] },
    summary: { type: 'string' },
    matches: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'why'],
        properties: { id: { type: 'integer' }, why: { type: 'string' } },
      },
    },
    askSupplier: { type: 'array', items: { type: 'string' } },
  },
} as const;

/** A source entry shown with the same badge as a product that has only this entry. */
export const asStatus = (i: Pick<RegSearchItem, 'status' | 'source' | 'note' | 'substance' | 'part'>): Pick<ProductRegulatory, 'status' | 'items'> => ({
  status: regStatus(i.status),
  items: [{ substance: i.substance, part: i.part, status: i.status, note: i.note, source: i.source, confidence: null, reason: null }],
});

/** A search text worth sending: trimmed, single spaces, at most 100 characters. */
export const cleanQuery = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 100) : '');

/** One line of core.reg_items_compact(): id | substance | part | status | note | scope: … | Poland only. The scope (the
 * source's description of what the entry covers, 30.12.2026) is for Claude; the note shows it when there is no other. */
export function parseCompactLine(line: string): Omit<RegSearchItem, 'direct' | 'legalBasis' | 'url'> | null {
  const cells = line.split(' | ');
  const id = Number(cells[0]);
  if (!Number.isInteger(id) || id <= 0 || cells.length < 3) return null;
  const statusAt = cells.findIndex((c, i) => i >= 2 && ['forbidden', 'conditional', 'allowed', 'pending'].includes(c));
  if (statusAt < 0) return null;
  const rest = cells.slice(statusAt + 1);
  const polandOnly = rest[rest.length - 1] === 'Poland only';
  const words = polandOnly ? rest.slice(0, -1) : rest;
  const note = words.filter((c) => !c.startsWith('scope: ')).join(' | ') || words.find((c) => c.startsWith('scope: '))?.slice(7) || null;
  return {
    id,
    substance: cells[1],
    part: statusAt === 3 ? cells[2] : '',
    status: cells[statusAt],
    note,
    source: polandOnly ? 'pl_national' : 'eu',
  };
}

/** The headline of a search: the worst status among the entries that name the ingredient directly. */
export function searchHeadline(items: Pick<RegSearchItem, 'status' | 'source' | 'direct'>[]): { label: string; tone: Tone; text: string } {
  const direct = items.filter((i) => i.direct);
  if (!direct.length) {
    return {
      label: 'No entry found',
      tone: 'gray',
      text: 'No source lists this name. That does not mean it is allowed: ask Claude or check the Latin name, part of the plant and use.',
    };
  }
  const order = ['forbidden', 'pending', 'conditional', 'allowed'];
  const worst = [...direct].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))[0];
  switch (worst.status) {
    case 'forbidden': {
      const polish = direct.filter((i) => i.status === 'forbidden').every((i) => i.source === 'pl_national');
      return { label: polish ? 'Not allowed in Poland' : 'Not allowed in EU', tone: 'red', text: 'At least one source bans it. Check the part of the plant and the form below.' };
    }
    case 'pending':
      return { label: 'Unclear', tone: 'amber', text: 'Under consultation or EU scrutiny. Treat it as not allowed until it is decided.' };
    case 'conditional':
      return { label: 'Conditional', tone: 'amber', text: 'Allowed only under the conditions below (e.g. food supplements only, maximum dose).' };
    default:
      return { label: 'Allowed', tone: 'green', text: 'Listed as allowed for the part and use below. Other parts or forms may still be novel.' };
  }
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

/** Banned only by the Polish list (the product may be sold elsewhere in the EU). */
const polandOnly = (r: Pick<ProductRegulatory, 'items'>) => {
  const banned = r.items.filter((i) => i.status === 'forbidden');
  return banned.length > 0 && banned.every((i) => i.source === 'pl_national');
};

/** The label and colour of the badge. */
export function badge(r: Pick<ProductRegulatory, 'status' | 'items'>): { label: string; tone: Tone } {
  switch (r.status) {
    case 'forbidden':
      return { label: polandOnly(r) ? 'Not allowed in Poland' : 'Not allowed in EU', tone: 'red' };
    case 'conditional':
      return { label: supplementsOnly(r) ? 'Conditional: supplements only' : 'Conditional', tone: 'amber' };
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
  eu_annex3: 'EU Annex III (Reg. 1925/2006)',
  pl_national: 'Polish list of banned substances (MZ)',
};
export const sourceName = (source: string) => SOURCE_NAMES[source] ?? source;

const partOf = (i: Pick<RegItem, 'part'>) => (i.part ? ` (${i.part.toLowerCase()})` : '');

/** Below this confidence a match to a banned entry is only a question (core.reg_match_status, 30.12.2026). */
export const SURE_MATCH = 0.6;
const unsureBan = (i: Pick<RegItem, 'status' | 'confidence'>) => i.status === 'forbidden' && i.confidence !== null && i.confidence < SURE_MATCH;

/** One sentence per item that decides the status, worst first. */
export function reasons(r: Pick<ProductRegulatory, 'status' | 'items'>): string[] {
  const order = ['forbidden', 'pending', 'conditional', 'allowed'];
  return [...r.items]
    .filter((i) => i.status !== 'allowed' || r.status === 'allowed')
    .sort((a, b) => order.indexOf(unsureBan(a) ? 'pending' : a.status) - order.indexOf(unsureBan(b) ? 'pending' : b.status))
    .map((i) => {
      const name = `${i.substance.trim()}${partOf(i)}`;
      if (unsureBan(i) && r.status !== 'forbidden') return `May be ${name}, which is not allowed${i.source === 'pl_national' ? ' in Poland' : ''}: confirm the form with the supplier.`;
      if (i.status === 'forbidden') {
        if (i.source === 'pl_national') return `${name} is banned in food in Poland${i.note ? ` (${i.note})` : ''}.`;
        return i.source === 'manual' || i.source === 'eu_annex3'
          ? `${name}: banned or restricted in the EU${i.note ? ` (${i.note})` : ''}.`
          : `${name} is a novel food not authorised in the EU.`;
      }
      if (i.status === 'conditional') {
        if (i.source === 'eu_catalogue' && /supplement/i.test(i.note ?? '')) return `${name} is allowed only in food supplements.`;
        return `${name} is allowed under conditions${i.note ? `: ${i.note}` : ''}.`;
      }
      if (i.status === 'pending') return i.source === 'eu_annex3' ? `${name}: under EU scrutiny, may still be banned.` : `${name}: status under consultation.`;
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
export const day = (iso: string | null) => formatDay(iso);

/** Where the status comes from: the sources of the items and when the automation checked the product. */
export function sourceLine(r: Pick<ProductRegulatory, 'items' | 'checkedAt'>) {
  const sources = [...new Set(r.items.filter((i) => i.status !== 'allowed').map((i) => sourceName(i.source)))];
  return [sources.join(', '), r.checkedAt ? `checked ${day(r.checkedAt)}` : ''].filter(Boolean).join(' · ');
}

// --- Product card (/regulatory/products/:id, 17.12.2026, Paweł: a row opens the product's details; SQL
// db/central/regulatory_product_card.sql, contracts_api.regulatory_product) ---

/** A source entry matched to the product, with the act it comes from. */
export interface ProductCardItem extends Omit<RegSearchItem, 'direct'> {
  /** Why the automation matched it to the product. */
  reason: string | null;
}

/** A contract with this product (old intranet or the Intranet's own), as core.deals lists it. */
export interface ProductCardContract {
  id: string;
  /** Made in the Intranet's contract generator (otherwise in the old intranet, read-only in Archive). */
  inHub: boolean;
  type: 'S' | 'P' | string;
  status: string | null;
  date: string | null;
  quantityKg: number | null;
  company: string | null;
  trader: string | null;
}

export interface ProductCard {
  productId: number;
  product: string;
  category: string | null;
  enovaCode: string | null;
  cnCode: string | null;
  status: RegStatus;
  note: string | null;
  checkedAt: string | null;
  items: ProductCardItem[];
  /** The contracts the viewer may see: all for administrators and whole-archive readers, otherwise their own. */
  contracts: ProductCardContract[];
  /** Contracts of other traders the viewer does not see (only counted). */
  otherContracts: number;
  /** Why traders sold it although it is not allowed (the required reason in a sales contract, data.regulatory). */
  reasons: ProductCardReason[];
  /** When and why the status changed, newest first (core.product_regulatory_history, from 17.12.2026). */
  history: ProductCardHistory[];
  /** Open BID BUY tickets with this product; null for people who do not see the board (Purchase and admins do). */
  tickets: ProductCardTicket[] | null;
}

export interface ProductCardHistory {
  status: RegStatus;
  /** Null for the first entry (the status on 17.12.2026 or when first checked). */
  previousStatus: RegStatus | null;
  /** The entries behind the status at that moment. */
  items: RegItem[];
  note: string | null;
  at: string;
}

export interface ProductCardTicket {
  id: number;
  stage: 'new' | 'sourcing' | 'offered';
  createdAt: string | null;
  customer: string | null;
  quantityKg: number | null;
  /** The ticket's own Regulatory check, if it was run. */
  check: TicketRegulatory['status'];
}

/** A reason a trader gave in a sales contract for selling this product although it is not allowed in the EU. */
export interface ProductCardReason {
  contractId: string;
  owner: string | null;
  date: string | null;
  reason: string;
}

/** The card's answer: ready false while the SQL is not in the database yet. */
export interface ProductCardView {
  ready: boolean;
  card: ProductCard | null;
}

/** Where a contract on the card opens: the contract itself, or its read-only copy in Archive (old intranet). */
export const contractLink = (c: Pick<ProductCardContract, 'id' | 'inHub'>) =>
  c.inHub ? `/contracts/${encodeURIComponent(c.id)}` : `/contracts/archive/${encodeURIComponent(c.id)}`;

/** The supplier questions as one text to paste into an e-mail ("Copy questions", 17.12.2026). */
export function supplierQuestions(questions: readonly string[], about?: string): string {
  const list = questions.map((q) => q.trim()).filter(Boolean);
  if (!list.length) return '';
  const head = about?.trim() ? `Questions about ${about.trim()}:` : 'Questions:';
  return [head, ...list.map((q, i) => `${i + 1}. ${q}`)].join('\n');
}

/** One line on why the status became what it is: the worst entry behind it, else the automation's note. */
export function historyReason(h: Pick<ProductCardHistory, 'status' | 'items' | 'note'>): string {
  return reasons({ status: h.status, items: h.items })[0] ?? h.note ?? (h.status === 'not_applicable' ? 'Not a novel food (regular food ingredient).' : '');
}

/** "1,800 kg", "7.2 t" for a contract line. */
export function quantity(kg: number | null): string {
  if (kg === null || !Number.isFinite(kg) || kg <= 0) return '';
  if (kg >= 1000) return `${formatNumber(Math.round(kg / 100) / 10)} t`;
  return `${Math.round(kg * 10) / 10} kg`;
}

// --- Regulatory details on a BID BUY ticket (16.12.2026, db/central/bid_board_regulatory.sql) ---

/** What the Purchase Manager knows of the ingredient before the RFQ, and Claude's check of exactly that form. */
export interface TicketRegulatory {
  latinName: string;
  plantPart: string | null;
  standardisation: string | null;
  /** Null when the check could not run (Claude did not answer, or Regulatory status is off). */
  status: RegulatoryAssessment['status'] | null;
  summary: string | null;
  askSupplier: string[];
  matches: (RegSearchItem & { why: string })[];
  checkedAt: string | null;
  updatedBy: string;
  updatedAt: string;
}

/** The ticket's section: its details, or null; ready false while the SQL above is not in the database. */
export interface TicketRegulatoryView {
  ready: boolean;
  regulatory: TicketRegulatory | null;
}

/** Claude's guess of a ticket's details from the product name ("Suggest", 17.12.2026); empty strings when unsure. */
export interface RegulatorySuggestion {
  latinName: string;
  plantPart: string;
  standardisation: string;
  note: string;
}

/** The text Claude checks for a ticket: the product as the trader named it and the details the Purchase Manager filled in. */
export function ticketQuery(product: string, d: Pick<TicketRegulatory, 'latinName' | 'plantPart' | 'standardisation'>): string {
  return [
    `Product (as the trader named it): ${product.trim() || 'unknown'}`,
    `Latin name: ${d.latinName.trim()}`,
    d.plantPart?.trim() ? `Part of the plant or organism: ${d.plantPart.trim()}` : 'Part of the plant or organism: not given',
    d.standardisation?.trim() ? `Standardisation, form or process: ${d.standardisation.trim()}` : 'Standardisation, form or process: not given',
  ].join('\n');
}

/** The badge of a ticket's check (the same labels as Claude's reading in Check). */
export function ticketBadge(status: TicketRegulatory['status']): { label: string; tone: Tone } {
  switch (status) {
    case 'forbidden':
      return { label: 'Not allowed', tone: 'red' };
    case 'conditional':
      return { label: 'Conditional', tone: 'amber' };
    case 'pending':
      return { label: 'Unclear', tone: 'amber' };
    case 'allowed':
      return { label: 'Allowed', tone: 'green' };
    case 'not_applicable':
      return { label: 'Not a novel food', tone: 'gray' };
    default:
      return { label: 'Not checked', tone: 'gray' };
  }
}
