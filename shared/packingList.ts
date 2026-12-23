// Packing lists of sales contracts (Contracts → a contract → Shipments), shared by the server and the browser.
// Replaces the packing list of the old intranet (decisions of Paweł, 30.11.2026; plan: Claude Doc "Plan: packing list w
// centrum aplikacji"). Served by api/people.ts with ?resource=contracts like the rest of the module:
//
//   GET  ?resource=contracts&view=packingLists&id=<contract>  → PackingListsView
//   POST ?resource=contracts  body PackingListRequest         → { packingList: PackingList }
//
// The flow: the contract's trader (or administration) prepares the packing list ("Prepared by") and sends it for
// signature → a person with contracts-sign or a board administrator signs and issues it (their signature goes into the
// PDF) or returns it with a comment. A change after that takes it back to a draft. Only sales contracts (S) that
// administration has accepted have packing lists.
//
// What the document holds follows the usual practice for packing lists (ICC, UN layout key) and what customs, carriers
// and the 0% VAT proof of an intra-EU supply need: exporter with VAT ID and EORI, buyer and consignee separately,
// Incoterms 2020 with the named place, place of loading, transport, and per line the CN code, country of origin, batch,
// packages, net and gross weight. The gross weight is typed in (it must match the CMR); the form suggests it from the
// usual tare of the package type.

import { isEu, type Contract, type ProductLine } from './contractsApi.js';

export const PACKAGE_TYPES = ['bag', 'carton', 'drum', 'bigbag', 'pail', 'ibc', 'other'] as const;
export type PackageType = (typeof PACKAGE_TYPES)[number];

export const PACKAGE_NAMES: Record<PackageType, { one: string; many: string }> = {
  bag: { one: 'bag', many: 'bags' },
  carton: { one: 'carton', many: 'cartons' },
  drum: { one: 'drum', many: 'drums' },
  bigbag: { one: 'big bag', many: 'big bags' },
  pail: { one: 'pail', many: 'pails' },
  ibc: { one: 'IBC', many: 'IBCs' },
  other: { one: 'package', many: 'packages' },
};

/** Usual weight of one empty package in kg, only for the suggested gross weight (the person confirms it). */
export const PACKAGE_TARE_KG: Record<PackageType, number> = { bag: 0.25, carton: 0.6, drum: 3, bigbag: 2.5, pail: 1, ibc: 60, other: 0 };

/** A wooden EUR pallet, for the suggested pallet weight. */
export const PALLET_TARE_KG = 25;

export const TRANSPORT_MODES = ['road', 'courier', 'air', 'sea', 'rail'] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];
export const TRANSPORT_NAMES: Record<TransportMode, string> = { road: 'Road (truck)', courier: 'Courier / parcel', air: 'Air', sea: 'Sea', rail: 'Rail' };

export const PACKING_STATUSES = ['draft', 'signature', 'issued', 'cancelled'] as const;
export type PackingStatus = (typeof PACKING_STATUSES)[number];
export const PACKING_STATUS_LABELS: Record<PackingStatus, string> = {
  draft: 'Draft',
  signature: 'Waiting for signature',
  issued: 'Issued',
  cancelled: 'Cancelled',
};

/** How much more than the contract may be shipped in total (rounding, the supplier's packing). */
export const OVER_DELIVERY_TOLERANCE = 0.1;

export interface Address {
  name: string;
  street: string;
  postalCode: string;
  city: string;
  /** ISO 3166-1 alpha-2 */
  country: string;
}

export interface PackingLine {
  /** Index of the product line in the contract. */
  contractLine: number;
  /** As on the contract; may be made more precise (grade, form). */
  name: string;
  cnCode: string;
  /** Country of origin, ISO 3166-1 alpha-2. */
  origin: string;
  batch: string;
  /** yyyy-mm-dd or empty */
  productionDate: string;
  bestBefore: string;
  packageType: PackageType;
  /** Number of packages (whole). */
  packages: number;
  /** Net weight of one package in kg. */
  netPerPackageKg: number;
  /** Only for products sold in pieces: pieces in one package. */
  piecesPerPackage: number;
  /** Goods with their packages, typed in (suggested from the tare). */
  grossKg: number;
}

export interface PackingListData {
  /** yyyy-mm-dd */
  shipmentDate: string;
  /**
   * The buyer collects the goods from our warehouse (Paweł 18.12.2026): Incoterms EXW at the place of loading, no
   * delivery address, the buyer's own transport. Missing in packing lists saved before.
   */
  pickup?: boolean;
  loading: Address;
  consignee: Address & { contact: string };
  transport: {
    mode: TransportMode;
    carrier: string;
    vehiclePlate: string;
    trailerPlate: string;
    driver: string;
    /** CMR, air waybill, bill of lading or tracking number. */
    documentNo: string;
    /** e-Transport UIT (Romania) or SENT (Poland), when the transport is monitored. */
    monitoringNo: string;
  };
  invoiceNo: string;
  proformaNo: string;
  customerOrderNo: string;
  pallets: { count: number; lengthCm: number; widthCm: number; heightCm: number; weightKg: number };
  /** Shipping marks on the packages. */
  marks: string;
  notes: string;
  lines: PackingLine[];
}

export interface Stamp {
  email: string;
  name: string;
  at: string;
}

export interface PackingList {
  /** PL-<contract>-<n> */
  id: string;
  contractId: string;
  status: PackingStatus;
  data: PackingListData;
  version: number;
  preparedBy: Stamp;
  signedBy: (Stamp & { title: string }) | null;
  returnComment: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What the database remembers per catalogue product for the next packing list. */
export interface ProductShipping {
  packageType: PackageType | null;
  netPerPackageKg: number | null;
  origin: string | null;
}

export type PackingAction = 'edit' | 'submit' | 'sign' | 'return' | 'cancel';

export interface PackingListsView {
  lists: PackingList[];
  /** May this person create packing lists for this contract now. */
  canCreate: boolean;
  /** Steps per packing list. */
  can: Record<string, PackingAction[]>;
  /** Remembered packaging and origin per catalogue product id. */
  defaults: Record<string, ProductShipping>;
  /** Signed links to the signature images of issued packing lists (2 hours). */
  signatures: Record<string, string | null>;
  /** Names of the people who may sign packing lists (the server knows the permissions). */
  signers?: string[];
  /** View contracts (read only, 9.12.2026): no PDFs. */
  viewOnly?: boolean;
}

export type PackingListRequest =
  | { action: 'plSave'; contractId: string; id?: string; packingList: PackingListData }
  | { action: 'plSubmit' | 'plSign'; id: string }
  | { action: 'plReturn' | 'plCancel'; id: string; comment: string };

// ---------------------------------------------------------------------------------------------------------------
// Who may do what

/** Contract statuses that may have packing lists: accepted by administration (the order is in enova). */
export const SHIPPING_STATUSES: readonly Contract['status'][] = ['signature', 'board', 'signed', 'client_signed'];

export interface PackingViewer {
  email: string;
  isContractAdmin: boolean;
  /** contracts-sign or a board administrator. */
  canSignPacking: boolean;
  /** contracts-packing (Prepare packing lists, 1.12.2026): prepares and corrects packing lists of every sales contract. */
  preparesAll?: boolean;
}

/** The trader of the contract, whoever created it for them, administration and contracts-packing prepare packing lists. */
export function preparesFor(contract: Pick<Contract, 'ownerEmail'> & { createdByEmail?: string }, viewer: PackingViewer): boolean {
  const me = viewer.email.toLowerCase();
  return viewer.isContractAdmin || Boolean(viewer.preparesAll) || contract.ownerEmail.toLowerCase() === me || (contract.createdByEmail ?? '').toLowerCase() === me;
}

export function canCreatePacking(contract: Pick<Contract, 'type' | 'status' | 'ownerEmail'> & { createdByEmail?: string }, viewer: PackingViewer): boolean {
  return contract.type === 'S' && SHIPPING_STATUSES.includes(contract.status) && preparesFor(contract, viewer);
}

/** The steps this person may take on the packing list now. */
export function packingActions(
  list: Pick<PackingList, 'status'>,
  contract: Pick<Contract, 'type' | 'status' | 'ownerEmail'> & { createdByEmail?: string },
  viewer: PackingViewer,
): PackingAction[] {
  if (list.status === 'cancelled') return [];
  const prepares = preparesFor(contract, viewer);
  const open = contract.type === 'S' && SHIPPING_STATUSES.includes(contract.status);
  const can: PackingAction[] = [];
  if (prepares && open) can.push('edit');
  if (list.status === 'draft' && prepares && open) can.push('submit');
  if (list.status === 'signature' && viewer.canSignPacking) can.push('sign', 'return');
  if (prepares || viewer.canSignPacking) can.push('cancel');
  return can;
}

// ---------------------------------------------------------------------------------------------------------------
// Weights and quantities

const round = (n: number, digits = 3) => Math.round(n * 10 ** digits) / 10 ** digits;
const finite = (n: number) => (Number.isFinite(n) ? n : 0);

/** Net weight of the line in kg. */
export const lineNetKg = (line: Pick<PackingLine, 'packages' | 'netPerPackageKg'>) => round(finite(line.packages) * finite(line.netPerPackageKg));

/** The suggested gross weight: net plus the usual tare of the packages. */
export const suggestedGrossKg = (line: Pick<PackingLine, 'packages' | 'netPerPackageKg' | 'packageType'>) =>
  round(lineNetKg(line) + finite(line.packages) * PACKAGE_TARE_KG[line.packageType], 2);

export const suggestedPalletKg = (count: number) => finite(count) * PALLET_TARE_KG;

/** The quantity this line ships, in the unit of the contract line. */
export function shippedQuantity(line: PackingLine, unit: ProductLine['unit']): number {
  if (unit === 'PCS') return round(finite(line.packages) * finite(line.piecesPerPackage));
  const kg = lineNetKg(line);
  return unit === 'MT' ? round(kg / 1000, 6) : kg;
}

export interface Totals {
  packages: number;
  netKg: number;
  /** Goods with their packages, without pallets. */
  goodsGrossKg: number;
  /** With pallets. */
  grossKg: number;
  /** m³ from the pallets, or null without their size. */
  volumeM3: number | null;
}

export function packingTotals(data: Pick<PackingListData, 'lines' | 'pallets'>): Totals {
  const packages = data.lines.reduce((s, l) => s + finite(l.packages), 0);
  const netKg = round(data.lines.reduce((s, l) => s + lineNetKg(l), 0));
  const goodsGrossKg = round(data.lines.reduce((s, l) => s + finite(l.grossKg), 0), 2);
  const { count, lengthCm, widthCm, heightCm, weightKg } = data.pallets;
  const volumeM3 = count > 0 && lengthCm > 0 && widthCm > 0 && heightCm > 0 ? round((count * lengthCm * widthCm * heightCm) / 1_000_000, 2) : null;
  return { packages, netKg, goodsGrossKg, grossKg: round(goodsGrossKg + (count > 0 ? finite(weightKg) : 0), 2), volumeM3 };
}

export interface LineProgress {
  contractLine: number;
  name: string;
  unit: ProductLine['unit'];
  ordered: number;
  /** In packing lists that are not cancelled, without the one being edited. */
  shippedBefore: number;
  /** In the one being edited. */
  shippedNow: number;
}

/** Per contract line: ordered, shipped in the other packing lists and in this one. */
export function shipmentProgress(contract: Pick<Contract, 'data'>, others: Pick<PackingList, 'status' | 'data'>[], current?: Pick<PackingListData, 'lines'>): LineProgress[] {
  return contract.data.products.map((product, index) => {
    const sum = (lines: PackingLine[]) => lines.filter((l) => l.contractLine === index).reduce((s, l) => s + shippedQuantity(l, product.unit), 0);
    return {
      contractLine: index,
      name: product.name,
      unit: product.unit,
      ordered: product.quantity,
      shippedBefore: round(others.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + sum(o.data.lines), 0), 6),
      shippedNow: round(current ? sum(current.lines) : 0, 6),
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The form: empty, prefilled from the contract, cleaned and checked

export const emptyAddress = (): Address => ({ name: '', street: '', postalCode: '', city: '', country: '' });

export function emptyLine(contract: Pick<Contract, 'data'>, index: number, remembered?: ProductShipping | null): PackingLine {
  const product = contract.data.products[index];
  return {
    contractLine: index,
    name: product?.name ?? '',
    cnCode: product?.cnCode ?? '',
    origin: remembered?.origin ?? '',
    batch: '',
    productionDate: '',
    bestBefore: '',
    packageType: remembered?.packageType ?? 'bag',
    packages: NaN,
    netPerPackageKg: remembered?.netPerPackageKg ?? (product?.unit === 'PCS' ? NaN : 25),
    piecesPerPackage: NaN,
    grossKg: NaN,
  };
}

/**
 * A new packing list from the contract: consignee = the buyer's name at the delivery address (the old intranet printed
 * the delivery city instead of the name), one line per contract product with what is left to ship.
 */
export function newPackingList(
  contract: Pick<Contract, 'data' | 'enovaOrder'>,
  defaults: Record<string, ProductShipping>,
  others: Pick<PackingList, 'status' | 'data'>[] = [],
  today = new Date().toISOString().slice(0, 10),
  /** The contract's Shipping details say the customer collects from our warehouse. */
  pickup = false,
): PackingListData {
  const { party, delivery } = contract.data;
  const progress = shipmentProgress(contract, others);
  const lines = contract.data.products
    .map((product, index) => {
      const line = emptyLine(contract, index, product.productId ? defaults[String(product.productId)] : null);
      const left = progress[index].ordered - progress[index].shippedBefore;
      if (left > 0 && product.unit !== 'PCS' && line.netPerPackageKg > 0) {
        const kg = product.unit === 'MT' ? left * 1000 : left;
        line.packages = Math.ceil(round(kg / line.netPerPackageKg, 6));
        line.grossKg = suggestedGrossKg(line);
      }
      return { line, left };
    })
    .filter(({ left }, _, all) => left > 0 || all.every((x) => x.left <= 0))
    .map(({ line }) => line);
  return {
    shipmentDate: delivery.dateFrom && delivery.dateFrom > today ? delivery.dateFrom : today,
    pickup,
    loading: emptyAddress(),
    // With a pickup the delivery address of the contract does not matter: only who collects.
    consignee: pickup
      ? { name: party.companyName, street: '', postalCode: '', city: '', country: '', contact: '' }
      : {
          name: party.companyName,
          street: delivery.street,
          postalCode: delivery.postalCode,
          city: delivery.city,
          country: delivery.country,
          contact: [delivery.contactName, delivery.contactPhone].filter(Boolean).join(', '),
        },
    transport: { mode: 'road', carrier: '', vehiclePlate: '', trailerPlate: '', driver: '', documentNo: '', monitoringNo: '' },
    invoiceNo: '',
    proformaNo: '',
    customerOrderNo: '',
    pallets: { count: NaN, lengthCm: 120, widthCm: 80, heightCm: NaN, weightKg: NaN },
    marks: '',
    notes: '',
    lines,
  };
}

export interface PackingProblem {
  field: string;
  message: string;
  /** Only needed to issue: a draft may be saved without it. */
  toIssue: boolean;
}

const text = (value: unknown, max = 200) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const num = (value: unknown) => (typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.replace(',', '.')) : NaN);
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
const country = (value: unknown) => text(value, 2).toUpperCase();

function address(raw: unknown): Address {
  const a = (raw ?? {}) as Record<string, unknown>;
  return { name: text(a.name), street: text(a.street), postalCode: text(a.postalCode, 20), city: text(a.city, 100), country: country(a.country) };
}

/**
 * The packing list as entered, cleaned, with its problems. `others` are the other packing lists of the contract (the
 * total shipped may not go over the contract by more than OVER_DELIVERY_TOLERANCE).
 */
export function cleanPackingList(
  raw: unknown,
  contract: Pick<Contract, 'data'>,
  others: Pick<PackingList, 'status' | 'data'>[] = [],
): { packingList: PackingListData; problems: PackingProblem[] } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const problems: PackingProblem[] = [];
  const add = (field: string, message: string, toIssue = true) => problems.push({ field, message, toIssue });

  const c = (r.consignee ?? {}) as Record<string, unknown>;
  const t = (r.transport ?? {}) as Record<string, unknown>;
  const p = (r.pallets ?? {}) as Record<string, unknown>;
  const products = contract.data.products;

  const lines: PackingLine[] = (Array.isArray(r.lines) ? r.lines : []).slice(0, 60).map((raw: Record<string, unknown>) => ({
    contractLine: Number.isInteger(raw.contractLine) ? (raw.contractLine as number) : -1,
    name: text(raw.name),
    cnCode: text(raw.cnCode, 20).replace(/[^0-9]/g, ''),
    origin: country(raw.origin),
    batch: text(raw.batch, 60),
    productionDate: text(raw.productionDate, 10),
    bestBefore: text(raw.bestBefore, 10),
    packageType: pick(raw.packageType, PACKAGE_TYPES, 'other'),
    packages: num(raw.packages),
    netPerPackageKg: num(raw.netPerPackageKg),
    piecesPerPackage: num(raw.piecesPerPackage),
    grossKg: num(raw.grossKg),
  }));

  const data: PackingListData = {
    shipmentDate: text(r.shipmentDate, 10),
    pickup: r.pickup === true,
    loading: address(r.loading),
    consignee: { ...address(c), contact: text(c.contact, 200) },
    transport: {
      mode: pick(t.mode, TRANSPORT_MODES, 'road'),
      carrier: text(t.carrier),
      vehiclePlate: text(t.vehiclePlate, 30).toUpperCase(),
      trailerPlate: text(t.trailerPlate, 30).toUpperCase(),
      driver: text(t.driver, 120),
      documentNo: text(t.documentNo, 80),
      monitoringNo: text(t.monitoringNo, 80),
    },
    invoiceNo: text(r.invoiceNo, 60),
    proformaNo: text(r.proformaNo, 60),
    customerOrderNo: text(r.customerOrderNo, 60),
    pallets: { count: num(p.count), lengthCm: num(p.lengthCm), widthCm: num(p.widthCm), heightCm: num(p.heightCm), weightKg: num(p.weightKg) },
    marks: text(r.marks, 500),
    notes: text(r.notes, 1500),
    lines,
  };

  if (!isDate(data.shipmentDate)) add('shipmentDate', 'Choose the shipment date.', false);

  if (!data.loading.city) add('loading.city', 'Enter the place of loading (city).');
  if (!/^[A-Z]{2}$/.test(data.loading.country)) add('loading.country', 'Choose the country of loading.');
  if (!data.consignee.name) add('consignee.name', 'Enter the consignee (company name).');
  // Customer pickup (18.12.2026): no delivery address and the buyer's own transport, so those are optional.
  if (!data.pickup) {
    if (!data.consignee.street) add('consignee.street', 'Enter the consignee street.');
    if (!data.consignee.city) add('consignee.city', 'Enter the consignee city.');
    if (!/^[A-Z]{2}$/.test(data.consignee.country)) add('consignee.country', 'Choose the consignee country.');
    if (!data.transport.carrier) add('transport.carrier', 'Enter the carrier.');
  } else if (data.consignee.country && !/^[A-Z]{2}$/.test(data.consignee.country)) add('consignee.country', 'Choose the consignee country.');
  if (!data.pickup && data.transport.mode === 'road' && !data.transport.vehiclePlate && !data.transport.documentNo) {
    add('transport.vehiclePlate', 'Enter the truck plate or the CMR / transport document number.');
  }

  const pallets = data.pallets;
  if (pallets.count > 0) {
    if (!Number.isInteger(pallets.count)) add('pallets.count', 'The number of pallets is a whole number.', false);
    if (!(pallets.weightKg > 0)) add('pallets.weightKg', 'Enter the weight of the pallets (empty pallets, kg).');
    if (!(pallets.lengthCm > 0 && pallets.widthCm > 0 && pallets.heightCm > 0)) add('pallets.heightCm', 'Enter the size of a loaded pallet (cm).');
  } else if (Number.isFinite(pallets.count) && pallets.count < 0) add('pallets.count', 'The number of pallets cannot be negative.', false);

  if (!lines.length) add('lines', 'Add at least one product.', false);
  lines.forEach((line, i) => {
    const f = (name: string) => `lines.${i}.${name}`;
    const product = products[line.contractLine];
    if (!product) {
      add(f('contractLine'), 'Choose a product of the contract.', false);
      return;
    }
    if (!line.name) add(f('name'), 'The product description is required.', false);
    if (!(line.packages > 0 && Number.isInteger(line.packages))) add(f('packages'), 'Enter the number of packages (a whole number).', false);
    if (product.unit === 'PCS') {
      if (!(line.piecesPerPackage > 0)) add(f('piecesPerPackage'), 'Enter the pieces in one package.', false);
      if (!(line.netPerPackageKg > 0)) add(f('netPerPackageKg'), 'Enter the net weight of one package (kg).');
    } else if (!(line.netPerPackageKg > 0)) add(f('netPerPackageKg'), 'Enter the net weight of one package (kg).', false);
    if (!(line.grossKg > 0)) add(f('grossKg'), 'Enter the gross weight (kg), as on the CMR.');
    else if (line.grossKg < lineNetKg(line)) add(f('grossKg'), 'The gross weight cannot be less than the net weight.', false);
    if (!/^\d{8}$/.test(line.cnCode)) add(f('cnCode'), 'Enter the 8-digit CN code.');
    if (!/^[A-Z]{2}$/.test(line.origin)) add(f('origin'), 'Choose the country of origin.');
    if (!line.batch) add(f('batch'), 'Enter the batch (lot) number.');
    if (line.productionDate && !isDate(line.productionDate)) add(f('productionDate'), 'Enter a valid production date.', false);
    if (line.bestBefore && !isDate(line.bestBefore)) add(f('bestBefore'), 'Enter a valid best-before date.', false);
    if (isDate(line.productionDate) && isDate(line.bestBefore) && line.bestBefore <= line.productionDate) {
      add(f('bestBefore'), 'The best-before date must be after the production date.', false);
    }
  });

  shipmentProgress(contract, others, data).forEach((row) => {
    const total = row.shippedBefore + row.shippedNow;
    if (row.shippedNow > 0 && total > row.ordered * (1 + OVER_DELIVERY_TOLERANCE) + 1e-9) {
      add(
        `lines.product${row.contractLine}`,
        `${row.name}: ${fmt(total)} ${row.unit} in packing lists is more than the contract (${fmt(row.ordered)} ${row.unit}) by over ${OVER_DELIVERY_TOLERANCE * 100}%.`,
        false,
      );
    }
  });

  return { packingList: data, problems };
}

/** A problem that blocks saving (not only issuing). */
export const blocksSaving = (problems: PackingProblem[]) => problems.filter((p) => !p.toIssue);

/** Whether the consignee is in another EU country than Poland (intra-EU supply: the CMR proves the 0% VAT). */
export const intraEu = (data: Pick<PackingListData, 'consignee'>) => data.consignee.country !== 'PL' && isEu(data.consignee.country);

/**
 * Incoterms printed on the packing list: the contract's term at the consignee's city, or with a customer pickup
 * EXW at the place of loading (Paweł 18.12.2026: the buyer collects, our transport is not part of it).
 */
export function packingIncoterms(data: Pick<PackingListData, 'pickup' | 'consignee' | 'loading'>, delivery: { incoterm: string; city: string }): { term: string; place: string } {
  if (data.pickup) return { term: 'EXW', place: data.loading.city };
  return { term: delivery.incoterm, place: data.consignee.city || delivery.city };
}

/** "1 250.5" */
export const fmt = (n: number, max = 3) => n.toLocaleString('en-GB', { maximumFractionDigits: max }).replace(/,/g, ' ');

/** "40 bags" */
export const packagesText = (count: number, type: PackageType) => `${fmt(count, 0)} ${count === 1 ? PACKAGE_NAMES[type].one : PACKAGE_NAMES[type].many}`;
