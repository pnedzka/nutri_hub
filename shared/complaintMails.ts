// E-mails in the card of a complaint (30.12.2026, Paweł): e-mails with the number of the complaint, or from its client,
// are read by Claude on the server (api/_lib/complaintMails.ts). Empty fields of the card are filled in; a value that
// differs from the card is only shown, with a button; the status is only suggested. Shapes and rules, with tests.

import { CURRENCIES, cleanDetails, money, type Complaint, type ComplaintDetails, type ComplaintStatus, type Currency } from './complaintsApi.js';
import { formatNumber } from './format.js';

export const MAIL_FIELDS = [
  'batchNumber',
  'quantityKg',
  'clientResponseDue',
  'supplierRef',
  'supplierReportedOn',
  'clientClaimed',
  'clientAgreed',
  'supplierClaimed',
  'supplierAccepted',
] as const;
export type MailField = (typeof MAIL_FIELDS)[number];

export const MAIL_FIELD_LABELS: Record<MailField, string> = {
  batchNumber: 'Batch number',
  quantityKg: 'Quantity concerned',
  clientResponseDue: 'Answer the client by',
  supplierRef: "Supplier's complaint no.",
  supplierReportedOn: 'Reported to the supplier',
  clientClaimed: 'Claimed by the client',
  clientAgreed: 'Agreed with the client',
  supplierClaimed: 'Claimed from the supplier',
  supplierAccepted: 'Accepted by the supplier',
};

export type MailParty = 'client' | 'supplier' | 'us' | 'other';
export const PARTY_LABELS: Record<MailParty, string> = { client: 'Client', supplier: 'Supplier', us: 'Nutri Partners', other: 'Someone else' };

/** Values found in one e-mail; a currency only next to an amount of its side. */
export type FoundDetails = Partial<ComplaintDetails>;

export interface ComplaintMail {
  id: number;
  party: MailParty;
  /** number: the e-mail names the complaint; client: written by the client, without the number. */
  matchedBy: 'number' | 'client';
  /** Our own person who wrote it; empty for people from outside (no contact details of customers). */
  fromName: string;
  subject: string;
  sentAt: string;
  /** Names only: the files themselves stay in the mailbox. */
  attachments: string[];
  summary: string;
  found: FoundDetails;
  /** The fields this e-mail filled in. */
  filled: string[];
  suggestedStatus: ComplaintStatus | null;
}

const sideOf = (field: MailField): 'client' | 'supplier' | null =>
  field === 'clientClaimed' || field === 'clientAgreed' ? 'client' : field === 'supplierClaimed' || field === 'supplierAccepted' ? 'supplier' : null;

const asCurrency = (v: unknown): Currency => ((CURRENCIES as readonly string[]).includes(String(v)) ? (v as Currency) : 'EUR');

/** A value of a field as people read it. */
export function mailValue(field: MailField, d: FoundDetails): string {
  const value = d[field];
  if (value === null || value === undefined || value === '') return '';
  const side = sideOf(field);
  if (side) return money(Number(value), asCurrency(d[`${side}Currency`]));
  if (field === 'quantityKg') return `${formatNumber(Number(value))} kg`;
  return field === 'clientResponseDue' || field === 'supplierReportedOn' ? String(value).split('-').reverse().join('.') : String(value);
}

export interface MailSuggestion {
  field: MailField;
  mailId: number;
  /** What the e-mail says and what the card has now ('' = empty). */
  value: string;
  current: string;
  /** All fields of the card with this value in, ready to save; null when a person has to do it (another currency). */
  details: ComplaintDetails | null;
}

/** What the e-mails say otherwise than the card: per field only the newest e-mail that names it. `mails` newest first. */
export function mailSuggestions(c: Complaint, mails: readonly ComplaintMail[]): MailSuggestion[] {
  if (c.status === 'closed' || c.status === 'cancelled') return [];
  const seen = new Set<MailField>();
  const list: MailSuggestion[] = [];
  for (const mail of mails) {
    for (const field of MAIL_FIELDS) {
      const value = mailValue(field, mail.found);
      if (!value || seen.has(field)) continue;
      seen.add(field);
      const current = mailValue(field, c);
      if (value.toLowerCase() === current.toLowerCase()) continue;
      const patch: FoundDetails = { [field]: mail.found[field] };
      const side = sideOf(field);
      let clash = false;
      if (side) {
        const currency = asCurrency(mail.found[`${side}Currency`]);
        const other = side === 'client' ? (field === 'clientClaimed' ? c.clientAgreed : c.clientClaimed) : field === 'supplierClaimed' ? c.supplierAccepted : c.supplierClaimed;
        // One currency per side: taking this amount would change what the other amount means.
        clash = other !== null && currency !== c[`${side}Currency`];
        patch[`${side}Currency`] = currency;
      }
      list.push({ field, mailId: mail.id, value, current, details: clash ? null : cleanDetails({ ...c, ...patch }).details });
    }
  }
  return list;
}

/** The status the newest e-mail suggests, when it can be chosen now and nobody changed the status since that e-mail. */
export function mailStatus(c: Pick<Complaint, 'events' | 'createdAt'>, mails: readonly ComplaintMail[], next: readonly ComplaintStatus[]): { status: ComplaintStatus; mail: ComplaintMail } | null {
  const mail = mails[0];
  if (!mail?.suggestedStatus || !next.includes(mail.suggestedStatus)) return null;
  const changed = c.events.filter((e) => e.toStatus).reduce((last, e) => Math.max(last, Date.parse(e.at)), Date.parse(c.createdAt));
  return Date.parse(mail.sentAt) > changed ? { status: mail.suggestedStatus, mail } : null;
}

/** "Batch number, Quantity concerned": the fields of a history entry or of an e-mail. */
export const fieldNames = (fields: readonly string[]): string =>
  fields.map((f) => MAIL_FIELD_LABELS[f as MailField]).filter(Boolean).join(', ');
