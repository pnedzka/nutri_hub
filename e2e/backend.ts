/// <reference lib="dom" />
import { fakePdf } from './fakePdf';
import { buildSignature, choicesToKeep, cleanSignatureChoices, type SignatureChoices, type SignaturePerson } from '../shared/signatureProfile';
import type { Page, Route } from '@playwright/test';
import {
  BOARD_THRESHOLD_EUR,
  allowedActions,
  editStarts,
  cleanContract,
  contractTotal,
  type Contract,
  type ContractEvent,
  type ContractSetup,
  type Draft,
  type ProductOption,
  transferActions,
  type ClientTransfer,
  STATUS_LABELS,
  searchNorm,
  searchWords,
  type SearchMatch,
  contractFilesHidden,
  contractsReadOnly,
  cleanShipping,
  editsShipping,
  type ShippingInfo,
  viewsAllContracts,
} from '../shared/contractsApi.ts';
import { archiveViewerName, downloadsArchivePdf, seesWholeArchive, withoutFiles, type ArchiveContract, type ArchiveItem } from '../shared/contractsArchive.ts';
import { cleanLayout, DEVICES, type Device, type HomeLayouts } from '../shared/homeLayout.ts';
import { addsClientMeetings } from '../shared/clientMeetings.ts';
import { commissionsAnswer, commissionsFake, myCommissionOf, type CommissionsFake } from './commissionsBackend.ts';
import { TEAM_RESULTS } from './sales.fixture.ts';
import { eventCheck, meetingItemsOf, meetingsAnswer, resultsAnswer, type MeetingsFake } from './meetingsBackend.ts';
import { addsCalendarEvents, cleanGuests, type CalendarGuest, cleanLabel, managesCalendarLabels, seesFullCalendar, type CalendarLabel, cleanEvent, dayOf, eventForm, dayStart, monthOf, shiftDay, type CalendarItem, type CalendarWeek } from '../shared/dashboard.ts';
import { SHIPPING_STATUSES, blocksSaving, canCreatePacking, cleanPackingList, packingActions, type PackingList } from '../shared/packingList.ts';
import type { TeamMember } from '../shared/profile.ts';
import { sizeChanger } from '../shared/companyMailbox.ts';
import type { MicrosoftLicense } from '../shared/microsoft365.ts';
import type { NotificationItem } from '../shared/notifications.ts';
import { vcard, vcardFileName } from '../shared/vcard.ts';
import type { AppId } from '../shared/access.ts';
import { productIds, regulatoryNote, type ProductCardContract, type ProductCardHistory, type ProductCardTicket, type ProductRegulatory } from '../shared/regulatory.ts';

/** Acts of the weekly law check (raw.law_acts). */
const REG_LAWS = [
  {
    id: '32026R2761', name: 'Reg. (EU) 2026/2761', baseAct: '32006R1925', title: null, date: '2026-12-16', effectiveFrom: '2027-01-03', url: 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32026R2761',
    summary: 'Preparations of senna leaf or fruit containing hydroxyanthracene derivatives are banned in food.', substances: [{ name: 'Cassia senna (leaf, fruit)', effect: 'banned' }], needsCheck: false, read: true,
    products: [{ productId: 11, product: 'Senna leaf extract', status: 'forbidden', sold12m: 1 }],
  },
  {
    id: '32026R2715', name: 'Reg. (EU) 2026/2715', baseAct: '32017R2470', title: null, date: '2026-12-14', effectiveFrom: '2027-01-04', url: null,
    summary: 'Only one company may sell this novel food.', substances: [{ name: 'Nonapeptide-pentapeptide mixture', effect: 'authorised' }], needsCheck: false, read: true, products: [],
  },
];
/** A few regulatory entries for the Check tab (core.reg_items). */
const REG_ENTRIES = [
  { id: 11, substance: 'Kava (Piper methysticum)', part: '', status: 'forbidden', note: 'Prohibited in food in Poland', source: 'pl_national', legalBasis: 'Dz.U. 2024 poz. 420, annex item 9', url: 'https://eli.gov.pl/eli/DU/2024/420/ogl', aliases: ['kava', 'piper methysticum', 'pieprz metystynowy'] },
  { id: 12, substance: 'Cordyceps militaris', part: 'fruiting body', status: 'forbidden', note: null, source: 'eu_catalogue', legalBasis: null, url: null, aliases: [] },
  { id: 13, substance: 'Ophiocordyceps sinensis', part: 'mycelium', status: 'conditional', note: 'Not novel in food supplements only', source: 'eu_catalogue', legalBasis: null, url: null, aliases: ['cordyceps sinensis'] },
];
import { canDecideTransfer, cleanHandoverIds, cleanReason, requestProblem, seesTransfer, type TransferCompany, type TransferViewer } from '../shared/clientTransfers.ts';
import { doorCodesAnswer, doorCodesFake, type DoorCodesFake } from './doorCodesBackend.ts';
import { aiCostsAnswer, aiCostsFake, type AiCostsFake } from './aiCostsBackend.ts';
import { onboardingAccount, onboardingAnswer, onboardingFake, type OnboardingFake } from './onboardingBackend.ts';
import { downloadsAnswer, downloadsFake, type DownloadsFake } from './downloadsBackend.ts';
import { employeeFileEnds, employeeFilesAnswer, employeeFilesFake, type EmployeeFilesFake } from './employeeFilesBackend.ts';
import { toolInvoicesAnswer, toolInvoicesFake, type ToolInvoicesFake } from './toolInvoicesBackend.ts';
import { interviewAnswer, recruitmentAnswer, recruitmentFake, type RecruitmentFake } from './recruitmentBackend.ts';

// An in-memory stand-in for the hub's API and Supabase, so the functional tests drive the real app without a database.
// The contract generator's requests are checked with the same rules as the server (cleanContract, allowedActions), so a
// form that sends what the server would refuse fails the test, not production.

export interface TestPerson {
  email: string;
  name: string;
  role: 'admin' | 'user';
  apps: string[];
  /** Contract administrator (Jadwiga), signer (Marcin) and board, as the server works them out. */
  isContractAdmin?: boolean;
  canSign?: boolean;
  isBoard?: boolean;
  /** profiles.department where a rule needs it (e.g. "Administration" for mailbox sizes). */
  department?: string;
}

export const TRADER: TestPerson = { email: 'tom.trader@example.com', name: 'Tom Trader', role: 'user', apps: ['contracts'] };
export const ADMINISTRATION: TestPerson = {
  email: 'ada.admin@example.com',
  name: 'Ada Admin',
  role: 'user',
  apps: ['contracts', 'contracts-admin'],
  isContractAdmin: true,
};
/** Logistics: prepares packing lists of every accepted sales contract (contracts-packing), signs nothing. */
export const LOGISTICS: TestPerson = { email: 'lou.logistics@example.com', name: 'Lou Logistics', role: 'user', apps: ['contracts', 'contracts-packing'] };
/** Administration who signs packing lists but not contracts (Sign packing lists, 14.12.2026: Jadwiga Woźny). */
export const PACKING_SIGNER: TestPerson = { email: 'pat.packing@example.com', name: 'Pat Packing', role: 'user', apps: ['contracts', 'contracts-packing-sign'] };
/** Logistics looking at contracts read only (View contracts, 9.12.2026: Marek Wilk). */
export const VIEWER: TestPerson = { email: 'vic.viewer@example.com', name: 'Vic Viewer', role: 'user', apps: ['contracts-view'] };
/** Logistics with View contracts that also prepares packing lists (18.12.2026: Marek Wilk). */
export const VIEW_PACKER: TestPerson = { email: 'val.packer@example.com', name: 'Val Packer', role: 'user', apps: ['contracts-view', 'contracts-packing'] };
export const SIGNER: TestPerson = { email: 'sam.signer@example.com', name: 'Sam Signer', role: 'user', apps: ['contracts', 'contracts-sign'], canSign: true };

/** Administration who creates contracts for traders but does not accept them (Klaudia, contracts-for-others). */
export const ASSISTANT: TestPerson = { email: 'kim.assistant@example.com', name: 'Kim Assistant', role: 'user', apps: ['contracts', 'contracts-for-others'] };

export const BOARD: TestPerson = {
  email: 'bo.board@example.com', name: 'Bo Board', role: 'admin', apps: [], isContractAdmin: true, canSign: true, isBoard: true,
};

export const PRODUCTS: ProductOption[] = [
  { id: 11, name: 'Whey protein concentrate 80%', enovaCode: null, cnCode: '04041002' },
  { id: 12, name: 'Pea protein isolate', enovaCode: null, cnCode: null },
];

/** Old contracts from the intranet (Archive tab), in the shape contracts_api.archive_list returns. */
export const ARCHIVE: ArchiveItem[] = [
  { id: '13-S-TT-2026', type: 'S', status: 'Approved', archived: false, ownerName: TRADER.name, companyName: 'Old Client SARL', submissionDate: '2026-11-19', currency: 'EUR', amount: 4700, products: 'Xylitol' },
  { id: '40-P-AA-2025', type: 'P', status: 'Approved', archived: false, ownerName: 'Other Trader', companyName: 'Supplier Ltd', submissionDate: '2025-07-02', currency: 'USD', amount: 600, products: 'Pea protein isolate' },
];

/** Like contracts_api.search_hit (db/central/contracts_search.sql), for the fields the tests use. */
function searchHit(c: Contract, words: string[]): { ok: boolean; match?: SearchMatch } {
  const visible = [c.id, c.companyName, c.ownerName, c.type === 'S' ? 'Sales' : 'Purchase', STATUS_LABELS[c.status]];
  const fields: SearchMatch[] = [
    { label: 'Enova order', value: c.enovaOrder ?? '' },
    ...c.data.products.flatMap((p) => [{ label: 'Product', value: p.name }, { label: 'CN code', value: p.cnCode }, { label: 'Product notes', value: p.notes }]),
    { label: 'VAT ID', value: c.data.party.vatId },
    { label: 'Contact', value: `${c.data.party.contactFirstName} ${c.data.party.contactLastName}` },
    { label: 'Delivery instructions', value: c.data.delivery.instructions },
    { label: 'Payment notes', value: c.data.payment.notes },
    { label: 'Return comment', value: c.returnComment ?? '' },
  ].filter((f) => f.value.trim());
  const has = (value: string, w: string) => searchNorm(value).includes(w);
  if (!words.every((w) => visible.some((v) => has(v, w)) || fields.some((f) => has(f.value, w)))) return { ok: false };
  const hidden = words.filter((w) => !visible.some((v) => has(v, w)));
  return { ok: true, match: fields.find((f) => hidden.some((w) => has(f.value, w))) };
}

function archiveContract(c: ArchiveItem): ArchiveContract {
  return {
    ...c,
    buyer: { companyName: c.companyName, vatId: 'FR12345678901', street: 'Agropole 1', postalCode: '47931', city: 'Agen', countryCode: 'FR', contactPersonFirstName: 'Helen', contactPersonLastName: 'Smith', contactPersonPosition: '-' },
    lines: [{ productName: c.products, productGrade: 'Standard', quantity: '1', unit: 'MT', unitPrice: 4.7, priceUnit: 'KG', currency: c.currency }],
    delivery: { deliveryBasis: 'DDP', city: 'Estillac', countryCode: 'FR', dateFrom: { seconds: Date.UTC(2026, 10, 25, 12) / 1000 }, instructions: '-' },
    paymentTerms: { paymentType: 'Prepayment', usesFactoring: false, prepaymentDetails: { prepaymentDueDate: '2026-11-23T23:00:00Z' } },
    requiredDocuments: ['COA', 'Invoice'],
    representative: 'Bo Board – Chief Executive Officer',
    signedByRepresentative: true,
    linkedContractId: null,
    proformaInvoiceNumber: null,
    vatInvoiceNumber: null,
    shipmentDate: null,
    attachments: [{ type: 'Signed Contract', fileName: 'signed contract.pdf', url: 'http://files.test/signed.pdf', uploadedAt: '2026-11-19T14:38:14Z', uploadedBy: c.ownerName }],
  };
}

/** Team (GET /api/people): two people on the Board, a sales director with two traders, an administrator, a newcomer. */
export function teamOf(): TeamMember[] {
  const member = (p: Pick<TestPerson, 'email' | 'name'>, jobTitle: string, department: string, manager: TestPerson | null): TeamMember => ({
    id: userId(p as TestPerson), email: p.email, name: p.name, jobTitle, department, phone: null, mobile: '+48 600 000 000', linkedin: null,
    officeId: null, managerId: manager ? userId(manager) : null, avatarUrl: null,
  });
  return [
    member(BOARD, 'Chief Executive Officer', 'Board', null),
    member(PARTNER, 'Partner', 'Board', null),
    member(SIGNER, 'Sales Director', 'Trade', BOARD),
    member(TRADER, 'Trader', 'Trade', SIGNER),
    member(TRADER_TWO, 'Junior Trader', 'Trade', SIGNER),
    member(ADMINISTRATION, 'Office Manager', 'Administration', PARTNER),
    member(NEWCOMER, 'Intern', 'Trade', null),
  ];
}
export const PARTNER: TestPerson = { email: 'pia.partner@example.com', name: 'Pia Partner', role: 'admin', apps: [] };
export const TRADER_TWO: TestPerson = { email: 'tia.trade@example.com', name: 'Tia Trade', role: 'user', apps: [] };
export const NEWCOMER: TestPerson = { email: 'nina.new@example.com', name: 'Nina New', role: 'user', apps: [] };

export interface Backend {
  /** The arranged home page by kind of screen (Customize home page). */
  homeLayouts: HomeLayouts;
  /** Everyone in Team; a test may change it before opening the page. */
  people: TeamMember[];
  contracts: Map<string, Contract>;
  /** Packing lists of sales contracts (Contracts → a contract → Shipments). */
  packingLists: PackingList[];
  drafts: Map<string, Draft>;
  /** Every POST body the app sent to the contracts API, in order. */
  posts: Record<string, unknown>[];
  /** Every PATCH body sent to User management (/api/admin/users) and to profiles of others (/api/people), in order. */
  accountChanges: { url: string; body: Record<string, unknown> }[];
  /** First day and buddy of accounts by id, and the history they leave (User management → Edit). */
  starts: Map<string, { startDate: string | null; buddyId: string | null }>;
  profileEvents: { profileId: string; id: string; action: string; details: Record<string, unknown>; createdAt: string; actor: string | null }[];
  /** Accounts (ids) that are deactivated: still in User management, no longer in Team. */
  deactivated: Set<string>;
  /** Domains where Add user offers a company mailbox on dhosting (empty: not offered, as outside production). */
  mailboxDomains: string[];
  /** Domains where Add user offers a Microsoft 365 account (empty: no step), and the company's licences there. */
  microsoftDomains: string[];
  microsoftLicenses: MicrosoftLicense[];
  /** Company mailboxes on dhosting by e-mail (My profile / Edit: how full, size); a missing one = no company mailbox. */
  companyMailboxes: Map<string, { usedMb: number; quotaMb: number | null; unlimited: boolean }>;
  /** Every PUT body of a new mailbox size, in order. */
  mailboxSizeChanges: Record<string, unknown>[];
  /** Signed links the contract screen gets (terms, signature, scan); served by http://files.test in the tests. */
  files: { terms: string | null; signature: string | null; scan: string | null };
  /** Every POST body sent to read the history of a shared mailbox (Team mailboxes), in order. */
  sharedHistory: Record<string, unknown>[];
  /** HubSpot owners of companies, by company name (lower case), as contracts_api.client_owner finds them. */
  clientOwners: Map<string, { email: string; name: string }>;
  /** Regulatory status of catalogue products by product id (contracts_api.product_regulatory, novel food). */
  regulatory: Map<number, ProductRegulatory>;
  /** Contracts with a catalogue product (core.deals) and who owns each, for the product card in Regulatory status. */
  productContracts: Map<number, (ProductCardContract & { ownerEmail: string })[]>;
  /** Status history and open BID BUY tickets of catalogue products, for the product card. */
  productHistory: Map<number, ProductCardHistory[]>;
  productTickets: Map<number, ProductCardTicket[]>;
  /** Requests to move a client in HubSpot, by contract id (contracts_api.transfer_*). */
  transfers: Map<string, ClientTransfer>;
  /** Companies of HubSpot owner lookup by HubSpot id (contracts_api.transfer_company), for /client-transfers. */
  hubspotCompanies: Map<number, TransferCompany>;
  /** Requests from HubSpot owner lookup and contracts on /client-transfers (contracts_api.transfer_list). */
  clientTransfers: ClientTransfer[];
  /** Every POST body sent to /client-transfers, in order. */
  clientTransferPosts: Record<string, unknown>[];
  /** People with an owner account in HubSpot (contracts_api.transfer_owner_emails), for handing clients over. */
  hubspotOwners: string[];
  /** Office door codes on the home page, passkeys and activity (e2e/doorCodesBackend.ts). */
  doorCodes: DoorCodesFake;
  /** Meetings with clients and My results (e2e/meetingsBackend.ts). */
  clientMeetings: MeetingsFake;
  /** Recruitment: positions and candidates (e2e/recruitmentBackend.ts). */
  recruitment: RecruitmentFake;
  /** AI costs (e2e/aiCostsBackend.ts). */
  aiCosts: AiCostsFake;
  /** Onboarding and equipment (e2e/onboardingBackend.ts). */
  onboarding: OnboardingFake;
  /** Downloads (e2e/downloadsBackend.ts). */
  downloads: DownloadsFake;
  /** Employee files (e2e/employeeFilesBackend.ts): Ada's is complete, Tom's lacks the NDA. */
  employeeFiles: EmployeeFilesFake;
  /** Tool invoices (e2e/toolInvoicesBackend.ts). */
  toolInvoices: ToolInvoicesFake;
  /** Quarterly commissions (e2e/commissionsBackend.ts). */
  commissions: CommissionsFake;
  /** The signed-in person's notifications (public.notifications through Supabase's REST API, RLS: only their own). */
  notifications: NotificationItem[];
  /** Every PATCH the browser sent to public.notifications: the filter and the new values. */
  notificationWrites: { filter: string; body: Record<string, unknown> }[];
  /** Two-step verification in Supabase Auth: the authenticators of the signed-in person, every code they sent and
   * the e-mails of accounts that have it on in User management. */
  mfa: { factors: { id: string; factor_type: 'totp'; status: 'verified' | 'unverified'; friendly_name: string }[]; codes: string[]; accounts: Set<string> };

  /** Signs in as this person (call before page.goto); `aal1` = password only, before the authenticator code. */
  as(person: TestPerson, level?: 'aal1' | 'aal2'): Promise<void>;
  /** Adds a contract as if another person had generated it. */
  seed(contract: Partial<Contract> & Pick<Contract, 'id'>): Contract;
}

const now = () => new Date().toISOString();

export function sampleContract(patch: Partial<Contract> & Pick<Contract, 'id'>): Contract {
  const data: Contract['data'] = {
    party: {
      companyName: 'Acme Foods GmbH', vatId: 'DE123456789', street: 'Hauptstrasse 1', postalCode: '10115', city: 'Berlin', country: 'DE',
      contactFirstName: 'Anna', contactLastName: 'Schmidt', contactPosition: '', email: 'anna@example.com', phone: '+49 30 123456',
    },
    products: [{ name: 'Whey protein concentrate 80%', productId: 11, cnCode: '04041002', notes: 'Big bags', quantity: 1000, unit: 'KG', unitPrice: 4.25, priceUnit: 'KG' }],
    delivery: {
      incoterm: 'DAP', byAir: false, street: 'Hauptstrasse 1', postalCode: '10115', city: 'Berlin', country: 'DE',
      dateFrom: '2026-12-01', dateTo: '2026-12-15', instructions: '', contactName: '', contactEmail: '', contactPhone: '',
    },
    payment: { prepaymentPercent: 30, days: 30, from: 'delivery', factoring: false, notes: '' },
    documents: ['Invoice', 'COA'],
  };
  const amount = contractTotal(data.products);
  return {
    type: 'S', status: 'admin_review', ownerEmail: TRADER.email, ownerName: TRADER.name, createdByEmail: TRADER.email,
    submissionDate: '2026-11-24', companyId: 1, companyName: data.party.companyName, currency: 'EUR', amountNet: amount,
    fxEurPerUnit: 1, amountEur: amount, boardRequired: amount > BOARD_THRESHOLD_EUR, factoring: false, data, version: 1,
    enovaOrder: null, acceptedBy: null, approvedBy: null, signedBy: null, clientScan: null, returnComment: null,
    createdAt: now(), updatedAt: now(), events: [],
    ...patch,
  };
}

const NEXT_STATUS: Record<string, (c: Contract) => Contract['status']> = {
  accept: () => 'signature',
  approve: () => 'board',
  sign: () => 'signed',
  return: () => 'returned',
  cancel: () => 'cancelled',
};

export async function startBackend(page: Page): Promise<Backend> {
  // The apps of each account in User management, as the test people have them; saving the apps changes them.
  const accountApps = new Map<string, AppId[]>([TRADER, ADMINISTRATION, LOGISTICS, SIGNER, ASSISTANT, TRADER_TWO, NEWCOMER].map((p) => [p.email, [...p.apps] as AppId[]]));
  let me: TestPerson = TRADER;
  const mfa: Backend['mfa'] = { factors: [], codes: [], accounts: new Set() };
  const contracts = new Map<string, Contract>();
  const drafts = new Map<string, Draft>();
  const posts: Record<string, unknown>[] = [];
  const shipping = new Map<string, ShippingInfo>();
  const accountChanges: Backend['accountChanges'] = [];
  const mailboxDomains: string[] = [];
  const microsoftDomains: string[] = [];
  const microsoftLicenses: MicrosoftLicense[] = [];
  const companyMailboxes: Backend['companyMailboxes'] = new Map();
  const mailboxSizeChanges: Backend['mailboxSizeChanges'] = [];
  const sizeRequests = new Map<string, { size: string; by: string }>();
  const sharedHistory: Backend['sharedHistory'] = [];
  let seq = 14;
  const backend: Pick<Backend, 'people' | 'homeLayouts'> = { people: teamOf(), homeLayouts: {} };
  const starts: Backend['starts'] = new Map();
  const profileEvents: Backend['profileEvents'] = [];
  const deactivated: Backend['deactivated'] = new Set();
  const signatures = new Map<string, SignatureChoices>();
  const clientOwners: Backend['clientOwners'] = new Map();
  const regulatory: Backend['regulatory'] = new Map();
  const productContracts: Backend['productContracts'] = new Map();
  const productHistory: Backend['productHistory'] = new Map();
  const productTickets: Backend['productTickets'] = new Map();
  const transfers: Backend['transfers'] = new Map();
  const hubspotCompanies: Backend['hubspotCompanies'] = new Map();
  const clientTransfers: Backend['clientTransfers'] = [];
  const clientTransferPosts: Backend['clientTransferPosts'] = [];
  const hubspotOwners: Backend['hubspotOwners'] = [];
  const handsOver = () => me.role === 'admin' || me.apps.includes('client-handover');
  // As the server (api/_lib/clientTransfers.ts): who decides and who sees a request.
  const lookupViewer = (): TransferViewer => {
    const myId = backend.people.find((x) => x.email === me.email)?.id;
    return { email: me.email, isAdmin: me.role === 'admin', isContractAdmin: Boolean(me.isContractAdmin), manages: backend.people.filter((p) => myId && p.managerId === myId).map((p) => p.email) };
  };
  const doorCodes = doorCodesFake(userId(TRADER), userId(TRADER_TWO));
  const recruitment = recruitmentFake();
  const onboarding = onboardingFake();
  const downloads = downloadsFake();
  const employeeFiles = employeeFilesFake(userId(ADMINISTRATION), userId(TRADER));
  const toolInvoices = toolInvoicesFake();
  const commissions = commissionsFake();
  const aiCosts = aiCostsFake();
  const challenges = new Map<string, string>();
    // As the server: the new owner's manager decides too (Team: managerId).
  const transferViewer = (newOwner: string) => ({
    email: me.email, isAdmin: me.role === 'admin', isContractAdmin: Boolean(me.isContractAdmin),
    managesNewOwner: backend.people.some((p) => p.email === newOwner && p.managerId === backend.people.find((x) => x.email === me.email)?.id),
  });
  // As the server (otherTradersClient): a sales contract for a company another person owns in HubSpot.
  const otherOwner = (type: string, companyName: string, ownerEmail: string) => {
    const found = clientOwners.get(companyName.trim().toLowerCase());
    return type === 'S' && found && found.email !== ownerEmail.toLowerCase() ? found : null;
  };
  const files: Backend['files'] = { terms: null, signature: null, scan: null };
  const added: CalendarItem[] = [];
  const clientMeetings: MeetingsFake = { meetings: [], traders: [TRADER, TRADER_TWO].map((p) => ({ id: userId(p), name: p.name })) };
  const meetingViewer = () => ({ id: userId(me), name: me.name, role: me.role, full: seesFullCalendar(me) });
  const labels: CalendarLabel[] = [{ id: 'a1b2c3d4-0000-4000-8000-000000000001', name: 'Trade fair', color: '7' }];
  const saved = new Map<string, ReturnType<typeof cleanEvent>>();
  // Events made in Google (the fixed ones in dashboard()): administrators change and delete them (9.12.2026).
  const google: GoogleEdits = { edits: new Map(), deleted: new Set() };
  const packingLists: PackingList[] = [];
  // As the server: contracts-sign or a board administrator signs packing lists.
  const packingViewer = () => ({ email: me.email, isContractAdmin: Boolean(me.isContractAdmin), canSignPacking: Boolean(me.apps.includes('contracts-sign') || me.apps.includes('contracts-packing-sign') || me.isBoard), preparesAll: me.apps.includes('contracts-packing') });

  const viewer = () => ({ email: me.email, isContractAdmin: Boolean(me.isContractAdmin), canSign: Boolean(me.canSign), isBoard: Boolean(me.isBoard) });
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const event = (c: Contract, action: string, comment: string | null = null): ContractEvent => ({
    at: now(), actorEmail: me.email, actorName: me.name, action, fromStatus: c.status, toStatus: c.status, comment,
  });
  const setup = (): ContractSetup => ({
    numberPreview: `${seq}-S-TT-2026`,
    owners: contractsReadOnly(me) || !(me.role === 'admin' || me.isContractAdmin || me.apps.includes('contracts') || me.apps.includes('contracts-for-others')) ? [] : me.isContractAdmin || me.apps.includes('contracts-for-others') ? [TRADER, ADMINISTRATION].map((p) => ({ email: p.email, name: p.name, initials: 'TT' })) : [{ email: me.email, name: me.name, initials: 'TT' }],
    me: { ...viewer(), preparesPacking: me.apps.includes('contracts-packing'), signsPacking: me.apps.includes('contracts-sign') || me.apps.includes('contracts-packing-sign') || Boolean(me.isBoard), viewsAll: viewsAllContracts(me), readOnly: contractsReadOnly(me), filesHidden: contractFilesHidden(me), archivePdf: downloadsArchivePdf(me) },
  } as ContractSetup);

  // public.notifications as PostgREST answers it: the filters the bell and the Notifications page use (eq, is, gte,
  // lt, in), order, limit, a count in Content-Range, and PATCH of read_at / resolved_at.
  const notifications: NotificationItem[] = [];
  const notificationWrites: { filter: string; body: Record<string, unknown> }[] = [];
  const notificationsRest = (route: Route, url: URL) => {
    const request = route.request();
    const value = (raw: string) => (raw === 'true' ? true : raw === 'false' ? false : raw === 'null' ? null : raw);
    let rows = notifications.filter((n) => [...url.searchParams].every(([key, filter]) => {
      if (['select', 'order', 'limit', 'offset'].includes(key)) return true;
      const [op, ...rest] = filter.split('.');
      const arg = rest.join('.');
      const field = (n as unknown as Record<string, unknown>)[key];
      if (op === 'eq') return field === value(arg);
      if (op === 'is') return arg === 'null' ? field === null : field === value(arg);
      if (op === 'gte') return typeof field === 'string' && field >= arg;
      if (op === 'lt') return typeof field === 'string' && field < arg;
      if (op === 'in') return arg.replace(/^\(|\)$/g, '').split(',').map((v) => v.replace(/"/g, '')).includes(String(field));
      return true;
    }));
    if (request.method() === 'PATCH') {
      const body = request.postDataJSON() as Record<string, unknown>;
      notificationWrites.push({ filter: url.search, body });
      rows.forEach((n) => Object.assign(n, body));
      return route.fulfill({ status: 204, body: '' });
    }
    const order = url.searchParams.get('order');
    if (order) {
      const [field, dir] = order.split('.');
      rows = [...rows].sort((a, b) => String((a as unknown as Record<string, unknown>)[field] ?? '').localeCompare(String((b as unknown as Record<string, unknown>)[field] ?? '')) * (dir === 'desc' ? -1 : 1));
    }
    const total = rows.length;
    const limit = Number(url.searchParams.get('limit') ?? rows.length);
    rows = rows.slice(0, limit);
    const headers = { 'content-range': `0-${Math.max(0, rows.length - 1)}/${total}`, 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' };
    if (request.method() === 'HEAD') return route.fulfill({ status: 200, headers, body: '' });
    return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(rows) });
  };

  // Supabase: the signed-in person's auth user and own profiles row; nothing else is used by these screens.
  await page.route('http://supabase.test/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/auth/v1/user') return json(route, { ...authUser(me), factors: mfa.factors });
    // Two-step verification (auth.mfa): enroll, challenge, verify (a new aal2 session) and unenroll.
    if (url.pathname === '/auth/v1/factors' && route.request().method() === 'POST') {
      const factor = { id: `factor-${mfa.factors.length + 1}`, factor_type: 'totp' as const, status: 'unverified' as const, friendly_name: 'Authenticator' };
      mfa.factors.push(factor);
      return json(route, { id: factor.id, type: 'totp', friendly_name: factor.friendly_name, totp: { qr_code: '<svg xmlns="http://www.w3.org/2000/svg"/>', secret: 'E2ESECRETBASE32', uri: 'otpauth://totp/test' } });
    }
    const factorPath = /^\/auth\/v1\/factors\/([^/]+)(?:\/(challenge|verify))?$/.exec(url.pathname);
    if (factorPath) {
      const [, id, step] = factorPath;
      if (route.request().method() === 'DELETE') {
        mfa.factors = mfa.factors.filter((f) => f.id !== id);
        return json(route, { id });
      }
      if (step === 'challenge') return json(route, { id: 'challenge-1', type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 300 });
      if (step === 'verify') {
        const code = String((route.request().postDataJSON() as { code?: string }).code ?? '');
        mfa.codes.push(code);
        if (code !== '123456') return json(route, { code: 'mfa_verification_failed', msg: 'Invalid TOTP code entered' }, 422);
        mfa.factors = mfa.factors.map((f) => (f.id === id ? { ...f, status: 'verified' as const } : f));
        return json(route, { ...sessionFor(me, 'aal2'), user: { ...authUser(me), factors: mfa.factors } });
      }
    }
    if (url.pathname.startsWith('/rest/v1/profiles')) {
      const row = { id: userId(me), full_name: me.name, role: me.role, apps: me.apps, avatar_path: null, department: me.department ?? '' };
      const single = (route.request().headers().accept ?? '').includes('vnd.pgrst.object');
      return json(route, single ? row : [row]);
    }
    if (url.pathname === '/rest/v1/notifications') return notificationsRest(route, url);
    if (url.pathname.startsWith('/rest/v1/')) return json(route, []);
    if (url.pathname.startsWith('/realtime/')) return route.abort();
    return json(route, {});
  });

  // Files from signed links: a tiny PDF or PNG, whatever the name says.
  await page.route('http://files.test/**', (route) => route.request().url().endsWith('.png')
    ? route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64') })
    : route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4\n%%EOF\n' }));

  // The CVs of Recruitment: a real two-page PDF, read by the page itself for the preview (from another origin, like storage).
  await page.route('http://files.test/recruitment/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/pdf',
      headers: { 'access-control-allow-origin': '*' },
      body: fakePdf([['Curriculum Vitae', 'Sample Candidate, Rzeszow', '2023-2026  Sales Specialist, Example Foods', '2021-2023  Junior Buyer, Sample Trade', 'English C1, German B2'], ['Education', 'MSc Economics, Example University']]),
    }));

  // Images of e-mail signatures (logo, icons) link to the Intranet's production address: a tiny PNG here.
  await page.route('https://nutripartners.vercel.app/signature/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64') }));

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.searchParams.get('resource') === 'interview-answer') {
      const answer = interviewAnswer(recruitment, request, url);
      return json(route, answer.body, answer.status ?? 200);
    }
    if (url.searchParams.get('resource') === 'dashboard') {
      if (url.searchParams.get('widget') === 'meetings') {
        const answer = meetingsAnswer(clientMeetings, request, meetingViewer());
        return json(route, answer.body, answer.status ?? 200);
      }
      // Labels of events (9.12.2026), as the server: only with "Manage calendar labels" (administrators too).
      if (url.searchParams.get('widget') === 'labels') {
        if (!managesCalendarLabels(me)) return json(route, { error: 'You are not allowed to manage the labels of calendar events.' }, 403);
        const body = request.postDataJSON() as Record<string, unknown>;
        if (request.method() === 'DELETE') {
          labels.splice(labels.findIndex((l) => l.id === body.id), 1);
          return json(route, { ok: true });
        }
        try {
          const clean = cleanLabel(body);
          if (labels.some((l) => l.id !== body.id && l.name.toLowerCase() === clean.name.toLowerCase())) return json(route, { error: 'A label with this name already exists.' }, 409);
          if (request.method() === 'PATCH') {
            const label = labels.find((l) => l.id === body.id)!;
            Object.assign(label, clean);
            return json(route, { label });
          }
          const label = { id: `a1b2c3d4-0000-4000-8000-${String(labels.length + 1).padStart(12, '0')}`, ...clean };
          labels.push(label);
          return json(route, { label }, 201);
        } catch (error) {
          return json(route, { error: (error as Error).message }, 400);
        }
      }
      // Add event / delete an event added here (calendar widget), as the server: only with "Add calendar events".
      const editor = addsCalendarEvents({ role: me.role, apps: me.apps, department: null });
      // Edit event: the form of an event added here, and saving it (the server replaces the event in Google).
      const wanted = url.searchParams.get('event');
      if (request.method() === 'GET' && wanted && isGoogleEvent(wanted)) {
        if (me.role !== 'admin') return json(route, { error: 'Only administrators can change events made in Google Calendar here.' }, 403);
        const e = { ...googleEvent(wanted, dayOf(new Date())), ...google.edits.get(wanted) };
        return json(route, { id: wanted, form: eventForm({ ...e, description: e.description ?? null, guests: [] }), fromGoogle: true });
      }
      if (request.method() === 'GET' && wanted) {
        const form = saved.get(wanted);
        if (!editor || !form) return json(route, { error: 'Only events added here can be changed here.' }, editor ? 404 : 403);
        const guests = added.find((e) => e.id === wanted)?.guests?.map((g) => g.id) ?? [];
        return json(route, { id: wanted, form: eventForm({ ...form, guests }) });
      }
      // The clashes of an event or of leave before saving (30.12.2026): the meetings with clients of the people.
      if (request.method() === 'POST' && (request.postDataJSON() as { action?: string }).action === 'check') {
        return json(route, eventCheck(clientMeetings, request.postDataJSON() as Record<string, unknown>, meetingViewer()));
      }
      // An invited person's answer (9.12.2026), as the server: anyone invited, also without "Add calendar events".
      if (request.method() === 'POST' && (request.postDataJSON() as { action?: string }).action === 'respond') {
        const body = request.postDataJSON() as { id: string; response: CalendarGuest['response'] };
        const item = added.find((e) => e.id === body.id);
        const guest = item?.guests?.find((g) => g.id === userId(me));
        if (!item || !guest) return json(route, { error: 'You are not invited to this event.' }, 403);
        guest.response = body.response;
        return json(route, { ok: true, response: body.response, guests: item.guests });
      }
      if (request.method() === 'PATCH' && isGoogleEvent((request.postDataJSON() as { id: string }).id)) {
        const body = request.postDataJSON() as { id: string };
        if (me.role !== 'admin') return json(route, { error: 'Only administrators can change events made in Google Calendar here.' }, 403);
        try {
          const e = cleanEvent(body);
          google.edits.set(body.id, { title: e.title, start: e.start, end: e.end, allDay: e.allDay, location: e.location, description: e.description, everyone: e.everyone, label: e.label });
          return json(route, { event: { ...googleEvent(body.id, dayOf(new Date())), ...google.edits.get(body.id) } });
        } catch (error) {
          return json(route, { error: (error as Error).message }, 400);
        }
      }
      if (request.method() === 'PATCH') {
        const body = request.postDataJSON() as { id: string };
        const index = added.findIndex((e) => e.id === body.id);
        if (!editor || index < 0) return json(route, { error: 'Only events added here can be changed here.' }, 404);
        try {
          const e = cleanEvent(body);
          saved.set(body.id, e);
          const ids = cleanGuests((body as { guests?: unknown }).guests);
          const guests = ids === undefined ? added[index].guests : guestsOf(ids, added[index].guests);
          added[index] = { ...added[index], guests, title: e.title, start: e.start, end: e.end, allDay: e.allDay, location: e.location, description: e.description, everyone: e.everyone, label: e.label, ...(e.recurrence ? { recurring: true } : { recurring: undefined }) };
          return json(route, { event: added[index] });
        } catch (error) {
          return json(route, { error: (error as Error).message }, 400);
        }
      }
      if (request.method() === 'POST' || request.method() === 'DELETE') {
        if (!addsCalendarEvents({ role: me.role, apps: me.apps, department: null })) return json(route, { error: 'You are not allowed to add events to the company calendar.' }, 403);
        if (request.method() === 'DELETE') {
          const { id } = request.postDataJSON() as { id: string };
          if (isGoogleEvent(id)) {
            if (me.role !== 'admin') return json(route, { error: 'Only administrators can change events made in Google Calendar here.' }, 403);
            google.deleted.add(id);
            return json(route, { ok: true });
          }
          added.splice(added.findIndex((e) => e.id === id), 1);
          return json(route, { ok: true });
        }
        try {
          const e = cleanEvent(request.postDataJSON());
          const ids = cleanGuests((request.postDataJSON() as { guests?: unknown }).guests) ?? [];
          const item: CalendarItem = { id: `event-added-${added.length + 1}`, guests: guestsOf(ids), kind: 'event', title: e.title, detail: null, start: e.start, end: e.end, allDay: e.allDay, location: e.location, description: e.description, everyone: e.everyone, label: e.label, addedBy: me.name, canDelete: true, ...(e.recurrence ? { recurring: true } : {}) };
          added.push(item);
          saved.set(item.id, e);
          return json(route, { event: item }, 201);
        } catch (error) {
          return json(route, { error: (error as Error).message }, 400);
        }
      }
      if (url.searchParams.get('widget') === 'results') return json(route, { ...resultsAnswer(clientMeetings, url, meetingViewer()), ...(url.searchParams.get('view') === 'page' ? { commission: myCommissionOf(commissions) } : {}) });
      if (url.searchParams.get('widget') === 'team') return json(route, TEAM_RESULTS);
      const answer = dashboard(url, me, added, labels, google);
      if (url.searchParams.get('widget') === 'calendar') {
        const week = answer as CalendarWeek;
        week.canAddMeeting = addsClientMeetings({ role: me.role, department: me.department ?? null });
        week.items = [...week.items, ...meetingItemsOf(clientMeetings, meetingViewer(), week.from, week.days ?? 7)];
      }
      if (url.searchParams.get('widget') === 'calendar') {
        // The ends of documents from Employee files, with their label "HR".
        const week = answer as CalendarWeek;
        const ends = employeeFileEnds(employeeFiles, me, backend.people, week.from, shiftDay(week.from, (week.days ?? 7) - 1), [HR_LABEL]);
        if (ends.length) return json(route, { ...week, labels: [...(week.labels ?? []), HR_LABEL], items: [...week.items, ...ends] });
      }
      return json(route, answer);
    }
    if (url.searchParams.get('resource') === 'door-codes') {
      const answer = await doorCodesAnswer(doorCodes, request, url, { ...me, id: userId(me) }, challenges, backend.people.map((p) => ({ id: p.id, name: p.name ?? p.email })));
      return json(route, answer.body, answer.status ?? 200);
    }
    if (url.searchParams.get('resource') === 'recruitment') {
      const answer = recruitmentAnswer(recruitment, request, url, { ...me, id: userId(me) });
      return json(route, answer.body, answer.status ?? 200);
    }
    if (url.searchParams.get('resource') === 'ai-costs') {
      const answer = aiCostsAnswer(aiCosts, request, me);
      return json(route, answer.body, answer.status ?? 200);
    }
    if (url.searchParams.get('resource') === 'onboarding') {
      const answer = onboardingAnswer(onboarding, request, url, { ...me, id: userId(me) }, backend.people.map((p) => ({ id: p.id, name: p.name ?? p.email })));
      return json(route, answer.body, answer.status ?? 200);
    }
    if (url.searchParams.get('resource') === 'employee-files') {
      const heldBy = (id: string) => onboarding.equipment.filter((e) => e.holderId === id && e.status === 'assigned').map(({ id: device, type, model, code, serial }) => ({ id: device, type, model, code, serial }));
      const answer = employeeFilesAnswer(employeeFiles, request, url, me, backend.people, deactivated, heldBy);
      return json(route, answer.body, answer.status ?? 200);
    }
    if (url.searchParams.get('resource') === 'downloads') {
      const answer = downloadsAnswer(downloads, request, url, me);
      return json(route, answer.body, answer.status ?? 200);
    }
    if (url.searchParams.get('resource') === 'commissions') {
      const answer = commissionsAnswer(commissions, request, url, me);
      return json(route, answer.body, answer.status ?? 200);
    }
    if (url.searchParams.get('resource') === 'tool-invoices') {
      const answer = toolInvoicesAnswer(toolInvoices, request, url, me);
      return json(route, answer.body, answer.status ?? 200);
    }
    // The person's own home page (api/_lib/homeLayout.ts).
    if (url.searchParams.get('resource') === 'home-layout') {
      if (request.method() === 'PUT') {
        const body = request.postDataJSON() as { device: Device; layout: unknown; everywhere?: boolean };
        const layout = cleanLayout(body.layout);
        for (const device of body.everywhere ? DEVICES : [body.device]) {
          if (layout) backend.homeLayouts[device] = layout;
          else delete backend.homeLayouts[device];
        }
      }
      return json(route, { layouts: backend.homeLayouts });
    }
    // E-mail signature (api/_lib/emailSignature.ts): one's own or anyone's, from the Team profile and stored choices.
    if (url.searchParams.get('resource') === 'signature') {
      const body = request.method() === 'PUT' ? (request.postDataJSON() as { id?: string; choices?: SignatureChoices }) : null;
      const target = (body ? body.id : url.searchParams.get('user')) || userId(me);
      const p = backend.people.find((x) => x.id === target);
      const person: SignaturePerson = {
        name: p?.name ?? me.name, email: p?.email ?? me.email, jobTitle: p?.jobTitle ?? null, department: p?.department ?? null, phone: p?.phone ?? null,
        mobile: p?.mobile ?? null, linkedin: p?.linkedin ?? null, officeAddress: null, photoUrl: null,
      };
      if (body) {
        accountChanges.push({ url: `${url.pathname}?resource=signature`, body: body as Record<string, unknown> });
        signatures.set(target, choicesToKeep(person, cleanSignatureChoices(body.choices)));
      }
      const choices = signatures.get(target) ?? {};
      return json(route, { person, choices, signature: buildSignature(person, choices), photoMissing: false });
    }
    if (url.searchParams.get('resource') === 'quotes') return json(route, { quotes: [{ text: 'Keep going.', author: 'Test Author' }], source: 'zenquotes' });
    if (url.pathname === '/api/news') {
      return json(route, {
        posts: [{ id: 'post-1', title: 'Team breakfast', excerpt: '', author: null, createdAt: '2026-11-20T08:00:00Z', cover: null, imageCount: 0, likeCount: 2, commentCount: 1, likedByMe: false }],
        nextCursor: null, canPublish: false, isAdmin: false,
      });
    }
    // Contact files (api/_lib/contacts.ts): the link, then the file, made by the same code as the server's.
    if (url.pathname === '/api/people' && url.searchParams.get('resource') === 'contacts') {
      const active = backend.people.filter((p) => !deactivated.has(p.id));
      if (request.method() === 'POST') {
        const { id } = request.postDataJSON() as { id?: string };
        if (id && !active.some((p) => p.id === id)) return json(route, { error: 'This person no longer has an account.' }, 404);
        return json(route, { url: `/api/people?resource=contacts&who=${id ?? 'all'}` });
      }
      const who = url.searchParams.get('who');
      const people = active.filter((p) => who === 'all' || p.id === who);
      const name = who === 'all' ? 'Nutri Partners contacts' : people[0].name!;
      return route.fulfill({ contentType: 'text/vcard', headers: { 'content-disposition': `inline; filename="${vcardFileName(name)}"` }, body: people.map((p) => vcard(p)).join('') });
    }
    if (url.pathname === '/api/people' && !url.searchParams.has('resource') && request.method() === 'GET') {
      return json(route, { people: backend.people.filter((p) => !deactivated.has(p.id)), offices: doorCodes.offices.map((o) => ({ id: o.id, name: o.name, address: '' })), me: userId(me) });
    }
    // Add user: what the wizard may offer (administrators and "Create user accounts").
    if (url.pathname === '/api/admin/users' && url.searchParams.get('resource') === 'new-user') {
      if (me.role !== 'admin' && !me.apps.includes('create-users')) return json(route, { error: 'Only administrators and people allowed to create user accounts can do this.' }, 403);
      return json(route, { mailboxDomains, knowledgeBase: true, microsoftDomains, microsoftAccountDomain: 'company.onmicrosoft.com' });
    }
    if (url.pathname === '/api/admin/users' && url.searchParams.get('resource') === 'new-user-microsoft') {
      return json(route, { licenses: microsoftLicenses });
    }
    // User management: everyone in Team as accounts; an administrator (Pia, Bo) is shown as one.
    if (url.pathname === '/api/admin/users' && !url.searchParams.has('resource')) {
      if (request.method() === 'GET') {
        if (url.searchParams.has('history')) return json(route, { events: profileEvents.filter((e) => e.profileId === url.searchParams.get('history')).reverse() });
        const admins = [BOARD, PARTNER].map((p) => p.email);
        return json(route, {
          users: backend.people.map((p) => ({
            id: p.id, email: p.email, full_name: p.name, role: admins.includes(p.email) ? 'admin' : 'user', apps: accountApps.get(p.email) ?? [], created_at: now(),
            documents: 0, status: deactivated.has(p.id) ? 'deactivated' : 'active', last_sign_in_at: null, profile: p, manager_id: p.managerId,
            start_date: starts.get(p.id)?.startDate ?? null, buddy_id: starts.get(p.id)?.buddyId ?? null, mfa: mfa.accounts.has(p.email),
          })),
          mailboxDomains,
        });
      }
      const body = request.postDataJSON() as Record<string, unknown>;
      accountChanges.push({ url: url.pathname, body });
      const person = backend.people.find((p) => p.id === body.id);
      // As the server: the buddy must have an active account; a change of the first day or buddy is kept and noted.
      if (typeof body.buddyId === 'string' && (deactivated.has(body.buddyId) || !backend.people.some((p) => p.id === body.buddyId))) return json(route, { error: 'The buddy must have an active account.' }, 400);
      if (person) {
        const start = { startDate: null, buddyId: null, ...starts.get(person.id) };
        const note = (action: string, to: string | null) => profileEvents.push({ profileId: person.id, id: String(profileEvents.length + 1), action, details: { to }, createdAt: now(), actor: me.name });
        if ('startDate' in body) note('start_date', (start.startDate = body.startDate as string | null));
        if ('buddyId' in body) {
          start.buddyId = body.buddyId as string | null;
          note('buddy', backend.people.find((p) => p.id === start.buddyId)?.name ?? null);
        }
        starts.set(person.id, start);
      }
      if (person && 'managerId' in body) person.managerId = (body.managerId as string | null) ?? null;
      if (person && Array.isArray(body.apps)) accountApps.set(person.email, body.apps as AppId[]);
      if (person && body.resetMfa) mfa.accounts.delete(person.email);
      // Add user: a new account, with a company mailbox when asked (the password made "by dhosting").
      if (request.method() === 'POST') {
        const box = body.mailbox as { phone?: string; knowledgeBase?: boolean } | undefined;
        const ms = body.microsoft as { license?: string } | undefined;
        if (backend.people.some((p) => p.email === body.email)) return json(route, { error: 'A user with this address already exists.' }, 400);
        return json(route, {
          user: { id: '00000000-0000-4000-8000-00000000e001' },
          invited: body.invite !== false,
          mailbox: box ? { status: 'created', password: 'Mbx-Test-Pass-42', sms: Boolean(box.phone) } : null,
          knowledgeBase: box?.knowledgeBase ? { status: 'connected' } : null,
          microsoft: ms ? { status: 'created', login: `${String(body.email).split('@')[0]}@company.onmicrosoft.com`, password: 'Ms-Test-Pass-42', license: microsoftLicenses.find((l) => l.id === ms.license && l.free)?.name ?? null, waiting: microsoftLicenses.find((l) => l.id === ms.license && !l.free)?.name ?? null, warning: null } : null,
          hubspot: body.hubspot === true ? (hubspotOwners.includes(String(body.email)) ? 'exists' : 'requested') : null,
          onboarding: onboardingAccount(onboarding, body, { ...me, id: userId(me) }, '00000000-0000-4000-8000-00000000e001'),
        }, 201);
      }
      return json(route, { user: { id: body.id } });
    }
    // Company mailbox on dhosting: one's own, or (admins, "Edit user profiles") anyone's. The size: administrators any,
    // Administration up to 10 GB, above that a request an administrator approves (api/_lib/companyMailbox.ts).
    if (url.searchParams.get('resource') === 'company-mailbox') {
      const body = request.method() === 'PUT' ? (request.postDataJSON() as { user?: string; size?: string; decision?: string }) : null;
      const target = (body ? body.user : url.searchParams.get('user')) || userId(me);
      const email = backend.people.find((p) => p.id === target)?.email ?? me.email;
      const changer = sizeChanger({ role: me.role, apps: me.apps, department: me.department ?? null });
      const own = target === userId(me);
      const answer = () => {
        const box = companyMailboxes.get(email);
        const pending = sizeRequests.get(target);
        return {
          available: Boolean(box),
          email,
          usage: box ? { ...box, status: 'Active' } : null,
          canChange: Boolean(box) && Boolean(changer) && !(changer === 'administration' && own),
          maxSize: changer === 'administration' ? '10' : null,
          pending: box && pending && !(own && changer !== 'admin') ? { size: pending.size, requestedBy: pending.by, at: now() } : null,
          canDecide: Boolean(box) && changer === 'admin',
        };
      };
      const setSize = (size: string) => {
        const box = companyMailboxes.get(email);
        if (box) Object.assign(box, size === 'unlimited' ? { quotaMb: null, unlimited: true } : { quotaMb: Number(size) * 1024, unlimited: false });
        sizeRequests.delete(target);
      };
      if (body) {
        if (!changer) return json(route, { error: 'Only administrators and Administration change mailbox sizes.' }, 403);
        mailboxSizeChanges.push(body);
        if (body.decision) {
          if (changer !== 'admin') return json(route, { error: 'Only administrators approve bigger mailboxes.' }, 403);
          const pending = sizeRequests.get(target);
          if (!pending) return json(route, { error: 'There is no request waiting for this mailbox.' }, 409);
          if (body.decision === 'approve') setSize(pending.size);
          else sizeRequests.delete(target);
        } else if (changer === 'administration' && (body.size === 'unlimited' || Number(body.size) > 10)) {
          sizeRequests.set(target, { size: String(body.size), by: me.name });
        } else setSize(String(body.size));
      }
      return json(route, answer());
    }
    // Mailbox in the knowledge base: administrators see the team's mailboxes and can read
    // the history of a shared one, in two parts (as the server does when its time runs out), with the password "secret".
    if (url.searchParams.get('resource') === 'mailbox') {
      if (request.method() === 'GET' && url.searchParams.get('view') === 'all') {
        if (me.role !== 'admin') return json(route, { error: 'Only administrators can do this.' }, 403);
        const box = (mailbox: string, owner: string | null) => ({ mailbox, owner, team: null, source: 'manual', status: 'connected', connectedAt: null, historySince: null, mailsIn: 3, mailsOut: 1, lastInAt: now(), lastOutAt: now() });
        return json(route, { mailboxes: [box('office@example.com', null), box('purchase@example.com', 'Ada Admin'), box('sales@example.com', null)] });
      }
      if (request.method() === 'POST' && url.searchParams.get('action') === 'shared-history') {
        const body = request.postDataJSON() as { mailbox: string; password: string; since: string; cursor: unknown };
        sharedHistory.push(body);
        if (body.password !== 'secret') return json(route, { error: 'The mail server did not accept this password. Use the password you sign in to your company e-mail with.' }, 400);
        const first = !body.cursor;
        return json(route, { mailbox: body.mailbox, history: first ? { done: false, saved: 20, read: 25, files: 2, cursor: { folder: 'in', uid: 40 } } : { done: true, saved: 5, read: 5, files: 1, cursor: null } });
      }
      // One's own card: a mailbox connected by an administrator (nothing to do there).
      return json(route, { mailbox: me.email, source: 'manual', status: 'connected', stopped: false, historySince: null, connectedAt: null, mailsIn: 0, mailsOut: 0, lastInAt: now(), lastOutAt: null, waitingForAi: 0 });
    }
    if (url.pathname === '/api/people' && request.method() === 'PATCH') {
      const body = request.postDataJSON() as Record<string, unknown>;
      accountChanges.push({ url: url.pathname, body });
      const person = backend.people.find((p) => p.id === body.id);
      if (person) Object.assign(person, { jobTitle: body.jobTitle ?? person.jobTitle, mobile: body.mobile ?? person.mobile });
      return json(route, { person });
    }
    if (url.searchParams.get('resource') === 'client-transfers') {
      const v = lookupViewer();
      if (request.method() === 'GET') {
        const id = url.searchParams.get('company');
        if (id !== null) {
          const company = hubspotCompanies.get(Number(id)) ?? null;
          if (company) company.open = clientTransfers.find((t) => t.companyId === company.companyId && ['pending', 'approved'].includes(t.status)) ?? null;
          return json(route, { company, problem: requestProblem(company, me, handsOver()) });
        }
        const mine = url.searchParams.get('mine');
        if (mine !== null) {
          if (!handsOver()) return json(route, { error: 'You cannot hand over clients. Ask your administrator.' }, 403);
          // As contracts_api.transfer_my_companies: one's own companies by name, with the open move.
          const companies = [...hubspotCompanies.values()]
            .filter((c) => c.ownerEmail === me.email && c.companyName.toLowerCase().includes(mine.trim().toLowerCase()))
            .map((c) => ({ ...c, open: clientTransfers.find((t) => t.companyId === c.companyId && ['pending', 'approved'].includes(t.status)) ?? null }))
            .sort((a, b) => a.companyName.localeCompare(b.companyName));
          const owners = backend.people.filter((p) => p.email !== me.email && hubspotOwners.includes(p.email)).map((p) => ({ email: p.email, name: p.name ?? p.email }));
          return json(route, { total: companies.length, companies, owners });
        }
        return json(route, {
          transfers: clientTransfers.filter((t) => seesTransfer(t, v)).map((t) => ({ ...t, canDecide: canDecideTransfer(t, v) })),
          decider: v.isAdmin || v.isContractAdmin || v.manages.length > 0,
          canHandover: handsOver(),
        });
      }
      const body = request.postDataJSON() as Record<string, unknown>;
      clientTransferPosts.push(body);
      if (body.action === 'request') {
        const company = hubspotCompanies.get(Number(body.hubspotCompanyId));
        const reason = cleanReason(body.reason);
        if (!company || 'error' in reason) return json(route, { error: 'error' in reason ? reason.error : 'Unknown company.' }, 400);
        const t: ClientTransfer = {
          id: `00000000-0000-4000-8000-${String(clientTransfers.length + 1).padStart(12, '0')}`, contractId: null, source: 'owner-lookup',
          companyId: company.companyId, companyName: company.companyName, fromEmail: company.ownerEmail ?? '', fromName: company.ownerName ?? 'No owner',
          toEmail: me.email, toName: me.name, reason: reason.reason, status: 'pending', requestedByName: me.name, requestedAt: now(),
          decidedByName: null, decidedAt: null, decisionComment: null, processedAt: null, error: null,
        };
        clientTransfers.unshift(t);
        return json(route, { transfer: t });
      }
      if (body.action === 'handover') {
        const ids = cleanHandoverIds(body.hubspotCompanyIds);
        const to = backend.people.find((p) => p.email === body.toEmail && p.email !== me.email && hubspotOwners.includes(p.email));
        if (!handsOver() || 'error' in ids || !to) return json(route, { error: 'error' in ids ? ids.error : 'Choose the new owner from the list.' }, 400);
        const moved: ClientTransfer[] = [];
        const skipped: { hubspotCompanyId: number; error: string }[] = [];
        for (const id of ids.ids) {
          const company = hubspotCompanies.get(id);
          if (!company || company.ownerEmail !== me.email) { skipped.push({ hubspotCompanyId: id, error: 'You can hand over only your own clients.' }); continue; }
          if (clientTransfers.some((t) => t.companyId === company.companyId && ['pending', 'approved'].includes(t.status))) { skipped.push({ hubspotCompanyId: id, error: 'A request to move this client is already open.' }); continue; }
          const t: ClientTransfer = {
            id: `00000000-0000-4000-8000-${String(clientTransfers.length + 1).padStart(12, '0')}`, contractId: null, source: 'handover',
            companyId: company.companyId, companyName: company.companyName, fromEmail: me.email, fromName: me.name,
            toEmail: to.email, toName: to.name ?? to.email, reason: String(body.reason ?? '').trim(), status: 'approved', requestedByName: me.name, requestedAt: now(),
            decidedByName: me.name, decidedAt: now(), decisionComment: null, processedAt: null, error: null,
          };
          clientTransfers.unshift(t);
          moved.push(t);
        }
        return json(route, { moved, skipped });
      }
      const t = clientTransfers.find((x) => x.id === body.id);
      if (!t || !canDecideTransfer(t, v)) return json(route, { error: 'Only administration or the trader\'s manager can decide on this request.' }, 403);
      Object.assign(t, { status: body.approve ? 'approved' : 'rejected', decidedByName: me.name, decidedAt: now(), decisionComment: (body.comment as string) || null });
      return json(route, { transfer: t });
    }
    if (url.searchParams.get('resource') === 'regulatory') {
      const view = url.searchParams.get('view') ?? 'board';
      if (view === 'changes') return json(route, { changes: [] });
      if (view === 'laws') return json(route, { ready: true, checkedAt: '2026-12-28T05:45:00Z', acts: REG_LAWS });
      if (view === 'product') {
        // As contracts_api.regulatory_product: all contracts for whole-archive readers, otherwise the viewer's own.
        const r = regulatory.get(Number(url.searchParams.get('id')));
        if (!r) return json(route, { error: 'No such product.' }, 404);
        const all = productContracts.get(r.productId) ?? [];
        const shown = all.filter((c) => seesWholeArchive(me) || c.ownerEmail === me.email);
        return json(route, {
          ready: true,
          card: {
            productId: r.productId, product: r.product, category: 'Tea & Botanicals', enovaCode: null, cnCode: null, status: r.status, note: r.note, checkedAt: r.checkedAt,
            items: r.items.map((i, n) => ({ id: 900 + n, substance: i.substance, part: i.part, status: i.status, note: i.note, source: i.source, legalBasis: null, url: null, reason: i.reason })),
            contracts: shown.map((c) => ({ id: c.id, inHub: c.inHub, type: c.type, status: c.status, date: c.date, quantityKg: c.quantityKg, company: c.company, trader: c.trader })),
            otherContracts: all.length - shown.length,
            reasons: [...contracts.values()]
              .filter((c) => (c.data as { regulatory?: { products: { productId: number }[] } }).regulatory?.products.some((p) => p.productId === r.productId))
              .filter((c) => seesWholeArchive(me) || c.ownerEmail === me.email)
              .map((c) => ({ contractId: c.id, owner: c.ownerName, date: c.submissionDate, reason: (c.data as { regulatory: { reason: string } }).regulatory.reason })),
            history: productHistory.get(r.productId) ?? [],
            // As the server: the board is for Purchase and administrators only.
            tickets: me.role === 'admin' || me.apps.includes('purchase') ? productTickets.get(r.productId) ?? [] : null,
          },
        });
      }
      if (view === 'suggest') {
        return json(route, { latinName: 'Camellia sinensis', plantPart: 'leaf', standardisation: '98% L-theanine', note: 'Ask whether it is made by fermentation.' });
      }
      if (view === 'restrictions') {
        return json(route, {
          restrictions: [
            { id: 1, substance: 'Yohimbe bark and its preparations (Pausinystalia yohimbe)', status: 'forbidden', note: 'Prohibited in food (Annex III Part A)', legalBasis: 'Reg. (EC) 1925/2006 Annex III Part A, added by Reg. (EU) 2019/650', source: 'eu_annex3', url: 'https://eur-lex.europa.eu/eli/reg/2006/1925' },
            { id: 2, substance: 'Kava (Piper methysticum)', status: 'forbidden', note: 'Prohibited in food in Poland', legalBasis: 'Dz.U. 2024 poz. 420, annex item 9', source: 'pl_national', url: 'https://eli.gov.pl/eli/DU/2024/420/ogl' },
          ],
        });
      }
      if (view === 'search' || view === 'assess') {
        const q = (url.searchParams.get('q') ?? '').trim();
        const entries = REG_ENTRIES.filter((e) => q.length >= 2 && [e.substance, ...e.aliases].some((n) => n.toLowerCase().includes(q.toLowerCase())));
        const items = entries.map((e) => ({ id: e.id, substance: e.substance, part: e.part, status: e.status, note: e.note, source: e.source, legalBasis: e.legalBasis, url: e.url, direct: true }));
        if (view === 'search') {
          const products = [...regulatory.values()].filter((r) => q.length >= 2 && r.product.toLowerCase().includes(q.toLowerCase())).map((r) => ({ ...r, category: 'Tea & Botanicals', enovaCode: null, cnCode: null }));
          return json(route, { query: q, items, products, updatedAt: '2026-12-11T14:45:00Z' });
        }
        return json(route, {
          query: q,
          status: 'pending',
          summary: 'The sources do not list this name. Treat it as not allowed until the supplier confirms the species and the part used.',
          items: [],
          askSupplier: ['What is the Latin name of the species?', 'Which part of the plant is used?'],
        });
      }
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      const status = url.searchParams.get('status');
      const all = [...regulatory.values()].filter((r) => !q || r.product.toLowerCase().includes(q));
      const counts: Record<string, number> = {};
      for (const r of all) counts[r.status] = (counts[r.status] ?? 0) + 1;
      const items = all.filter((r) => !status || status === 'all' || r.status === status).map((r) => ({ ...r, category: 'Tea & Botanicals', sold12m: 2 }));
      return json(route, { counts, total: items.length, items, updatedAt: '2026-12-11T14:45:00Z' });
    }
    if (url.searchParams.get('resource') !== 'contracts') return json(route, request.method() === 'GET' ? {} : { ok: true });

    if (request.method() === 'GET') {
      const view = url.searchParams.get('view');
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      switch (view) {
        case 'setup': return json(route, setup());
        case 'companies': return json(route, { companies: [] });
        case 'regulatory':
          return json(route, { products: (url.searchParams.get('ids') ?? '').split(',').map(Number).map((id) => regulatory.get(id)).filter(Boolean) });
        case 'clientOwner': {
          const found = otherOwner(url.searchParams.get('type') ?? 'S', url.searchParams.get('name') ?? '', url.searchParams.get('owner') || me.email);
          return json(route, { clientOwner: found ? { name: found.name, companyName: url.searchParams.get('name') } : null });
        }
        case 'products': return json(route, { products: PRODUCTS.filter((p) => q && p.name.toLowerCase().includes(q)) });
        case 'cn': return json(route, { codes: q ? [{ kind: 'hs', code: '040410', label: 'Whey and modified whey' }] : [] });
        case 'drafts': return json(route, { drafts: [...drafts.values()].map((d) => ({ id: d.id, type: d.type, companyName: d.companyName, updatedAt: d.updatedAt })) });
        case 'draft': {
          const d = drafts.get(url.searchParams.get('id') ?? '');
          return d ? json(route, { draft: d }) : json(route, { error: 'No such draft.' }, 404);
        }
        case 'files': return json(route, { files: [] });
        case 'archive': {
          // Same rules as contracts_api.archive_list: a trader sees only their own old contracts, by name.
          const viewerName = archiveViewerName(me);
          const mine = ARCHIVE.filter((c) => viewerName === null || c.ownerName === viewerName);
          const type = url.searchParams.get('type');
          const owner = url.searchParams.get('owner');
          const year = Number(url.searchParams.get('year'));
          const items = mine.filter((c) => (!type || c.type === type) && (!owner || c.ownerName === owner)
            && (!year || c.submissionDate?.startsWith(String(year)))
            && (!q || [c.id, c.companyName, c.products].some((v) => v.toLowerCase().includes(q))));
          return json(route, { total: items.length, items, owners: [...new Set(mine.map((c) => c.ownerName))].sort(), years: [...new Set(mine.map((c) => Number(c.submissionDate?.slice(0, 4))))] });
        }
        case 'archiveOne': {
          const viewerName = archiveViewerName(me);
          const c = ARCHIVE.find((a) => a.id === url.searchParams.get('id') && (viewerName === null || a.ownerName === viewerName));
          return c ? json(route, { contract: contractFilesHidden(me) ? withoutFiles(archiveContract(c)) : archiveContract(c) }) : json(route, { error: 'There is no such contract in the intranet archive, or it belongs to another trader.' }, 404);
        }
        case 'packingLists': {
          const c = contracts.get(url.searchParams.get('id') ?? '');
          if (!c) return json(route, { error: 'No such contract.' }, 404);
          const lists = packingLists.filter((l) => l.contractId === c.id);
          // View contracts (read only): the packing lists without steps or signatures, as the server.
          if (contractsReadOnly(me)) return json(route, { lists, canCreate: false, can: {}, defaults: {}, signatures: {}, viewOnly: true });
          return json(route, {
            lists,
            canCreate: canCreatePacking(c, packingViewer()),
            can: Object.fromEntries(lists.map((l) => [l.id, packingActions(l, c, packingViewer())])),
            defaults: {},
            signatures: Object.fromEntries(lists.map((l) => [l.id, l.status === 'issued' ? files.signature : null])),
            signers: [SIGNER.name, PACKING_SIGNER.name],
          });
        }
        case 'deliveries': {
          // As contracts_api.deliveries (db/central/contracts_deliveries.sql): not cancelled, with packing lists.
          // Traders (10.12.2026): only their own contracts.
          const seesAllDeliveries = me.isContractAdmin || me.canSign || viewsAllContracts(me);
          const items = [...contracts.values()].filter((c) => c.status !== 'cancelled' && (seesAllDeliveries || c.ownerEmail === me.email)).map((c) => ({
            id: c.id, type: c.type, status: c.status, ownerName: c.ownerName, companyName: c.companyName, submissionDate: c.submissionDate, enovaOrder: c.enovaOrder,
            delivery: { incoterm: c.data.delivery.incoterm, city: c.data.delivery.city, country: c.data.delivery.country, dateFrom: c.data.delivery.dateFrom, dateTo: c.data.delivery.dateTo },
            party: { city: c.data.party.city, country: c.data.party.country },
            products: c.data.products.map((p) => ({ name: p.name, quantity: p.quantity, unit: p.unit })),
            packingLists: packingLists.filter((l) => l.contractId === c.id && l.status !== 'cancelled').map((l) => ({ id: l.id, status: l.status, data: l.data })),
            shipping: shipping.get(c.id) ?? null,
            // A few of contracts_api.search_fields.
            searchFields: [
              ...c.data.products.flatMap((p) => (p.notes ? [{ label: 'Product notes', value: p.notes }] : [])),
              { label: 'VAT ID', value: c.data.party.vatId },
              { label: 'Delivery instructions', value: c.data.delivery.instructions },
            ].filter((f) => f.value),
          }));
          return json(route, { items, scope: seesAllDeliveries ? 'all' : 'mine' });
        }
        case 'list': {
          if (url.searchParams.get('scope') === 'shipping') {
            const items = [...contracts.values()].filter((c) => c.type === 'S' && SHIPPING_STATUSES.includes(c.status));
            return json(route, { items, total: items.length });
          }
          // A month from the home page's Contracts widget: made that month (Polish time), of that type, not cancelled;
          // two more of that month come from the old intranet.
          const month = url.searchParams.get('month');
          if (month) {
            const type = url.searchParams.get('type');
            const items = [...contracts.values()].filter((c) => monthOf(new Date(c.createdAt)) === month && (!type || c.type === type) && c.status !== 'cancelled');
            return json(route, { items, total: items.length, intranet: 2 });
          }
          const words = searchWords(url.searchParams.get('q') ?? '');
          const items = [...contracts.values()].flatMap((c) => {
            const hit = searchHit(c, words);
            return hit.ok ? [{ ...c, ...(hit.match ? { match: hit.match } : {}) }] : [];
          });
          return json(route, { items, total: items.length });
        }
        case 'one': {
          const c = contracts.get(url.searchParams.get('id') ?? '');
          if (!c) return json(route, { error: 'No such contract.' }, 404);
          const transfer = transfers.get(c.id) ?? null;
          const ship = { shipping: shipping.get(c.id) ?? null, canEditShipping: editsShipping(me, c) };
          if (contractsReadOnly(me)) {
            return json(route, {
              contract: c, can: [], files: { terms: null, signature: null, scan: null }, path: { administration: [ADMINISTRATION.name], signers: [SIGNER.name], board: [BOARD.name] },
              transfer: null, transferCan: { request: false, decide: false }, viewOnly: true, ...ship,
            });
          }
          if (contractFilesHidden(me)) {
            return json(route, {
              contract: c, can: allowedActions(c, viewer()), files: { terms: null, signature: null, scan: null }, path: { administration: [ADMINISTRATION.name], signers: [SIGNER.name], board: [BOARD.name] },
              transfer: null, transferCan: { request: false, decide: false }, filesHidden: true, ...ship,
            });
          }
          return json(route, {
            contract: c, can: allowedActions(c, viewer()), files, path: { administration: [ADMINISTRATION.name], signers: [SIGNER.name], board: [BOARD.name] },
            transfer, transferCan: transferActions(c, transfer, transferViewer(transfer?.toEmail ?? c.ownerEmail)), ...ship,
          });
        }
        default: return json(route, { error: `Unknown view ${view}` }, 400);
      }
    }

    const body = request.postDataJSON() as Record<string, unknown>;
    posts.push(body);
    if (body.action === 'shipping') {
      // As contracts_api.shipping_set (db/central/contracts_shipping.sql), with an event in the history.
      const c = contracts.get(String(body.id));
      if (!c) return json(route, { error: 'No such contract.' }, 404);
      if (!editsShipping(me, c)) return json(route, { error: 'You cannot change the shipping details of this contract.' }, 403);
      const { shipping: input, problem } = cleanShipping(body.shipping);
      if (problem) return json(route, { error: problem }, 400);
      const saved: ShippingInfo = { ...input, customerPickup: c.type === 'S' && input.customerPickup, updatedBy: { email: me.email, name: me.name }, updatedAt: new Date().toISOString() };
      shipping.set(c.id, saved);
      c.events = [...(c.events ?? []), event(c, 'shipping', [saved.customerPickup ? 'Customer pickup' : '', input.trackingNumber, input.trackingLink, input.notes].filter(Boolean).join(' · '))];
      return json(route, { shipping: saved });
    }
    if (contractsReadOnly(me)) return json(route, { error: 'You can only view contracts.' }, 403);
    const action = String(body.action);
    if (action === 'create') {
      // The server validates the contract again: the same function, the same date.
      const { contract: input, problems } = cleanContract(body.contract);
      if (problems.length) return json(route, { error: problems[0].message, problems }, 400);
      const other = otherOwner(input.type, input.party.companyName, input.ownerEmail || me.email);
      if (other && !input.clientOwnerReason) return json(route, { error: `${input.party.companyName} is a client of ${other.name} in HubSpot. Write why you are making this contract.` }, 409);
      const clientOwner = other ? { ...other, companyId: 1, companyName: input.party.companyName, reason: input.clientOwnerReason ?? '' } : null;
      const reg = regulatoryNote(input.type, productIds(input.products).map((id) => regulatory.get(id)).filter((r): r is ProductRegulatory => Boolean(r)), input.regulatoryReason);
      if (reg === 'missing') return json(route, { error: 'Not allowed in the EU as food. Write why you are making this contract.' }, 409);
      const id = `${seq++}-${input.type}-TT-2026`;
      const amount = contractTotal(input.products);
      const c = sampleContract({
        id, type: input.type, currency: input.currency, companyName: input.party.companyName, amountNet: amount, amountEur: amount,
        boardRequired: amount > BOARD_THRESHOLD_EUR, factoring: input.payment.factoring, submissionDate: input.submissionDate,
        data: { party: input.party, products: input.products, delivery: input.delivery, payment: input.payment, documents: input.documents, ...(clientOwner ? { clientOwner } : {}), ...(reg ? { regulatory: reg } : {}) },
        ...(input.ownerEmail ? { ownerEmail: input.ownerEmail, ownerName: [TRADER, ADMINISTRATION].find((p) => p.email === input.ownerEmail)?.name ?? input.ownerEmail } : {}),
        createdByEmail: me.email,
      });
      c.events = [{ ...event(c, 'created'), snapshot: JSON.parse(JSON.stringify(c.data)) }];
      contracts.set(id, c);
      if (typeof body.draftId === 'string') drafts.delete(body.draftId);
      return json(route, { contract: c });
    }
    if (action === 'transfer_request' || action === 'transfer_decide') {
      const c = contracts.get(String(body.id));
      if (!c) return json(route, { error: 'No such contract.' }, 404);
      const current = transfers.get(c.id) ?? null;
      const can = transferActions(c, current, transferViewer(current?.toEmail ?? c.ownerEmail));
      if (action === 'transfer_request') {
        if (!can.request || !c.data.clientOwner) return json(route, { error: 'You cannot ask to move this client now.' }, 403);
        const t: ClientTransfer = {
          id: `t-${c.id}`, contractId: c.id, companyId: c.data.clientOwner.companyId, companyName: c.data.clientOwner.companyName,
          fromEmail: c.data.clientOwner.email, fromName: c.data.clientOwner.name, toEmail: c.ownerEmail, toName: c.ownerName,
          reason: c.data.clientOwner.reason, status: 'pending', requestedByName: me.name, requestedAt: now(),
          decidedByName: null, decidedAt: null, decisionComment: null, processedAt: null, error: null,
        };
        transfers.set(c.id, t);
        c.events = [...(c.events ?? []), { ...event(c, 'transfer_request'), fromStatus: null, toStatus: null, comment: `${t.companyName}: ${t.fromName} → ${t.toName} · ${t.reason}` }];
        return json(route, { transfer: t });
      }
      if (!can.decide || !current) return json(route, { error: "Only administration or the trader's manager can decide on this request." }, 403);
      const t: ClientTransfer = { ...current, status: body.approve ? 'approved' : 'rejected', decidedByName: me.name, decidedAt: now(), decisionComment: String(body.comment ?? '') || null };
      transfers.set(c.id, t);
      c.events = [...(c.events ?? []), { ...event(c, body.approve ? 'transfer_approve' : 'transfer_reject'), fromStatus: null, toStatus: null, comment: `${t.companyName}: ${t.fromName} → ${t.toName}${t.decisionComment ? ` · ${t.decisionComment}` : ''}` }];
      return json(route, { transfer: t });
    }
    if (action === 'saveDraft') {
      const id = typeof body.id === 'string' ? body.id : `0000000${drafts.size + 1}-0000-4000-8000-000000000000`.slice(-36);
      const data = body.contract as Draft['data'];
      const draft = { id, type: data.type, companyName: data.party?.companyName ?? '', data, updatedAt: now(), createdAt: now() } as unknown as Draft;
      drafts.set(id, draft);
      return json(route, { draft });
    }
    if (action === 'deleteDraft') {
      drafts.delete(String(body.id));
      return json(route, { ok: true });
    }

    if (action.startsWith('pl')) {
      // Packing lists, checked with the same rules as the server (shared/packingList.ts).
      const pv = packingViewer();
      if (action === 'plSave') {
        const c = contracts.get(String(body.contractId));
        if (!c) return json(route, { error: 'No such contract.' }, 404);
        const current = packingLists.find((l) => l.id === body.id);
        if (current ? !packingActions(current, c, pv).includes('edit') : !canCreatePacking(c, pv)) return json(route, { error: 'You cannot prepare packing lists for this contract now.' }, 403);
        const { packingList, problems } = cleanPackingList(body.packingList, c, packingLists.filter((l) => l.contractId === c.id && l.id !== body.id));
        if (blocksSaving(problems).length) return json(route, { error: blocksSaving(problems)[0].message }, 400);
        if (current) {
          Object.assign(current, { data: packingList, status: 'draft', version: current.version + 1, signedBy: null, updatedAt: now() });
          c.events = [...(c.events ?? []), event(c, 'pl_updated', current.id)];
          return json(route, { packingList: current });
        }
        const n = packingLists.filter((l) => l.contractId === c.id).length + 1;
        const pl: PackingList = {
          id: `PL-${c.id}-${n}`, contractId: c.id, status: 'draft', data: packingList, version: 1, preparedBy: { email: me.email, name: me.name, at: now() },
          signedBy: null, returnComment: null, createdAt: now(), updatedAt: now(),
        };
        packingLists.push(pl);
        c.events = [...(c.events ?? []), event(c, 'pl_created', pl.id)];
        return json(route, { packingList: pl });
      }
      const pl = packingLists.find((l) => l.id === body.id);
      const c = pl && contracts.get(pl.contractId);
      if (!pl || !c) return json(route, { error: 'This packing list does not exist.' }, 404);
      const step = ({ plSubmit: 'submit', plSign: 'sign', plReturn: 'return', plCancel: 'cancel' } as const)[action as 'plSubmit' | 'plSign' | 'plReturn' | 'plCancel'] as 'submit' | 'sign' | 'return' | 'cancel' | undefined;
      if (!step || !packingActions(pl, c, pv).includes(step)) return json(route, { error: 'You cannot take this step on this packing list now.' }, 403);
      if ((step === 'submit' || step === 'sign') && cleanPackingList(pl.data, c, packingLists.filter((l) => l.contractId === c.id && l.id !== pl.id)).problems.length) {
        return json(route, { error: 'Complete the packing list first.' }, 400);
      }
      pl.status = step === 'submit' ? 'signature' : step === 'sign' ? 'issued' : step === 'return' ? 'draft' : 'cancelled';
      if (step === 'sign') pl.signedBy = { email: me.email, name: me.name, title: 'Sales Director', at: now() };
      pl.returnComment = step === 'return' ? String(body.comment ?? '') : step === 'submit' ? null : pl.returnComment;
      c.events = [...(c.events ?? []), event(c, `pl_${step}`, pl.id)];
      return json(route, { packingList: pl });
    }

    const c = contracts.get(String(body.id));
    if (!c) return json(route, { error: 'No such contract.' }, 404);
    if (!allowedActions(c, viewer()).includes((action === 'update' ? 'edit' : action) as never)) return json(route, { error: 'You cannot take this step on this contract now.' }, 403);
    if (action === 'accept') {
      const order = String(body.enovaOrder ?? '').trim();
      if (!order) return json(route, { error: 'Enter the internal order number from enova.' }, 400);
      c.enovaOrder = order;
      c.acceptedBy = { email: me.email, name: me.name, at: now() };
    }
    if (action === 'order_number') {
      c.enovaOrder = String(body.enovaOrder ?? '').trim();
      c.events = [...(c.events ?? []), event(c, 'order_number', c.enovaOrder)];
      return json(route, { contract: c });
    }
    if (action === 'update') {
      // As contracts_api.edit_contract: every edit clears the stamps; the author's goes to administration, anyone else's back to the author.
      const { contract: input, problems } = cleanContract(body.contract);
      if (problems.length) return json(route, { error: problems[0].message, problems }, 400);
      const byAuthor = editStarts(c, me.email) === 'admin_review';
      const from = c.status;
      const amount = contractTotal(input.products);
      Object.assign(c, {
        data: { ...c.data, party: input.party, products: input.products, delivery: input.delivery, payment: input.payment, documents: input.documents },
        companyName: input.party.companyName, amountNet: amount, amountEur: amount, boardRequired: amount > BOARD_THRESHOLD_EUR,
        status: byAuthor ? 'admin_review' : 'returned', version: c.version + 1, acceptedBy: null, approvedBy: null, signedBy: null, clientScan: null,
        returnComment: byAuthor ? null : String(body.comment ?? '') || `Changed by ${me.name}. Check the contract and send it again.`,
      });
      c.events = [...(c.events ?? []), { ...event(c, byAuthor ? 'edited' : 'edited_returned', (body.comment as string) || null), fromStatus: from, toStatus: c.status, snapshot: JSON.parse(JSON.stringify(c.data)) }];
      return json(route, { contract: c });
    }
    if (action === 'return' && !String(body.comment ?? '').trim()) return json(route, { error: 'Write what needs to be corrected.' }, 400);
    const next = NEXT_STATUS[action];
    if (!next) return json(route, { error: `Unknown action ${action}` }, 400);
    c.events = [...(c.events ?? []), { ...event(c, action, (body.comment as string) || null), toStatus: next(c) }];
    c.status = next(c);
    if (action === 'return') c.returnComment = String(body.comment);
    return json(route, { contract: c });
  });

  return {
    notifications,
    notificationWrites,
    get people() {
      return backend.people;
    },
    set people(list) {
      backend.people = list;
    },
    contracts,
    doorCodes,
    clientMeetings,
    recruitment,
    onboarding,
    downloads,
    employeeFiles,
    toolInvoices,
    commissions,
    aiCosts,
    clientOwners,
    regulatory,
    productContracts,
    productHistory,
    productTickets,
    transfers,
    hubspotCompanies,
    clientTransfers,
    clientTransferPosts,
    hubspotOwners,
    packingLists,
    drafts,
    posts,
    accountChanges,
    starts,
    profileEvents,
    deactivated,
    mailboxDomains,
    microsoftDomains,
    microsoftLicenses,
    companyMailboxes,
    homeLayouts: backend.homeLayouts,
    mailboxSizeChanges,
    sharedHistory,
    files,
    mfa,
    async as(person, level = 'aal2') {
      me = person;
      await signIn(page, person, level);
    },
    seed(patch) {
      const c = sampleContract(patch);
      // As the database: the first version of the content is saved with "created".
      if (!patch.events) c.events = [{ at: '2026-11-24T08:00:00Z', actorEmail: c.ownerEmail, actorName: c.ownerName, action: 'created', fromStatus: null, toStatus: 'admin_review', comment: null, snapshot: JSON.parse(JSON.stringify(c.data)) }];
      contracts.set(c.id, c);
      return c;
    },
  };
}

/**
 * The home page's widgets. Calendar: an absence today and tomorrow for everyone with Leave (the type only with "Full
 * calendar"), and the company's Google Calendar, as the server: a meeting today at 9:00 only with "Full calendar"
 * (administrators too), a party at 18:00 marked "Visible to everyone" for all who see the widget.
 */
const atHour = (day: string, hour: number) => new Date(new Date(dayStart(day)).getTime() + hour * 3_600_000).toISOString();

interface GoogleEdits {
  edits: Map<string, Partial<CalendarItem>>;
  deleted: Set<string>;
}

/** The fixed events "made in Google" of the calendar widget, on a day. */
function googleEvent(id: string, today: string): CalendarItem {
  return id === 'event-1'
    ? { id: 'event-1', kind: 'event', title: 'Meeting Board', detail: null, start: atHour(today, 9), end: atHour(today, 10), allDay: false, location: 'Rzeszów', description: 'Agenda:\n1. Budget\n2. Hiring' }
    : { id: 'event-2', kind: 'event', title: 'Christmas party', detail: null, start: atHour(today, 18), end: atHour(today, 22), allDay: false, location: null, description: null, everyone: true };
}
const HR_LABEL: CalendarLabel = { id: 'a1b2c3d4-0000-4000-8000-0000000000aa', name: 'HR', color: '3' };
const isGoogleEvent = (id: unknown) => id === 'event-1' || id === 'event-2';

function dashboard(url: URL, me: TestPerson, added: CalendarItem[] = [], labels: CalendarLabel[] = [], google: GoogleEdits = { edits: new Map(), deleted: new Set() }): unknown {
  const month = url.searchParams.get('month') ?? monthOf(new Date());
  const none = { count: 0, eur: 0 };
  switch (url.searchParams.get('widget')) {
    case 'contracts': return { month, sales: none, purchases: none, pending: 0, withoutEur: 0, previous: { month, sales: none, purchases: none } };
    case 'leaderboard': return { month, entries: [] };
    case 'contest': return { results: [] };
    case 'calendar': {
      const today = dayOf(new Date());
      const from = url.searchParams.get('from') ?? today;
      const days = Number(url.searchParams.get('days') ?? 7);
      const full = seesFullCalendar({ role: me.role, apps: me.apps });
      // The fixed entries are today: shown when today is among the days asked for (the widget's week, the module's month).
      const fixed: CalendarItem[] = today < from || today >= shiftDay(from, days) ? [] : [
        { id: 'leave-1', kind: 'absence', title: 'Tom Trader', detail: full ? 'Business trip' : 'Absent', start: today, end: shiftDay(today, 2), allDay: true, location: null },
        ...(full ? [googleEvent('event-1', today)] : []),
        googleEvent('event-2', today),
      ];
      const items = fixed.filter((e) => !google.deleted.has(e.id)).map((e): CalendarItem => ({ ...e, ...google.edits.get(e.id), ...(e.kind === 'event' && me.role === 'admin' ? { canDelete: true } : {}) }));
      const canAdd = addsCalendarEvents({ role: me.role, apps: me.apps, department: null });
      // Invited people see an event even when it is not "Visible to everyone", with their own answer (9.12.2026).
      const mine = (e: CalendarItem) => e.guests?.find((g) => g.id === userId(me));
      const shown = added.filter((e) => full || e.everyone || mine(e)).map((e) => ({ ...e, ...(mine(e) ? { myResponse: mine(e)!.response } : {}) }));
      const week: CalendarWeek = { from, days, google: 'on', canAdd, ...(canAdd ? { people: INVITABLE.map((p) => ({ id: userId(p), name: p.name })) } : {}), labels, canManageLabels: managesCalendarLabels(me), items: [...items, ...shown] };
      return week;
    }
    default: return { error: 'Unknown widget' };
  }
}

/** The people who can be invited to events (the server: everyone who sees the company calendar). */
const INVITABLE: TestPerson[] = [TRADER, TRADER_TWO, BOARD];

/** The guests of the form, keeping the answers of those invited before. */
function guestsOf(ids: string[], before: CalendarGuest[] = []): CalendarGuest[] {
  return ids.map((id) => before.find((g) => g.id === id) ?? { id, name: INVITABLE.find((p) => userId(p) === id)?.name ?? 'Former user', response: 'pending' as const });
}

export const userId = (p: TestPerson) => `00000000-0000-4000-8000-${Buffer.from(p.email).toString('hex').slice(0, 12).padEnd(12, '0')}`;

function authUser(p: TestPerson) {
  return { id: userId(p), aud: 'authenticated', role: 'authenticated', email: p.email, app_metadata: {}, user_metadata: { full_name: p.name }, created_at: '2026-01-01T00:00:00Z' };
}

/** A Supabase session valid for an hour: an unsigned JWT that carries the sign-in level (aal) that auth.mfa reads. */
function sessionFor(p: TestPerson, level: 'aal1' | 'aal2') {
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: userId(p), aud: 'authenticated', role: 'authenticated', exp: expires, aal: level })}.e2e`;
  return { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: expires, refresh_token: 'e2e-refresh', user: authUser(p) };
}

/** A stored Supabase session that is valid for an hour, so the client does not refresh it (no network needed). */
async function signIn(page: Page, p: TestPerson, level: 'aal1' | 'aal2' = 'aal2') {
  const session = sessionFor(p, level);
  await page.addInitScript((value) => window.localStorage.setItem('sb-supabase-auth-token', value), JSON.stringify(session));
}
