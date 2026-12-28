import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from './http';
import { contactsGet, contactsLink, contactsPost, readContactsLink } from './contacts';

const ANNA = '00000000-0000-4000-8000-000000000001';
const LEFT = '00000000-0000-4000-8000-000000000002';
const ZOE = '00000000-0000-4000-8000-000000000003';
const state = vi.hoisted(() => ({ signedIn: true, photo: 'jpeg' as string | null, tables: {} as Record<string, Record<string, unknown>[]> }));

vi.mock('./monitoring.js', () => ({ logError: vi.fn(), flushErrors: vi.fn(), hasLoggedErrors: () => true }));
vi.mock('./auth.js', () => ({
  requireUser: async () => {
    if (!state.signedIn) throw new HttpError(401, 'Sign in.');
    return { id: ANNA };
  },
}));
vi.mock('./supabase.js', () => ({
  db: () => ({
    storage: { from: () => ({ download: async () => (state.photo === null ? { data: null, error: new Error('gone') } : { data: new Blob([state.photo]), error: null }) }) },
    from: (table: string) => {
      let rows = state.tables[table];
      const query = {
        select: () => query,
        eq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] === v)), query),
        is: (c: string, v: unknown) => ((rows = rows.filter((r) => (r[c] ?? null) === v)), query),
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (done: (a: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(done),
      };
      return query;
    },
  }),
}));

const HUB = 'https://intranet.example';
const post = (body: unknown) => contactsPost(new Request(`${HUB}/api/people?resource=contacts`, { method: 'POST', body: JSON.stringify(body) }));
const get = (path: string) => contactsGet(new Request(HUB + path));

beforeEach(() => {
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
  state.signedIn = true;
  state.photo = 'jpeg';
  state.tables = {
    offices: [{ id: 'o1', name: 'City', address: 'Main 1, City' }],
    profiles: [
      { id: ZOE, email: 'zoe@example.com', full_name: 'Zoe Last' },
      { id: ANNA, email: 'anna@example.com', full_name: 'Anna Nowak', mobile: '600 100 200', office_id: 'o1', avatar_path: 'avatars/a.jpg' },
      { id: LEFT, email: 'left@example.com', full_name: 'Lee Left', deactivated_at: '2026-12-01' },
    ],
  };
});

describe('contact files', () => {
  it('gives a signed-in person a link that opens the contact with photo and office', async () => {
    const { url } = (await (await post({ id: ANNA })).json()) as { url: string };
    const res = await get(url);
    expect(res.headers.get('content-type')).toContain('text/vcard');
    expect(res.headers.get('content-disposition')).toBe('inline; filename="Anna-Nowak.vcf"');
    const card = await res.text();
    expect(card).toContain('TEL;TYPE=CELL:+48600100200');
    expect(card).toContain('Main 1\\, City');
    expect(card).toContain(`PHOTO;ENCODING=b;TYPE=JPEG:${Buffer.from('jpeg').toString('base64')}`);
  });
  it('puts everyone with an active account in one file, by name', async () => {
    const { url } = (await (await post({})).json()) as { url: string };
    const names = (await (await get(url)).text()).match(/^FN:.*$/gm)!.map((l) => l.trim());
    expect(names).toEqual(['FN:Anna Nowak', 'FN:Zoe Last']);
  });
  it('a photo that cannot be read or does not fit is left out, the contact stays', async () => {
    for (const photo of [null, 'x'.repeat(3_000_000)]) {
      state.photo = photo;
      const card = await (await get(contactsLink(ANNA))).text();
      expect(card).toContain('FN:Anna Nowak');
      expect(card).not.toContain('PHOTO');
    }
  });
  it('refuses strangers, people who left and wrong ids', async () => {
    expect((await post({ id: LEFT })).status).toBe(404);
    expect((await post({ id: 'all' })).status).toBe(400);
    expect((await get(contactsLink(LEFT))).status).toBe(404);
    state.signedIn = false;
    expect((await post({})).status).toBe(401);
  });
  it('a link works only for its person and for five minutes', async () => {
    const link = new URL(HUB + contactsLink(ANNA, 1_000));
    expect(readContactsLink(link, 2_000)).toBe(ANNA);
    expect(() => readContactsLink(link, 1_000 + 5 * 60_000)).toThrow(/expired/);
    link.searchParams.set('who', 'all');
    expect(() => readContactsLink(link, 2_000)).toThrow(/expired/);
    expect((await get('/api/people?resource=contacts&who=all')).status).toBe(403);
  });
});
