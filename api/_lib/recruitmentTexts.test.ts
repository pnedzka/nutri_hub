import { strToU8, zipSync } from 'fflate';
import pdfMake from 'pdfmake/build/pdfmake.js';
import vfs from 'pdfmake/build/vfs_fonts.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
let files: Row[] = [];
const stored = new Map<string, Uint8Array>();
vi.mock('./supabase.js', () => ({
  db: () => ({
    storage: { from: () => ({ download: async (path: string) => (stored.has(path) ? { data: new Blob([stored.get(path)! as BlobPart]), error: null } : { data: null, error: {} }) }) },
    from: () => {
      const filters: ((r: Row) => boolean)[] = [];
      let patch: Row | null = null;
      let part: [number, number] | null = null;
      const q = {
        select: () => q,
        order: () => q,
        limit: () => q,
        range: (a: number, b: number) => ((part = [a, b + 1]), q),
        eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
        in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
        update: (v: Row) => ((patch = v), q),
        then: (ok: (v: unknown) => unknown) => {
          const hit = files.filter((r) => filters.every((f) => f(r)));
          if (patch) hit.forEach((r) => Object.assign(r, patch));
          return Promise.resolve({ data: part ? hit.slice(...part) : hit, error: null }).then(ok);
        },
      };
      return q;
    },
  }),
}));
const logError = vi.fn();
vi.mock('./monitoring.js', () => ({ logError: (...a: unknown[]) => logError(...a) }));

const { TranscribeLater, cleanText, fileTexts, readFileTexts, textOfFile } = await import('./recruitmentTexts');

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const LONG = 'Doświadczenie w obsłudze zamówień, znajomość systemu SAP oraz języka niemieckiego, praca w dziale logistyki i spedycji.';
const pdf = async (content: string[]) => {
  const make = pdfMake as unknown as { addVirtualFileSystem(v: unknown): void; createPdf(d: unknown): { getBuffer(): Promise<Uint8Array> } };
  make.addVirtualFileSystem(vfs);
  return new Uint8Array(await make.createPdf({ content }).getBuffer());
};
const later = () => Date.now() + 60_000;
const file = (id: string, mime: string, bytes?: Uint8Array, more: Row = {}) => {
  if (bytes) stored.set(id, bytes);
  files.push({ id, candidate_id: 'c1', name: `${id}.x`, mime, path: id, text: null, text_state: 'pending', ...more });
};

describe('the full text of candidates’ files', () => {
  beforeEach(() => {
    files = [];
    stored.clear();
    logError.mockClear();
  });

  it('reads a PDF with Polish letters without asking Claude', async () => {
    const ask = vi.fn(async () => '');
    expect(await textOfFile('application/pdf', await pdf(['Łukasz Próbny', LONG]), ask)).toContain(LONG.slice(0, 40));
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks Claude about a scan, a photo and a broken PDF, not about Word files', async () => {
    const ask = vi.fn(async () => 'Przepisane CV');
    expect(await textOfFile('application/pdf', await pdf(['1']), ask)).toBe('Przepisane CV');
    expect(await textOfFile('application/pdf', strToU8('not a pdf'), ask)).toBe('Przepisane CV');
    expect(await textOfFile('image/png', new Uint8Array([1]), ask)).toBe('Przepisane CV');
    expect(ask).toHaveBeenCalledTimes(3);
    const docx = zipSync({ 'word/document.xml': strToU8('<w:p><w:t>Jan &amp; SAP</w:t></w:p>') });
    expect(await textOfFile(DOCX, docx, ask)).toBe('Jan & SAP');
    expect(await textOfFile('application/msword', new Uint8Array([1]), ask)).toBe('');
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it('keeps only what the database takes', () => {
    expect(cleanText('a\u0000b  c\r\n\n\n\nd \ud800e ﬁrma')).toBe('a b c\n\nd e firma');
    expect(cleanText('x'.repeat(70_000))).toHaveLength(60_000);
  });

  it('reads each file once; what Claude cannot read now waits, and a failed one is tried again for its card', async () => {
    file('txt', 'text/plain', strToU8('List motywacyjny'));
    file('doc', 'application/msword', new Uint8Array([1]));
    file('photo', 'image/jpeg', new Uint8Array([1]));
    file('lost', 'text/plain');
    const no = async () => {
      throw new TranscribeLater();
    };
    expect(await readFileTexts(no, later())).toBe(3);
    expect(files.map((f) => [f.id, f.text_state])).toEqual([['txt', 'done'], ['doc', 'none'], ['photo', 'pending'], ['lost', 'failed']]);
    expect(await readFileTexts(async () => 'Zdjęcie CV', later())).toBe(1);
    stored.set('lost', strToU8('Znalezione'));
    expect(await readFileTexts(no, later(), 'c1')).toBe(1);
    expect((await fileTexts('c1')).map((f) => f.text)).toEqual(['List motywacyjny', null, 'Zdjęcie CV', 'Znalezione']);
    expect(JSON.stringify(logError.mock.calls)).not.toContain('lost');
  });

  it('stops at the deadline', async () => {
    file('txt', 'text/plain', strToU8('x'));
    expect(await readFileTexts(async () => '', Date.now() - 1)).toBe(0);
  });

  it('reads the texts beyond one page of the database', async () => {
    for (let i = 0; i < 205; i++) file(`f${i}`, 'text/plain', undefined, { text: 'x', text_state: 'done' });
    expect(await fileTexts()).toHaveLength(205);
  });
});
