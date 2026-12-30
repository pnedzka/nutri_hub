// The full text of candidates' files (CVs and attachments), for the AI Assistant (Paweł 30.12.2026): read once and kept
// next to the file (recruitment_files.text), so it is deleted, merged and moved together with it. PDFs are read by
// pdfjs-dist, DOCX and ODT from their XML; scans and photos (no text in the file) are transcribed by Claude, given by
// recruitment.ts. DOC and RTF are not read (text_state 'none').
//
// Personal data: errors are logged by code only, never with names or text.

import { strFromU8, unzipSync } from 'fflate';
import { docxText } from '../../shared/recruitment.js';
import { logError } from './monitoring.js';
import { db } from './supabase.js';

type Row = Record<string, unknown>;

/** Kept of one file; a CV has 2–8 thousand characters. */
export const TEXT_MAX = 60_000;
/** Fewer letters than this in a PDF = a scan. */
const SCAN_BELOW = 80;
const PAGES_MAX = 40;

/** Claude reads a scan or a photo; '' when there is nothing to read. */
export type Transcribe = (mime: string, bytes: Uint8Array) => Promise<string>;
/** Claude cannot be asked at all now (no key, no credit, too many requests): the file waits for the next run. */
export class TranscribeLater extends Error {}

/** Text Postgres takes (no NUL, no half characters), without long gaps. */
export const cleanText = (text: string): string =>
  text
    // Ligatures (ﬁ) and letters written as two characters become plain ones, so the search finds them.
    .normalize('NFKC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f]/g, (c) => (c === '\r' ? '' : ' '))
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, TEXT_MAX)
    .replace(/[\ud800-\udbff]$/, '');

/** The text of a TXT, DOCX or ODT file; '' for anything else or a broken file. */
export function officeText(mime: string, bytes: Uint8Array): string {
  try {
    if (mime === 'text/plain') return strFromU8(bytes);
    if (!mime.includes('wordprocessingml') && !mime.includes('opendocument')) return '';
    const zip = unzipSync(bytes, { filter: (file) => file.name === 'word/document.xml' || file.name === 'content.xml' });
    const xml = zip['word/document.xml'] ?? zip['content.xml'];
    return xml ? docxText(strFromU8(xml).replace(/<\/text:(p|h)>/g, '</w:p>')) : '';
  } catch {
    return '';
  }
}

/** The text of a PDF, page by page; '' for a scan. Throws when the file cannot be opened. */
export async function pdfText(bytes: Uint8Array): Promise<string> {
  // Importing the worker puts it on globalThis: on the server pdf.js reads the file in the same thread.
  await import('pdfjs-dist/legacy/build/pdf.worker.mjs' as string);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // A copy: pdf.js takes the buffer over.
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0, useSystemFonts: false });
  try {
    const file = await task.promise;
    const pages: string[] = [];
    for (let n = 1; n <= Math.min(file.numPages, PAGES_MAX); n++) {
      const page = await file.getPage(n);
      const { items } = await page.getTextContent();
      pages.push(items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join(''));
      page.cleanup();
    }
    return pages.join('\n\n');
  } finally {
    await task.destroy();
  }
}

/** The text of one file; '' when there is none to read. */
export async function textOfFile(mime: string, bytes: Uint8Array, transcribe: Transcribe): Promise<string> {
  if (mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp') return cleanText(await transcribe(mime, bytes));
  if (mime !== 'application/pdf') return cleanText(officeText(mime, bytes));
  let own = '';
  try {
    own = cleanText(await pdfText(bytes));
  } catch {
    // Broken or locked for pdf.js; Claude may still read it.
  }
  if (own.replace(/[^\p{L}]/gu, '').length >= SCAN_BELOW) return own;
  return cleanText(await transcribe(mime, bytes)) || own;
}

async function rows(query: PromiseLike<{ data: unknown; error: { code?: string } | null }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw new Error(`query failed (${error.code ?? 'unknown'})`);
  return (data ?? []) as Row[];
}

/**
 * Reads the files not read yet, the newest first, until `deadline`: all of them (after join@), or those of one
 * candidate (then also the failed ones, again). Never throws: the card and the summary work without it.
 */
export async function readFileTexts(transcribe: Transcribe, deadline: number, candidateId?: string): Promise<number> {
  let read = 0;
  try {
    let query = db().from('recruitment_files').select('id, mime, path').in('text_state', candidateId ? ['pending', 'failed'] : ['pending']);
    if (candidateId) query = query.eq('candidate_id', candidateId);
    for (const f of await rows(query.order('created_at', { ascending: false }).limit(500))) {
      if (Date.now() > deadline) break;
      let patch: { text: string | null; text_state: 'done' | 'none' | 'failed' };
      try {
        const { data, error } = await db().storage.from('recruitment').download(String(f.path));
        if (error || !data) throw new Error('download');
        const text = await textOfFile(String(f.mime), new Uint8Array(await data.arrayBuffer()), transcribe);
        patch = text ? { text, text_state: 'done' } : { text: null, text_state: 'none' };
      } catch (error) {
        if (error instanceof TranscribeLater) continue;
        logError('recruitment.text', new Error('The text of a file could not be read'));
        patch = { text: null, text_state: 'failed' };
      }
      await rows(db().from('recruitment_files').update(patch).eq('id', String(f.id)).select('id'));
      read++;
    }
  } catch (error) {
    logError('recruitment.texts', error instanceof Error && error.message.startsWith('query failed') ? error : new Error('Reading the files failed'));
  }
  return read;
}

export interface FileText {
  candidateId: string;
  name: string;
  /** null = not read: still waiting, or there is no text the Intranet can read. */
  text: string | null;
  state: 'pending' | 'done' | 'none' | 'failed';
}

/** The texts of the files, of one candidate or of everyone (for the search). */
export async function fileTexts(candidateId?: string): Promise<FileText[]> {
  const out: FileText[] = [];
  const PAGE = 200;
  for (let from = 0; ; from += PAGE) {
    let query = db().from('recruitment_files').select('id, candidate_id, name, text, text_state');
    if (candidateId) query = query.eq('candidate_id', candidateId);
    const page = await rows(query.order('created_at').order('id').range(from, from + PAGE - 1));
    out.push(...page.map((r) => ({ candidateId: String(r.candidate_id), name: String(r.name), text: (r.text as string | null) ?? null, state: r.text_state as FileText['state'] })));
    if (page.length < PAGE) return out;
  }
}
