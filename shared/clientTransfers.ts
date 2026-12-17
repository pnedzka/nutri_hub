// Asking to take over a client from HubSpot owner lookup (Paweł, 7.12.2026: the same flow as in a contract).
// A trader finds a company of another trader (or without an owner) in whoisowner and asks here, on
// /client-transfers?company=<HubSpot company id>, with a reason. Administrators, contract administration and the manager
// of the trader who takes it over decide; n8n then moves the company, its contacts and open tasks in HubSpot
// (db/central/client_transfers_owner_lookup.sql). Requests from contracts are on the same list.
//
//   GET  /api/people?resource=client-transfers                      → ClientTransfersView
//   GET  /api/people?resource=client-transfers&company=<HubSpot id> → { company: TransferCompany | null, canRequest }
//   POST /api/people?resource=client-transfers  body ClientTransferRequest → { transfer: ClientTransfer }
//   GET  /api/people?resource=client-transfers&mine=<search>         → MyCompaniesView
//   POST /api/people?resource=client-transfers  body { action: 'handover', … } → HandoverResult
//
// Handing over one's own clients (Paweł, 17.12.2026: Michał Roman hands over contacts himself): a person with
// "Hand over own clients" (client-handover) picks their own companies and the new owner. No request and no approval:
// the move is approved at once and n8n does it as any other (db/central/client_transfers_handover.sql).

import type { ClientTransfer } from './contractsApi.js';

export const CLIENT_TRANSFERS_API = '/api/people?resource=client-transfers';

/** A company from HubSpot as the central database knows it (copied from HubSpot every morning at 6:00). */
export interface TransferCompany {
  companyId: number;
  hubspotCompanyId: number;
  companyName: string;
  country: string | null;
  ownerEmail: string | null;
  ownerName: string | null;
  /** The request still waiting or approved, if there is one. */
  open: ClientTransfer | null;
}

export interface TransferItem extends ClientTransfer {
  /** This person may approve or reject it. */
  canDecide: boolean;
}

export interface ClientTransfersView {
  transfers: TransferItem[];
  /** Administrators, contract administration or managers: they see every request, the rest only their own. */
  decider: boolean;
  /** May hand over their own clients (client-handover). */
  canHandover: boolean;
}

/** One's own companies in HubSpot (owner = me), for handing them over. */
export interface MyCompaniesView {
  /** How many companies match, all of them; the list shows at most HANDOVER_LIST. */
  total: number;
  companies: TransferCompany[];
  /** Who can be the new owner: active people of the Intranet with an owner account in HubSpot, without me. */
  owners: { email: string; name: string }[];
}

export interface HandoverResult {
  moved: ClientTransfer[];
  /** Companies that were not handed over, with the reason. */
  skipped: { hubspotCompanyId: number; error: string }[];
}

/** At most this many companies in one hand-over, and in the list of one's own companies. */
export const HANDOVER_MAX = 50;
export const HANDOVER_LIST = 50;

/** The companies to hand over: valid HubSpot ids, without duplicates, at most HANDOVER_MAX; or an error message. */
export function cleanHandoverIds(value: unknown): { ids: number[] } | { error: string } {
  if (!Array.isArray(value) || value.length === 0) return { error: 'Choose at least one client.' };
  const ids = [...new Set(value.map(hubspotIdOf))];
  if (ids.some((id) => id === null)) return { error: 'The company link is not valid.' };
  if (ids.length > HANDOVER_MAX) return { error: `Hand over at most ${HANDOVER_MAX} clients at once.` };
  return { ids: ids as number[] };
}

export type ClientTransferRequest =
  | { action: 'request'; hubspotCompanyId: number; reason: string }
  | { action: 'decide'; id: string; approve: boolean; comment?: string }
  | { action: 'handover'; hubspotCompanyIds: number[]; toEmail: string; reason?: string };

export const REASON_MIN = 3;
export const REASON_MAX = 1000;

export interface TransferViewer {
  email: string;
  isAdmin: boolean;
  isContractAdmin: boolean;
  /** Emails of the people whose manager this person is (profiles.manager_id). */
  manages: readonly string[];
}

const lower = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

/** Approves or rejects: administrators, contract administration, the new owner's manager; never the new owner. */
export function canDecideTransfer(t: Pick<ClientTransfer, 'status' | 'toEmail'>, me: TransferViewer): boolean {
  const email = lower(me.email);
  if (!email || lower(t.toEmail) === email) return false;
  if (t.status !== 'pending' && t.status !== 'failed') return false;
  return me.isAdmin || me.isContractAdmin || me.manages.map(lower).includes(lower(t.toEmail));
}

/** Who sees a request: those who may decide on such requests, and the people it is about. */
export function seesTransfer(t: Pick<ClientTransfer, 'toEmail' | 'fromEmail'>, me: TransferViewer, requestedByEmail?: string | null): boolean {
  const email = lower(me.email);
  if (me.isAdmin || me.isContractAdmin || me.manages.map(lower).includes(lower(t.toEmail))) return true;
  return [t.toEmail, t.fromEmail, requestedByEmail].some((e) => lower(e) === email);
}

/** Why this person cannot ask for the company now, or null when they can. The owner who may hand over their clients is
 * sent to "Hand over your clients" below. */
export function requestProblem(company: TransferCompany | null, me: { email: string }, canHandover = false): string | null {
  if (!company) return 'This company is not in the central database yet. It is copied from HubSpot every morning at 6:00; try again tomorrow.';
  if (lower(company.ownerEmail) === lower(me.email)) {
    return canHandover ? 'This is your client. To give it to another trader, use "Hand over your clients" below.' : 'You are already the owner of this client.';
  }
  if (company.open) return `${company.open.toName} already asked to take over this client. Wait for the decision.`;
  return null;
}

/** The reason, trimmed, or an error message. */
export function cleanReason(value: unknown): { reason: string } | { error: string } {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (reason.length < REASON_MIN) return { error: 'Write why you should take over this client.' };
  return { reason: reason.slice(0, REASON_MAX) };
}

/** A HubSpot company id from a link (?company=…). */
export function hubspotIdOf(value: unknown): number | null {
  const s = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^[1-9]\d{0,17}$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}
