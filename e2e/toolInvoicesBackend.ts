import type { Request } from '@playwright/test';
import { cleanIds, cleanInvoice, cleanPdf, cleanTool, ToolInvoiceError, type InvoiceInput, type Tool, type ToolInvoice } from '../shared/toolInvoices.ts';

// Tool invoices (api/_lib/toolInvoices.ts, db/central/tool_invoices.sql) in memory, with the server's rules for what
// may be saved. Every tool, number and amount is made up.

export interface ToolInvoicesFake {
  tools: Tool[];
  invoices: ToolInvoice[];
}

/** The month in Warsaw, `back` months ago (YYYY-MM). */
export function monthAgo(back: number): string {
  const [y, m] = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' }).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 7);
}

const PDF = Buffer.from('%PDF-1.4 a test invoice').toString('base64');

export function toolInvoicesFake(): ToolInvoicesFake {
  const tool = (id: number, name: string, rest: Partial<Tool> = {}): Tool => ({
    id, name, account: '', cycle: 'monthly', words: [name.toLowerCase()], mailTo: null, linkPrefix: null, billingUrl: null, note: '', active: true, ...rest,
  });
  const invoice = (id: number, toolId: number, rest: Partial<ToolInvoice> = {}): ToolInvoice => ({
    id, toolId, month: monthAgo(0), issuedOn: `${monthAgo(0)}-01`, number: `TEST-${id}`, amount: 10, currency: 'EUR',
    fileName: `invoice-${id}.pdf`, hasFile: true, link: null, mailbox: 'office@example.com', source: 'email', uploadedBy: null, downloadedAt: null, downloadedBy: null, ...rest,
  });
  return {
    tools: [
      tool(1, 'Acme CRM'),
      tool(2, 'Flowly'),
      tool(3, 'Notewise', { billingUrl: 'https://notewise.example/billing' }),
      tool(4, 'Domains', { cycle: 'yearly', words: [] }),
    ],
    invoices: [
      invoice(1, 1),
      invoice(2, 1, { number: 'TEST-2' }),
      invoice(3, 2, { hasFile: false, fileName: null, link: 'https://pay.example/receipt/3', source: 'link', amount: 20.5 }),
      invoice(4, 1, { month: monthAgo(1), issuedOn: `${monthAgo(1)}-01`, hasFile: false }),
      invoice(5, 2, { month: monthAgo(1), issuedOn: `${monthAgo(1)}-28` }),
    ],
  };
}

export function toolInvoicesAnswer(fake: ToolInvoicesFake, request: Request, url: URL, me: { email: string; role: string; apps: string[] }): { body: unknown; status?: number } {
  if (me.role !== 'admin' && !me.apps.includes('tool-invoices')) return { status: 403, body: { error: "You don't have access to Tool invoices." } };
  if (request.method() === 'GET') {
    if (url.searchParams.get('view') === 'file') return { body: { fileName: 'invoice.pdf', data: PDF } };
    const month = url.searchParams.get('month')!;
    return { body: { month, tools: fake.tools, invoices: fake.invoices.filter((i) => i.month === month), fresh: fake.invoices.filter((i) => i.hasFile && !i.downloadedAt).sort((a, b) => a.month.localeCompare(b.month)), firstMonth: fake.invoices.map((i) => i.month).sort()[0] ?? null } };
  }
  const body = request.postDataJSON() as { action: string; id?: number; invoice?: InvoiceInput; tool?: unknown; data?: string; fileName?: string; ids?: unknown };
  if (body.action === 'sync') return { body: { added: 0 } };
  const known = fake.invoices.find((i) => i.id === body.id);
  try {
    if (body.action === 'downloaded') {
      const ids = cleanIds(body.ids);
      if (me.role !== 'admin') for (const i of fake.invoices) if (ids.includes(i.id)) Object.assign(i, { downloadedAt: new Date().toISOString(), downloadedBy: me.email });
      return { body: { ok: true } };
    }
    if (me.role !== 'admin') return { status: 403, body: { error: 'Only administrators change this list.' } };
    if (body.action === 'upload') {
      cleanPdf(body.data);
      if (known) Object.assign(known, { hasFile: true, uploadedBy: me.email });
      else fake.invoices.push({ ...cleanInvoice(body.invoice), id: 100 + fake.invoices.length, fileName: body.fileName!, hasFile: true, link: null, mailbox: null, source: 'upload', uploadedBy: me.email, downloadedAt: null, downloadedBy: null });
    } else if (body.action === 'update') Object.assign(known!, cleanInvoice(body.invoice));
    else if (body.action === 'remove') fake.invoices = fake.invoices.filter((i) => i !== known);
    else if (body.action === 'saveTool') {
      const tool = cleanTool(body.tool);
      const old = fake.tools.find((t) => t.id === body.id);
      if (old) Object.assign(old, tool);
      else fake.tools.push({ ...tool, id: 100 + fake.tools.length });
    }
    return { body: { ok: true } };
  } catch (error) {
    if (error instanceof ToolInvoiceError) return { status: 400, body: { error: error.message } };
    throw error;
  }
}
