// AI Assistant (14.12.2026, Paweł: "rób 1 i 2"): tools that read the Intranet's own data, Leave and the company
// calendar; then (Paweł: "5") the statuses of contracts from the Contract generator, with the same rule as My contracts. They see exactly what the person sees in Leave and in the Calendar widget, because they call the same code
// (balances and requests of the person; calendarWeek with its rules on leave types, "Full calendar", "Visible to
// everyone" and invitations). In "Ask as" they answer as the chosen person.

import type Anthropic from '@anthropic-ai/sdk';
import { canUse, isAvailable, seesRegulatory, toApps, type Role } from '../../shared/access.js';
import { STATUS_LABELS, STATUSES, todoStatuses, viewsAllContracts, type Contract, type ContractList, type ContractStatus } from '../../shared/contractsApi.js';
import { centralDb } from './central.js';
import { complaintMails, members } from './complaints.js';
import { CALENDAR_MAX_DAYS, canSeeWidget, seesDeliveries, type CalendarItem, type Viewer } from '../../shared/dashboard.js';
import { LEAVE_STATUS_NAMES, LEAVE_TYPE_NAMES, type LeaveStatus, type LeaveType } from '../../shared/leave.js';
import { calendarWeek, leaveOn } from './dashboard.js';
import { MAIL_FIELDS, PARTY_LABELS, fieldNames, mailStatus, mailValue, type ComplaintMail } from '../../shared/complaintMails.js';
import { COMPLAINT_GROUPS, complaintStats, type ComplaintGroup, type ComplaintRow } from '../../shared/complaintStats.js';
import { ACTIVE_STATUSES, FILE_CATEGORY_LABELS, NEXT_STATUSES, OUTCOME_LABELS, SETTLEMENT_LABELS, STATUS_LABELS as COMPLAINT_STATUS_LABELS, TYPE_LABELS as COMPLAINT_TYPE_LABELS, answerOverdue, daysOpen, maySee, type Complaint, type ComplaintList, type ComplaintStatus, type ComplaintType } from '../../shared/complaintsApi.js';
import { DELIVERY_GROUP_LABELS, DELIVERY_GROUPS, deliveryGroup, customerPickup, deliverySearch, deliveryWindow, packedShare, shippedShare, type DeliveryGroup, type DeliveryItem } from '../../shared/deliveries.js';
import { isMonth, monthOf, monthStart, rank, shiftMonth, summarize, type ContractRow } from '../../shared/dashboard.js';
import { plainText } from '../../shared/news.js';
import { contractsBetween } from './intranetContracts.js';
import { archiveDate, archiveLineTotal, archiveViewerName, filled, seesWholeArchive, type ArchiveContract, type ArchiveList } from '../../shared/contractsArchive.js';
import { searchPattern } from './news.js';
import { transfersFor } from './clientTransfers.js';
import { allSettings, balances, todayInPoland } from './leave.js';
import { laws, productCard, search as regulatorySearch } from './regulatory.js';
import { toolInvoicesBoard } from './toolInvoices.js';
import { listDownloads } from './downloads.js';
import { employeeFilesForChat } from './employeeFiles.js';
import { seesEmployeeFiles } from '../../shared/employeeFiles.js';
import { heldBy, onboardingForChat } from './onboarding.js';
import { RECRUITMENT_TOOLS, isRecruitmentTool, runRecruitmentTool, seesRecruitment } from './apexRecruitment.js';
import { HttpError } from './http.js';
import { myResults } from './myResults.js';
import { myCommissionNote } from '../../shared/commissions.js';
import { CALLS_NOTE, costsPendingText, type MyResults } from '../../shared/myResults.js';
import { db } from './supabase.js';
import { seesEquipment, TYPE_NAMES } from '../../shared/onboarding.js';
import { toolLabel, toolState } from '../../shared/toolInvoices.js';
import { aiCostsData } from './aiCosts.js';
import { alertsNow, allTokens, areaName, budgetStates, dayView, firstMonth, modelName, monthView, type AiCostsData, type MonthView } from '../../shared/aiCosts.js';
import { contractLink, type ProductCard } from '../../shared/regulatory.js';

/** The person the Intranet tools answer for: the asker, or the person an administrator asks as. */
export type IntranetPerson = Viewer & { id: string; name: string; email: string };

/** The active account with this e-mail, as the Intranet tools need it; null if there is none. */
export async function intranetPerson(email: string): Promise<IntranetPerson | null> {
  const { data, error } = await db()
    .from('profiles')
    .select('id, full_name, role, apps, department')
    .ilike('email', email)
    .is('deactivated_at', null)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    id: String(data.id),
    email: email.trim().toLowerCase(),
    name: (data.full_name as string | null)?.trim() || email,
    role: (data.role === 'admin' ? 'admin' : 'user') as Role,
    apps: toApps(data.apps),
    department: (data.department as string | null) ?? null,
  };
}

const str = (description: string) => ({ type: 'string', description });
const int = (description: string) => ({ type: 'integer', description });

export const INTRANET_TOOLS: Anthropic.Tool[] = [
  ...RECRUITMENT_TOOLS,
  {
    name: 'my_leave',
    description: "The asker's own leave in a year: days left (annual leave, on demand, childcare), and their requests with type, dates, working days and status (pending, approved, rejected, cancelled).",
    input_schema: { type: 'object', properties: { year: int('The year, default this year.') } },
  },
  {
    name: 'company_calendar',
    description:
      'The company calendar for some days, as the asker sees it in the Intranet: public holidays, who is away or working remotely (the type only where the asker may see it) and the events of the company calendar with time, place and description. Use it for "who is away", "is X in the office", "what is on this week".',
    input_schema: {
      type: 'object',
      properties: { from: str('The first day, YYYY-MM-DD (default today).'), days: int(`How many days, 1–${CALENDAR_MAX_DAYS} (default 7).`) },
    },
  },
  {
    name: 'my_contracts',
    description:
      'Contracts from the Intranet Contract generator (from 1.12.2026; older ones are in contract_archive) with their status: waiting for administration, waiting for signature, waiting for the board, signed by Nutri Partners, signed by the client, returned for corrections, cancelled. The asker\'s own contracts, or all for people who see every contract. Use it for "where is my contract", "what is waiting for signature", "which contracts were returned". The query searches every field (number, client, product, enova order).',
    input_schema: {
      type: 'object',
      properties: {
        query: str('Optional words to look for: contract number (e.g. S/2026/0012), client, product.'),
        status: { type: 'string', enum: ['open', 'waiting_for_me', ...STATUSES], description: 'Optional: open = not yet signed by the client and not cancelled; waiting_for_me = what the asker has to accept or sign.' },
        limit: int('How many, 1–50 (default 20), newest first.'),
      },
    },
  },
  {
    name: 'deliveries',
    description:
      'The delivery plan from Contracts → Deliveries: outgoing goods (sales contracts) and incoming goods (purchase contracts) with the delivery window, place, incoterm, products, how much has shipped (shippedPercent: packing lists signed by Nutri Partners; inPackingListsPercent also counts unsigned ones) and tracking. A sale past its window is overdue until signed packing lists cover every product. The asker\'s own contracts, or all for people who see every contract. Use it for "what ships this week", "which deliveries are late", "when does the order for X arrive".',
    input_schema: {
      type: 'object',
      properties: {
        when: { type: 'string', enum: ['open', ...DELIVERY_GROUPS], description: 'open (default) = everything not yet delivered; overdue; week = this week; next = next week; later; undated; done.' },
        kind: { type: 'string', enum: ['sale', 'purchase'], description: 'Optional: only outgoing (sale) or incoming (purchase) goods.' },
        query: str('Optional words to look for: contract number, client or supplier, product, place, enova order, tracking.'),
        limit: int('How many, 1–50 (default 25), by delivery date.'),
      },
    },
  },
  {
    name: 'delivery_details',
    description:
      'Full delivery details of contracts found by contract number (e.g. 34-S-MK-2026) or client / supplier name: delivery address, delivery window, incoterm, instructions, delivery contact, goods with quantities, enova order, tracking and packing lists. Covers the Contract generator (from 1.12.2026) and the old intranet archive (older contracts). The asker\'s own contracts, or all for people who see every contract (logistics, contract administration). Use it whenever someone asks for the details of one contract or one client\'s deliveries.',
    input_schema: {
      type: 'object',
      properties: {
        query: str('Contract number (full or part, e.g. 34-S-MK) or client / supplier name, at least 2 characters.'),
        limit: int('How many contracts, 1–10 (default 5), newest first.'),
      },
      required: ['query'],
    },
  },
  {
    name: 'contract_archive',
    description:
      'Old contracts from the previous intranet (before 1.12.2026), as Contracts → Archive (old intranet) shows them: number, type, status, trader, client or supplier, date, value and goods; for up to 3 found contracts also the goods with quantities and prices, payment terms, required documents, delivery and invoice numbers. The asker\'s own old contracts, or all for people who see the whole archive. Use it for old contract numbers (e.g. 14-S-MK-2026) and for "what did we sign with X before December".',
    input_schema: {
      type: 'object',
      properties: {
        query: str('Optional words: contract number (full or part), client or supplier, product.'),
        kind: { type: 'string', enum: ['sale', 'purchase'], description: 'Optional: only sales (S) or purchase (P) contracts.' },
        trader: str('Optional: the trader\'s full name (only for people who see the whole archive).'),
        year: int('Optional: the year of the contract.'),
        limit: int('How many, 1–25 (default 10), newest first.'),
      },
    },
  },
  {
    name: 'complaints',
    description:
      'Complaints from the Complaints module: number, status (open, investigating, with supplier, resolved, closed, cancelled), type, client, supplier, product, sales and purchase contract, who handles it, the date to answer the client (answerOverdue = it has passed and the complaint is still being handled) and days without any change. The complaints that concern the asker; the complaint administration can ask for all.',
    input_schema: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['mine', 'open', 'all'], description: 'mine (default) = those that concern the asker; open = all still open, all = every one (both only for the complaint administration).' },
        query: str('Optional words to look for: number, client, supplier, product, contract number.'),
        limit: int('How many, 1–50 (default 20), newest first.'),
      },
    },
  },
  {
    name: 'complaint_details',
    description:
      "One complaint by its number (C-2026-001): status, client, supplier, goods, batch, quantity, amounts, the date to answer the client, who registered it, who owns the purchase contract, when it was resolved, outcome, history with comments, the names of its files (never what is in them), and summaries of the e-mails about it (what the client or the supplier wrote and when; read automatically from connected mailboxes only). For 'what is happening in complaint X' and 'did the client answer'. Only complaints that concern the asker; the complaint administration sees every one.",
    input_schema: { type: 'object', properties: { number: str('The number of the complaint, e.g. C-2026-001.') }, required: ['number'] },
  },
  {
    name: 'complaint_stats',
    description:
      'Totals of complaints: how many, still open, past the date to answer the client, quantity, amounts claimed and agreed (per currency), average days to resolve; as a whole or split by supplier, client, product, type, status, handler, trader, outcome, settlement or month. For "which supplier has the most complaints" and "how much did complaints cost". Only complaints that concern the asker; the complaint administration gets all. Amounts are optional in a complaint: always say from how many complaints a sum comes.',
    input_schema: {
      type: 'object',
      properties: {
        by: { type: 'string', enum: [...COMPLAINT_GROUPS], description: 'Split by this (optional).' },
        from: str('Registered from this day, YYYY-MM-DD (optional).'),
        to: str('Registered until this day, YYYY-MM-DD (optional).'),
      },
    },
  },
  {
    name: 'client_transfers',
    description:
      'Moving clients (a company with its contacts and open tasks) to another trader in HubSpot, from Intranet → Client transfers: requests asked in contracts or in HubSpot owner lookup, approvals, and clients handed over by their owner. Shows the requests this person sees, which wait for their decision, and whether they may hand over their own clients (with how many they own). Read only: handing over and approving happen on the page.',
    input_schema: { type: 'object', properties: { limit: int('How many requests, 1–50 (default 20), newest first.') } },
  },
  {
    name: 'company_news',
    description: 'Published posts from News (company news, welcomes of new people), newest first: title, date, author and the text. Use it for "what is new in the company", "who joined", "what was written about X".',
    input_schema: {
      type: 'object',
      properties: { query: str('Optional words to look for in the title and text.'), limit: int('How many posts, 1–10 (default 5).') },
    },
  },
  {
    name: 'product_card',
    description:
      'The product card from Regulatory status → Our products, for one of our catalogue products: the regulatory status with the matching source entries (legal basis and link to the act), enova and CN code, the contracts with this product (sales and purchase, old intranet and Intranet; the asker\'s own, or all for people who see the whole archive; others are only counted), the reasons traders gave in sales contracts for a product that is not allowed, the history of status changes and the open BID BUY tickets with the product (only for the Purchase Manager and administrators). Give a product name (finds the product) or productId. Use it for "who sold X", "why is X not allowed", "since when", "which contracts have X".',
    input_schema: {
      type: 'object',
      properties: { query: str('Product name (English) or enova / CN code, at least 2 characters.'), productId: int('The product id, when known (from an earlier answer).') },
    },
  },
  {
    name: 'law_changes',
    description:
      'New EU and Polish legal acts that change what may be sold as food (Annex III of Reg. 1925/2006, the Union list of novel foods, the Polish list of banned substances), from Regulatory status → Changes in sources: what each act does, from when, the link and our products it concerns. Checked every Monday (checkedAt) and read automatically, so for an important decision point to the act itself.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'tool_invoices',
    description:
      'Invoices of the online tools the company pays for (HubSpot, n8n, Anthropic…), from Intranet → Tool invoices, for one month: each tool with its account, how often an invoice comes, the invoices found (number, date, amount, whether the PDF can be downloaded) and which monthly tools have none yet. Downloading and uploading happen on the page.',
    input_schema: { type: 'object', properties: { month: str('The month, YYYY-MM (default this month).') } },
  },
  {
    name: 'onboarding',
    description:
      'Onboarding of new people and the register of company equipment (Intranet → Onboarding and Equipment): each new person with the first day, how many tasks are done, which are open, late and whose they are; every phone, laptop, monitor and accessory with its sticker code, status (available, reserved, in use, in repair, retired) and who has it. Use it for "is there a free laptop", "who has the phone iphone_001", "what is left before Anna starts".',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'employee_files',
    description:
      'Which documents of employees are in Intranet → Team → Employee files (contract, NDA, equipment handover protocol, certificates): for each person whether each one is there, missing, expired or ending soon, and until when it is valid. Only for people with the Employee files permission. It never gives the content of a document. Use it for "who has no NDA", "whose contract ends soon".',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'my_equipment',
    description: "The company equipment registered to the asker (laptop, phone, monitor, accessories) with sticker codes and serial numbers, as on My profile. Only the asker's own; corrections go to administration.",
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'company_files',
    description: 'The company files everyone may download (Intranet → Downloads): letterhead, templates, logos, forms, with the category, description, type, date and a link to the file on the page. Use it for "where is the letterhead", "do we have a logo in PNG".',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'ai_costs',
    description:
      'What the company spends on AI (Intranet → AI costs, administrators only), in USD for one month: the total, the forecast and the budget, active alerts, every area (n8n automations, Intranet, code review, subscriptions, infrastructure…) with its workflows, API keys or tools, tokens and cost per model, and the cost of each day. With `day` it gives one day instead: its areas, workflows, keys and models. Use it for "how much do we spend on AI / Claude", "which automation costs most", "are we within the budget", "what did we spend yesterday", "why was Tuesday expensive".',
    input_schema: { type: 'object', properties: { month: str('The month, YYYY-MM (default this month; the last six months are available).'), day: str('One day, YYYY-MM-DD, for its details; leave out for a month.') } },
  },
  {
    name: 'my_results',
    description:
      "The asker's own results as a trader (Intranet → My results, only the Trade department): the result of a quarter (margin of their sales + a part, 20%, of the margin of what they bought for another trader; a Purchase Manager the other way round: purchases in full and 20% of sales) against the break-even and the target, whether the Financial Department has counted all the costs (if not, the margin is not complete), the place among the traders, calls a day in the closed months, and meetings with clients this month (planned, waiting for the mark \"It took place\", held) with the thresholds of their position. From 2027 also the asker's own commission (ownCommission: net amounts; always say its status, an estimate is not an amount to be paid). Only the asker's own numbers; pay and bonus are not here. Use it for \"how far am I from my break-even\", \"how many meetings do I have this month\", \"what is my result\".",
    input_schema: { type: 'object', properties: { quarter: str('The first day of a quarter, YYYY-MM-DD (e.g. 2026-10-01); default the current quarter.') } },
  },
  {
    name: 'sales_results',
    description:
      'Contract results in a month, as on the Intranet home page: the asker\'s own number of sales (S) and purchase (P) contracts with the value in EUR; the sales leaderboard (number of contracts per person, for people who see it); the company totals (only for people who see the Contracts widget). Cancelled contracts do not count.',
    input_schema: { type: 'object', properties: { month: str('The month, YYYY-MM (default this month).') } },
  },
];

/** Contract statuses that still need someone (not signed by the client, not cancelled). */
export const OPEN_CONTRACT_STATUSES: ContractStatus[] = ['admin_review', 'signature', 'board', 'signed', 'returned'];

/** Whether the person uses the Contract generator (the same permissions as the module). */
const usesContracts = (p: IntranetPerson) =>
  canUse(p, 'contracts') || canUse(p, 'contracts-admin') || canUse(p, 'contracts-sign') || canUse(p, 'contracts-view');

/** What the person sees of contracts, as in the Contracts module: every contract, or their own (and made for others). */
export function contractScope(p: IntranetPerson): { all: boolean; createdBy: boolean; waiting: ContractStatus[] } {
  const isContractAdmin = canUse(p, 'contracts-admin');
  const canSign = canUse(p, 'contracts-sign');
  const isBoard = p.role === 'admin' && (p.department ?? '').toLowerCase() === 'board';
  return {
    all: isContractAdmin || canSign || viewsAllContracts(p),
    createdBy: canUse(p, 'contracts-for-others'),
    waiting: todoStatuses({ email: '', isContractAdmin, canSign, isBoard }),
  };
}

/** The statuses to ask for: null = every status, [] = nothing (nothing waits for this person). */
export function contractStatuses(asked: unknown, waiting: ContractStatus[]): ContractStatus[] | null {
  if (asked === 'open') return OPEN_CONTRACT_STATUSES;
  if (asked === 'waiting_for_me') return waiting;
  return typeof asked === 'string' && (STATUSES as readonly string[]).includes(asked) ? [asked as ContractStatus] : null;
}

export const isIntranetTool = (name: string) => INTRANET_TOOLS.some((t) => t.name === name);

/** Whether the person may use the tool at all (the same rules as the Leave module and the Calendar widget). */
export function intranetToolAllowed(name: string, person: IntranetPerson | null, leaveModule = leaveOn()): boolean {
  if (!person) return false;
  if (name === 'my_leave') return leaveModule && canUse(person, 'leave');
  if (name === 'company_calendar') return canSeeWidget(person, 'calendar', leaveModule);
  const modules = process.env.VITE_HUB_MODULES;
  if (name === 'my_contracts' || name === 'contract_archive') return isAvailable('contracts', modules) && usesContracts(person);
  if (name === 'deliveries' || name === 'delivery_details') return isAvailable('contracts', modules) && seesDeliveries(person);
  if (name === 'client_transfers') return usesContracts(person) || canUse(person, 'owner-lookup') || canUse(person, 'client-handover');
  if (name === 'complaints' || name === 'complaint_details' || name === 'complaint_stats') return isAvailable('complaints', modules) && canUse(person, 'complaints');
  if (name === 'company_news') return isAvailable('news', modules) && canUse(person, 'news');
  if (name === 'tool_invoices') return isAvailable('tool-invoices', modules) && canUse(person, 'tool-invoices');
  if (name === 'onboarding') return isAvailable('onboarding', modules) && seesEquipment(person);
  if (name === 'employee_files') return seesEmployeeFiles(person);
  if (isRecruitmentTool(name)) return seesRecruitment(person, modules);
  if (name === 'my_equipment') return isAvailable('onboarding', modules);
  if (name === 'company_files') return true;
  if (name === 'my_results') return isAvailable('sales', modules) && canSeeWidget(person, 'results');
  if (name === 'ai_costs') return isAvailable('ai-costs', modules) && person.role === 'admin';
  if (name === 'product_card' || name === 'law_changes') return isAvailable('regulatory', modules) && seesRegulatory(person);
  if (name === 'sales_results') return isAvailable('contracts', modules) && (usesContracts(person) || canSeeWidget(person, 'leaderboard') || canSeeWidget(person, 'contracts'));
  return false;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** The arguments of company_calendar, checked: a real day and 1–42 days. */
export function calendarArgs(input: Record<string, unknown>, today: string): { from: string; days: number } {
  const from = typeof input.from === 'string' && DAY.test(input.from) && !Number.isNaN(Date.parse(input.from)) ? input.from : today;
  const asked = typeof input.days === 'number' && Number.isFinite(input.days) ? Math.round(input.days) : 7;
  return { from, days: Math.min(Math.max(asked, 1), CALENDAR_MAX_DAYS) };
}

/** A calendar entry as the model needs it: what, when, where (no ids or edit rights). */
export function compactItem(item: CalendarItem) {
  return {
    kind: item.kind,
    title: item.title,
    ...(item.detail ? { detail: item.detail } : {}),
    // All-day entries end on the day after (as Google keeps them): give the last day instead.
    ...(item.allDay ? { firstDay: item.start, lastDay: dayBefore(item.end) } : { start: item.start, end: item.end }),
    ...(item.location ? { location: item.location } : {}),
    ...(item.description ? { description: item.description.slice(0, 500) } : {}),
    ...(item.meeting ? { clientPeople: item.meeting.clientPeople, tookPlace: Boolean(item.meeting.heldAt) } : {}),
    ...(item.myResponse ? { myInvitation: item.myResponse } : {}),
  };
}

/** my_results as the model needs it: the person's own numbers, with what makes them incomplete. */
export function compactResults(r: MyResults) {
  if (!r.inRanking) return { page: '/results', note: 'This person is not in the sales ranking, so there are no results.' };
  const m = r.result?.margin;
  return {
    page: '/results',
    position: r.position,
    quarter: r.quarter,
    ...(r.unavailable ? { note: 'The margin cannot be read right now.' } : {}),
    ...(r.result && !r.result.inNutriflow ? { note: 'The Financial Department has not connected the margin of this person yet.' } : {}),
    margin: m ? { resultEur: m.eur, ofItFromPurchasesEur: m.purchaseCountedEur, purchasesCountPct: m.purchaseWeightPct, ...(m.salesWeightPct != null ? { ofItFromSalesEur: m.salesCountedEur, salesCountPct: m.salesWeightPct } : {}), breakEvenEur: m.breakEvenEur, targetEur: m.targetEur, transactions: m.transactions, syncedAt: m.syncedAt } : null,
    costsNote: r.result ? costsPendingText(r.result) : null,
    // Only the asker's own; always with its status, so an estimate is never told as an amount to be paid.
    ...(r.commission ? { ownCommission: { eur: r.commission.amounts.eur / 100, pln: r.commission.amounts.pln / 100, ratePct: r.commission.amounts.ratePct, net: true, status: r.commission.status, note: myCommissionNote(r.commission.status) } } : {}),
    place: r.result?.place ? `${r.result.place} of ${r.result.placeOf}` : null,
    thresholds: r.goals,
    callsByClosedMonth: r.calls,
    callsNote: `${CALLS_NOTE} Do not mention invoices or the phone operator. Never say that the current month has no calls or misses the threshold.`,
    meetingsHeldThisMonth: { month: r.meetings.month, inPerson: r.meetings.inPerson, video: r.meetings.video },
    meetings: r.meetings.list.slice(0, 40).map((x) => ({ client: x.client, clientPeople: x.clientPeople, mode: x.mode, place: x.place, start: x.startsAt, end: x.endsAt, traders: x.traders.map((t) => t.name), tookPlace: Boolean(x.heldAt) })),
  };
}

/** Runs an Intranet tool for the person; the result goes to the model as JSON. `candidates`: whose data it shows (Recruitment). */
export async function runIntranetTool(name: string, input: Record<string, unknown>, person: IntranetPerson | null, readerId = person?.id): Promise<{ text: string; isError: boolean; candidates?: string[] }> {
  if (!intranetToolAllowed(name, person)) {
    const why: Record<string, string> = {
      my_leave: 'This person has no access to Leave in the Intranet.',
      company_calendar: 'This person does not see the company calendar in the Intranet.',
      my_contracts: 'This person has no access to Contracts in the Intranet.',
      contract_archive: 'This person has no access to Contracts in the Intranet.',
      deliveries: 'This person does not see Deliveries in the Intranet.',
      delivery_details: 'This person does not see Deliveries in the Intranet.',
      complaints: 'This person has no access to Complaints in the Intranet.',
      complaint_details: 'This person has no access to Complaints in the Intranet.',
      complaint_stats: 'This person has no access to Complaints in the Intranet.',
      client_transfers: 'This person has no access to Client transfers in the Intranet.',
      company_news: 'This person has no access to News in the Intranet.',
      my_results: 'My results are for the Trade department.',
      sales_results: 'This person does not see contract results in the Intranet.',
      tool_invoices: 'This person has no access to Tool invoices in the Intranet.',
      onboarding: 'This person has no access to Onboarding or Equipment in the Intranet.',
      employee_files: 'This person has no access to Employee files in the Intranet.',
      ai_costs: 'AI costs are for administrators only.',
      law_changes: 'This person does not see Regulatory status in the Intranet.',
      product_card: 'This person does not see Regulatory status in the Intranet.',
    };
    if (isRecruitmentTool(name)) return { text: 'This person has no access to Recruitment in the Intranet.', isError: true };
    return { text: why[name] ?? 'Not available.', isError: true };
  }
  if (isRecruitmentTool(name)) {
    const { data, candidates } = await runRecruitmentTool(name, input, readerId);
    return { text: JSON.stringify(data), isError: false, candidates };
  }
  if (name === 'my_contracts') return { text: JSON.stringify(await contractsOf(person!, input)), isError: false };
  if (name === 'deliveries') return { text: JSON.stringify(await deliveriesOf(person!, input)), isError: false };
  if (name === 'contract_archive') return { text: JSON.stringify(await archiveOf(person!, input)), isError: false };
  if (name === 'delivery_details') return { text: JSON.stringify(await deliveryDetailsOf(person!, input)), isError: false };
  if (name === 'complaints') return { text: JSON.stringify(await complaintsOf(person!, input)), isError: false };
  if (name === 'complaint_stats') return { text: JSON.stringify(await complaintStatsOf(person!, input)), isError: false };
  if (name === 'complaint_details') return { text: JSON.stringify(await complaintDetailsOf(person!, input)), isError: false };
  if (name === 'client_transfers') {
    const limit = typeof input.limit === 'number' && Number.isFinite(input.limit) ? Math.round(input.limit) : 20;
    return { text: JSON.stringify(await transfersFor(person!.email, limit)), isError: false };
  }
  if (name === 'company_news') return { text: JSON.stringify(await newsOf(input)), isError: false };
  if (name === 'sales_results') return { text: JSON.stringify(await resultsOf(person!, input)), isError: false };
  if (name === 'my_results') return { text: JSON.stringify(compactResults(await myResults(person!, { quarter: typeof input.quarter === 'string' ? input.quarter : null, commission: true }))), isError: false };
  if (name === 'ai_costs') return { text: JSON.stringify(await aiCostsOf(input)), isError: false };
  if (name === 'onboarding') return { text: JSON.stringify(await onboardingForChat(person!)), isError: false };
  if (name === 'employee_files') return { text: JSON.stringify(await employeeFilesForChat()), isError: false };
  if (name === 'my_equipment') return { text: JSON.stringify({ page: '/profile', equipment: (await heldBy(person!.id)).map(({ type, model, code, serial }) => ({ type: TYPE_NAMES[type], model, stickerCode: code, serial })) }), isError: false };
  if (name === 'company_files') {
    const files = (await listDownloads()).map((f) => ({ name: f.title, category: f.category, description: f.description, fileName: f.fileName, addedOn: f.fileAt.slice(0, 10), link: `/downloads?${new URLSearchParams({ q: f.title })}` }));
    return { text: JSON.stringify({ page: '/downloads', files }), isError: false };
  }
  if (name === 'tool_invoices') return { text: JSON.stringify(await toolInvoicesOf(input)), isError: false };
  if (name === 'product_card') return productCardOf(person!, input);
  if (name === 'law_changes') return { text: JSON.stringify({ page: '/regulatory/changes', ...(await laws()) }), isError: false };
  const today = todayInPoland();
  if (name === 'my_leave') {
    const thisYear = Number(today.slice(0, 4));
    const asked = typeof input.year === 'number' ? Math.round(input.year) : thisYear;
    const year = asked >= 2020 && asked <= thisYear + 1 ? asked : thisYear;
    const settings = await allSettings();
    const balance = (await balances([person!.id], year, settings)).get(person!.id);
    const { data, error } = await db()
      .from('leave_requests')
      .select('type, start_date, end_date, half_day, days, status, decision_note')
      .eq('user_id', person!.id)
      .gte('start_date', `${year}-01-01`)
      .lte('start_date', `${year}-12-31`)
      .order('start_date');
    if (error) throw error;
    const requests = (data ?? []).map((r) => ({
      type: LEAVE_TYPE_NAMES[r.type as LeaveType] ?? String(r.type),
      firstDay: String(r.start_date),
      lastDay: String(r.end_date),
      ...(r.half_day ? { halfDay: true } : {}),
      workingDays: Number(r.days),
      status: LEAVE_STATUS_NAMES[r.status as LeaveStatus] ?? String(r.status),
      ...(r.decision_note ? { decisionNote: String(r.decision_note) } : {}),
    }));
    return { text: JSON.stringify({ person: person!.name, year, today, balance, requests }), isError: false };
  }
  const { from, days } = calendarArgs(input, today);
  const week = await calendarWeek(person!, from, days);
  return {
    text: JSON.stringify({
      from,
      days,
      today,
      companyCalendar: week.google === 'on' ? 'connected' : 'not connected here (only holidays and leave)',
      items: week.items.map(compactItem),
    }),
    isError: false,
  };
}

/** my_contracts: the contracts the person sees, with status, newest first (contracts_api.list, like My contracts). */
async function contractsOf(person: IntranetPerson, input: Record<string, unknown>) {
  const scope = contractScope(person);
  const statuses = contractStatuses(input.status, scope.waiting);
  const limit = typeof input.limit === 'number' && Number.isFinite(input.limit) ? Math.min(Math.max(Math.round(input.limit), 1), 50) : 20;
  if (statuses && !statuses.length) return { scope: scope.all ? 'all contracts' : 'own contracts', total: 0, items: [], note: 'Nothing waits for this person to accept or sign.' };
  const { data, error } = await centralDb().schema('contracts_api').rpc('list', {
    p_owner: scope.all ? null : person.email,
    ...(!scope.all && scope.createdBy ? { p_created_by: person.email } : {}),
    p_statuses: statuses,
    p_q: typeof input.query === 'string' && input.query.trim() ? input.query.trim().slice(0, 100) : null,
    p_limit: limit,
    p_offset: 0,
  });
  if (error) throw new Error(`contracts_api.list failed (${error.code ?? 'unknown'})`);
  const found = data as ContractList;
  return {
    scope: scope.all ? 'all contracts' : 'own contracts',
    total: found.total,
    items: found.items.map((c) => ({
      number: c.id,
      kind: c.type === 'S' ? 'sale' : 'purchase',
      status: STATUS_LABELS[c.status] ?? c.status,
      client: c.companyName,
      ...(scope.all ? { trader: c.ownerName } : {}),
      amountNet: c.amountNet,
      currency: c.currency,
      ...(c.boardRequired ? { boardSigns: true } : {}),
      submitted: c.submissionDate,
      lastChange: c.updatedAt,
    })),
  };
}

const limitOf = (value: unknown, fallback: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(Math.round(value), 1), max) : fallback;
const queryOf = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 100) : null);

/** The numbers of the contracts the person sees in Contracts (own, and made for others), as Deliveries filters them. */
async function ownContractIds(person: IntranetPerson, createdBy: boolean): Promise<Set<string>> {
  const ids = new Set<string>();
  for (let offset = 0; offset < 2000; offset += 200) {
    const { data, error } = await centralDb().schema('contracts_api').rpc('list', {
      p_owner: person.email,
      ...(createdBy ? { p_created_by: person.email } : {}),
      p_statuses: null, p_q: null, p_limit: 200, p_offset: offset,
    });
    if (error) throw new Error(`contracts_api.list failed (${error.code ?? 'unknown'})`);
    const page = data as ContractList;
    page.items.forEach((c) => ids.add(c.id));
    if (page.items.length < 200) break;
  }
  return ids;
}

/** Which deliveries the person sees: every contract's (as in Deliveries for administration and logistics) or own. */
export function deliveryScope(p: IntranetPerson): 'all' | 'own' {
  return p.role === 'admin' || contractScope(p).all ? 'all' : 'own';
}

/** deliveries: Contracts → Deliveries with the same rule (contracts_api.deliveries; traders only their own contracts). */
async function deliveriesOf(person: IntranetPerson, input: Record<string, unknown>) {
  const { data, error } = await centralDb().schema('contracts_api').rpc('deliveries', {});
  if (error) throw new Error(`contracts_api.deliveries failed (${error.code ?? 'unknown'})`);
  let items = (data ?? []) as DeliveryItem[];
  const scope = deliveryScope(person);
  if (scope === 'own') {
    const ids = await ownContractIds(person, contractScope(person).createdBy);
    items = items.filter((i) => ids.has(i.id));
  }
  const today = todayInPoland();
  const when = typeof input.when === 'string' && (DELIVERY_GROUPS as readonly string[]).includes(input.when) ? (input.when as DeliveryGroup) : 'open';
  const kind = input.kind === 'sale' ? 'S' : input.kind === 'purchase' ? 'P' : null;
  const q = queryOf(input.query);
  const found = items
    .map((item) => ({ item, group: deliveryGroup(item, today) }))
    .filter(({ item, group }) => (when === 'open' ? group !== 'done' : group === when) && (!kind || item.type === kind) && (!q || deliverySearch(item, q).hit))
    .sort((a, b) => (a.item.delivery.dateFrom || '9999').localeCompare(b.item.delivery.dateFrom || '9999'));
  const limit = limitOf(input.limit, 25, 50);
  return {
    scope: scope === 'all' ? 'all contracts' : 'own contracts',
    today,
    total: found.length,
    items: found.slice(0, limit).map(({ item, group }) => {
      const shipped = shippedShare(item);
      return {
        contract: item.id,
        kind: item.type === 'S' ? 'sale (outgoing)' : 'purchase (incoming)',
        when: DELIVERY_GROUP_LABELS[group],
        window: deliveryWindow(item.delivery),
        incoterm: item.delivery.incoterm,
        place: [item.delivery.city, item.delivery.country].filter(Boolean).join(', '),
        party: item.companyName,
        ...(scope === 'all' ? { trader: item.ownerName } : {}),
        products: item.products.map((p) => `${p.name} ${p.quantity} ${p.unit}`),
        ...(shipped !== null ? { shippedPercent: Math.round(shipped * 100), inPackingListsPercent: Math.round((packedShare(item) ?? 0) * 100) } : {}),
        ...(item.enovaOrder ? { enovaOrder: item.enovaOrder } : {}),
        ...(item.shipping?.trackingNumber ? { tracking: item.shipping.trackingNumber } : {}),
        ...(customerPickup(item) ? { customerPickup: 'the customer collects from our warehouse' } : {}),
        ...(item.shipping?.notes ? { shippingNotes: item.shipping.notes.slice(0, 300) } : {}),
      };
    }),
  };
}

/** The words of a query in lower case without separators, to match contract numbers typed as "34 s mk" or "34-S-MK". */
const numberKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Whether a contract of the Contract generator matches the query: its number, or any field Deliveries searches. */
export function generatorMatches(item: DeliveryItem, q: string): boolean {
  const key = numberKey(q);
  return (key.length >= 2 && numberKey(item.id).includes(key)) || deliverySearch(item, q).hit;
}

const joined = (...parts: unknown[]) => parts.map(filled).filter(Boolean).join(', ');

/** One contract of the Contract generator with its full delivery (contracts_api.get) and shipments. */
export function generatorDetails(item: DeliveryItem, contract: Contract | null, all: boolean) {
  const d = contract?.data.delivery;
  const shipped = shippedShare(item);
  return {
    contract: item.id,
    source: 'Contract generator',
    kind: item.type === 'S' ? 'sale (outgoing)' : 'purchase (incoming)',
    status: STATUS_LABELS[item.status] ?? item.status,
    ...(all ? { trader: item.ownerName } : {}),
    party: item.companyName,
    incoterm: d?.incoterm ?? item.delivery.incoterm,
    ...(d?.byAir ? { byAir: true } : {}),
    address: d ? joined(d.street, d.postalCode, d.city, d.country) : joined(item.delivery.city, item.delivery.country),
    window: deliveryWindow(item.delivery),
    ...(filled(d?.instructions) ? { instructions: filled(d?.instructions).slice(0, 500) } : {}),
    ...(d && joined(d.contactName, d.contactEmail, d.contactPhone) ? { deliveryContact: joined(d.contactName, d.contactEmail, d.contactPhone) } : {}),
    goods: item.products.map((p) => `${p.name} ${p.quantity} ${p.unit}`),
    ...(item.enovaOrder ? { enovaOrder: item.enovaOrder } : {}),
    ...(shipped !== null ? { shippedPercent: Math.round(shipped * 100), inPackingListsPercent: Math.round((packedShare(item) ?? 0) * 100) } : {}),
    ...(item.packingLists.length ? { packingLists: item.packingLists.map((l) => `${l.id} (${l.status})`) } : {}),
    ...(item.shipping?.trackingNumber ? { tracking: item.shipping.trackingNumber } : {}),
    ...(item.shipping?.trackingLink ? { trackingLink: item.shipping.trackingLink } : {}),
    ...(customerPickup(item) ? { customerPickup: 'the customer collects from our warehouse; the delivery address does not matter' } : {}),
    ...(item.shipping?.notes ? { shippingNotes: item.shipping.notes.slice(0, 500) } : {}),
  };
}

/** One contract of the old intranet archive with its delivery, as Contracts → Archive (old intranet) shows it. */
export function archiveDetails(c: ArchiveContract, all: boolean) {
  const d = c.delivery;
  const from = archiveDate(d?.dateFrom);
  const to = archiveDate(d?.dateTo);
  const contact = d ? joined([filled(d.contactPersonFirstName), filled(d.contactPersonLastName)].filter(Boolean).join(' '), d.contactPersonEmail, d.contactPersonPhone) : '';
  return {
    contract: c.id,
    source: 'old intranet archive',
    kind: c.type === 'S' ? 'sale (outgoing)' : c.type === 'P' ? 'purchase (incoming)' : c.type,
    status: c.status,
    ...(all ? { trader: c.ownerName } : {}),
    party: c.companyName,
    incoterm: filled(d?.deliveryBasis),
    ...(d?.byAir ? { byAir: true } : {}),
    address: d ? joined(d.street, d.postalCode, d.city, d.countryCode) : '',
    window: from || to ? [from, to].filter(Boolean).join(' – ') : 'no delivery date',
    ...(filled(d?.instructions) ? { instructions: filled(d?.instructions).slice(0, 500) } : {}),
    ...(contact ? { deliveryContact: contact } : {}),
    goods: c.lines.map((l) => [filled(l.productName), filled(l.quantity), filled(l.unit)].filter(Boolean).join(' ')),
    ...(archiveDate(c.shipmentDate) ? { shipmentDate: archiveDate(c.shipmentDate) } : {}),
    ...(filled(c.proformaInvoiceNumber) ? { proformaInvoice: filled(c.proformaInvoiceNumber) } : {}),
    ...(filled(c.vatInvoiceNumber) ? { vatInvoice: filled(c.vatInvoiceNumber) } : {}),
    ...(c.packingLists?.length
      ? { packingLists: c.packingLists.map((l) => [filled(l.number), archiveDate(l.shipmentDate)].filter(Boolean).join(' ') || 'packing list') }
      : {}),
  };
}

/**
 * delivery_details (Paweł 16.12.2026: logistics needs the full delivery details of every contract): one contract or
 * one client's contracts from the Contract generator and the old intranet archive. People who see every contract's
 * deliveries (deliveryScope 'all': administrators, View contracts, contract administration, signers) get every
 * contract; traders only their own, as in Deliveries and in Archive (old intranet).
 */
async function deliveryDetailsOf(person: IntranetPerson, input: Record<string, unknown>) {
  const q = queryOf(input.query);
  if (!q || q.length < 2) return { error: 'Give a contract number or a client name (at least 2 characters).' };
  const limit = limitOf(input.limit, 5, 10);
  const scope = deliveryScope(person);
  const all = scope === 'all';
  const { data, error } = await centralDb().schema('contracts_api').rpc('deliveries', {});
  if (error) throw new Error(`contracts_api.deliveries failed (${error.code ?? 'unknown'})`);
  let items = ((data ?? []) as DeliveryItem[]).filter((i) => generatorMatches(i, q));
  if (!all) {
    const ids = await ownContractIds(person, contractScope(person).createdBy);
    items = items.filter((i) => ids.has(i.id));
  }
  items = items.sort((a, b) => (b.submissionDate || '').localeCompare(a.submissionDate || '')).slice(0, limit);
  const generator = await Promise.all(
    items.map(async (item) => {
      const { data: c, error: e } = await centralDb().schema('contracts_api').rpc('get', { p_id: item.id });
      if (e) throw new Error(`contracts_api.get failed (${e.code ?? 'unknown'})`);
      return generatorDetails(item, (c ?? null) as Contract | null, all);
    }),
  );
  // The archive: everyone's for people who see every contract, else (as Archive (old intranet)) the person's own.
  const viewer = all ? null : archiveViewerName(person);
  const ask = (p_q: string) =>
    centralDb().schema('contracts_api').rpc('archive_list', { p_viewer_name: viewer, p_q, p_type: null, p_owner: null, p_year: null, p_limit: limit, p_offset: 0 });
  let list = await ask(q);
  if (list.error) throw new Error(`contracts_api.archive_list failed (${list.error.code ?? 'unknown'})`);
  // "34 s mk 2026" or "34/S/MK" find the archive's "34-S-MK-2026" too.
  if (!(list.data as ArchiveList).items.length && /\d/.test(q) && /[\s/_.]/.test(q.trim())) {
    list = await ask(q.trim().replace(/[\s/_.]+/g, '-'));
    if (list.error) throw new Error(`contracts_api.archive_list failed (${list.error.code ?? 'unknown'})`);
  }
  const archiveItems = (list.data as ArchiveList).items.slice(0, Math.max(limit - generator.length, 0));
  const archive = await Promise.all(
    archiveItems.map(async (a) => {
      const { data: c, error: e } = await centralDb().schema('contracts_api').rpc('archive_get', { p_id: a.id, p_viewer_name: viewer });
      if (e) throw new Error(`contracts_api.archive_get failed (${e.code ?? 'unknown'})`);
      return c ? archiveDetails(c as ArchiveContract, all) : null;
    }),
  );
  const found = [...generator, ...archive.filter((c) => c !== null)];
  return {
    scope: all ? 'all contracts' : 'own contracts',
    found: found.length,
    contracts: found,
    ...(!found.length ? { note: all ? 'No contract matches. Check the number or the client name.' : 'No contract of the asker matches; contracts of other traders are not shown.' } : {}),
  };
}

/** One old contract with what Archive (old intranet) shows: goods with prices, payment, documents, delivery, invoices. */
export function archiveContractDetails(c: ArchiveContract, all: boolean) {
  const pay = c.paymentTerms;
  const payment = pay
    ? [
        filled(pay.paymentType),
        pay.usesFactoring ? 'factoring' : '',
        archiveDate(pay.prepaymentDetails?.prepaymentDueDate) ? `prepayment due ${archiveDate(pay.prepaymentDetails?.prepaymentDueDate)}` : '',
        archiveDate(pay.deferredPaymentDetails?.paymentDueDate) ? `payment due ${archiveDate(pay.deferredPaymentDetails?.paymentDueDate)}` : '',
        filled(pay.deferredPaymentDetails?.daysFromInvoiceDate) ? `${filled(pay.deferredPaymentDetails?.daysFromInvoiceDate)} days from the invoice` : '',
        filled(pay.additionalPaymentNotes).slice(0, 300),
      ].filter(Boolean).join('; ')
    : '';
  const delivery = archiveDetails(c, all);
  return {
    contract: c.id,
    kind: delivery.kind,
    status: c.status,
    ...(c.archived ? { archived: true } : {}),
    ...(all ? { trader: c.ownerName } : {}),
    party: c.companyName,
    date: c.submissionDate,
    value: `${c.amount} ${c.currency} net`,
    goods: c.lines.map((l) => {
      const total = archiveLineTotal(l);
      return [
        filled(l.productName),
        filled(l.productGrade),
        [filled(l.quantity), filled(l.unit)].filter(Boolean).join(' '),
        filled(l.unitPrice) ? `${filled(l.unitPrice)} ${filled(l.currency) || c.currency}/${filled(l.priceUnit) || filled(l.unit)}` : '',
        total !== null ? `= ${total} ${filled(l.currency) || c.currency}` : '',
      ].filter(Boolean).join(', ');
    }),
    ...(payment ? { payment } : {}),
    ...(c.requiredDocuments?.length ? { documents: c.requiredDocuments.map(filled).filter(Boolean) } : {}),
    ...(filled(c.linkedContractId) ? { linkedContract: filled(c.linkedContractId) } : {}),
    delivery: { incoterm: delivery.incoterm, address: delivery.address, window: delivery.window },
    ...(delivery.shipmentDate ? { shipmentDate: delivery.shipmentDate } : {}),
    ...(delivery.proformaInvoice ? { proformaInvoice: delivery.proformaInvoice } : {}),
    ...(delivery.vatInvoice ? { vatInvoice: delivery.vatInvoice } : {}),
  };
}

/**
 * contract_archive (Paweł 16.12.2026: "wgląd w archiwalne kontrakty ze starego intranetu"): Contracts → Archive
 * (intranet) with the same rule: a trader sees only their own old contracts (by name), the whole archive only
 * administrators, contracts-archive and logistics with contracts-view (archiveViewerName, seesWholeArchive).
 */
async function archiveOf(person: IntranetPerson, input: Record<string, unknown>) {
  const viewer = archiveViewerName(person);
  const whole = seesWholeArchive(person);
  const limit = limitOf(input.limit, 10, 25);
  const year = typeof input.year === 'number' && input.year >= 2000 && input.year <= 2100 ? Math.round(input.year) : null;
  const ask = (p_q: string | null) =>
    centralDb().schema('contracts_api').rpc('archive_list', {
      p_viewer_name: viewer,
      p_q,
      p_type: input.kind === 'sale' ? 'S' : input.kind === 'purchase' ? 'P' : null,
      p_owner: whole ? queryOf(input.trader) : null,
      p_year: year,
      p_limit: limit,
      p_offset: 0,
    });
  const q = queryOf(input.query);
  let list = await ask(q);
  if (list.error) throw new Error(`contracts_api.archive_list failed (${list.error.code ?? 'unknown'})`);
  if (q && !(list.data as ArchiveList).items.length && /\d/.test(q) && /[\s/_.]/.test(q)) {
    list = await ask(q.replace(/[\s/_.]+/g, '-'));
    if (list.error) throw new Error(`contracts_api.archive_list failed (${list.error.code ?? 'unknown'})`);
  }
  const found = list.data as ArchiveList;
  const details =
    found.items.length && found.items.length <= 3
      ? await Promise.all(
          found.items.map(async (a) => {
            const { data, error } = await centralDb().schema('contracts_api').rpc('archive_get', { p_id: a.id, p_viewer_name: viewer });
            if (error) throw new Error(`contracts_api.archive_get failed (${error.code ?? 'unknown'})`);
            return data ? archiveContractDetails(data as ArchiveContract, whole) : null;
          }),
        )
      : null;
  return {
    scope: whole ? 'the whole archive' : 'the asker\'s own old contracts',
    total: found.total,
    ...(details
      ? { contracts: details.filter((c) => c !== null) }
      : {
          contracts: found.items.map((a) => ({
            contract: a.id,
            kind: a.type === 'S' ? 'sale' : a.type === 'P' ? 'purchase' : a.type,
            status: a.status,
            ...(whole ? { trader: a.ownerName } : {}),
            party: a.companyName,
            date: a.submissionDate,
            value: `${a.amount} ${a.currency} net`,
            goods: a.products,
          })),
        }),
    ...(!found.total && !whole ? { note: 'Only the asker\'s own old contracts are shown; contracts of other traders are not.' } : {}),
  };
}

/** complaints: the same list as the Complaints module (complaints_api.list; open/all only for complaints-admin). */
async function complaintsOf(person: IntranetPerson, input: Record<string, unknown>) {
  const admin = canUse(person, 'complaints-admin');
  const asked = input.scope === 'open' || input.scope === 'all' ? input.scope : 'mine';
  const scope = admin ? asked : 'mine';
  const { data, error } = await centralDb().schema('complaints_api').rpc('list', {
    p_email: scope === 'mine' ? person.email : null,
    p_statuses: scope === 'open' ? ACTIVE_STATUSES : null,
    p_q: queryOf(input.query),
    p_limit: limitOf(input.limit, 20, 50),
    p_offset: 0,
  });
  if (error) throw new Error(`complaints_api.list failed (${error.code ?? 'unknown'})`);
  const found = data as ComplaintList;
  return {
    scope: scope === 'mine' ? 'complaints that concern the asker' : scope === 'open' ? 'all open complaints' : 'all complaints',
    ...(asked !== scope ? { note: 'Only the complaint administration sees every complaint; these are the ones that concern the asker.' } : {}),
    total: found.total,
    items: found.items.map((c) => ({
      number: c.id,
      status: COMPLAINT_STATUS_LABELS[c.status as ComplaintStatus] ?? c.status,
      type: COMPLAINT_TYPE_LABELS[c.type as ComplaintType] ?? c.type,
      client: c.clientName,
      supplier: c.supplierName,
      product: c.productName,
      salesContract: c.salesContractId,
      ...(c.purchaseContractId ? { purchaseContract: c.purchaseContractId } : {}),
      handler: c.handler?.name ?? null,
      opened: c.createdAt,
      lastChange: c.updatedAt,
      answerClientBy: c.clientResponseDue,
      ...(answerOverdue(c) ? { answerOverdue: true } : {}),
      ...(ACTIVE_STATUSES.includes(c.status) ? { daysWithoutChange: daysOpen(c.updatedAt) } : {}),
    })),
  };
}

/** complaint_details: the card of one complaint, for people who may open it (maySee, as on the page). */
async function complaintDetailsOf(person: IntranetPerson, input: Record<string, unknown>) {
  const id = String(input.number ?? '').trim().toUpperCase().slice(0, 20);
  const { data, error } = await centralDb().schema('complaints_api').rpc('get', { p_id: id });
  if (error) throw new Error(`complaints_api.get failed (${error.code ?? 'unknown'})`);
  const c = data as Complaint | null;
  if (!c || !maySee(c, { email: person.email, isComplaintAdmin: canUse(person, 'complaints-admin') })) {
    return { found: false, note: 'There is no such complaint among the ones this person may see.' };
  }
  return complaintCard(c, await complaintMails(c.id, await members()));
}

const dayOf = (value: unknown) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : null);

/** complaint_stats: totals of the complaints the person sees in the module (all only for complaints-admin). */
async function complaintStatsOf(person: IntranetPerson, input: Record<string, unknown>) {
  const all = canUse(person, 'complaints-admin');
  const from = dayOf(input.from);
  const to = dayOf(input.to);
  const { data, error } = await centralDb().schema('complaints_api').rpc('stats_rows', { p_email: all ? null : person.email, p_from: from, p_to: to });
  // PGRST202: db/central/apex_chat_complaint_stats.sql has not been run yet.
  if (error?.code === 'PGRST202') return { ready: false, note: 'Totals of complaints are not available yet; use the list (complaints).' };
  if (error) throw new Error(`complaints_api.stats_rows failed (${error.code ?? 'unknown'})`);
  const by = (COMPLAINT_GROUPS as readonly unknown[]).includes(input.by) ? (input.by as ComplaintGroup) : null;
  return {
    scope: all ? 'all complaints' : 'complaints that concern the asker',
    registeredFrom: from,
    registeredTo: to,
    ...complaintStats((data ?? []) as ComplaintRow[], by),
    note: 'Amounts, quantities and dates are missing in some complaints, so sums and averages cover only those that have them. Names are grouped as written in the complaints.',
  };
}

/** A long text cut with a clear mark, so that the model says it has only a part. */
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}… (cut: ${text.length - max} more characters in the Intranet)` : text);
const CARD_HISTORY = 20;
const CARD_MAILS = 20;

/** What the assistant tells about a complaint: the card, the last steps and the e-mails. */
export function complaintCard(c: Complaint, mails: readonly ComplaintMail[]) {
  const suggested = mailStatus(c, mails, NEXT_STATUSES[c.status]);
  return {
    found: true,
    number: c.id,
    link: `/complaints/${encodeURIComponent(c.id)}`,
    status: COMPLAINT_STATUS_LABELS[c.status],
    type: COMPLAINT_TYPE_LABELS[c.type],
    client: c.clientName,
    supplier: c.supplierName,
    product: c.productName,
    salesContract: c.salesContractId,
    purchaseContract: c.purchaseContractId || null,
    handler: c.handler.name,
    trader: c.trader?.name ?? null,
    registeredBy: c.createdBy.name,
    purchaseContractOwner: c.purchaseOwner?.name ?? null,
    opened: c.createdAt,
    lastChange: c.updatedAt,
    resolved: c.resolvedAt,
    ...(c.legacyId ? { oldIntranetNumber: c.legacyId } : {}),
    ...(answerOverdue(c) ? { answerOverdue: true } : {}),
    description: cut(c.description, 8000),
    ...Object.fromEntries(MAIL_FIELDS.map((f) => [f, mailValue(f, c)]).filter(([, v]) => v)),
    outcome: c.outcome && OUTCOME_LABELS[c.outcome],
    settlement: c.settlement && SETTLEMENT_LABELS[c.settlement],
    resolutionNotes: cut(c.resolutionNotes, 3000) || null,
    files: c.files.slice(-30).map((f) => ({ name: f.fileName, category: FILE_CATEGORY_LABELS[f.category], addedBy: f.uploadedBy.name, added: f.uploadedAt })),
    ...(c.files.length > 30 ? { earlierFilesNotShown: c.files.length - 30 } : {}),
    ...(c.events.length > CARD_HISTORY ? { earlierHistoryNotShown: c.events.length - CARD_HISTORY } : {}),
    history: c.events.slice(-CARD_HISTORY).map((e) => ({
      at: e.at,
      by: e.actorName,
      what: e.action,
      status: e.toStatus ? COMPLAINT_STATUS_LABELS[e.toStatus] : undefined,
      comment: e.action === 'mail' ? fieldNames((e.comment ?? '').split(',')) : (e.comment && cut(e.comment, 1000)) || undefined,
    })),
    ...(suggested ? { statusSuggestedByLastEmail: COMPLAINT_STATUS_LABELS[suggested.status] } : {}),
    ...(mails.length > CARD_MAILS ? { earlierEmailsNotShown: mails.length - CARD_MAILS } : {}),
    emails: mails.slice(0, CARD_MAILS).map((m) => ({
      sent: m.sentAt,
      writtenBy: m.fromName ? `${m.fromName} (${PARTY_LABELS[m.party]})` : PARTY_LABELS[m.party],
      subject: m.subject,
      summary: m.summary,
      ...(m.attachments.length ? { attachments: m.attachments } : {}),
    })),
    contentNote: 'You see only the names of files and attachments, not what is in them.',
    emailsNote: 'E-mails come only from mailboxes connected to the knowledge base, so some may be missing. The status is changed by people.',
  };
}

/** company_news: published posts of News, newest first (everyone with News sees all of them). */
async function newsOf(input: Record<string, unknown>) {
  const limit = limitOf(input.limit, 5, 10);
  let query = db()
    .from('news_posts')
    .select('title, summary, body, published_at, author_id, legacy_author')
    .eq('status', 'published')
    .order('published_at', { ascending: false })
    .limit(limit);
  const pattern = searchPattern(queryOf(input.query));
  if (pattern) query = query.or(`title.ilike.${pattern},summary.ilike.${pattern},body.ilike.${pattern}`);
  const { data, error } = await query;
  if (error) throw error;
  const rows = data ?? [];
  const ids = [...new Set(rows.map((r) => r.author_id).filter(Boolean).map(String))];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data: people, error: peopleError } = await db().from('profiles').select('id, full_name').in('id', ids);
    if (peopleError) throw peopleError;
    (people ?? []).forEach((p) => names.set(String(p.id), (p.full_name as string | null)?.trim() || ''));
  }
  return {
    posts: rows.map((r) => ({
      title: String(r.title),
      published: r.published_at ? String(r.published_at).slice(0, 10) : null,
      author: (r.author_id && names.get(String(r.author_id))) || (r.legacy_author as string | null) || null,
      ...(r.summary ? { summary: String(r.summary) } : {}),
      text: plainText(String(r.body ?? '')).slice(0, limit > 3 ? 800 : 2500),
    })),
  };
}

const nameKey = (name: string) => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

/** The person's own contracts in the rows: count and EUR of sales and purchases. */
export function ownTotals(rows: ContractRow[], name: string) {
  const mine = rows.filter((r) => r.owner_name && nameKey(r.owner_name) === nameKey(name));
  const of = (type: 'S' | 'P') => {
    const list = mine.filter((r) => r.contract_type === type);
    return { contracts: list.length, eur: Math.round(list.reduce((s, r) => s + (Number(r.value_eur) || 0), 0)) };
  };
  return { sales: of('S'), purchases: of('P') };
}

/** tool_invoices: a month of Tool invoices as the page shows it, without files and links. */
async function toolInvoicesOf(input: Record<string, unknown>) {
  const thisMonth = monthOf(new Date());
  const month = typeof input.month === 'string' && isMonth(input.month) && input.month <= thisMonth ? input.month : thisMonth;
  const { tools, invoices } = await toolInvoicesBoard(month);
  return {
    month,
    page: '/tool-invoices',
    tools: tools.flatMap((tool) => {
      const own = invoices.filter((i) => i.toolId === tool.id);
      if (!tool.active && !own.length) return [];
      return [{
        tool: toolLabel(tool),
        invoiceComes: tool.cycle,
        state: toolState(tool, own, month, thisMonth),
        documents: own.map((i) => ({ number: i.number, date: i.issuedOn, amount: i.amount, currency: i.currency, pdf: i.hasFile, ...(i.link ? { onlyLink: true } : {}) })),
      }];
    }),
  };
}

/** ai_costs: a month of AI costs, or one day of it, counted like the page. */
async function aiCostsOf(input: Record<string, unknown>) {
  const today = new Date().toISOString().slice(0, 10);
  return aiCostsForChat(await aiCostsData(today), input, today);
}

const money = (value: number) => Math.round(value * 100) / 100;
const costParts = ({ areas, models }: Pick<MonthView, 'areas' | 'models'>) => ({
  areas: areas.filter((a) => a.spent > 0).map((a) => ({ area: areaName(a.area), spent: money(a.spent), items: a.items.filter((i) => i.usd > 0).slice(0, 12).map((i) => ({ name: i.name, usd: money(i.usd), ...(i.tokens ? { tokens: i.tokens, calls: i.requests } : {}) })) })),
  models: models.map((x) => ({ model: modelName(x.model), usd: money(x.usd), tokens: allTokens(x), calls: x.requests })),
});

export function aiCostsForChat(data: AiCostsData, input: Record<string, unknown>, today: string): Record<string, unknown> {
  if (input.day !== undefined && input.day !== '') {
    const day = String(input.day);
    const first = `${firstMonth(today)}-01`;
    if (!DAY.test(day) || Number.isNaN(Date.parse(day)) || day < first || day > today) return { error: `Give a day as YYYY-MM-DD, from ${first} to ${today}.` };
    const view = dayView(data, day, today);
    return {
      day,
      page: '/ai-costs',
      currency: 'USD',
      spent: money(view.spent),
      claudeApi: money(view.api),
      invoices: money(view.fixed),
      ...costParts(view),
      ...(view.complete ? {} : { note: 'The Claude Console does not have this whole day (yet): the real cost may be higher.' }),
    };
  }
  const month = isMonth(input.month) && input.month >= firstMonth(today) && input.month <= today.slice(0, 7) ? input.month : today.slice(0, 7);
  const view = monthView(data, month, today);
  return {
    month,
    page: '/ai-costs',
    currency: 'USD',
    spent: money(view.spent),
    ...(view.current ? { forecast: money(view.forecast), claudeApiPerDay: money(view.apiPerDay) } : {}),
    monthBefore: money(view.before),
    budgets: budgetStates(view, data.budgets).map((b) => ({ area: areaName(b.area), limit: b.limit, spent: money(b.spent), forecast: money(b.forecast), state: b.level })),
    ...(view.current ? { alerts: alertsNow(data, today).map((a) => `${a.title}. ${a.body}`) } : {}),
    ...costParts(view),
    // Days are counted in UTC, like in the Claude Console. Today is not finished.
    days: view.days.filter((d) => d.spent !== null).map((d) => {
      const invoices = view.fixedCosts.filter((f) => !f.expected && f.day === d.day).reduce((t, f) => t + f.usd, 0);
      return { day: d.day, claudeApi: money(d.apiTotal), ...(invoices ? { invoices: money(invoices) } : {}) };
    }),
    ...(view.official ? {} : { note: 'The Claude Console has no data for this month: Claude API costs come from credits bought and known calls.' }),
  };
}

/** sales_results: the home page's numbers for a month, each part only for who sees it there. */
async function resultsOf(person: IntranetPerson, input: Record<string, unknown>) {
  const thisMonth = monthOf(new Date());
  const month = typeof input.month === 'string' && isMonth(input.month) && input.month <= thisMonth ? input.month : thisMonth;
  const rows = await contractsBetween(monthStart(month), monthStart(shiftMonth(month, 1)));
  const result: Record<string, unknown> = { month, mine: { person: person.name, ...ownTotals(rows, person.name) } };
  if (canSeeWidget(person, 'leaderboard')) {
    const { data, error } = await db().from('profiles').select('id, full_name, department, job_title').is('deactivated_at', null);
    if (error) throw error;
    const people = (data ?? [])
      .filter((r) => typeof r.full_name === 'string' && r.full_name.trim())
      .map((r) => ({ id: String(r.id), name: String(r.full_name).trim(), department: (r.department as string | null) || null, jobTitle: (r.job_title as string | null) || null, avatarUrl: null }));
    // The same ranking as the widget: numbers of contracts only, no values or clients of other people.
    result.leaderboard = rank(people, rows, person.role === 'admin', month).entries.map((e, i) => ({ place: i + 1, name: e.name, contracts: e.contracts }));
  }
  if (canSeeWidget(person, 'contracts')) {
    const previous = await contractsBetween(monthStart(shiftMonth(month, -1)), monthStart(month));
    result.company = summarize(month, rows, previous);
  }
  return result;
}

/**
 * product_card (17.12.2026, Paweł: "AI Assistant ma mieć zaktualizowane zakresy wiedzy"): the same card as
 * /regulatory/products/<id>, with the same rules (productCard: contracts of others only counted unless the person sees
 * the whole archive, tickets only for Purchase and administrators). A name finds the product first; several matches
 * come back as a list to choose from.
 */
async function productCardOf(person: IntranetPerson, input: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  let id = typeof input.productId === 'number' && Number.isInteger(input.productId) && input.productId > 0 ? input.productId : null;
  if (id === null) {
    const query = typeof input.query === 'string' ? input.query.trim().slice(0, 120) : '';
    if (query.length < 2) return { text: 'Give a product name (at least 2 characters) or productId.', isError: true };
    const found = (await regulatorySearch(query)).products;
    const exact = found.filter((p) => p.product.toLowerCase() === query.toLowerCase());
    const pick = exact.length === 1 ? exact : found;
    if (pick.length === 0) return { text: JSON.stringify({ found: 0, note: 'None of our catalogue products matches. product_regulatory or the Regulatory status → Check tab can still check any ingredient.' }), isError: false };
    if (pick.length > 1) {
      return { text: JSON.stringify({ found: pick.length, note: 'Several products match: ask which one, or call again with productId.', products: pick.slice(0, 10).map((p) => ({ productId: p.productId, product: p.product, status: p.status, enovaCode: p.enovaCode })) }), isError: false };
    }
    id = pick[0].productId;
  }
  try {
    const view = await productCard(id, person);
    if (!view.ready || !view.card) return { text: 'The product card is not available in the central database yet. Say so to the user.', isError: true };
    return { text: JSON.stringify(cardForChat(view.card)), isError: false };
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return { text: 'No such product.', isError: true };
    throw error;
  }
}

/** The card as the model needs it: facts and links to the Intranet, no internal ids beyond the product's. */
export function cardForChat(card: ProductCard): Record<string, unknown> {
  return {
    productId: card.productId,
    product: card.product,
    link: `/regulatory/products/${card.productId}`,
    category: card.category,
    enovaCode: card.enovaCode,
    cnCode: card.cnCode,
    status: card.status,
    note: card.note,
    checkedAt: card.checkedAt,
    sources: card.items.map((i) => ({ substance: i.substance, part: i.part || null, status: i.status, note: i.note, source: i.source, legalBasis: i.legalBasis, url: i.url, why: i.reason })),
    contracts: card.contracts.map((c) => ({ contract: c.id, link: contractLink(c), type: c.type, status: c.status, date: c.date, quantityKg: c.quantityKg, company: c.company, trader: c.trader })),
    contractsOfOtherTraders: card.otherContracts,
    reasonsInContracts: card.reasons,
    statusHistory: card.history,
    openTickets: card.tickets ?? 'not shown to this person',
  };
}
