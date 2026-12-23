// Contracts → "Archive (old intranet)": contracts from the old intranet, read only. The data comes from the central database
// (raw.intranet_records, refreshed every hour by n8n) through contracts_api.archive_list / archive_get
// (db/central/contracts_archive.sql). The shapes follow the intranet, so most fields are optional.

export interface ArchiveItem {
  id: string;
  type: string;
  status: string;
  archived: boolean;
  ownerName: string;
  companyName: string;
  submissionDate: string | null;
  currency: string;
  amount: number;
  products: string;
}

export interface ArchiveList {
  total: number;
  items: ArchiveItem[];
  /** Traders and years in the archive the viewer may see, for the filters. */
  owners: string[];
  years: number[];
}

/** A date as the intranet stored it: ISO text or a Firestore timestamp. */
export type ArchiveDate = string | { seconds: number } | null | undefined;

export interface ArchiveParty {
  companyName?: string;
  vatId?: string;
  street?: string;
  postalCode?: string;
  city?: string;
  countryCode?: string;
  email?: string;
  phone?: string;
  contactPersonFirstName?: string;
  contactPersonLastName?: string;
  contactPersonPosition?: string;
}

export interface ArchiveProduct {
  productName?: string;
  productGrade?: string;
  quantity?: string | number;
  unit?: string;
  unitPrice?: string | number;
  priceUnit?: string;
  currency?: string;
}

export interface ArchiveContract extends ArchiveItem {
  buyer: ArchiveParty | null;
  lines: ArchiveProduct[];
  delivery: (ArchiveParty & { deliveryBasis?: string; dateFrom?: ArchiveDate; dateTo?: ArchiveDate; byAir?: boolean; instructions?: string;
    contactPersonEmail?: string; contactPersonPhone?: string }) | null;
  paymentTerms: {
    paymentType?: string;
    usesFactoring?: boolean;
    additionalPaymentNotes?: string;
    prepaymentDetails?: { prepaymentDueDate?: ArchiveDate } | null;
    deferredPaymentDetails?: { paymentDueDate?: ArchiveDate; daysFromInvoiceDate?: number | string } | null;
  } | null;
  requiredDocuments: string[] | null;
  representative: string | null;
  signedByRepresentative: boolean | null;
  linkedContractId: string | null;
  proformaInvoiceNumber: string | null;
  vatInvoiceNumber: string | null;
  shipmentDate: ArchiveDate;
  attachments: { type: string | null; fileName: string | null; url: string; uploadedAt: string | null; uploadedBy: string | null }[];
  /** Packing lists made in the intranet (read only; new ones are made in Contracts → Shipments). */
  packingLists?: ArchivePackingList[];
}

export interface ArchivePackingList {
  number: string | null;
  shipmentDate: ArchiveDate;
  proformaInvoiceNumber: string | null;
  vatInvoiceNumber: string | null;
  notes: string | null;
  products: { productName?: string; quantity?: number | string; unit?: string }[];
  signed: boolean;
  signatory: string | null;
  preparedBy: string | null;
  signedBy: string | null;
}

/** ISO date (YYYY-MM-DD) from an intranet date, or null. */
export function archiveDate(value: ArchiveDate): string | null {
  if (!value) return null;
  if (typeof value === 'object') return Number.isFinite(value.seconds) ? new Date(value.seconds * 1000).toISOString().slice(0, 10) : null;
  return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

/** The intranet writes "-" in fields that were left empty. */
export const filled = (value: unknown): string => {
  const text = value === null || value === undefined ? '' : String(value).trim();
  return text === '-' ? '' : text;
};

/** Value of one line, with the units converted as in the module (quantity in MT, price per KG and back). */
export function archiveLineTotal(line: ArchiveProduct): number | null {
  const quantity = Number(String(line.quantity ?? '').replace(',', '.'));
  const price = Number(String(line.unitPrice ?? '').replace(',', '.'));
  if (!Number.isFinite(quantity) || !Number.isFinite(price) || filled(line.quantity) === '' || filled(line.unitPrice) === '') return null;
  const factor = line.unit === 'MT' && line.priceUnit === 'KG' ? 1000 : line.unit === 'KG' && line.priceUnit === 'MT' ? 0.001 : 1;
  return Math.round(quantity * price * factor * 100) / 100;
}

/**
 * Who sees every old contract: administrators, people with "Intranet contract archive (all contracts)"
 * (contracts-archive, Paweł 11.12.2026) and logistics with "View contracts (read only)" (contracts-view, Paweł
 * 16.12.2026: "dział Logistyczny musi mieć wgląd w całość"), without files as in View contracts. Accepting or signing
 * contracts does not open the whole archive by itself.
 */
export function seesWholeArchive(person: { role: 'admin' | 'user'; apps: readonly string[] }): boolean {
  return person.role === 'admin' || person.apps.includes('contracts-archive') || person.apps.includes('contracts-view');
}

/** An old contract as a person who only looks at contracts sees it: without files (View contracts). */
export function withoutFiles<T extends { attachments: unknown[] }>(contract: T): T {
  return { ...contract, attachments: [] };
}

/** Who sees which old contracts: a trader only their own (by name, the intranet has no e-mails); null = all. */
export function archiveViewerName(person: { name: string; role: 'admin' | 'user'; apps: readonly string[] }): string | null {
  return seesWholeArchive(person) ? null : person.name;
}

/**
 * Who downloads an old contract as a PDF (Paweł 17.12.2026: administration, i.e. Jadwiga Woźny and Klaudia Adamek, and
 * administrators): "Download old contracts as PDF" (contracts-archive-pdf), only for the old contracts they may see.
 */
export function downloadsArchivePdf(person: { role: 'admin' | 'user'; apps: readonly string[] }): boolean {
  return person.role === 'admin' || person.apps.includes('contracts-archive-pdf');
}
