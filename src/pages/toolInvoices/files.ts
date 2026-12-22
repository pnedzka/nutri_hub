import { zipSync } from 'fflate';
import { downloadName, MAX_FILE_BYTES, type Tool, type ToolInvoice } from '../../../shared/toolInvoices.ts';
import { api } from '../../lib/api';
import { saveBlob } from '../contracts/pdf';

// Files of Tool invoices: small PDFs that come from the API as base64 (api/_lib/toolInvoices.ts).

export const API = '/api/people?resource=tool-invoices';

async function fetchPdf(id: number): Promise<Uint8Array> {
  const { data } = await api<{ data: string }>(`${API}&view=file&id=${id}`);
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}

/** Notes that the files were taken, so colleagues see what is still new. The files are already saved: a failure is silent. */
export async function markDownloaded(invoices: readonly ToolInvoice[]): Promise<void> {
  await api(API, { method: 'POST', body: { action: 'downloaded', ids: invoices.map((i) => i.id) } }).catch(() => null);
}

export async function downloadInvoice(invoice: ToolInvoice, tool: Tool): Promise<void> {
  saveBlob(new Blob([(await fetchPdf(invoice.id)) as BlobPart], { type: 'application/pdf' }), downloadName(invoice, tool));
}

/** The PDFs as one ZIP; the file names start with the month. */
export async function downloadZip(name: string, invoices: readonly ToolInvoice[], tools: Map<number, Tool>): Promise<void> {
  const taken = new Set<string>();
  const queue = invoices.flatMap((invoice) => {
    const tool = tools.get(invoice.toolId);
    return invoice.hasFile && tool ? [{ id: invoice.id, name: downloadName(invoice, tool, taken) }] : [];
  });
  const files: Record<string, Uint8Array> = Object.fromEntries(queue.map((f) => [f.name, new Uint8Array()]));
  // Four at a time: quick for a whole year, gentle on the server.
  const next = queue.values();
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (const f of next) files[f.name] = await fetchPdf(f.id);
  }));
  saveBlob(new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' }), `${name}.zip`);
}

/** A chosen file as a data: URL; the server checks that it is a PDF. */
export function readPdf(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES) return Promise.reject(new Error('The PDF is too big (3 MB at most).'));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The file could not be read.'));
    reader.readAsDataURL(file);
  });
}
