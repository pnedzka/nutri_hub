// Tool invoices (/tool-invoices, 22.12.2026): invoices of the online tools the company pays for, collected from the
// connected mailboxes or uploaded, so administration downloads them without asking Paweł. People with the permission only
// download; administrators also upload, correct and keep the list of tools (22.12.2026). Shapes and rules shared by
// the server (api/_lib/toolInvoices.ts) and the page (src/pages/toolInvoices/). Data: db/central/tool_invoices.sql.

export const CYCLES = ['monthly', 'yearly', 'irregular'] as const;
export type Cycle = (typeof CYCLES)[number];
export const CYCLE_LABELS: Record<Cycle, string> = { monthly: 'Every month', yearly: 'Once a year', irregular: 'From time to time' };


export const CURRENCIES = ['EUR', 'PLN', 'USD', 'GBP'] as const;

/** Vercel accepts requests up to 4.5 MB and base64 adds a third. */
export const MAX_FILE_BYTES = 3 * 1024 * 1024;

export interface ToolInput {
  name: string;
  /** Whose account it is, when a tool has more than one. */
  account: string;
  cycle: Cycle;
  /** Lower-case words that recognise the tool's e-mail: in the sender, the subject, the file name or the issuer. */
  words: string[];
  /** Only e-mails to this address (two accounts of one tool). */
  mailTo: string | null;
  /** The beginning of the invoice link, for tools that send a link instead of a PDF. */
  linkPrefix: string | null;
  /** Where to download an invoice by hand. */
  billingUrl: string | null;
  note: string;
  active: boolean;
}
export interface Tool extends ToolInput {
  id: number;
}

export interface InvoiceInput {
  toolId: number;
  /** YYYY-MM */
  month: string;
  issuedOn: string | null;
  number: string | null;
  amount: number | null;
  currency: string | null;
}
export interface ToolInvoice extends InvoiceInput {
  id: number;
  fileName: string | null;
  hasFile: boolean;
  link: string | null;
  /** The mailbox the e-mail came to; null for an upload. */
  mailbox: string | null;
  source: 'email' | 'link' | 'upload';
  uploadedBy: string | null;
  /** When someone who is not an administrator first took the file, and who (e-mail address). */
  downloadedAt: string | null;
  downloadedBy: string | null;
}

export interface ToolInvoicesBoard {
  month: string;
  tools: Tool[];
  invoices: ToolInvoice[];
  /** Files of any month that nobody has downloaded yet, the oldest first. */
  fresh: ToolInvoice[];
  /** The oldest month with an invoice (YYYY-MM). */
  firstMonth: string | null;
}

export class ToolInvoiceError extends Error {}

const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
export const isMonth = (value: unknown): value is string => typeof value === 'string' && MONTH.test(value);

const isDay = (value: string) => {
  const time = /^20\d{2}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
};

const line = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

function httpsUrl(value: unknown, label: string): string | null {
  const text = line(value, 500);
  if (!text) return null;
  let url: URL | null = null;
  try {
    url = new URL(text);
  } catch {
    // Reported below.
  }
  if (url?.protocol !== 'https:') throw new ToolInvoiceError(`${label} has to start with https://.`);
  return text;
}

/** Words that fit an invoice of anyone, so they cannot recognise a tool. */
const TOO_GENERAL = /^(pdf|invoices?|receipts?|faktur\w*|rachun\w*|billing|payments?|statements?|your|from|noreply|no-reply|mail|e-?mail|com|www|http\w*|stripe|paddle|ltd|inc|llc|gmbh|sp\.? z o\.?\s?o\.?|nutri\s?partners?(\.co)?|\d+)$/;

export function cleanTool(value: unknown): ToolInput {
  const v = (value ?? {}) as Record<string, unknown>;
  const name = line(v.name, 80);
  if (!name) throw new ToolInvoiceError('Enter the name of the tool.');
  if (!(CYCLES as readonly unknown[]).includes(v.cycle)) throw new ToolInvoiceError('Choose how often the invoice comes.');
  const words = [...new Set((Array.isArray(v.words) ? v.words : []).map((w) => line(w, 60).toLowerCase()).filter(Boolean))].slice(0, 10);
  if (words.some((w) => w.length < 3)) throw new ToolInvoiceError('Words that recognise the e-mail need at least 3 characters.');
  const general = words.find((w) => TOO_GENERAL.test(w));
  if (general) throw new ToolInvoiceError(`"${general}" is in too many e-mails. Use the name of the tool or the sender's address.`);
  const mailTo = line(v.mailTo, 120).toLowerCase() || null;
  if (mailTo && !/^\S+@\S+\.\S+$/.test(mailTo)) throw new ToolInvoiceError('Enter a full e-mail address in "Only mail to".');
  return {
    name,
    account: line(v.account, 80),
    cycle: v.cycle as Cycle,
    words,
    mailTo,
    linkPrefix: httpsUrl(v.linkPrefix, 'The beginning of the invoice link'),
    billingUrl: httpsUrl(v.billingUrl, 'The billing page'),
    note: line(v.note, 500),
    active: v.active !== false,
  };
}

/** "1 249,50", "1,249.50" or "49" as a number; null when empty. */
export function parseAmount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value * 100) / 100;
  const text = typeof value === 'string' ? value.replace(/\s/g, '') : '';
  if (!text) return null;
  const match = /^(\d+(?:[.,]\d{3})*|\d+)(?:[.,](\d{1,2}))?$/.exec(text);
  if (!match) throw new ToolInvoiceError('Enter the amount as a number, e.g. 49.00.');
  return Number(`${match[1].replace(/\D/g, '')}.${match[2] ?? '0'}`);
}

export function cleanInvoice(value: unknown): InvoiceInput {
  const v = (value ?? {}) as Record<string, unknown>;
  if (!Number.isInteger(v.toolId) || Number(v.toolId) < 1) throw new ToolInvoiceError('Choose the tool.');
  if (!isMonth(v.month)) throw new ToolInvoiceError('Choose the month.');
  const issuedOn = line(v.issuedOn, 10) || null;
  if (issuedOn && !isDay(issuedOn)) throw new ToolInvoiceError('The invoice date is not valid.');
  const amount = parseAmount(v.amount);
  if (amount !== null && amount >= 1e9) throw new ToolInvoiceError('Enter the amount as a number, e.g. 49.00.');
  if (amount !== null && !(CURRENCIES as readonly unknown[]).includes(v.currency)) throw new ToolInvoiceError('Choose the currency.');
  return {
    toolId: Number(v.toolId),
    month: v.month,
    issuedOn,
    number: line(v.number, 80) || null,
    amount,
    currency: amount === null ? null : (v.currency as string),
  };
}

/** Checks an uploaded file (base64) and returns it without a data: prefix. */
export function cleanPdf(data: unknown): string {
  const text = typeof data === 'string' ? data.replace(/^data:[^,]*,/, '') : '';
  // "%PDF" in base64, whatever follows it.
  if (!text.startsWith('JVBER') || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new ToolInvoiceError('Choose a PDF file.');
  if ((text.length * 3) / 4 > MAX_FILE_BYTES + 2) throw new ToolInvoiceError('The PDF is too big (3 MB at most).');
  return text;
}

export const toolLabel = (tool: Pick<ToolInput, 'name' | 'account'>) => (tool.account ? `${tool.name} (${tool.account})` : tool.name);

/** The month before or after (YYYY-MM). */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** The month to open on a day (YYYY-MM-DD): until the 10th the month before, whose invoices are being collected. */
export const openingMonth = (today: string): string => (Number(today.slice(8, 10)) <= 10 ? shiftMonth(today.slice(0, 7), -1) : today.slice(0, 7));

/** Ids of invoices from a request, 500 at most. */
export function cleanIds(value: unknown): number[] {
  const ids = Array.isArray(value) ? [...new Set(value)] : [];
  if (!ids.length || ids.length > 500 || !ids.every((id) => Number.isSafeInteger(id) && id > 0)) throw new ToolInvoiceError('The invoices are invalid.');
  return ids as number[];
}

export type ToolState = 'ready' | 'file-missing' | 'waiting' | 'missing' | 'not-due';

/**
 * How a tool stands in a month: its documents can all be opened; an e-mail came but its PDF was not kept; nothing yet
 * this month; nothing in a month that is over; or no invoice is expected every month.
 */
export function toolState(tool: Pick<Tool, 'cycle'>, invoices: readonly Pick<ToolInvoice, 'hasFile' | 'link'>[], month: string, currentMonth: string): ToolState {
  if (invoices.length) return invoices.every((i) => i.hasFile || i.link) ? 'ready' : 'file-missing';
  if (tool.cycle !== 'monthly') return 'not-due';
  return month < currentMonth ? 'missing' : 'waiting';
}

/** The name of a downloaded file: "2026-12 HubSpot invoice 123.pdf". `taken` keeps names in one ZIP different. */
export function downloadName(invoice: Pick<ToolInvoice, 'month' | 'number' | 'id'>, tool: Pick<ToolInput, 'name' | 'account'>, taken?: Set<string>): string {
  const base = [invoice.month, tool.name, tool.account, 'invoice', invoice.number]
    .filter(Boolean)
    .join(' ')
    .replace(/[\\/:*?"<>|]+/g, '-');
  const name = taken?.has(`${base}.pdf`) ? `${base} (${invoice.id}).pdf` : `${base}.pdf`;
  taken?.add(name);
  return name;
}

/** Sums by currency. */
export function totals(invoices: readonly Pick<ToolInvoice, 'amount' | 'currency'>[]): { currency: string; amount: number }[] {
  const sums = new Map<string, number>();
  for (const i of invoices) {
    if (i.amount !== null && i.currency) sums.set(i.currency, (sums.get(i.currency) ?? 0) + Math.round(i.amount * 100));
  }
  return [...sums].map(([currency, cents]) => ({ currency, amount: cents / 100 })).sort((a, b) => a.currency.localeCompare(b.currency));
}
