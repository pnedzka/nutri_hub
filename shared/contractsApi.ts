import type { RegulatoryNote } from './regulatory.js';
// The API of the Contract generator (/contracts, people with the `contracts` app), shared by the server and the browser.
// Served by api/people.ts with ?resource=contracts (the Hobby plan allows 12 functions, all used). The data lives in
// the central database (Supabase nutri-central-db, schemas contracts and contracts_api, db/central/contracts_api.sql).
//
//   GET  ?resource=contracts&view=list&scope=mine|todo|all&q&status → ContractList
//   GET  ?resource=contracts&view=one&id                       → { contract: Contract, can: ContractAction[], files }
//   GET  ?resource=contracts&view=companies&q                  → { companies: CompanyHit[] }
//   GET  ?resource=contracts&view=products&q                   → { products: ProductOption[] }
//   GET  ?resource=contracts&view=setup&type&owner             → ContractSetup (number preview, owners, signers)
//   GET  ?resource=contracts&view=files                        → { files: SettingsFile[] } (terms and signatures)
//   GET  ?resource=contracts&view=cn&q                         → { codes: CnHit[] } (CN code by product name or code)
//   GET  ?resource=contracts&view=drafts                       → { drafts: DraftSummary[] } (own drafts)
//   GET  ?resource=contracts&view=draft&id                     → { draft: Draft }
//   GET  ?resource=contracts&view=packingLists&id              → PackingListsView (shared/packingList.ts)
//   POST ?resource=contracts  body ContractRequest             → { contract }
//   POST ?resource=contracts  body PackingListRequest          → { packingList } (shared/packingList.ts)
//
// The flow (decisions of 23.11.2026): the trader generates the contract → administration (Jadwiga) accepts it after
// entering the order in enova → Marcin Niećko signs up to 100 000 EUR net, above that he approves and a board member
// signs → the trader downloads the contract and the terms (OWS for sales, OWZ for purchases), sends them to the
// client and uploads the scan the client signed. Invoices and internal documents are made in enova.

export const CONTRACT_TYPES = ['S', 'P'] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];

export const QUANTITY_UNITS = ['KG', 'MT', 'PCS'] as const;
export type QuantityUnit = (typeof QUANTITY_UNITS)[number];

export const PRICE_UNITS = ['KG', 'MT', 'PCS', '1000PCS'] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];

export const CURRENCIES = ['EUR', 'USD', 'PLN'] as const;
export type Currency = (typeof CURRENCIES)[number];

/** Incoterms 2020. The first five are the ones used in practice (1089 intranet contracts); the rest under "More". */
export const INCOTERMS = ['DDP', 'FCA', 'EXW', 'CIP', 'DAP', 'FOB', 'CFR', 'CIF', 'CPT', 'DPU', 'FAS'] as const;
export type Incoterm = (typeof INCOTERMS)[number];
export const COMMON_INCOTERMS: readonly Incoterm[] = INCOTERMS.slice(0, 5);

export const INCOTERM_NAMES: Record<Incoterm, string> = {
  EXW: 'Ex Works',
  FCA: 'Free Carrier',
  FAS: 'Free Alongside Ship',
  FOB: 'Free On Board',
  CFR: 'Cost and Freight',
  CIF: 'Cost, Insurance and Freight',
  CPT: 'Carriage Paid To',
  CIP: 'Carriage and Insurance Paid To',
  DAP: 'Delivered At Place',
  DPU: 'Delivered at Place Unloaded',
  DDP: 'Delivered Duty Paid',
};

export const DOCUMENTS = ['Invoice', 'COA', 'Packing list', 'CMR'] as const;
export type RequiredDocument = (typeof DOCUMENTS)[number];
export const DEFAULT_DOCUMENTS: readonly RequiredDocument[] = ['Invoice', 'COA'];

/** What the payment days count from. */
export const PAYMENT_FROM = ['delivery', 'collection', 'invoice'] as const;
export type PaymentFrom = (typeof PAYMENT_FROM)[number];
const PAYMENT_FROM_TEXT: Record<PaymentFrom, string> = { delivery: 'after delivery', collection: 'after collection', invoice: 'from the invoice date' };

/** Above this net amount in EUR a board member signs after Marcin's approval. */
export const BOARD_THRESHOLD_EUR = 100_000;

export interface Party {
  companyName: string;
  vatId: string;
  contactFirstName: string;
  contactLastName: string;
  contactPosition: string;
  email: string;
  phone: string;
  street: string;
  postalCode: string;
  city: string;
  /** ISO 3166-1 alpha-2 */
  country: string;
}

export interface ProductLine {
  name: string;
  /** core.products id when picked from the list. */
  productId: number | null;
  /** CN code (Combined Nomenclature), digits only; optional until enova has codes for every product. */
  cnCode: string;
  /** Notes for this product (grade, packaging, specification…), printed under its name. */
  notes: string;
  quantity: number;
  unit: QuantityUnit;
  unitPrice: number;
  priceUnit: PriceUnit;
}

export interface Delivery {
  incoterm: Incoterm;
  /** Only with CIP. */
  byAir: boolean;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  /** yyyy-mm-dd */
  dateFrom: string;
  dateTo: string;
  instructions: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
}

export interface Payment {
  /** 0–100; 100 = everything before shipment. */
  prepaymentPercent: number;
  /** Days for the rest (when prepayment < 100). */
  days: number;
  from: PaymentFrom;
  factoring: boolean;
  notes: string;
}

/** What the form sends. The owner, number and amounts are worked out by the server and the database. */
export interface ContractInput {
  type: ContractType;
  /** yyyy-mm-dd, not in the future. */
  submissionDate: string;
  /** E-mail of the trader who owns the contract; only contract administrators may pick someone else. */
  ownerEmail: string;
  companyId: number | null;
  party: Party;
  currency: Currency;
  products: ProductLine[];
  delivery: Delivery;
  payment: Payment;
  documents: RequiredDocument[];
  /** Why the trader makes a sales contract for a client of another trader (required then, see otherTradersClient). */
  clientOwnerReason?: string;
  /** Why the trader sells a product that is not allowed in the EU (required then, see shared/regulatory.ts). */
  regulatoryReason?: string;
}

/** The HubSpot owner of the contract's company (contracts_api.client_owner, the main company after merging duplicates). */
export interface ClientOwner {
  companyId: number;
  companyName: string;
  ownerEmail: string | null;
  ownerName: string | null;
}

/** Kept in the contract when a sales contract is for a client of another trader (decision of 1.12.2026). */
export interface ClientOwnerNote {
  email: string;
  name: string;
  companyId: number;
  companyName: string;
  reason: string;
}

/**
 * The other trader whose client this is: only sales contracts, only when the company's owner in HubSpot is someone
 * else with an active account in the Intranet (clients of people who left are free). Warning, not a block.
 */
export function otherTradersClient(
  type: ContractType,
  found: ClientOwner | null,
  contractOwnerEmail: string,
  active: readonly { email: string; name: string }[],
): { email: string; name: string; companyId: number; companyName: string } | null {
  if (type !== 'S' || !found?.ownerEmail) return null;
  const email = found.ownerEmail.trim().toLowerCase();
  if (!email || email === contractOwnerEmail.trim().toLowerCase()) return null;
  const person = active.find((p) => p.email.toLowerCase() === email);
  if (!person) return null;
  return { email, name: person.name || found.ownerName || email, companyId: found.companyId, companyName: found.companyName };
}

/**
 * A request to move the client of another trader to the contract's owner in HubSpot (decision of 3.12.2026): the author
 * asks, an administrator approves or rejects, then n8n moves the company, its contacts and open tasks in HubSpot
 * (db/central/contracts_client_transfers.sql).
 */
export type TransferStatus = 'pending' | 'approved' | 'rejected' | 'done' | 'failed';

export interface ClientTransfer {
  id: string;
  /** null for a request from HubSpot owner lookup (7.12.2026, shared/clientTransfers.ts). */
  contractId: string | null;
  /** Where it was asked: in a contract, in HubSpot owner lookup (db/central/client_transfers_owner_lookup.sql) or
   * handed over by the owner (17.12.2026, db/central/client_transfers_handover.sql). */
  source?: 'contract' | 'owner-lookup' | 'handover';
  companyId: number;
  companyName: string;
  fromEmail: string;
  fromName: string;
  toEmail: string;
  toName: string;
  reason: string;
  status: TransferStatus;
  requestedByName: string;
  requestedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionComment: string | null;
  processedAt: string | null;
  error: string | null;
}

/** What this person may do with the client transfer of a contract: ask for it (the author) or decide (administrators,
 * contract administration, the new owner's manager). */
export function transferActions(
  contract: Pick<Contract, 'type' | 'status' | 'ownerEmail' | 'createdByEmail'> & { data: Pick<ContractData, 'clientOwner'> },
  transfer: Pick<ClientTransfer, 'status' | 'contractId' | 'toEmail'> | null,
  me: { email: string; isAdmin: boolean; isContractAdmin: boolean; managesNewOwner?: boolean },
): { request: boolean; decide: boolean } {
  const email = me.email.toLowerCase();
  const author = contract.ownerEmail === email || (contract.createdByEmail ?? '').toLowerCase() === email || me.isContractAdmin;
  const open = transfer && ['pending', 'approved'].includes(transfer.status);
  const request = contract.type === 'S' && Boolean(contract.data.clientOwner) && contract.status !== 'cancelled' && author && !open
    && transfer?.status !== 'done';
  // Administrators, contract administration and the manager of the trader who takes the client over (Paweł, 3.12.2026);
  // never the trader who takes it over.
  const decider = me.isAdmin || me.isContractAdmin || Boolean(me.managesNewOwner);
  const decide = decider && Boolean(transfer) && transfer!.toEmail.toLowerCase() !== email
    && (transfer!.status === 'pending' || transfer!.status === 'failed');
  return { request, decide };
}

/** The stored content (contracts.contracts.data). */
export type ContractData = Pick<ContractInput, 'party' | 'products' | 'delivery' | 'payment' | 'documents'> & {
  /** Set when the company is a client of another trader (otherTradersClient). */
  clientOwner?: ClientOwnerNote | null;
  /** Set when a sales contract has products not allowed in the EU (novel food, 11.12.2026): which, and why. */
  regulatory?: RegulatoryNote | null;
};

export const STATUSES = ['admin_review', 'signature', 'board', 'signed', 'client_signed', 'returned', 'cancelled'] as const;
export type ContractStatus = (typeof STATUSES)[number];

export const STATUS_LABELS: Record<ContractStatus, string> = {
  admin_review: 'Waiting for administration',
  signature: 'Waiting for signature',
  board: 'Waiting for the board',
  signed: 'Signed by Nutri Partners',
  client_signed: 'Signed by the client',
  returned: 'Returned for corrections',
  cancelled: 'Cancelled',
};

export interface Stamp {
  email: string;
  name: string;
  at: string;
}

export interface Contract {
  id: string;
  type: ContractType;
  status: ContractStatus;
  ownerEmail: string;
  ownerName: string;
  createdByEmail: string;
  submissionDate: string;
  companyId: number | null;
  companyName: string;
  currency: Currency;
  amountNet: number;
  fxEurPerUnit: number;
  amountEur: number;
  boardRequired: boolean;
  factoring: boolean;
  data: ContractData;
  version: number;
  enovaOrder: string | null;
  acceptedBy: Stamp | null;
  approvedBy: Stamp | null;
  signedBy: (Stamp & { title: string }) | null;
  clientScan: { path: string; fileName: string; email: string; at: string } | null;
  returnComment: string | null;
  createdAt: string;
  updatedAt: string;
  events?: ContractEvent[];
}

export interface ContractEvent {
  at: string;
  actorEmail: string;
  actorName: string;
  action: string;
  fromStatus: ContractStatus | null;
  toStatus: ContractStatus | null;
  comment: string | null;
  /** The content of the contract saved with this step (created, corrected, edited): db/central/contracts_history_changes.sql. */
  snapshot?: Partial<Contract['data']> | null;
}

export type ContractSummary = Pick<
  Contract,
  'id' | 'type' | 'status' | 'ownerEmail' | 'ownerName' | 'companyName' | 'currency' | 'amountNet' | 'amountEur' | 'boardRequired' | 'submissionDate' | 'updatedAt'
> & {
  /** With a search: the field where a searched word was found when the list row does not show it (db/central/contracts_search.sql). */
  match?: SearchMatch;
};

/** A field of a contract that matched the search, e.g. { label: 'Product', value: 'Whey protein 80' }. */
export interface SearchMatch {
  label: string;
  value: string;
}

// Search (3.12.2026): every word of the query must be somewhere in the contract, in any order, without case and Polish
// characters. The database does the matching (contracts_api.search_words, search_norm); these mirror it for highlighting.
const FROM = 'ąćęłńóśźżäöüéèáíúåøçñ';
const TO = 'acelnoszzaoueeaiuaocn';

/** Lower case without Polish (and a few other) diacritics; keeps the length, like translate() in contracts_api.search_norm. */
export function searchNorm(text: string): string {
  return text.split('').map((ch) => {
    const lower = ch.toLowerCase().length === 1 ? ch.toLowerCase() : ch;
    const i = FROM.indexOf(lower);
    return i < 0 ? lower : TO[i];
  }).join('');
}

/** The words of a search query. */
export function searchWords(q: string): string[] {
  return searchNorm(q.trim()).split(/\s+/).filter(Boolean);
}

/**
 * A matched value cut around the first searched word and split into plain and highlighted parts (for <mark>).
 * Long notes become "…text around the word…".
 */
export function searchSnippet(value: string, q: string, around = 50): { text: string; hit: boolean }[] {
  const words = searchWords(q);
  const norm = searchNorm(value);
  const first = Math.min(...words.map((w) => norm.indexOf(w)).filter((i) => i >= 0));
  let start = 0;
  let end = value.length;
  if (Number.isFinite(first) && value.length > around * 2) {
    start = Math.max(0, first - around);
    end = Math.min(value.length, first + around * 2);
  }
  const text = value.slice(start, end);
  const part = norm.slice(start, end);
  const marks = new Array<boolean>(text.length).fill(false);
  for (const w of words) {
    for (let i = part.indexOf(w); i >= 0; i = part.indexOf(w, i + 1)) marks.fill(true, i, i + w.length);
  }
  const parts: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.hit === marks[i]) last.text += text[i];
    else parts.push({ text: text[i], hit: marks[i] });
  }
  if (start > 0) parts.unshift({ text: '…', hit: false });
  if (end < value.length) parts.push({ text: '…', hit: false });
  return parts;
}

export interface ContractList {
  total: number;
  items: ContractSummary[];
  /** With a month filter: how many of that month's contracts were made in the old intranet (they are in the Archive). */
  intranet?: number;
}

/**
 * All contracts of one month (and one type), as the home page's Contracts widget counts them: made in that month in
 * Polish time, without cancelled ones. People who do not see all contracts get their own (the route falls back).
 */
export function monthListLink(month: string, type?: 'S' | 'P'): string {
  return `/contracts/all?month=${month}${type ? `&type=${type}` : ''}`;
}

/** shipping: accepted sales contracts, for people who prepare packing lists of every contract (contracts-packing). */
export const LIST_SCOPES = ['mine', 'todo', 'all', 'shipping'] as const;
export type ListScope = (typeof LIST_SCOPES)[number];

export interface CompanyHit {
  companyId: number;
  name: string;
  vatId: string | null;
  country: string | null;
  /** The client card from the intranet (address, contact, saved delivery addresses), when there is one. */
  intranet: Record<string, unknown> | null;
  /** The party and delivery of the latest contract of this company in this module. */
  last: { party: Party; delivery: Delivery } | null;
}

export interface ProductOption {
  id: number;
  name: string;
  enovaCode: string | null;
  /** The CN code remembered from earlier contracts with this product. */
  cnCode: string | null;
}

/** A hit of the CN code search: a product with a remembered code, or an entry of the nomenclature. */
export interface CnHit {
  code: string;
  label: string;
  kind: 'product' | 'code';
}

export interface DraftSummary {
  id: string;
  ownerEmail: string;
  type: ContractType;
  companyName: string;
  updatedAt: string;
}

export interface Draft extends DraftSummary {
  /** The form as it was saved (not validated). */
  data: ContractInput;
  createdAt: string;
}

export interface OwnerOption {
  email: string;
  name: string;
  initials: string;
}

export interface ContractSetup {
  /** The number the contract would get now (the database gives the final one when it is saved). */
  numberPreview: string;
  owners: OwnerOption[];
  me: {
    email: string;
    isContractAdmin: boolean;
    canSign: boolean;
    preparesPacking?: boolean;
    /** Signs packing lists (contracts-packing-sign, contracts-sign or the board). */
    signsPacking?: boolean;
    /** View contracts (read only, 9.12.2026): sees every contract. */
    viewsAll?: boolean;
    /** Has only View contracts: no steps, no files, no new contracts. */
    readOnly?: boolean;
    /** Sees contracts without their files (View contracts, also with Prepare packing lists). */
    filesHidden?: boolean;
    /** Downloads old contracts of Archive (intranet) as PDF (contracts-archive-pdf, 17.12.2026). */
    archivePdf?: boolean;
  };
}

/** A file of the module's settings: the terms (OWS, OWZ) and the signatures of the people who sign. */
export interface SettingsFile {
  key: string;
  label: string;
  /** Signed link for 10 minutes, or null when it is not uploaded yet. */
  url: string | null;
}

export const TERMS_FILE: Record<ContractType, string> = { S: 'terms/ows.pdf', P: 'terms/owz.pdf' };
export const TERMS_TITLE: Record<ContractType, string> = {
  S: 'General Terms and Conditions of Sale',
  P: 'General Terms and Conditions of Purchase',
};
export const signatureFile = (email: string) => `signatures/${email.trim().toLowerCase()}.png`;

export type ContractAction = 'accept' | 'approve' | 'sign' | 'return' | 'cancel' | 'client_scan' | 'edit' | 'order_number';

export type ContractRequest =
  | { action: 'create'; contract: ContractInput; draftId?: string }
  | { action: 'saveDraft'; id?: string; contract: ContractInput }
  | { action: 'deleteDraft'; id: string }
  | { action: 'update'; id: string; contract: ContractInput; comment?: string }
  | { action: 'accept'; id: string; enovaOrder: string; comment?: string }
  | { action: 'order_number'; id: string; enovaOrder: string }
  | { action: 'approve' | 'sign'; id: string; comment?: string }
  | { action: 'return' | 'cancel'; id: string; comment: string }
  | { action: 'scanUploadUrl'; id: string; fileName: string }
  | { action: 'client_scan'; id: string; path: string; fileName: string }
  | { action: 'settingsUploadUrl'; key: string }
  | { action: 'transfer_request'; id: string }
  | { action: 'transfer_decide'; id: string; transferId: string; approve: boolean; comment?: string }
  | { action: 'shipping'; id: string; shipping: ShippingInput };

export class ContractInputError extends Error {}

// ---------------------------------------------------------------------------------------------------------------
// Amounts

/** The value of one line in the contract currency; null when the units cannot be combined (pieces priced by weight). */
export function lineTotal(line: Pick<ProductLine, 'quantity' | 'unit' | 'unitPrice' | 'priceUnit'>): number | null {
  const { quantity, unit, unitPrice, priceUnit } = line;
  if (!Number.isFinite(quantity) || !Number.isFinite(unitPrice)) return null;
  if (priceUnit === 'PCS' || priceUnit === '1000PCS') {
    if (unit !== 'PCS') return null;
    return round2(priceUnit === 'PCS' ? quantity * unitPrice : (quantity / 1000) * unitPrice);
  }
  if (unit === 'PCS') return null;
  const kg = unit === 'MT' ? quantity * 1000 : quantity;
  return round2(priceUnit === 'KG' ? kg * unitPrice : (kg / 1000) * unitPrice);
}

export function contractTotal(products: ContractInput['products']): number {
  return round2(products.reduce((sum, line) => sum + (lineTotal(line) ?? 0), 0));
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The payment terms as one sentence for the contract, e.g. "30% prepayment before shipment, 70% within 14 days after delivery." */
export function paymentText({ prepaymentPercent, days, from }: Pick<Payment, 'prepaymentPercent' | 'days' | 'from'>): string {
  const rest = 100 - prepaymentPercent;
  const later = `within ${days} ${days === 1 ? 'day' : 'days'} ${PAYMENT_FROM_TEXT[from]}`;
  if (prepaymentPercent >= 100) return '100% prepayment before shipment.';
  if (prepaymentPercent <= 0) return `100% of the order value ${later}.`;
  return `${prepaymentPercent}% prepayment before shipment, ${rest}% ${later}.`;
}

// ---------------------------------------------------------------------------------------------------------------
// Numbers and initials

const PL: Record<string, string> = { ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' };

/**
 * The owner's initials in the contract number, without Polish letters: "Mateusz Świdnik" → "MS". Two words at most
 * (first and last name), like the intranet's numbers.
 */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const picked = words.length > 2 ? [words[0], words[words.length - 1]] : words;
  return picked
    .map((w) => w[0].toLowerCase())
    .map((c) => PL[c] ?? c)
    .join('')
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
}

// ---------------------------------------------------------------------------------------------------------------
// Who may do what

export interface Viewer {
  email: string;
  isContractAdmin: boolean;
  canSign: boolean;
  isBoard: boolean;
}

/** The steps this person may take on the contract now. */
/** Who takes each step of the approval (names), so the trader sees who is next (2.12.2026). */
export interface ApprovalPeople {
  administration: string[];
  signers: string[];
  board: string[];
}

export interface PathStep {
  key: 'trader' | 'accept' | 'approve' | 'sign' | 'board' | 'client';
  label: string;
  /** Who does it: one name or "A or B". */
  who: string;
  state: 'done' | 'current' | 'next';
  /** Who did it and when, for done steps. */
  by?: string;
  at?: string;
}

/** One name, or "A, B or C"; the fallback when nobody has the step. */
export const anyOf = (names: string[], fallback: string) => {
  const list = [...new Set(names.filter(Boolean))];
  if (!list.length) return fallback;
  return list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}`;
};

/**
 * The whole approval path of a contract with the step it waits for: the trader sends it, administration accepts it,
 * then the signer signs (up to the threshold) or approves and the board signs (above it), and the trader uploads the
 * client's signed scan. Empty for cancelled contracts.
 */
export function approvalPath(
  contract: Pick<Contract, 'status' | 'ownerName' | 'boardRequired' | 'acceptedBy' | 'approvedBy' | 'signedBy' | 'clientScan'> &
    Partial<Pick<Contract, 'ownerEmail' | 'events'>>,
  people: ApprovalPeople,
): PathStep[] {
  if (contract.status === 'cancelled') return [];
  const returned = contract.status === 'returned';
  // Administration often creates contracts for traders (contracts-for-others): the first step names whoever last sent
  // the contract to administration (created, corrected or edited), not always the trader.
  const sent = [...(contract.events ?? [])].reverse().find((e) => e.toStatus === 'admin_review');
  const forOther = sent && sent.actorName && sent.actorEmail.toLowerCase() !== (contract.ownerEmail ?? '').toLowerCase();
  const sendLabel = returned ? 'Corrects and sends again' : 'Sends the contract';
  const steps: Omit<PathStep, 'state'>[] = [
    forOther
      ? { key: 'trader', label: `${sendLabel} for ${contract.ownerName}`, who: sent.actorName, by: sent.actorName, at: sent.at }
      : { key: 'trader', label: sendLabel, who: contract.ownerName, at: sent?.at },
    { key: 'accept', label: 'Accepts (order in enova)', who: anyOf(people.administration, 'Administration'), by: contract.acceptedBy?.name, at: contract.acceptedBy?.at },
    ...(contract.boardRequired
      ? [
          { key: 'approve' as const, label: `Approves (above ${BOARD_THRESHOLD_EUR.toLocaleString('en-GB')} EUR)`, who: anyOf(people.signers, 'Signer'), by: contract.approvedBy?.name, at: contract.approvedBy?.at },
          { key: 'board' as const, label: 'Signs for the board', who: anyOf(people.board, 'Board'), by: contract.signedBy?.name, at: contract.signedBy?.at },
        ]
      : [{ key: 'sign' as const, label: 'Signs', who: anyOf(people.signers, 'Signer'), by: contract.signedBy?.name, at: contract.signedBy?.at }]),
    { key: 'client', label: "Uploads the client's signed scan", who: contract.ownerName, at: contract.clientScan?.at },
  ];
  const done = (step: Omit<PathStep, 'state'>) => {
    if (step.key === 'trader') return !returned;
    if (returned) return false;
    if (step.key === 'client') return Boolean(contract.clientScan);
    return Boolean(step.by);
  };
  let current = false;
  return steps.map((step) => {
    if (done(step)) return { ...step, state: 'done' as const };
    const state = current ? ('next' as const) : ('current' as const);
    current = true;
    return { ...step, by: undefined, at: undefined, state };
  });
}

export function allowedActions(contract: Pick<Contract, 'status' | 'ownerEmail' | 'boardRequired'> & { createdByEmail?: string }, viewer: Viewer): ContractAction[] {
  // Whoever created the contract for a trader (contracts-for-others) handles it like the trader; accepting and signing
  // stay with administration and the signers.
  const me = viewer.email.toLowerCase();
  const own = contract.ownerEmail.toLowerCase() === me || (contract.createdByEmail ?? '').toLowerCase() === me;
  const can: ContractAction[] = [];
  switch (contract.status) {
    case 'admin_review':
      if (viewer.isContractAdmin) can.push('accept', 'return');
      break;
    case 'signature':
      if (viewer.canSign) can.push(contract.boardRequired ? 'approve' : 'sign', 'return');
      break;
    case 'board':
      if (viewer.canSign && viewer.isBoard) can.push('sign', 'return');
      break;
    case 'signed':
    case 'client_signed':
      if (own || viewer.isContractAdmin) can.push('client_scan');
      break;
  }
  // The contract may be edited at every stage but cancelled (decision of 2.12.2026): by its author, administration and
  // the people who sign. Every edit starts the approval again (editStarts).
  if (contract.status !== 'cancelled' && (own || viewer.isContractAdmin || viewer.canSign)) can.push('edit');
  if (['admin_review', 'signature', 'board', 'returned'].includes(contract.status) && (own || viewer.isContractAdmin)) can.push('cancel');
  // Administration may add or correct the internal enova order number after accepting the contract.
  if (['signature', 'board', 'signed', 'client_signed'].includes(contract.status) && viewer.isContractAdmin) can.push('order_number');
  return can;
}

/** Whether this person is the contract's author: its trader or whoever created it for them (contracts-for-others). */
export function isAuthor(contract: Pick<Contract, 'ownerEmail'> & { createdByEmail?: string }, email: string): boolean {
  const me = email.toLowerCase();
  return contract.ownerEmail.toLowerCase() === me || (contract.createdByEmail ?? '').toLowerCase() === me;
}

/**
 * What saving an edit does (decision of 2.12.2026): the author's edit sends the contract to administration again; an
 * edit by anyone else sends it back to the author, who checks it and sends it again. Accepting, approving, signing and
 * the client's scan are always cleared.
 */
export function editStarts(contract: Pick<Contract, 'ownerEmail'> & { createdByEmail?: string }, email: string): 'admin_review' | 'returned' {
  return isAuthor(contract, email) ? 'admin_review' : 'returned';
}

/** The statuses waiting for this person, for the "To do" list. */
export function todoStatuses(viewer: Viewer): ContractStatus[] {
  const statuses: ContractStatus[] = [];
  if (viewer.isContractAdmin) statuses.push('admin_review');
  if (viewer.canSign) statuses.push('signature');
  if (viewer.canSign && viewer.isBoard) statuses.push('board');
  return statuses;
}

// ---------------------------------------------------------------------------------------------------------------
// Validation (the server checks again what the form checks)

const text = (value: unknown, max = 200) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
const num = (value: unknown) => (typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN);

export interface Problem {
  field: string;
  message: string;
}

/** The contract as entered, cleaned, with the list of problems (empty when it may be saved). */
export function cleanContract(raw: unknown, today = new Date().toISOString().slice(0, 10)): { contract: ContractInput; problems: Problem[] } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const problems: Problem[] = [];
  const need = (field: string, value: string, label: string) => {
    if (!value) problems.push({ field, message: `${label} is required.` });
  };
  const p = (r.party ?? {}) as Record<string, unknown>;
  const party: Party = {
    companyName: text(p.companyName),
    vatId: text(p.vatId, 30).replace(/\s+/g, '').toUpperCase(),
    contactFirstName: text(p.contactFirstName, 80),
    contactLastName: text(p.contactLastName, 80),
    contactPosition: text(p.contactPosition, 120),
    email: text(p.email, 200).toLowerCase(),
    phone: text(p.phone, 40),
    street: text(p.street),
    postalCode: text(p.postalCode, 20),
    city: text(p.city, 100),
    country: text(p.country, 2).toUpperCase(),
  };
  need('party.companyName', party.companyName, 'Company name');
  need('party.contactFirstName', party.contactFirstName, 'First name of the contact person');
  need('party.contactLastName', party.contactLastName, 'Last name of the contact person');
  need('party.street', party.street, 'Street');
  need('party.postalCode', party.postalCode, 'Postal code');
  need('party.city', party.city, 'City');
  if (!/^[A-Z]{2}$/.test(party.country)) problems.push({ field: 'party.country', message: 'Choose the country.' });
  if (!EMAIL.test(party.email)) problems.push({ field: 'party.email', message: 'Enter a valid e-mail address.' });
  need('party.phone', party.phone, 'Phone');
  if (party.country !== 'PL' && isEu(party.country) && !party.vatId) problems.push({ field: 'party.vatId', message: 'VAT ID is required for companies in the EU.' });
  if (party.country === 'PL' && !party.vatId) problems.push({ field: 'party.vatId', message: 'VAT ID (NIP) is required.' });

  const products: ProductLine[] = (Array.isArray(r.products) ? r.products : []).slice(0, 30).map((line: Record<string, unknown>) => ({
    name: text(line.name),
    productId: Number.isInteger(line.productId) ? (line.productId as number) : null,
    cnCode: text(line.cnCode, 20).replace(/[^0-9]/g, ''),
    notes: text(line.notes, 500),
    quantity: num(line.quantity),
    unit: pick(line.unit, QUANTITY_UNITS, 'KG'),
    unitPrice: num(line.unitPrice),
    priceUnit: pick(line.priceUnit, PRICE_UNITS, 'KG'),
  }));
  if (!products.length) problems.push({ field: 'products', message: 'Add at least one product.' });
  products.forEach((line, i) => {
    if (!line.name) problems.push({ field: `products.${i}.name`, message: 'Product name is required.' });
    if (!(line.quantity > 0)) problems.push({ field: `products.${i}.quantity`, message: 'Quantity must be more than 0.' });
    if (!(line.unitPrice >= 0)) problems.push({ field: `products.${i}.unitPrice`, message: 'Enter the unit price.' });
    if (line.cnCode && !/^\d{4,10}$/.test(line.cnCode)) problems.push({ field: `products.${i}.cnCode`, message: 'A CN code has 8 digits (4–10 for a heading).' });
    if (lineTotal(line) === null) problems.push({ field: `products.${i}.priceUnit`, message: 'A quantity in pieces needs a price per piece (and a weight needs a price per KG or MT).' });
  });

  const d = (r.delivery ?? {}) as Record<string, unknown>;
  const delivery: Delivery = {
    incoterm: pick(d.incoterm, INCOTERMS, 'DDP'),
    byAir: d.incoterm === 'CIP' && d.byAir === true,
    street: text(d.street),
    postalCode: text(d.postalCode, 20),
    city: text(d.city, 100),
    country: text(d.country, 2).toUpperCase(),
    dateFrom: text(d.dateFrom, 10),
    dateTo: text(d.dateTo, 10),
    instructions: text(d.instructions, 1000),
    contactName: text(d.contactName, 120),
    contactEmail: text(d.contactEmail, 200).toLowerCase(),
    contactPhone: text(d.contactPhone, 40),
  };
  need('delivery.street', delivery.street, 'Delivery street');
  need('delivery.postalCode', delivery.postalCode, 'Delivery postal code');
  need('delivery.city', delivery.city, 'Delivery city');
  if (!/^[A-Z]{2}$/.test(delivery.country)) problems.push({ field: 'delivery.country', message: 'Choose the delivery country.' });
  if (!isDate(delivery.dateFrom)) problems.push({ field: 'delivery.dateFrom', message: 'Choose the first delivery date.' });
  if (!isDate(delivery.dateTo)) problems.push({ field: 'delivery.dateTo', message: 'Choose the last delivery date.' });
  else if (isDate(delivery.dateFrom) && delivery.dateTo < delivery.dateFrom) problems.push({ field: 'delivery.dateTo', message: 'The last delivery date cannot be before the first.' });
  if (delivery.contactEmail && !EMAIL.test(delivery.contactEmail)) problems.push({ field: 'delivery.contactEmail', message: 'Enter a valid e-mail address.' });

  const pay = (r.payment ?? {}) as Record<string, unknown>;
  const payment: Payment = {
    prepaymentPercent: Math.round(num(pay.prepaymentPercent)),
    days: Math.round(num(pay.days)),
    from: pick(pay.from, PAYMENT_FROM, 'delivery'),
    factoring: pay.factoring === true,
    notes: text(pay.notes, 1000),
  };
  if (!(payment.prepaymentPercent >= 0 && payment.prepaymentPercent <= 100)) problems.push({ field: 'payment.prepaymentPercent', message: 'Prepayment must be between 0 and 100%.' });
  if (payment.prepaymentPercent >= 100) payment.days = 0;
  else if (!(payment.days >= 0 && payment.days <= 365)) problems.push({ field: 'payment.days', message: 'Enter the number of days (0–365).' });

  const documents = DOCUMENTS.filter((doc) => Array.isArray(r.documents) && r.documents.includes(doc));
  if (!documents.length) problems.push({ field: 'documents', message: 'Choose at least one required document.' });

  const submissionDate = text(r.submissionDate, 10);
  if (!isDate(submissionDate)) problems.push({ field: 'submissionDate', message: 'Choose the contract date.' });
  else if (submissionDate > today) problems.push({ field: 'submissionDate', message: 'The contract date cannot be in the future.' });

  const contract: ContractInput = {
    type: pick(r.type, CONTRACT_TYPES, 'S'),
    submissionDate,
    ownerEmail: text(r.ownerEmail, 200).toLowerCase(),
    companyId: Number.isInteger(r.companyId) ? (r.companyId as number) : null,
    party,
    currency: pick(r.currency, CURRENCIES, 'EUR'),
    products,
    delivery,
    payment,
    documents,
    clientOwnerReason: text(r.clientOwnerReason, 500),
    regulatoryReason: text(r.regulatoryReason, 500),
  };
  return { contract, problems };
}

const EU = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE'.split(' ');
export const isEu = (country: string) => EU.includes(country);

/** Countries for the lists (English names), most used first is left to the browser's search. */
export const COUNTRIES: [string, string][] = [
  ['AE', 'United Arab Emirates'], ['AL', 'Albania'], ['AT', 'Austria'], ['AU', 'Australia'], ['BA', 'Bosnia and Herzegovina'],
  ['BE', 'Belgium'], ['BG', 'Bulgaria'], ['BR', 'Brazil'], ['CA', 'Canada'], ['CH', 'Switzerland'], ['CN', 'China'],
  ['CY', 'Cyprus'], ['CZ', 'Czech Republic'], ['DE', 'Germany'], ['DK', 'Denmark'], ['EE', 'Estonia'], ['EG', 'Egypt'],
  ['ES', 'Spain'], ['FI', 'Finland'], ['FR', 'France'], ['GB', 'United Kingdom'], ['GR', 'Greece'], ['HR', 'Croatia'],
  ['HU', 'Hungary'], ['ID', 'Indonesia'], ['IE', 'Ireland'], ['IL', 'Israel'], ['IN', 'India'], ['IS', 'Iceland'],
  ['IT', 'Italy'], ['JP', 'Japan'], ['KR', 'South Korea'], ['KZ', 'Kazakhstan'], ['LT', 'Lithuania'], ['LU', 'Luxembourg'],
  ['LV', 'Latvia'], ['MA', 'Morocco'], ['MD', 'Moldova'], ['ME', 'Montenegro'], ['MK', 'North Macedonia'], ['MT', 'Malta'],
  ['MX', 'Mexico'], ['MY', 'Malaysia'], ['NL', 'Netherlands'], ['NO', 'Norway'], ['NZ', 'New Zealand'], ['PL', 'Poland'],
  ['PT', 'Portugal'], ['RO', 'Romania'], ['RS', 'Serbia'], ['SA', 'Saudi Arabia'], ['SE', 'Sweden'], ['SG', 'Singapore'],
  ['SI', 'Slovenia'], ['SK', 'Slovakia'], ['TH', 'Thailand'], ['TN', 'Tunisia'], ['TR', 'Turkey'], ['UA', 'Ukraine'],
  ['US', 'United States'], ['VN', 'Vietnam'], ['ZA', 'South Africa'],
];
export const countryName = (code: string) => COUNTRIES.find(([c]) => c === code)?.[1] ?? code;

// ---------------------------------------------------------------------------------------------------------------
// Prefill from a company

export const emptyParty = (): Party => ({
  companyName: '', vatId: '', contactFirstName: '', contactLastName: '', contactPosition: '', email: '', phone: '', street: '', postalCode: '', city: '', country: '',
});

export const emptyDelivery = (): Delivery => ({
  incoterm: 'DDP', byAir: false, street: '', postalCode: '', city: '', country: '', dateFrom: '', dateTo: '', instructions: '', contactName: '', contactEmail: '', contactPhone: '',
});

const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
/** The intranet wrote "-" or "x" when there was nothing to say. */
const real = (value: unknown) => (['-', 'x', 'X', 'n/a'].includes(str(value)) ? '' : str(value));

/**
 * "Create similar" (Paweł, 9.12.2026): a new contract filled in from an existing one. It copies the type, client,
 * currency, goods (with quantities, prices, CN codes and notes), delivery terms and address, payment and documents.
 * It does not copy the number, the dates (today's contract date, delivery dates to fill in), the reason for selling
 * to another trader's client, the enova order number, acceptances, signatures, scans, packing lists or history.
 * The owner stays when the person may pick them (`owners`), otherwise it is `fallbackOwner`.
 */
export function similarContract(c: Contract, owners: readonly { email: string }[], fallbackOwner: string, today: string): ContractInput {
  const { party, products, delivery, payment, documents } = c.data;
  return {
    type: c.type,
    submissionDate: today,
    ownerEmail: owners.some((o) => o.email === c.ownerEmail) ? c.ownerEmail : fallbackOwner,
    companyId: c.companyId,
    party: { ...emptyParty(), ...party },
    currency: c.currency,
    products: products.map((l) => ({ ...l, cnCode: l.cnCode ?? '', notes: l.notes ?? '' })),
    delivery: { ...emptyDelivery(), ...delivery, dateFrom: '', dateTo: '' },
    payment: { ...payment, notes: payment.notes ?? '' },
    documents: [...documents],
  };
}

/**
 * The party and delivery address for a company picked in the form: from its latest contract in this module, else
 * from its client card in the intranet (the first saved delivery address), else only the name and VAT ID.
 */
export function prefillFromCompany(hit: CompanyHit): { party: Party; delivery: Delivery | null } {
  if (hit.last) return { party: { ...emptyParty(), ...hit.last.party }, delivery: { ...emptyDelivery(), ...hit.last.delivery, dateFrom: '', dateTo: '' } };
  const c = hit.intranet ?? {};
  const party: Party = {
    companyName: str(c.companyName) || hit.name,
    vatId: (str(c.vatId) || hit.vatId || '').replace(/\s+/g, '').toUpperCase(),
    contactFirstName: real(c.contactPersonFirstName),
    contactLastName: real(c.contactPersonLastName),
    contactPosition: real(c.contactPersonPosition),
    email: real(c.email).toLowerCase(),
    phone: real(c.phone),
    street: real(c.street),
    postalCode: real(c.postalCode),
    city: real(c.city),
    country: (str(c.countryCode) || hit.country || '').toUpperCase().slice(0, 2),
  };
  const saved = Array.isArray(c.savedAddresses) ? (c.savedAddresses.find((a) => a && typeof a === 'object') as Record<string, unknown> | undefined) : undefined;
  if (!saved) return { party, delivery: null };
  const incoterm = str(saved.deliveryBasis).toUpperCase();
  const delivery: Delivery = {
    ...emptyDelivery(),
    incoterm: (INCOTERMS as readonly string[]).includes(incoterm) ? (incoterm as Incoterm) : 'DDP',
    byAir: incoterm === 'CIP' && saved.byAir === true,
    street: real(saved.street),
    postalCode: real(saved.postalCode),
    city: real(saved.city),
    country: str(saved.countryCode).toUpperCase().slice(0, 2),
    instructions: real(saved.instructions),
    contactName: [real(saved.contactPersonFirstName), real(saved.contactPersonLastName)].filter(Boolean).join(' '),
    contactEmail: real(saved.contactPersonEmail).toLowerCase(),
    contactPhone: real(saved.contactPersonPhone),
  };
  return { party, delivery };
}

/** "12 345.60 EUR" */
export function money(amount: number, currency: string): string {
  return `${amount.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/,/g, ' ')} ${currency}`;
}

/** Whether this person may open the Contract generator at all. */
export function usesContracts(person: { role: 'admin' | 'user'; apps: readonly string[] }): boolean {
  return person.role === 'admin' || ['contracts', 'contracts-admin', 'contracts-sign', 'contracts-view'].some((app) => person.apps.includes(app));
}

/** The permissions of Contracts that let a person do something (create, accept, sign, prepare packing lists). */
const ACTIVE_CONTRACT_APPS = ['contracts', 'contracts-admin', 'contracts-sign', 'contracts-for-others', 'contracts-packing', 'contracts-packing-sign'];

/**
 * View contracts (read only), Paweł 9.12.2026: logistics (Marek Wilk) sees every contract and its shipments, without
 * the files (contract PDFs, terms, the client's scan, packing list PDFs), and changes nothing.
 */
export function viewsAllContracts(person: { role: 'admin' | 'user'; apps: readonly string[] }): boolean {
  return person.role === 'admin' || person.apps.includes('contracts-view');
}

/** Whether the person only looks at contracts (contracts-view and no other permission of Contracts). */
export function contractsReadOnly(person: { role: 'admin' | 'user'; apps: readonly string[] }): boolean {
  return person.role !== 'admin' && person.apps.includes('contracts-view') && !ACTIVE_CONTRACT_APPS.some((app) => person.apps.includes(app));
}

/** The permissions of Contracts that open its files (contract PDFs, terms, the client's scan, old contracts' files). */
const FILE_CONTRACT_APPS = ['contracts', 'contracts-admin', 'contracts-sign', 'contracts-for-others', 'contracts-packing-sign'];

/**
 * Whether contracts are shown without their files: View contracts (logistics, Paweł 9.12.2026) keeps them hidden also
 * with Prepare packing lists (Paweł 18.12.2026: Marek Wilk prepares packing lists, the files stay with the traders and
 * administration). Packing lists themselves are not files of the contract: their preparers print them.
 */
export function contractFilesHidden(person: { role: 'admin' | 'user'; apps: readonly string[] }): boolean {
  return person.role !== 'admin' && person.apps.includes('contracts-view') && !FILE_CONTRACT_APPS.some((app) => person.apps.includes(app));
}

/** "21069098" → "2106 90 98" (CN codes are written in pairs after the first four digits). */
export function formatCn(code: string): string {
  const digits = code.replace(/[^0-9]/g, '');
  if (digits.length <= 4) return digits;
  return [digits.slice(0, 4), ...(digits.slice(4).match(/.{1,2}/g) ?? [])].join(' ');
}

// ---------------------------------------------------------------------------------------------------------------
// What changed between two versions (the history's "Show changes", 2.12.2026)

export interface ContractChange {
  field: string;
  before: string;
  after: string;
}

const PARTY_FIELDS: [keyof Party, string][] = [
  ['companyName', 'Company'], ['vatId', 'VAT ID'], ['street', 'Street'], ['postalCode', 'Postal code'], ['city', 'City'],
  ['country', 'Country'], ['contactFirstName', 'Contact first name'], ['contactLastName', 'Contact last name'],
  ['contactPosition', 'Contact position'], ['email', 'E-mail'], ['phone', 'Phone'],
];
const DELIVERY_FIELDS: [keyof Delivery, string][] = [
  ['incoterm', 'Incoterms'], ['byAir', 'By air'], ['street', 'Delivery street'], ['postalCode', 'Delivery postal code'],
  ['city', 'Delivery city'], ['country', 'Delivery country'], ['dateFrom', 'Delivery from'], ['dateTo', 'Delivery to'],
  ['instructions', 'Delivery instructions'], ['contactName', 'Delivery contact'], ['contactEmail', 'Delivery contact e-mail'],
  ['contactPhone', 'Delivery contact phone'],
];
const PAYMENT_FIELDS: [keyof Payment, string][] = [
  ['prepaymentPercent', 'Prepayment %'], ['days', 'Payment days'], ['from', 'Payment counted'], ['factoring', 'Factoring'], ['notes', 'Payment notes'],
];

const shown = (value: unknown): string => {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  if (value === null || value === undefined) return '';
  return String(value).trim();
};

const lineText = (l: Partial<ProductLine>) =>
  [`${shown(l.quantity)} ${shown(l.unit)}`, `${shown(l.unitPrice)} per ${shown(l.priceUnit)}`, l.cnCode ? `CN ${l.cnCode}` : '', l.notes ? shown(l.notes) : '']
    .filter(Boolean)
    .join(' · ');

/** The fields that differ between two saved versions of a contract's content, in the order of the form. */
export function contractChanges(before: Partial<Contract['data']> | null | undefined, after: Partial<Contract['data']> | null | undefined): ContractChange[] {
  if (!before || !after) return [];
  const changes: ContractChange[] = [];
  const add = (field: string, a: unknown, b: unknown) => {
    if (shown(a) !== shown(b)) changes.push({ field, before: shown(a), after: shown(b) });
  };
  for (const [key, label] of PARTY_FIELDS) add(label, before.party?.[key], after.party?.[key]);
  const oldLines = before.products ?? [];
  const newLines = after.products ?? [];
  for (let i = 0; i < Math.max(oldLines.length, newLines.length); i++) {
    const text = (l?: Partial<ProductLine>) => (l ? `${shown(l.name)} · ${lineText(l)}` : '');
    add(`Product ${i + 1}`, text(oldLines[i]), text(newLines[i]));
  }
  for (const [key, label] of DELIVERY_FIELDS) add(label, before.delivery?.[key], after.delivery?.[key]);
  for (const [key, label] of PAYMENT_FIELDS) add(label, before.payment?.[key], after.payment?.[key]);
  add('Documents', (before.documents ?? []).join(', '), (after.documents ?? []).join(', '));
  add('Reason (client of another trader)', before.clientOwner?.reason, after.clientOwner?.reason);
  add('Reason (product not allowed in the EU)', before.regulatory?.reason, after.regulatory?.reason);
  return changes;
}

// ---------------------------------------------------------------------------------------------------------------
// Shipping details (Paweł 9.12.2026): tracking number, tracking link and notes about the shipment and delivery.
// Optional, kept apart from the contract's content, so changing them never restarts the approval
// (db/central/contracts_shipping.sql). Everyone who sees the contract sees them.

export interface ShippingInput {
  trackingNumber: string;
  trackingLink: string;
  notes: string;
  /**
   * The customer collects the goods from our warehouse (Paweł 18.12.2026, sales contracts only): the destination
   * address does not matter to logistics. Missing in rows saved before db/central/contracts_customer_pickup.sql.
   */
  customerPickup?: boolean;
}

export interface ShippingInfo extends ShippingInput {
  updatedBy: { email: string; name: string } | null;
  updatedAt: string | null;
}

export const SHIPPING_LIMITS = { trackingNumber: 120, trackingLink: 500, notes: 2000 } as const;

/** The fields trimmed; a problem when the link is not an http(s) address. */
export function cleanShipping(input: unknown): { shipping: ShippingInput; problem: string | null } {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const text = (key: keyof typeof SHIPPING_LIMITS) => (typeof raw[key] === 'string' ? (raw[key] as string).trim().slice(0, SHIPPING_LIMITS[key]) : '');
  const link = text('trackingLink');
  const shipping = {
    trackingNumber: text('trackingNumber'), trackingLink: /^www\./i.test(link) ? `https://${link}` : link, notes: text('notes'),
    customerPickup: raw.customerPickup === true,
  };
  const problem = shipping.trackingLink && !/^https?:\/\/\S+$/i.test(shipping.trackingLink) ? 'Enter the tracking link as a web address (https://…).' : null;
  return { shipping, problem };
}

/**
 * Who fills in the shipping details (Paweł 9.12.2026): logistics (View contracts), contract administration, people who
 * prepare packing lists, admins and the author of the contract (its trader or who made it); not on a cancelled contract.
 */
export function editsShipping(
  person: { role: 'admin' | 'user'; apps: readonly string[]; email?: string },
  contract: Pick<Contract, 'status' | 'ownerEmail'> & { createdByEmail?: string | null },
): boolean {
  if (contract.status === 'cancelled') return false;
  if (person.role === 'admin' || ['contracts-view', 'contracts-admin', 'contracts-packing'].some((app) => person.apps.includes(app))) return true;
  const email = (person.email ?? '').toLowerCase();
  return email !== '' && [contract.ownerEmail, contract.createdByEmail ?? ''].some((e) => e.toLowerCase() === email);
}

/** Whether the tracking (number or link) changed, which the trader is told about by e-mail; notes alone only ring. */
export const trackingChanged = (before: ShippingInput | null, after: ShippingInput) =>
  (before?.trackingNumber ?? '') !== after.trackingNumber || (before?.trackingLink ?? '') !== after.trackingLink;
