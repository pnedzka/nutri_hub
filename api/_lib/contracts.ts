// Contract generator (/contracts): the trader generates a contract, administration accepts it, Marcin Niećko or a board
// member signs it, the trader sends it with the terms to the client and uploads the scan the client signed. Served by
// api/people.ts with ?resource=contracts (12-function limit). The API is described in shared/contractsApi.ts.
//
// Data and files are in the central database (nutri-central-db, schema contracts_api, private bucket "contracts"), with
// CENTRAL_DB_URL and CENTRAL_DB_SECRET_KEY. Who may take a step is decided here, from profiles.apps of the hub:
//   contracts        traders: create contracts, see their own;
//   contracts-admin  administration (Jadwiga) and the hub's administrators: accept, see all, upload terms and signatures;
//   contracts-sign   Marcin Niećko and the board: sign; above 100 000 EUR net only the board: administrators of the
//                    Board department (decision of 24.11.2026; Marcin is in Board but is not an administrator).
//   contracts-for-others  chosen people of administration (Klaudia Adamek): create contracts for any trader and handle
//                    them like the trader (edit when returned, cancel, client scan); the approval flow stays the same.
//   contracts-packing  Prepare packing lists (Paweł, 1.12.2026): sees accepted sales contracts (tab "To ship") and
//                    prepares and corrects their packing lists; signing stays with contracts-sign and the board.
//   contracts-view   View contracts (read only, Paweł 9.12.2026: logistics, Marek Wilk): sees every contract, its stage
//                    and shipments; no files (contract PDFs, terms, the client's scan, packing list signatures) and no
//                    steps on contracts it sees only through this permission.
// A sales contract for a client of another trader (the company's owner in HubSpot, decision of 1.12.2026): a warning
// in the form, a required reason kept in data.clientOwner, and a notice to that trader and the administrators. No block.
// The author may then ask to take the client over (3.12.2026): an administrator approves, and n8n moves the client in
// HubSpot (db/central/contracts_client_transfers.sql).
// Packing lists of sales contracts (shared/packingList.ts): prepared by whoever handles the contract, signed and issued
// by a person with contracts-sign or a board administrator (decision of 30.11.2026).

import { randomUUID } from 'node:crypto';
import { canUse, isAvailable, toApps, type AppId } from '../../shared/access.js';
import {
  LIST_SCOPES,
  TERMS_FILE,
  TERMS_TITLE,
  allowedActions,
  contractFilesHidden,
  contractsReadOnly,
  cleanContract,
  otherTradersClient,
  contractTotal,
  viewsAllContracts,
  cleanShipping,
  editsShipping,
  trackingChanged,
  type ShippingInfo,
  editStarts,
  initialsOf,
  signatureFile,
  todoStatuses,
  type ApprovalPeople,
  type Contract,
  type ContractSummary,
  type ContractAction,
  type ContractInput,
  type ContractList,
  type ContractRequest,
  type ContractSetup,
  type ClientOwner,
  type ClientOwnerNote,
  type ClientTransfer,
  transferActions,
  type Draft,
  type ListScope,
  type OwnerOption,
  type SettingsFile,
  type Viewer,
} from '../../shared/contractsApi.js';
import { requireUser } from './auth.js';
import { centralDb } from './central.js';
import { appUrl, handle, HttpError, json, readJson } from './http.js';
import { logError } from './monitoring.js';
import { contractMails, planContractMails, type ContractStep, type FlowPeople } from './contractMails.js';
import { archiveViewerName, downloadsArchivePdf, withoutFiles, type ArchiveContract } from '../../shared/contractsArchive.js';
import { notify as notifyBell, resolveTodos } from './notifications.js';
import { logisticsNotice } from './logisticsNotices.js';
import { LOGISTICS_PLAN_SUBJECT, logisticsPlan, logisticsPlanNotice } from './logisticsPlan.js';
import { contractReminder, FIRST_AFTER, workingDaysSince } from './contractReminders.js';
import {
  blocksSaving,
  SHIPPING_STATUSES,
  canCreatePacking,
  cleanPackingList,
  packingActions,
  type PackingAction,
  type PackingList,
  type PackingListRequest,
  type PackingListsView,
  type PackingViewer,
} from '../../shared/packingList.js';
import { sendPrepared } from './notify.js';
import { contractsBetween } from './intranetContracts.js';
import { isMonth, monthStart, shiftMonth } from '../../shared/dashboard.js';
import { db } from './supabase.js';
import type { DeliveryItem } from '../../shared/deliveries.js';
import { needingReason, productIds, regulatoryNote, type RegulatoryNote } from '../../shared/regulatory.js';
import { productStatuses } from './regulatory.js';

export const isContractsRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'contracts';

const BUCKET = 'contracts';

export interface Member {
  id: string;
  email: string;
  name: string;
  title: string;
  department: string;
  isAdmin: boolean;
  apps: AppId[];
  /** The person's manager (profiles.manager_id): approves moving a client to this trader (3.12.2026). */
  managerId: string | null;
}

/** Everyone with an active account, with what the Contract generator needs to know about them. */
export async function members(): Promise<Member[]> {
  const { data, error } = await db().from('profiles').select('id, email, full_name, role, apps, job_title, department, manager_id').is('deactivated_at', null);
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: String(row.id),
    email: String(row.email ?? '').toLowerCase(),
    name: (row.full_name as string | null)?.trim() || String(row.email ?? ''),
    title: (row.job_title as string | null)?.trim() || '',
    department: (row.department as string | null)?.trim() || '',
    isAdmin: row.role === 'admin',
    apps: toApps(row.apps),
    managerId: row.manager_id ? String(row.manager_id) : null,
  }));
}

export const uses = (m: Member, app: AppId) => canUse({ role: m.isAdmin ? 'admin' : 'user', apps: m.apps }, app);
/** People who hold the permission themselves (not only as administrators): they get the e-mails. */
const holds = (m: Member, app: AppId) => m.apps.includes(app);
/** The board signs above the threshold: administrators of the Board department (Paweł, Kacper), not Marcin. */
const isBoard = (m: Member) => m.isAdmin && m.department.toLowerCase() === 'board';

function viewerOf(m: Member): Viewer {
  return { email: m.email, isContractAdmin: uses(m, 'contracts-admin'), canSign: uses(m, 'contracts-sign'), isBoard: isBoard(m) };
}

/** The signed-in person, if they may use the Contract generator at all. */
async function requireContracts(request: Request): Promise<{ me: Member; people: Member[] }> {
  if (!isAvailable('contracts', process.env.VITE_HUB_MODULES)) throw new HttpError(404, 'Contracts are not available yet.');
  const profile = await requireUser(request);
  const people = await members();
  const me = people.find((p) => p.id === profile.id);
  if (!me || !(uses(me, 'contracts') || uses(me, 'contracts-admin') || uses(me, 'contracts-sign') || uses(me, 'contracts-view'))) {
    throw new HttpError(403, "You don't have access to Contracts. Ask your administrator.");
  }
  return { me, people };
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await centralDb().schema('contracts_api').rpc(fn, args);
  if (!error) return data as T;
  if (error.code === 'P0001') throw new HttpError(409, error.message);
  logError(`contracts.${fn}`, new Error(`contracts_api.${fn} failed (${error.code ?? 'unknown'})`), { code: error.code });
  throw new HttpError(
    error.code?.startsWith('PGRST') ? 503 : 500,
    error.code?.startsWith('PGRST')
      ? 'The central database is not ready for Contracts yet (contracts_api). Tell your administrator.'
      : 'The central database did not answer. Try again in a moment.',
  );
}

/** Prepare packing lists (contracts-packing, 1.12.2026): packing lists of every accepted sales contract. */
const preparesPacking = (m: Member) => uses(m, 'contracts-packing');

/**
 * Sign and issue packing lists: people who hold contracts-sign, Sign packing lists (contracts-packing-sign, Paweł
 * 14.12.2026: Jadwiga Woźny) and the board (not every administrator).
 */
const signsPacking = (m: Member) => holds(m, 'contracts-sign') || holds(m, 'contracts-packing-sign') || isBoard(m);

/** Prepares or signs packing lists: sees accepted sales contracts (tab "To ship"). */
const shipsPacking = (m: Member) => preparesPacking(m) || signsPacking(m);

/**
 * Whether this person may see the contract: its owner, administration, the people who sign and, for accepted sales
 * contracts, the people who prepare or sign packing lists (contracts-packing, contracts-packing-sign).
 */
function maySee(contract: Pick<Contract, 'ownerEmail' | 'type' | 'status'> & { createdByEmail?: string; data?: Contract['data'] }, me: Member): boolean {
  const v = viewerOf(me);
  return contract.ownerEmail === me.email || (contract.createdByEmail ?? '').toLowerCase() === me.email || v.isContractAdmin || v.canSign
    // The trader whose client it is (data.clientOwner) sees the contract they were told about.
    || contract.data?.clientOwner?.email === me.email
    || (shipsPacking(me) && contract.type === 'S' && SHIPPING_STATUSES.includes(contract.status));
}

/** View contracts (read only, 9.12.2026). */
const viewsAll = (m: Member) => viewsAllContracts({ role: m.isAdmin ? 'admin' : 'user', apps: m.apps });
const readOnly = (m: Member) => contractsReadOnly({ role: m.isAdmin ? 'admin' : 'user', apps: m.apps });
const filesHidden = (m: Member) => contractFilesHidden({ role: m.isAdmin ? 'admin' : 'user', apps: m.apps });

/** Sees the contract only to look at it: no files and no steps (View contracts). */
const accessOf = (m: Member) => ({ role: m.isAdmin ? ('admin' as const) : ('user' as const), apps: m.apps, email: m.email });
const onlyViews = (contract: Parameters<typeof maySee>[0], me: Member) => !maySee(contract, me) && viewsAll(me);

async function getContract(id: string): Promise<Contract> {
  const contract = await call<Contract | null>('get', { p_id: id });
  if (!contract) throw new HttpError(404, `Contract ${id} does not exist.`);
  return contract;
}

/** How long the file links of a contract work (Paweł, 30.11.2026: 2 hours; the page also asks for new ones). */
const SIGNED_LINK_SECONDS = 2 * 60 * 60;
/**
 * Signature images of the signers: 5 minutes (security audit 12.12.2026, N4). The page asks for a fresh link right
 * before it builds a PDF, so a short link is enough and a leaked one soon stops working.
 */
const SIGNATURE_LINK_SECONDS = 5 * 60;

async function signedUrl(path: string): Promise<string | null> {
  const seconds = path.startsWith('signatures/') ? SIGNATURE_LINK_SECONDS : SIGNED_LINK_SECONDS;
  const { data, error } = await centralDb().storage.from(BUCKET).createSignedUrl(path, seconds);
  if (error) return null;
  return data.signedUrl;
}

const safeName = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '_')
    .replace(/_+/g, '_')
    .slice(-80) || 'scan.pdf';

/** Contract administrators and people with contracts-for-others create contracts for other traders. */
const forOthers = (m: Member) => viewerOf(m).isContractAdmin || uses(m, 'contracts-for-others');

/**
 * The owners a contract may get: the person themselves, or (forOthers) anyone with the app. Nobody for people who do
 * not create contracts (View contracts, also with Prepare packing lists: logistics, 18.12.2026).
 */
function owners(me: Member, people: Member[]): OwnerOption[] {
  if (readOnly(me) || !(uses(me, 'contracts') || forOthers(me))) return [];
  const list = forOthers(me) ? people.filter((p) => uses(p, 'contracts')) : [me];
  return list
    .map((p) => ({ email: p.email, name: p.name, initials: initialsOf(p.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pl'));
}

// ---------------------------------------------------------------------------------------------------------------
// E-mails

/** E-mails and bell notifications (K1–K7, README "Powiadomienia") after a step to everyone involved
 * (contractMails.ts plans who gets what). */
function flowOf(people: Member[]): FlowPeople {
  const admins = people.filter((p) => holds(p, 'contracts-admin'));
  const signers = people.filter((p) => uses(p, 'contracts-sign'));
  const firstSigners = signers.filter((p) => holds(p, 'contracts-sign') && !isBoard(p));
  return {
    administration: (admins.length ? admins : people.filter((p) => p.isAdmin)).map((p) => p.email),
    firstSigners: (firstSigners.length ? firstSigners : signers.filter((p) => !isBoard(p))).map((p) => p.email),
    board: signers.filter(isBoard).map((p) => p.email),
    names: Object.fromEntries(people.map((p) => [p.email, p.name])),
  };
}

/** The same people as the e-mails of each step, by name: the approval path in the contract's detail. */
function approvalPeople(people: Member[]): ApprovalPeople {
  const flow = flowOf(people);
  const names = (emails: string[]) => emails.map((e) => flow.names[e] ?? e);
  return { administration: names(flow.administration), signers: names(flow.firstSigners), board: names(flow.board) };
}

/** The subject of a contract's notifications: groups its updates and closes its to-dos (9.12.2026). */
const contractSubject = (id: string) => `contract:${id}`;
const packingSubject = (id: string) => `packing:${id}`;

/** Logistics: View contracts (all contracts) and Prepare packing lists (sales contracts), explicitly given. */
/** The trader of a contract first, then whoever created it for them (contracts-for-others), as members. */
const tradersOf = (contract: Pick<Contract, 'ownerEmail' | 'createdByEmail'>, people: Member[]) =>
  [contract.ownerEmail, contract.createdByEmail ?? '']
    .map((e) => people.find((p) => p.email.toLowerCase() === e.toLowerCase()))
    .filter((p, i, all): p is Member => Boolean(p) && all.findIndex((q) => q?.id === p!.id) === i);

const logisticsPeople = (contract: Pick<Contract, 'type'>, people: Member[]) =>
  people.filter((p) => holds(p, 'contracts-view') || (contract.type === 'S' && holds(p, 'contracts-packing')));

/**
 * After a step: the earlier to-dos of the contract are done ("Done by …"), then everyone in the plan gets the bell
 * (and the e-mails of contractMails.ts); logistics hears about new, changed and cancelled signed contracts.
 * `before` = the status before the step (null for a new contract).
 */
async function notify(request: Request, contract: Contract, step: ContractStep, actor: Member, people: Member[], comment?: string | null, before: Contract['status'] | null = null) {
  const flow = flowOf(people);
  const url = `${appUrl(request)}/contracts/${encodeURIComponent(contract.id)}`;
  const byEmail = new Map(people.map((p) => [p.email.toLowerCase(), p]));
  const link = `/contracts/${encodeURIComponent(contract.id)}`;
  const subject = contractSubject(contract.id);
  await resolveTodos(subject, { name: actor.name });
  const plan = planContractMails(contract, step, { email: actor.email, name: actor.name }, flow);
  for (const [email, m] of plan) {
    const person = byEmail.get(email);
    if (!person) continue;
    await notifyBell(appUrl(request), {
      module: 'contracts',
      kind: `contracts.${step}${m.turn ? '.turn' : ''}`,
      to: [{ id: person.id, email: person.email, name: person.name }],
      actorId: actor.id,
      title: m.title,
      body: m.todo ?? m.lead,
      link,
      subject,
    });
  }
  const forLogistics = logisticsNotice(contract, step, before);
  if (forLogistics) {
    await notifyBell(appUrl(request), {
      module: 'contracts',
      ...forLogistics,
      to: logisticsPeople(contract, people).filter((p) => !plan.has(p.email.toLowerCase())).map((p) => ({ id: p.id, email: p.email, name: p.name })),
      actorId: actor.id,
      link,
      subject,
    });
  }
  return sendPrepared(contractMails(contract, step, { email: actor.email, name: actor.name }, flow, url, comment), 'contracts');
}

// ---------------------------------------------------------------------------------------------------------------
// Clients of other traders (decision of 1.12.2026: warning + notice)

/** The company of the contract in the central database and its HubSpot owner; a failure never blocks a contract. */
async function findClientOwner(input: Pick<ContractInput, 'companyId' | 'party'>): Promise<ClientOwner | null> {
  try {
    return await call<ClientOwner | null>('client_owner', { p_company_id: input.companyId, p_name: input.party.companyName || null, p_vat: input.party.vatId || null });
  } catch {
    return null; // logged by call()
  }
}

/** Whether a sales contract of this owner is for another trader's client, and the company it was matched to. */
async function clientCheck(input: ContractInput, ownerEmail: string, people: Member[]) {
  const found = await findClientOwner(input);
  return { found, other: otherTradersClient(input.type, found, ownerEmail, people) };
}

/** The reason is required for another trader's client; the note goes into the contract's data. */
function clientNote(other: ReturnType<typeof otherTradersClient>, input: ContractInput): ClientOwnerNote | null {
  if (!other) return null;
  const reason = (input.clientOwnerReason ?? '').trim();
  if (!reason) throw new HttpError(409, `${other.companyName} is a client of ${other.name} in HubSpot. Write why you are making this contract.`);
  return { ...other, reason };
}

/** The bell for that trader and the administrators, and an e-mail to that trader (they may not use Contracts). */
async function notifyClientOwner(request: Request, contract: Contract, note: ClientOwnerNote, actor: Member, people: Member[]) {
  const owner = people.find((p) => p.email === note.email);
  const to = [...(owner ? [owner] : []), ...people.filter((p) => p.isAdmin)].map((p) => ({ id: p.id, email: p.email, name: p.name }));
  const byAdmin = actor.email !== contract.ownerEmail ? ` (created by ${actor.name})` : '';
  await notifyBell(appUrl(request), {
    module: 'contracts',
    kind: 'contracts.client_of_other',
    to,
    actorId: actor.id,
    title: `${contract.ownerName} made contract ${contract.id} for ${note.name}'s client`,
    body: `${note.companyName}${byAdmin}. Reason: ${note.reason}`,
    link: `/contracts/${encodeURIComponent(contract.id)}`,
    emailTo: owner ? [owner.id] : [],
    email: {
      module: 'Kontrakty',
      title: `Kontrakt dla Twojego klienta: ${note.companyName}`,
      lead: `W Intranecie powstał kontrakt ${contract.id} dla firmy ${note.companyName}, której jesteś opiekunem w HubSpot. Kontrakt prowadzi ${contract.ownerName}.`,
      comment: `Powód podany przez tradera: ${note.reason}`,
      details: [
        ['Kontrakt', contract.id],
        ['Firma', note.companyName],
        ['Trader', contract.ownerName],
        ...(byAdmin ? ([['Utworzone przez', actor.name]] as [string, string][]) : []),
        ['Wartość netto', `${contract.amountNet.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${contract.currency}`],
      ],
      button: 'Otwórz kontrakt',
      footer: 'Dostajesz tę wiadomość, bo jesteś opiekunem tej firmy w HubSpot. Jeśli to pomyłka, porozmawiaj z traderem albo z administratorem.',
    },
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Moving the client in HubSpot (decision of 3.12.2026: the author asks, an administrator decides, n8n moves it)

/** The new owner's manager approves too (Paweł, 3.12.2026). */
// (also opens the contract for it, when the manager would not see it otherwise)
const decidesTransferOf = (contract: Contract, me: Member, people: Member[]) =>
  Boolean(contract.data?.clientOwner) && managesNewOwner(me, people, contract.ownerEmail);
const managesNewOwner = (me: Member, people: Member[], newOwnerEmail: string) =>
  people.some((p) => p.email === newOwnerEmail.toLowerCase() && p.managerId === me.id);

const transferViewer = (me: Member, people: Member[], newOwnerEmail: string) => ({
  email: me.email, isAdmin: me.isAdmin, isContractAdmin: viewerOf(me).isContractAdmin, managesNewOwner: managesNewOwner(me, people, newOwnerEmail),
});

async function findTransfer(contractId: string): Promise<ClientTransfer | null> {
  try {
    return await call<ClientTransfer | null>('transfer_for_contract', { p_contract_id: contractId });
  } catch {
    return null; // logged by call(); the contract opens without it (e.g. before the SQL was run)
  }
}

const recipient = (p: Member) => ({ id: p.id, email: p.email, name: p.name });

async function transferPost(
  request: Request,
  body: Extract<ContractRequest, { action: 'transfer_request' | 'transfer_decide' }>,
  contract: Contract,
  me: Member,
  people: Member[],
): Promise<ClientTransfer> {
  const current = await findTransfer(contract.id);
  const can = transferActions(contract, current, transferViewer(me, people, current?.toEmail ?? contract.ownerEmail));
  const actor = { email: me.email, name: me.name };
  const link = `/contracts/${encodeURIComponent(contract.id)}`;
  const byEmail = (email: string) => people.find((p) => p.email === email.toLowerCase());
  // Who decides: administrators, contract administration and the new owner's manager (3.12.2026).
  const deciders = (newOwnerEmail: string) => people.filter((p) => p.email !== newOwnerEmail.toLowerCase()
    && (p.isAdmin || viewerOf(p).isContractAdmin || managesNewOwner(p, people, newOwnerEmail)));

  if (body.action === 'transfer_request') {
    if (!can.request) throw new HttpError(403, 'You cannot ask to move this client now.');
    const env = process.env.VERCEL_ENV === 'production' ? 'production' : 'preview';
    const t = await call<ClientTransfer>('transfer_request', { p_contract_id: contract.id, p_actor: actor, p_env: env });
    const from = byEmail(t.fromEmail);
    const details: [string, string][] = [['Firma', t.companyName], ['Obecny opiekun', t.fromName], ['Nowy opiekun', t.toName], ['Kontrakt', contract.id]];
    // Administrators decide (bell + e-mail); the current owner is told (bell + e-mail).
    await notifyBell(appUrl(request), {
      module: 'contracts', kind: 'contracts.transfer_requested', to: deciders(t.toEmail).map(recipient), actorId: me.id, subject: `transfer:${t.id}`, link,
      title: `${t.toName} asks to take over ${t.companyName} from ${t.fromName}`,
      body: t.reason ? `Reason: ${t.reason}` : `Contract ${contract.id}`,
      email: {
        module: 'Kontrakty', title: `Wniosek o przepisanie klienta: ${t.companyName}`,
        lead: `${me.name} prosi o przepisanie klienta ${t.companyName} z ${t.fromName} na ${t.toName}. Zatwierdź albo odrzuć wniosek w kontrakcie. Po zatwierdzeniu klient zmieni opiekuna w HubSpot w ciągu 15 minut w dni robocze 7–19.`,
        comment: t.reason ? `Powód podany przez tradera: ${t.reason}` : undefined,
        details, button: 'Otwórz kontrakt',
        footer: 'Dostajesz tę wiadomość, bo zatwierdzasz przepisania klientów (administrator, administracja kontraktów albo przełożony tradera).',
      },
    });
    if (from) {
      await notifyBell(appUrl(request), {
        module: 'contracts', kind: 'contracts.transfer_requested_owner', to: [recipient(from)], actorId: me.id, subject: `transfer:${t.id}`, link,
        title: `${t.toName} asks to take over your client ${t.companyName}`,
        body: 'Administration or the trader\'s manager decides.',
        email: {
          module: 'Kontrakty', title: `Wniosek o przejęcie Twojego klienta: ${t.companyName}`,
          lead: `${t.toName} prosi o przepisanie na siebie klienta ${t.companyName}, którego jesteś opiekunem w HubSpot. Decyzję podejmie administrator, administracja kontraktów albo przełożony tradera.`,
          comment: t.reason ? `Powód podany przez tradera: ${t.reason}` : undefined,
          details, button: 'Otwórz kontrakt',
          footer: 'Jeśli się z tym nie zgadzasz, porozmawiaj z administratorem, zanim zatwierdzi wniosek.',
        },
      });
    }
    return t;
  }

  if (!can.decide || !current || current.id !== body.transferId) throw new HttpError(403, 'Only administration or the trader\'s manager can decide on this request.');
  const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, 1000) : '';
  const t = await call<ClientTransfer>('transfer_decide', { p_id: current.id, p_approve: Boolean(body.approve), p_actor: actor, p_comment: comment || null });
  // The other deciders' to-do is done: "Done by …" (9.12.2026).
  await resolveTodos(`transfer:${t.id}`, { name: me.name });
  const approved = t.status === 'approved';
  const to = [byEmail(t.toEmail), ...(approved ? [byEmail(t.fromEmail)] : [])].filter((p): p is Member => Boolean(p) && p!.id !== me.id);
  if (to.length) {
    await notifyBell(appUrl(request), {
      module: 'contracts', kind: approved ? 'contracts.transfer_approved' : 'contracts.transfer_rejected', to: to.map(recipient), actorId: me.id, subject: `transfer:${t.id}`, link,
      title: approved ? `${t.companyName} moves from ${t.fromName} to ${t.toName}` : `The request to take over ${t.companyName} was rejected`,
      body: `${me.name}${comment ? `: ${comment}` : ''}`,
      email: {
        module: 'Kontrakty',
        title: approved ? `Klient przepisany: ${t.companyName}` : `Wniosek odrzucony: ${t.companyName}`,
        lead: approved
          ? `${me.name} zatwierdził(a) przepisanie klienta ${t.companyName} z ${t.fromName} na ${t.toName}. W HubSpot zmieni się opiekun firmy, jej kontaktów i otwartych zadań (w ciągu 15 minut w dni robocze 7–19).`
          : `${me.name} odrzucił(a) wniosek o przepisanie klienta ${t.companyName} na ${t.toName}. Opiekunem zostaje ${t.fromName}.`,
        comment: comment ? `Komentarz: ${comment}` : undefined,
        details: [['Firma', t.companyName], ['Kontrakt', contract.id]],
        button: 'Otwórz kontrakt',
        footer: 'Dostajesz tę wiadomość, bo dotyczy Twojego klienta albo Twojego wniosku.',
      },
    });
  }
  return t;
}

// ---------------------------------------------------------------------------------------------------------------
// Handlers

export function contractsGet(request: Request): Promise<Response> {
  return handle(async () => {
    const { me, people } = await requireContracts(request);
    const params = new URL(request.url).searchParams;
    const viewer = viewerOf(me);
    switch (params.get('view')) {
      case 'list': {
        const scope = (LIST_SCOPES as readonly string[]).includes(params.get('scope') ?? '') ? (params.get('scope') as ListScope) : 'mine';
        const all = viewer.isContractAdmin || viewer.canSign || viewsAll(me);
        if (scope === 'shipping') {
          if (!shipsPacking(me)) return json({ total: 0, items: [] });
          const found = await call<{ total: number; items: { type: string }[] }>('list', {
            p_owner: null, p_statuses: [...SHIPPING_STATUSES], p_q: params.get('q') || null, p_limit: 200, p_offset: 0,
          });
          const items = found.items.filter((c) => c.type === 'S');
          return json({ total: items.length, items });
        }
        const statuses = scope === 'todo' ? todoStatuses(viewer) : null;
        if (scope === 'todo' && !statuses?.length) return json({ total: 0, items: [] });
        const month = params.get('month');
        const filtered = isMonth(month);
        const found = await call<ContractList>('list', {
          p_owner: scope === 'mine' || !all ? me.email : null,
          // Also the contracts this person created for other traders (db/central/contracts_for_others.sql).
          ...(!all && uses(me, 'contracts-for-others') ? { p_created_by: me.email } : {}),
          p_statuses: statuses,
          p_q: params.get('q') || null,
          p_limit: filtered ? 200 : 100,
          p_offset: 0,
        });
        if (!filtered) return json(found);
        // One month from the home page's Contracts widget: the same contracts it counts (dashboard_api.contracts).
        const type = params.get('type') === 'S' || params.get('type') === 'P' ? params.get('type') : null;
        const rows = (await contractsBetween(monthStart(month), monthStart(shiftMonth(month, 1)))).filter((r) => !type || r.contract_type === type);
        const ids = new Set(rows.filter((r) => r.source === 'hub').map((r) => r.contract_id));
        const items = found.items.filter((c) => ids.has(c.id));
        return json({ total: items.length, items, intranet: rows.filter((r) => r.source !== 'hub').length });
      }
      case 'one': {
        const contract = await getContract(params.get('id') ?? '');
        // Tracking and notes about the shipment (9.12.2026): everyone who sees the contract sees them.
        const shipping = { shipping: await shippingOf(contract.id), canEditShipping: editsShipping(accessOf(me), contract) };
        if (onlyViews(contract, me)) {
          // View contracts: the contract and its history, without files or steps (9.12.2026).
          return json({
            contract: { ...contract, clientScan: contract.clientScan ? { ...contract.clientScan, path: '' } : null },
            can: [], files: { terms: null, signature: null, scan: null }, path: approvalPeople(people),
            transfer: null, transferCan: { request: false, decide: false }, viewOnly: true, ...shipping,
          });
        }
        if (!maySee(contract, me) && !decidesTransferOf(contract, me, people)) throw new HttpError(403, 'This contract belongs to another trader.');
        const can = allowedActions(contract, viewer);
        // Logistics preparing packing lists (18.12.2026): the contract without its files, as in View contracts.
        if (filesHidden(me)) {
          return json({
            contract: { ...contract, clientScan: contract.clientScan ? { ...contract.clientScan, path: '' } : null },
            can, files: { terms: null, signature: null, scan: null }, path: approvalPeople(people),
            transfer: null, transferCan: { request: false, decide: false }, filesHidden: true, ...shipping,
          });
        }
        const signedPerson = contract.signedBy ? contract.signedBy.email : null;
        const [terms, signature, scan] = await Promise.all([
          signedUrl(TERMS_FILE[contract.type]),
          signedPerson ? signedUrl(signatureFile(signedPerson)) : Promise.resolve(null),
          contract.clientScan ? signedUrl(contract.clientScan.path) : Promise.resolve(null),
        ]);
        const transfer = contract.data.clientOwner ? await findTransfer(contract.id) : null;
        return json({
          contract, can, files: { terms, signature, scan }, path: approvalPeople(people),
          transfer, transferCan: transferActions(contract, transfer, transferViewer(me, people, transfer?.toEmail ?? contract.ownerEmail)),
          ...shipping,
        });
      }
      case 'packingLists':
        return json(await packingListsView(params.get('id') ?? '', me, people));
      case 'deliveries': {
        // The logistics plan (9.12.2026): people who see every contract get every delivery
        // (db/central/contracts_deliveries.sql); traders (Paweł 10.12.2026) only those of their own contracts, the same
        // contracts as My contracts (owner, or created for others with contracts-for-others).
        const items = await call<DeliveryItem[]>('deliveries', {});
        if (viewer.isContractAdmin || viewer.canSign || viewsAll(me)) return json({ items, scope: 'all' });
        // contracts_api.list gives at most 200 per page, newest first.
        const ids = new Set<string>();
        for (let offset = 0; offset < 2000; offset += 200) {
          const page = await call<ContractList>('list', {
            p_owner: me.email,
            ...(uses(me, 'contracts-for-others') ? { p_created_by: me.email } : {}),
            p_statuses: null, p_q: null, p_limit: 200, p_offset: offset,
          });
          page.items.forEach((c) => ids.add(c.id));
          if (page.items.length < 200) break;
        }
        return json({ items: items.filter((i) => ids.has(i.id)), scope: 'mine' });
      }
      case 'archive': {
        // Old contracts from the intranet, read only (db/central/contracts_archive.sql).
        const year = Number(params.get('year'));
        const type = params.get('type');
        return json(
          await call('archive_list', {
            p_viewer_name: archiveViewerName({ name: me.name, ...accessOf(me) }),
            p_q: params.get('q') || null,
            p_type: type === 'S' || type === 'P' ? type : null,
            p_owner: params.get('owner') || null,
            p_year: Number.isInteger(year) && year > 2000 ? year : null,
            p_limit: 100,
            p_offset: Math.max(0, Number(params.get('offset')) || 0),
          }),
        );
      }
      case 'archiveOne': {
        const contract = await call<ArchiveContract | null>('archive_get', {
          p_id: params.get('id') ?? '',
          p_viewer_name: archiveViewerName({ name: me.name, ...accessOf(me) }),
        });
        if (!contract) throw new HttpError(404, 'There is no such contract in the intranet archive, or it belongs to another trader.');
        // View contracts: every old contract too (16.12.2026), but without files, as in the Contract generator.
        return json({ contract: filesHidden(me) ? withoutFiles(contract) : contract });
      }
      case 'companies':
        return json({ companies: await call('company_search', { p_q: params.get('q') ?? '', p_limit: 10 }) });
      case 'clientOwner': {
        // The warning in the form: is this company a client of another trader (sales contracts only)?
        const companyId = Number(params.get('companyId'));
        const ownerEmail = (params.get('owner') || me.email).toLowerCase();
        const found = await findClientOwner({
          companyId: Number.isInteger(companyId) && companyId > 0 ? companyId : null,
          party: { companyName: params.get('name') ?? '', vatId: params.get('vat') ?? '' } as ContractInput['party'],
        });
        const other = otherTradersClient(params.get('type') === 'P' ? 'P' : 'S', found, ownerEmail, people);
        return json({ clientOwner: other ? { name: other.name, companyName: other.companyName } : null });
      }
      case 'regulatory':
        // The status of the form's products (novel food): badges and the warning (shared/regulatory.ts).
        return json({ products: await productStatuses((params.get('ids') ?? '').split(',').map(Number)) });
      case 'products':
        return json({ products: await call('product_search', { p_q: params.get('q') ?? '', p_limit: 15 }) });
      case 'cn':
        return json({ codes: await call('cn_search', { p_q: params.get('q') ?? '', p_limit: 20 }) });
      case 'drafts':
        return json({ drafts: await call('draft_list', { p_owner: me.email }) });
      case 'draft': {
        const draft = await getDraft(params.get('id') ?? '', me);
        return json({ draft });
      }
      case 'setup': {
        const list = owners(me, people);
        const type = params.get('type') === 'P' ? 'P' : 'S';
        const owner = list.find((o) => o.email === (params.get('owner') ?? me.email)) ?? list[0];
        const year = Number(params.get('year')) || new Date().getFullYear();
        const numberPreview = owner ? await call<string>('preview_number', { p_type: type, p_initials: owner.initials, p_year: year }) : '';
        const setup: ContractSetup = {
          numberPreview, owners: list,
          me: { email: me.email, isContractAdmin: viewer.isContractAdmin, canSign: viewer.canSign, preparesPacking: preparesPacking(me), signsPacking: signsPacking(me), viewsAll: viewsAll(me), readOnly: readOnly(me), filesHidden: filesHidden(me), archivePdf: downloadsArchivePdf(accessOf(me)) },
        };
        return json(setup);
      }
      case 'files': {
        const signers = people.filter((p) => (uses(p, 'contracts-sign') || holds(p, 'contracts-packing-sign')) && (viewer.isContractAdmin || p.id === me.id));
        const items: { key: string; label: string }[] = [
          ...(viewer.isContractAdmin
            ? [
                { key: TERMS_FILE.S, label: `${TERMS_TITLE.S} (OWS, PDF)` },
                { key: TERMS_FILE.P, label: `${TERMS_TITLE.P} (OWZ, PDF)` },
              ]
            : []),
          ...signers.map((p) => ({ key: signatureFile(p.email), label: `Signature: ${p.name} (PNG)` })),
        ];
        const files: SettingsFile[] = await Promise.all(items.map(async (f) => ({ ...f, url: await signedUrl(f.key) })));
        return json({ files });
      }
      default:
        throw new HttpError(400, 'Unknown view.');
    }
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A draft of this person or saved by them for someone else (contract administrators may open any). */
async function getDraft(id: string, me: Member): Promise<Draft> {
  if (!UUID.test(id)) throw new HttpError(404, 'This draft does not exist.');
  const draft = await call<(Draft & { createdByEmail?: string }) | null>('draft_get', { p_id: id });
  if (!draft) throw new HttpError(404, 'This draft does not exist.');
  const mine = draft.ownerEmail === me.email || (draft.createdByEmail ?? '').toLowerCase() === me.email;
  if (!mine && !viewerOf(me).isContractAdmin) throw new HttpError(403, 'This draft belongs to another trader.');
  return draft;
}

function validInput(raw: unknown): ContractInput {
  const { contract, problems } = cleanContract(raw);
  if (problems.length) throw new HttpError(400, problems[0].message);
  return contract;
}

/** The fields the database keeps in columns, next to the content. */
function meta(input: ContractInput) {
  return {
    type: input.type,
    submissionDate: input.submissionDate,
    companyId: input.companyId,
    companyName: input.party.companyName,
    currency: input.currency,
    amountNet: contractTotal(input.products),
    factoring: input.payment.factoring,
  };
}

/** Remembers the CN codes at the catalogue products (only where a product has none yet); a failure never blocks a contract. */
async function learnCn(data: Contract['data']) {
  if (!data.products.some((line) => line.productId && line.cnCode)) return;
  try {
    await call('learn_cn', { p_data: data });
  } catch {
    // logged by call()
  }
}

const content = ({ party, products, delivery, payment, documents }: ContractInput, clientOwner: ClientOwnerNote | null = null, regulatory: RegulatoryNote | null = null) =>
  ({ party, products, delivery, payment, documents, ...(clientOwner ? { clientOwner } : {}), ...(regulatory ? { regulatory } : {}) });

/**
 * Products not allowed in the EU in a sales contract (novel food, decision of 11.12.2026): a warning and a required
 * reason, never a block. The note (which products, why, the reason) goes into the contract's data.
 */
async function regulatoryCheck(input: ContractInput, type: ContractInput['type']): Promise<RegulatoryNote | null> {
  if (type !== 'S') return null;
  const statuses = await productStatuses(productIds(input.products));
  const note = regulatoryNote(type, statuses, input.regulatoryReason);
  if (note === 'missing') {
    const names = needingReason(type, statuses).map((s) => s.product);
    throw new HttpError(409, `${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} not allowed in the EU as food. Write why you are making this contract.`);
  }
  return note;
}

/** The company found in the database replaces a merged duplicate, or links a company the trader typed by hand. */
const withCompany = (input: ContractInput, found: ClientOwner | null) => ({ ...meta(input), companyId: found?.companyId ?? input.companyId });

export function contractsPost(request: Request): Promise<Response> {
  return handle(async () => {
    const { me, people } = await requireContracts(request);
    const viewer = viewerOf(me);
    const body = await readJson<ContractRequest | PackingListRequest>(request);
    const actor = { email: me.email, name: me.name };
    // Shipping details: logistics with View contracts fills them in too (9.12.2026).
    if (body.action === 'shipping') return json(await shippingPost(request, body, me, people));
    // View contracts (read only) changes nothing else and uploads nothing.
    if (readOnly(me)) throw new HttpError(403, 'You can only view contracts.');

    if (body.action === 'create') {
      if (!uses(me, 'contracts')) throw new HttpError(403, 'Only traders with access to Contracts can create contracts.');
      const input = validInput(body.contract);
      const owner = owners(me, people).find((o) => o.email === (input.ownerEmail || me.email));
      if (!owner) throw new HttpError(400, 'Choose the trader who owns the contract.');
      const check = await clientCheck(input, owner.email, people);
      const note = clientNote(check.other, input);
      const regulatory = await regulatoryCheck(input, input.type);
      const contract = await call<Contract>('create_contract', { p_data: content(input, note, regulatory), p_meta: withCompany(input, check.found), p_owner: owner, p_actor: actor });
      await learnCn(contract.data);
      if (body.draftId && UUID.test(body.draftId)) {
        await getDraft(body.draftId, me).then(() => call('draft_delete', { p_id: body.draftId }), () => undefined);
      }
      await notify(request, contract, 'create', me, people);
      if (note) await notifyClientOwner(request, contract, note, me, people);
      return json({ contract });
    }

    if (body.action === 'saveDraft') {
      if (!uses(me, 'contracts')) throw new HttpError(403, 'Only traders with access to Contracts can create contracts.');
      // A draft is saved as it is (problems are shown when it is sent), only cleaned of anything unexpected.
      const { contract: input } = cleanContract(body.contract);
      const owner = owners(me, people).find((o) => o.email === (input.ownerEmail || me.email)) ?? owners(me, people).find((o) => o.email === me.email);
      if (!owner) throw new HttpError(400, 'Choose the trader who owns the contract.');
      if (body.id) await getDraft(body.id, me);
      const draft = await call<Draft>('draft_save', { p_id: body.id || null, p_owner: owner.email, p_actor: me.email, p_data: { ...input, ownerEmail: owner.email } });
      return json({ draft });
    }

    if (body.action === 'deleteDraft') {
      await getDraft(body.id, me);
      await call('draft_delete', { p_id: body.id });
      return json({ ok: true });
    }

    if (isPackingRequest(body)) return json(await packingPost(request, body, me, people));

    if (body.action === 'settingsUploadUrl') {
      const key = String(body.key ?? '');
      const allowed = (viewer.isContractAdmin && (key === TERMS_FILE.S || key === TERMS_FILE.P || /^signatures\/[^/]+\.png$/.test(key))) || key === signatureFile(me.email);
      if (!allowed || (key.startsWith('signatures/') && !people.some((p) => (uses(p, 'contracts-sign') || holds(p, 'contracts-packing-sign')) && signatureFile(p.email) === key))) {
        throw new HttpError(403, 'You cannot change this file.');
      }
      const { data, error } = await centralDb().storage.from(BUCKET).createSignedUploadUrl(key, { upsert: true });
      if (error) throw error;
      return json({ path: key, token: data.token, signedUrl: data.signedUrl });
    }

    const id = String((body as { id?: unknown }).id ?? '');
    const current = await getContract(id);
    const transferStep = body.action === 'transfer_request' || body.action === 'transfer_decide';
    if (!maySee(current, me) && !(transferStep && decidesTransferOf(current, me, people))) throw new HttpError(403, 'This contract belongs to another trader.');
    const can = allowedActions(current, viewer);
    const need = (action: ContractAction) => {
      if (!can.includes(action)) throw new HttpError(403, 'You cannot take this step on this contract now.');
    };

    if (body.action === 'transfer_request' || body.action === 'transfer_decide') {
      return json({ transfer: await transferPost(request, body, current, me, people) });
    }

    switch (body.action) {
      case 'update': {
        need('edit');
        const input = validInput(body.contract);
        const check = await clientCheck({ ...input, type: current.type }, current.ownerEmail, people);
        const note = clientNote(check.other, input);
        const regulatory = await regulatoryCheck(input, current.type);
        // At every stage (2.12.2026): the author's edit goes to administration again, anyone else's back to the author;
        // acceptance, signatures and the client's scan are cleared (db/central/contracts_edit_any_stage.sql).
        const byAuthor = editStarts(current, me.email) === 'admin_review';
        const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, 1000) : '';
        const contract = await call<Contract>('edit_contract', {
          p_id: id, p_data: content(input, note, regulatory), p_meta: { ...withCompany(input, check.found), type: current.type }, p_actor: actor,
          p_by_author: byAuthor, p_comment: comment || null,
        });
        await learnCn(contract.data);
        const step: ContractStep = !byAuthor ? 'edit_other' : ['returned', 'admin_review'].includes(current.status) ? 'update' : 'reopen';
        await notify(request, contract, step, me, people, comment || null, current.status);
        // Told again only when the client was not someone else's before, or is now another trader's.
        if (note && current.data.clientOwner?.email !== note.email) await notifyClientOwner(request, contract, note, me, people);
        return json({ contract });
      }
      case 'accept':
      case 'approve':
      case 'sign':
      case 'return':
      case 'cancel': {
        need(body.action);
        const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, 1000) : null;
        const extra: Record<string, unknown> = {};
        if (body.action === 'accept') {
          extra.enovaOrder = String((body as { enovaOrder?: unknown }).enovaOrder ?? '').trim().slice(0, 60);
          if (!extra.enovaOrder) throw new HttpError(400, 'Enter the internal order number from enova.');
        }
        if (body.action === 'sign') extra.title = me.title || (isBoard(me) ? 'Board Member' : '');
        const contract = await call<Contract>('act', { p_id: id, p_action: body.action, p_actor: actor, p_comment: comment, p_extra: extra });
        await notify(request, contract, body.action, me, people, comment, current.status);
        return json({ contract });
      }
      case 'order_number': {
        need('order_number');
        const enovaOrder = String(body.enovaOrder ?? '').trim().slice(0, 60);
        if (!enovaOrder) throw new HttpError(400, 'Enter the internal order number from enova.');
        const contract = await call<Contract>('set_enova_order', { p_id: id, p_order: enovaOrder, p_actor: actor });
        // The trader hears about a changed order number (9.12.2026), only the bell.
        if (current.enovaOrder !== contract.enovaOrder) {
          await notifyBell(appUrl(request), {
            module: 'contracts',
            kind: 'contracts.order_number',
            to: tradersOf(contract, people).map((p) => ({ id: p.id, email: p.email, name: p.name })),
            actorId: me.id,
            title: `Order number changed: ${contract.id}`,
            body: `enova: ${current.enovaOrder ?? '–'} → ${contract.enovaOrder ?? '–'}`,
            link: `/contracts/${encodeURIComponent(contract.id)}`,
            subject: contractSubject(contract.id),
          });
        }
        return json({ contract });
      }
      case 'scanUploadUrl': {
        need('client_scan');
        const name = safeName(String(body.fileName ?? 'scan.pdf'));
        if (!/\.(pdf|jpe?g|png)$/i.test(name)) throw new HttpError(400, 'Upload the scan as PDF, JPG or PNG.');
        const path = `scans/${id}/${randomUUID()}-${name}`;
        const { data, error } = await centralDb().storage.from(BUCKET).createSignedUploadUrl(path);
        if (error) throw error;
        return json({ path, token: data.token, signedUrl: data.signedUrl });
      }
      case 'client_scan': {
        need('client_scan');
        const path = String(body.path ?? '');
        if (!path.startsWith(`scans/${id}/`)) throw new HttpError(400, 'The scan was not uploaded.');
        const contract = await call<Contract>('act', {
          p_id: id,
          p_action: 'client_scan',
          p_actor: actor,
          p_comment: null,
          p_extra: { path, fileName: String(body.fileName ?? '').slice(0, 120) },
        });
        await notify(request, contract, 'client_scan', me, people);
        return json({ contract });
      }
      default:
        throw new HttpError(400, 'Unknown action.');
    }
  });
}


// ---------------------------------------------------------------------------------------------------------------
// Shipping details (9.12.2026): tracking number, tracking link, notes (db/central/contracts_shipping.sql)

/** The shipping details of a contract; a failure (e.g. the SQL not run yet) never blocks the contract. */
async function shippingOf(id: string): Promise<ShippingInfo | null> {
  try {
    return await call<ShippingInfo | null>('shipping_get', { p_id: id });
  } catch (error) {
    logError('contracts.shipping', error);
    return null;
  }
}

/**
 * Saves the shipping details. K10: the trader of the contract gets the bell, and an e-mail when the tracking number
 * or link is new or changed (notes alone only ring).
 */
async function shippingPost(request: Request, body: { id?: unknown; shipping?: unknown }, me: Member, people: Member[]) {
  const contract = await getContract(String(body.id ?? ''));
  if (!editsShipping(accessOf(me), contract) || !(maySee(contract, me) || viewsAll(me))) {
    throw new HttpError(403, 'You cannot change the shipping details of this contract.');
  }
  const { shipping: cleaned, problem } = cleanShipping(body.shipping);
  if (problem) throw new HttpError(400, problem);
  // Customer pickup only on sales contracts (Paweł 18.12.2026).
  const shipping = { ...cleaned, customerPickup: contract.type === 'S' && cleaned.customerPickup };
  const { before, after } = await call<{ before: ShippingInfo | null; after: ShippingInfo | null }>('shipping_set', {
    p_id: contract.id, p_info: shipping, p_actor: { email: me.email, name: me.name },
  });
  // Before db/central/contracts_customer_pickup.sql the database does not keep the box: say so instead of losing it.
  if (shipping.customerPickup && after && after.customerPickup === undefined) {
    throw new HttpError(503, 'Customer pickup is not available yet: the database update has not been run. The other fields are saved.');
  }
  const pickupChanged = Boolean(before?.customerPickup) !== shipping.customerPickup;
  const changed = !before || pickupChanged || before.trackingNumber !== shipping.trackingNumber || before.trackingLink !== shipping.trackingLink || before.notes !== shipping.notes;
  // The trader and whoever created the contract for them (contracts-for-others); logistics too when someone else wrote it (9.12.2026).
  const traders = tradersOf(contract, people);
  if (changed && traders.length) {
    const tracking = trackingChanged(before, shipping) && Boolean(shipping.trackingNumber || shipping.trackingLink);
    const details: [string, string][] = [
      ['Kontrakt', contract.id],
      ['Klient', contract.companyName],
      ...(shipping.trackingNumber ? [['Numer śledzenia', shipping.trackingNumber] as [string, string]] : []),
      ...(shipping.trackingLink ? [['Link do śledzenia', shipping.trackingLink] as [string, string]] : []),
      ...(shipping.customerPickup ? [['Odbiór', 'Klient odbiera sam z naszego magazynu'] as [string, string]] : []),
    ];
    await notifyBell(appUrl(request), {
      module: 'contracts',
      kind: tracking ? 'contracts.shipping.tracking' : 'contracts.shipping.notes',
      to: traders.map((p) => ({ id: p.id, email: p.email, name: p.name })),
      actorId: me.id,
      title: tracking ? `Tracking added: ${contract.id}` : pickupChanged && shipping.customerPickup ? `Customer collects from our warehouse: ${contract.id}` : `Shipping details changed: ${contract.id}`,
      body: [contract.companyName, shipping.trackingNumber].filter(Boolean).join(' · '),
      link: `/contracts/${encodeURIComponent(contract.id)}`,
      subject: contractSubject(contract.id),
      email: tracking
        ? {
            module: 'Kontrakty',
            title: 'Wysyłka ma numer śledzenia',
            lead: `${me.name} wpisał(a) dane śledzenia wysyłki do kontraktu ${contract.id} (${contract.companyName}).`,
            comment: shipping.notes || null,
            details,
            button: 'Otwórz kontrakt',
          }
        : null,
    });
    if (!logisticsPeople(contract, people).some((p) => p.id === me.id)) {
      await notifyBell(appUrl(request), {
        module: 'contracts',
        kind: 'contracts.logistics.shipping',
        to: logisticsPeople(contract, people).map((p) => ({ id: p.id, email: p.email, name: p.name })),
        actorId: me.id,
        title: `${me.name} changed the shipping details: ${contract.id}`,
        body: [contract.companyName, shipping.trackingNumber].filter(Boolean).join(' · '),
        link: `/contracts/${encodeURIComponent(contract.id)}`,
        subject: contractSubject(contract.id),
      });
    }
  }
  return { shipping: after };
}

// ---------------------------------------------------------------------------------------------------------------
// Packing lists (Contracts → a sales contract → Shipments)


const packingViewer = (m: Member): PackingViewer => ({
  email: m.email, isContractAdmin: viewerOf(m).isContractAdmin, canSignPacking: signsPacking(m), preparesAll: preparesPacking(m),
});

const PACKING_ACTIONS = ['plSave', 'plSubmit', 'plSign', 'plReturn', 'plCancel'];
const isPackingRequest = (body: ContractRequest | PackingListRequest): body is PackingListRequest => PACKING_ACTIONS.includes(String(body.action));

async function packingListsView(contractId: string, me: Member, people: Member[]): Promise<PackingListsView> {
  const contract = await getContract(contractId);
  if (onlyViews(contract, me)) {
    // View contracts: the packing lists without steps and signature images (9.12.2026).
    const lists = contract.type === 'S' ? await call<PackingList[]>('pl_list', { p_contract_id: contract.id }) : [];
    return { lists, canCreate: false, can: {}, defaults: {}, signatures: {}, viewOnly: true };
  }
  if (!maySee(contract, me)) throw new HttpError(403, 'This contract belongs to another trader.');
  const viewer = packingViewer(me);
  const lists = contract.type === 'S' ? await call<PackingList[]>('pl_list', { p_contract_id: contract.id }) : [];
  const ids = [...new Set(contract.data.products.map((p) => p.productId).filter((id): id is number => Number.isInteger(id)))];
  const [defaults, signatures] = await Promise.all([
    ids.length && canCreatePacking(contract, viewer) ? call<PackingListsView['defaults']>('pl_defaults', { p_ids: ids }) : Promise.resolve({}),
    Promise.all(lists.filter((l) => l.status === 'issued' && l.signedBy).map(async (l) => [l.id, await signedUrl(signatureFile(l.signedBy!.email))] as const)),
  ]);
  return {
    lists,
    canCreate: canCreatePacking(contract, viewer),
    can: Object.fromEntries(lists.map((l) => [l.id, packingActions(l, contract, viewer)])),
    defaults,
    signatures: Object.fromEntries(signatures),
    signers: people.filter(signsPacking).map((p) => p.name),
  };
}

const fmtDay = (iso: string) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('pl-PL') : '–');

async function packingPost(request: Request, body: PackingListRequest, me: Member, people: Member[]) {
  const viewer = packingViewer(me);
  const actor = { email: me.email, name: me.name };

  if (body.action === 'plSave') {
    const contract = await getContract(String(body.contractId ?? ''));
    if (!maySee(contract, me)) throw new HttpError(403, 'This contract belongs to another trader.');
    const all = await call<PackingList[]>('pl_list', { p_contract_id: contract.id });
    const current = body.id ? all.find((l) => l.id === body.id) : undefined;
    if (body.id && !current) throw new HttpError(404, `Packing list ${body.id} does not exist.`);
    if (current ? !packingActions(current, contract, viewer).includes('edit') : !canCreatePacking(contract, viewer)) {
      throw new HttpError(403, 'You cannot prepare packing lists for this contract now.');
    }
    const { packingList, problems } = cleanPackingList(body.packingList, contract, all.filter((l) => l.id !== body.id));
    const blocking = blocksSaving(problems);
    if (blocking.length) throw new HttpError(400, blocking[0].message);
    const saved = await call<PackingList>('pl_save', { p_contract_id: contract.id, p_id: current?.id ?? null, p_data: packingList, p_actor: actor });
    // A packing list waiting for a signature or already issued goes back to a draft (9.12.2026): its to-dos close,
    // and whoever signed it, the trader and logistics hear about it (bell only).
    if (current && (current.status === 'signature' || current.status === 'issued')) {
      const subject = packingSubject(current.id);
      await resolveTodos(subject, { name: me.name });
      const signed = current.status === 'issued';
      const to = [
        ...people.filter((p) => [current.signedBy?.email, contract.ownerEmail, current.preparedBy.email].includes(p.email)),
        ...(signed ? logisticsPeople(contract, people) : []),
      ];
      await notifyBell(appUrl(request), {
        module: 'contracts',
        kind: 'contracts.packing.reopened',
        to: to.map((p) => ({ id: p.id, email: p.email, name: p.name })),
        actorId: me.id,
        title: signed ? `Packing list ${current.id} was changed after signing` : `Packing list ${current.id} is being corrected`,
        body: `${current.id} · ${contract.companyName} · back to draft${signed ? ', it needs a new signature' : ''}`,
        link: `/contracts/${encodeURIComponent(contract.id)}/packing-lists/${encodeURIComponent(current.id)}`,
        subject,
      });
    }
    return { packingList: saved };
  }

  const list = await call<PackingList | null>('pl_get', { p_id: String(body.id ?? '') });
  if (!list) throw new HttpError(404, 'This packing list does not exist.');
  const contract = await getContract(list.contractId);
  if (!maySee(contract, me)) throw new HttpError(403, 'This contract belongs to another trader.');
  const need = (action: PackingAction) => {
    if (!packingActions(list, contract, viewer).includes(action)) throw new HttpError(403, 'You cannot take this step on this packing list now.');
  };
  // Sending and signing need the complete document (what a draft may still miss).
  const complete = async () => {
    const others = (await call<PackingList[]>('pl_list', { p_contract_id: contract.id })).filter((l) => l.id !== list.id);
    const { problems } = cleanPackingList(list.data, contract, others);
    if (problems.length) throw new HttpError(400, `Complete the packing list first: ${problems[0].message}`);
  };
  const byEmail = (emails: string[]) => people.filter((p) => emails.includes(p.email));
  const link = `/contracts/${encodeURIComponent(contract.id)}/packing-lists/${encodeURIComponent(list.id)}`;
  const details: [string, string][] = [
    ['Packing list', list.id],
    ['Kontrakt', contract.id],
    ['Klient', contract.companyName],
    ['Data wysyłki', fmtDay(list.data.shipmentDate)],
  ];
  const subject = packingSubject(list.id);
  // Every step closes the packing list's open to-dos (to sign, to correct) for everyone (9.12.2026).
  const tell = async (to: Member[], kind: string, title: string, mail: { title: string; lead: string; todo?: string; comment?: string | null } | null) => {
    await resolveTodos(subject, { name: me.name });
    await notifyBell(appUrl(request), {
      module: 'contracts',
      kind: `contracts.packing.${kind}`,
      to: to.map((p) => ({ id: p.id, email: p.email, name: p.name })),
      actorId: me.id,
      title,
      body: `${list.id} · ${contract.companyName}`,
      link,
      subject,
      email: mail ? { module: 'Kontrakty', ...mail, details, button: 'Otwórz packing list' } : null,
    });
  };
  // Logistics and whoever created the contract for the trader hear about issued and cancelled packing lists (bell only).
  const informed = (exclude: Member[]) =>
    [...logisticsPeople(contract, people), ...tradersOf(contract, people).slice(1)].filter((p) => !exclude.some((x) => x.id === p.id));
  const tellInformed = (exclude: Member[], kind: string, title: string) =>
    notifyBell(appUrl(request), {
      module: 'contracts',
      kind: `contracts.packing.${kind}`,
      to: informed(exclude).map((p) => ({ id: p.id, email: p.email, name: p.name })),
      actorId: me.id,
      title,
      body: `${list.id} · ${contract.companyName}`,
      link,
      subject,
    });

  switch (body.action) {
    case 'plSubmit': {
      need('submit');
      await complete();
      const next = await call<PackingList>('pl_act', { p_id: list.id, p_action: 'submit', p_actor: actor });
      await tell(people.filter(signsPacking), 'submit', `Packing list ${list.id} waits for your signature`, {
        title: `Packing list do podpisu: ${list.id}`,
        lead: `${me.name} przygotował(a) packing list ${list.id} do kontraktu ${contract.id} (${contract.companyName}).`,
        todo: 'Sprawdź dokument i podpisz go albo zwróć do poprawki. Wystarczy jedna osoba podpisująca.',
      });
      return { packingList: next };
    }
    case 'plSign': {
      need('sign');
      await complete();
      const next = await call<PackingList>('pl_act', {
        p_id: list.id, p_action: 'sign', p_actor: actor, p_comment: null, p_extra: { title: me.title || (isBoard(me) ? 'Board Member' : '') },
      });
      const lines = list.data.lines.map((l) => ({ ...l, productId: contract.data.products[l.contractLine]?.productId ?? null })).filter((l) => l.productId);
      if (lines.length) await call('pl_learn', { p_lines: lines }).catch(() => undefined);
      const prepared = byEmail([list.preparedBy.email, contract.ownerEmail]);
      await tell(prepared, 'sign', `Packing list ${list.id} is signed`, {
        title: `Packing list podpisana: ${list.id}`,
        lead: `${me.name} podpisał(a) packing list ${list.id} do kontraktu ${contract.id} (${contract.companyName}).`,
        todo: 'Pobierz PDF i dołącz go do wysyłki (kierowca, przewoźnik, klient).',
      });
      await tellInformed(prepared, 'signed_info', `Ready to ship: ${list.id}`);
      return { packingList: next };
    }
    case 'plReturn': {
      need('return');
      const comment = String(body.comment ?? '').trim().slice(0, 1000);
      if (!comment) throw new HttpError(400, 'Write what needs to be corrected.');
      const next = await call<PackingList>('pl_act', { p_id: list.id, p_action: 'return', p_actor: actor, p_comment: comment });
      await tell(byEmail([list.preparedBy.email]), 'return', `Packing list ${list.id} was returned`, {
        title: `Packing list do poprawki: ${list.id}`,
        lead: `${me.name} zwrócił(a) packing list ${list.id} do kontraktu ${contract.id}.`,
        todo: 'Popraw dokument i wyślij go ponownie do podpisu.',
        comment,
      });
      return { packingList: next };
    }
    case 'plCancel': {
      need('cancel');
      const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, 1000) : null;
      const next = await call<PackingList>('pl_act', { p_id: list.id, p_action: 'cancel', p_actor: actor, p_comment: comment });
      // Cancelled (9.12.2026): whoever signed or prepared it, the trader and logistics (bell only).
      const told = byEmail([list.preparedBy.email, contract.ownerEmail, list.signedBy?.email ?? '']);
      await tell(told, 'cancelled', `Packing list ${list.id} was cancelled`, null);
      await tellInformed(told, 'cancelled', `Packing list ${list.id} was cancelled`);
      return { packingList: next };
    }
  }
  throw new HttpError(400, 'Unknown action.');
}

// ---------------------------------------------------------------------------------------------------------------
// K8/K9 reminders (daily run, 9.12.2026; README "Powiadomienia")

/** Reminds the people whose turn it is about contracts that wait; returns how many contracts were reminded. */
export async function remindContracts(baseUrl: string, today: string): Promise<number> {
  const found = await call<{ total: number; items: ContractSummary[] }>('list', {
    p_owner: null, p_statuses: Object.keys(FIRST_AFTER), p_q: null, p_limit: 500, p_offset: 0,
  });
  if (!found.items.length) return 0;
  const people = await members();
  const flow = flowOf(people);
  const byEmail = new Map(people.map((p) => [p.email.toLowerCase(), p]));
  let sent = 0;
  for (const c of found.items) {
    const reminder = contractReminder(c, workingDaysSince(c.updatedAt, today));
    if (!reminder) continue;
    const emails = reminder.target === 'administration' ? flow.administration
      : reminder.target === 'signers' ? (flow.firstSigners.length ? flow.firstSigners : flow.board)
      : reminder.target === 'board' ? flow.board
      // The trader and whoever created the contract for them (contracts-for-others) handle it together (11.12.2026):
      // the list has no author, so only these few contracts are read whole.
      : [c.ownerEmail, (await call<Contract | null>('get', { p_id: c.id }))?.createdByEmail ?? ''];
    const to = [...new Set(emails.map((e) => e.toLowerCase()))].map((e) => byEmail.get(e)).filter((p): p is Member => Boolean(p)).map((p) => ({ id: p.id, email: p.email, name: p.name }));
    if (!to.length) continue;
    await notifyBell(baseUrl, {
      module: 'contracts',
      kind: 'contracts.reminder.turn',
      to,
      title: reminder.title,
      body: c.companyName,
      link: `/contracts/${encodeURIComponent(c.id)}`,
      subject: contractSubject(c.id),
      email: { module: 'Kontrakty', title: reminder.mailTitle, lead: reminder.todo, todo: null, button: 'Otwórz kontrakt' },
    });
    sent++;
  }
  return sent;
}

/**
 * K11 (30.12.2026): the morning plan of the Logistics department (logisticsPlan.ts), one bell and one e-mail a day.
 * Only people of that department who see every delivery (View contracts); returns how many got it.
 */
export async function remindLogistics(baseUrl: string, today: string): Promise<number> {
  const to = (await members())
    .filter((p) => p.department.toLowerCase() === 'logistics' && holds(p, 'contracts-view'))
    .map(({ id, email, name }) => ({ id, email, name }));
  if (!to.length) return 0;
  const plan = logisticsPlan(await call<DeliveryItem[]>('deliveries', {}), today);
  const notice = logisticsPlanNotice(plan, to, today, baseUrl);
  // Yesterday's to-do is replaced by today's; it stays open while only older overdue deliveries are left.
  if (notice || !plan.oldOverdue.length) await resolveTodos(LOGISTICS_PLAN_SUBJECT, null);
  if (!notice) return 0;
  await notifyBell(baseUrl, notice);
  return to.length;
}
