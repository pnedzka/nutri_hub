import { beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadsGet, downloadsPost } from './downloads';

// The server of Downloads on a table and a bucket in memory.

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], bucket: new Map<string, number>(), me: {} as Record<string, unknown>, failWrite: false, link: null as unknown }));

vi.mock('./monitoring.js', () => ({ logError: vi.fn(), flushErrors: vi.fn(), hasLoggedErrors: () => true }));
vi.mock('./auth.js', () => ({ requireUser: async () => state.me }));
vi.mock('./supabase.js', () => ({
  db: () => ({
    from: (table: string) => {
      let hit = () => (table === 'profiles' ? [{ id: MANAGER.id, full_name: 'Mia Manager', email: 'mia@example.com' }] : state.rows);
      let write: (() => Row[]) | null = null;
      const run = (one: boolean) => {
        if (write && state.failWrite) return { data: null, error: { code: 'down' } };
        const rows = write ? write() : hit();
        return { data: one ? (rows[0] ?? null) : rows, error: null };
      };
      const q: Record<string, unknown> = {
        select: () => q, order: () => q, in: () => q,
        eq: (c: string, v: unknown) => { const before = hit; hit = () => before().filter((r) => (r as Row)[c] === v) as never; return q; },
        insert: (v: Row) => { write = () => { const row = { id: uuid(state.rows.length + 1), description: '', file_at: '2026-12-28T10:00:00Z', ...v }; state.rows.push(row); return [row]; }; return q; },
        update: (v: Row) => { write = () => hit().map((r) => Object.assign(r, v)); return q; },
        delete: () => { write = () => { const gone = hit(); state.rows = state.rows.filter((r) => !gone.includes(r as never)); return gone; }; return q; },
        maybeSingle: async () => run(true),
        then: (done: (a: unknown) => unknown) => Promise.resolve(run(false)).then(done),
      };
      return q;
    },
    storage: {
      from: () => ({
        createSignedUploadUrl: async () => ({ data: { token: 'once' }, error: null }),
        createSignedUrl: async (path: string, seconds: number, options: unknown) => { state.link = [path, seconds, options]; return { data: { signedUrl: `https://files.example/${path}` }, error: null }; },
        list: async (_: string, { search }: { search: string }) => ({ data: [...state.bucket].filter(([n]) => n.includes(search)).map(([name, size]) => ({ name, metadata: { size } })), error: null }),
        remove: async (paths: string[]) => { paths.forEach((p) => state.bucket.delete(p)); return { error: null }; },
      }),
    },
  }),
}));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MANAGER = { id: uuid(901), role: 'user', apps: ['downloads-admin'] };
const API = 'https://intranet.example/api/people?resource=downloads';
const get = async (query = '') => { const r = await downloadsGet(new Request(API + query)); return { status: r.status, body: await r.json() }; };
const post = async (body: unknown) => { const r = await downloadsPost(new Request(API, { method: 'POST', body: JSON.stringify(body) })); return { status: r.status, body: await r.json() }; };
/** Asks for a link and puts a file of this size in the bucket, as the browser does. */
const put = async (fileName: string, size: number) => {
  const { body } = await post({ action: 'upload', fileName, size });
  state.bucket.set(body.path, size);
  return { path: body.path as string, fileName };
};
const add = async (title: string, fileName: string, size = 1000) => (await post({ action: 'save', file: { title }, upload: await put(fileName, size) })).body.id as string;

beforeEach(() => Object.assign(state, { rows: [], bucket: new Map(), me: MANAGER, failWrite: false }));

describe('Downloads: the server', () => {
  it('everyone downloads under the real file name, only people who manage change', async () => {
    const id = await add('Letterhead', 'Papier firmowy.docx', 2048);
    state.me = { id: uuid(1), role: 'user', apps: [] };
    const { body } = await get();
    expect(body.canManage).toBe(false);
    expect(body.files).toMatchObject([{ id, title: 'Letterhead', fileName: 'Papier firmowy.docx', size: 2048, fileBy: 'Mia Manager' }]);
    expect((await get(`&view=file&id=${id}`)).body.url).toMatch(/^https:\/\/files\.example\/.+\.docx$/);
    expect(state.link).toEqual([state.rows[0].path, 300, { download: 'Papier firmowy.docx' }]);
    for (const body of [{ action: 'upload', fileName: 'a.pdf', size: 1 }, { action: 'save', id, file: { title: 'X' } }, { action: 'delete', id }]) expect((await post(body)).status).toBe(403);
    expect(state.rows).toHaveLength(1);
    expect((await get(`&view=file&id=${uuid(77)}`)).status).toBe(404);
  });

  it('refuses programs, files that did not arrive and paths of other files', async () => {
    expect((await post({ action: 'upload', fileName: 'setup.exe', size: 5 })).status).toBe(400);
    expect((await post({ action: 'save', file: { title: 'A' } })).body.error).toBe('Choose a file.');
    expect((await post({ action: 'save', file: { title: 'A' }, upload: { path: '../x.pdf', fileName: 'x.pdf' } })).status).toBe(400);
    expect((await post({ action: 'save', file: { title: 'A' }, upload: { path: `${uuid(5)}.pdf`, fileName: 'x.pdf' } })).body.error).toMatch(/not uploaded/);
    await add('A', 'a.pdf');
    const again = await post({ action: 'save', file: { title: 'B' }, upload: { path: state.rows[0].path, fileName: 'a.pdf' } });
    expect(again.status).toBe(400);
    expect(state.bucket.size).toBe(1);
  });

  it('a new version keeps the entry and takes the old file away; a new name keeps the file and its date', async () => {
    const id = await add('Logo', 'logo.png');
    const old = state.rows[0].path as string;
    Object.assign(state.rows[0], { file_at: '2026-01-01T00:00:00Z' });
    await post({ action: 'save', id, file: { title: 'Logo white', category: 'Brand' } });
    expect(state.rows[0]).toMatchObject({ id, title: 'Logo white', category: 'Brand', path: old, file_at: '2026-01-01T00:00:00Z' });
    await post({ action: 'save', id, file: { title: 'Logo white' }, upload: await put('logo-2.svg', 77) });
    expect(state.rows[0]).toMatchObject({ id, file_name: 'logo-2.svg', size_bytes: 77 });
    expect(state.rows[0].file_at).not.toBe('2026-01-01T00:00:00Z');
    expect([...state.bucket.keys()]).toEqual([state.rows[0].path]);
  });

  it('leaves nothing in storage after a failed save or a deletion', async () => {
    const id = await add('Form', 'form.pdf');
    const next = await put('form-2.pdf', 10);
    state.failWrite = true;
    expect((await post({ action: 'save', id, file: { title: 'Form' }, upload: next })).status).toBe(500);
    expect([...state.bucket.keys()]).toEqual([state.rows[0].path]);
    state.failWrite = false;
    expect((await post({ action: 'delete', id })).status).toBe(200);
    expect(state.rows).toEqual([]);
    expect(state.bucket.size).toBe(0);
  });
});
