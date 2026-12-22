// Tool invoices (/tool-invoices, permission 'tool-invoices'): invoices of the online tools the company pays for.
// Served by api/people.ts with ?resource=tool-invoices (12-function limit). Shapes and rules: shared/toolInvoices.ts.
//
// Data is in the central database (core.tools, core.tool_invoices) through functions of mailbox_api
// (db/central/tool_invoices.sql). The page shows a month at once and then asks to pick up new invoices from the connected
// mailboxes ('sync'). Everyone with the permission downloads; the list itself is changed by administrators only. Files are
// small PDFs kept in the database, so they go through this function as base64, never by a public link.

import { canUse, isAvailable } from '../../shared/access.js';
import { cleanIds, cleanInvoice, cleanPdf, cleanTool, isMonth, ToolInvoiceError, type ToolInvoice, type ToolInvoicesBoard } from '../../shared/toolInvoices.js';
import { requireUser, type Profile } from './auth.js';
import { centralDb } from './central.js';
import { handle, HttpError, json, readJson } from './http.js';
import { logError } from './monitoring.js';

export const isToolInvoicesRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'tool-invoices';

async function requireToolInvoices(request: Request): Promise<Profile> {
  if (!isAvailable('tool-invoices', process.env.VITE_HUB_MODULES)) throw new HttpError(404, 'Tool invoices are not available yet.');
  const person = await requireUser(request);
  if (!canUse(person, 'tool-invoices')) throw new HttpError(403, "You don't have access to Tool invoices. Ask your administrator.");
  return person;
}

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await centralDb().schema('mailbox_api').rpc(fn, args);
  if (!error) return data as T;
  if (error.code === 'P0001') throw new HttpError(409, error.message);
  logError(`toolInvoices.${fn}`, new Error(`mailbox_api.${fn} failed (${error.code ?? 'unknown'})`), { code: error.code });
  throw new HttpError(
    error.code?.startsWith('PGRST') ? 503 : 500,
    error.code?.startsWith('PGRST')
      ? 'The central database is not ready for Tool invoices yet. Tell your administrator.'
      : 'The central database did not answer. Try again in a moment.',
  );
}

/** One month for the page and the AI Assistant. */
export async function toolInvoicesBoard(month: string): Promise<ToolInvoicesBoard> {
  return { month, ...(await call<Omit<ToolInvoicesBoard, 'month'>>('tool_invoices_board', { p_month: `${month}-01` })) };
}

const idOf = (value: unknown): number => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, 'The invoice is invalid.');
  return id;
};

/** The shared rules' messages as 400. */
function checked<T>(clean: () => T): T {
  try {
    return clean();
  } catch (error) {
    if (error instanceof ToolInvoiceError) throw new HttpError(400, error.message);
    throw error;
  }
}

export function toolInvoicesGet(request: Request): Promise<Response> {
  return handle(async () => {
    await requireToolInvoices(request);
    const params = new URL(request.url).searchParams;
    if (params.get('view') === 'file') {
      const file = await call<{ fileName: string | null; data: string } | null>('tool_invoice_file', { p_id: idOf(params.get('id')) });
      if (!file) throw new HttpError(404, 'This invoice has no file.');
      return json(file);
    }
    const month = params.get('month');
    if (!isMonth(month)) throw new HttpError(400, 'Choose the month.');
    return json(await toolInvoicesBoard(month));
  });
}

export function toolInvoicesPost(request: Request): Promise<Response> {
  return handle(async () => {
    const me = await requireToolInvoices(request);
    const actor = me.email;
    const body = await readJson<{ action?: unknown; id?: unknown; invoice?: unknown; tool?: unknown; data?: unknown; fileName?: unknown; ids?: unknown }>(request);
    // New invoices from the mailboxes; the database does it once in 15 minutes at most.
    if (body.action === 'sync') return json({ added: await call<number>('tool_invoices_refresh') });
    if (body.action === 'downloaded') {
      const ids = checked(() => cleanIds(body.ids));
      // An administrator who looks at a file has not taken it for the books.
      if (me.role !== 'admin') await call('tool_invoices_downloaded', { p_ids: ids, p_actor: actor });
      return json({ ok: true });
    }
    if (me.role !== 'admin') throw new HttpError(403, 'Only administrators change this list.');
    switch (body.action) {
      case 'upload': {
        const data = checked(() => cleanPdf(body.data));
        const fileName = (typeof body.fileName === 'string' && body.fileName.trim().slice(0, 200)) || 'invoice.pdf';
        // With an id: the PDF of an invoice known from an e-mail; without: a new one.
        const target = body.id === undefined ? checked(() => cleanInvoice(body.invoice)) : { id: idOf(body.id) };
        return json({ invoice: await call<ToolInvoice>('tool_invoice_upload', { p_data: { ...target, data, fileName }, p_actor: actor }) });
      }
      case 'update':
        return json({ invoice: await call<ToolInvoice>('tool_invoice_update', { p_id: idOf(body.id), p_data: checked(() => cleanInvoice(body.invoice)), p_actor: actor }) });
      case 'remove':
        await call('tool_invoice_hide', { p_id: idOf(body.id), p_actor: actor });
        return json({ ok: true });
      case 'saveTool': {
        const tool = checked(() => cleanTool(body.tool));
        return json({ id: await call<number>('tool_save', { p_id: body.id === undefined ? null : idOf(body.id), p_data: tool, p_actor: actor }) });
      }
      default:
        throw new HttpError(400, 'Unknown action.');
    }
  });
}
