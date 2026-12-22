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

export async function downloadInvoice(invoice: ToolInvoice, tool: Tool): Promise<void> {
  saveBlob(new Blob([(await fetchPdf(invoice.id)) as BlobPart], { type: 'application/pdf' }), downloadName(invoice, tool));
}

/** Every PDF of the month as one ZIP ("Tool invoices 2026-12.zip"). */
export async function downloadMonth(month: string, invoices: ToolInvoice[], tools: Map<number, Tool>): Promise<void> {
  const files: Record<string, Uint8Array> = {};
  const taken = new Set<string>();
  // One after another: a month has a few dozen small files at most.
  for (const invoice of invoices) {
    const tool = tools.get(invoice.toolId);
    if (invoice.hasFile && tool) files[downloadName(invoice, tool, taken)] = await fetchPdf(invoice.id);
  }
  saveBlob(new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' }), `Tool invoices ${month}.zip`);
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
