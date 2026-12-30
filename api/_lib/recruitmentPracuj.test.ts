import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const storage = new Map<string, number>();
const notify = vi.fn();

/** Just enough of the Supabase client for pracujImport. */
function from(table: string) {
  const rows = (tables[table] ??= []);
  const filters: ((r: Row) => boolean)[] = [];
  let change: Row | null = null;
  let result: Row[] | null = null;
  const q = {
    select: () => q,
    order: () => q,
    limit: () => q,
    eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
    is: (k: string, v: unknown) => (filters.push((r) => (r[k] ?? null) === v), q),
    in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
    not: (k: string) => (filters.push((r) => r[k] != null), q),
    insert: (v: Row | Row[]) => (rows.push(...(result = [v].flat().map((r) => ({ kind: 'application', ...r })))), q),
    upsert: (v: Row | Row[], o: { onConflict: string }) => {
      result = [v].flat().filter((r) => !rows.some((x) => x[o.onConflict] === r[o.onConflict]));
      rows.push(...result.map((r) => (table === 'recruitment_pracuj' ? { announced: false, ...r } : r)));
      return q;
    },
    update: (v: Row) => ((change = v), q),
    maybeSingle: async () => ({ data: found()[0] ?? null, error: null }),
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: found(), error: null }).then(ok),
  };
  function found() {
    const hit = result ?? rows.filter((r) => filters.every((f) => f(r)));
    if (change) hit.forEach((r) => Object.assign(r, change));
    return hit;
  }
  return q;
}

vi.mock('./supabase.js', () => ({
  db: () => ({
    from,
    storage: {
      from: () => ({
        createSignedUploadUrl: async (path: string) => ({ data: { signedUrl: `https://files/${path}` }, error: null }),
        list: async (folder: string) => ({ data: [...storage].filter(([p]) => p.startsWith(`${folder}/`)).map(([p, size]) => ({ name: p.slice(folder.length + 1), metadata: { size } })), error: null }),
      }),
    },
  }),
}));
vi.mock('./notifications.js', () => ({ notify: (...a: unknown[]) => notify(...a), resolveTodos: vi.fn() }));
vi.mock('./monitoring.js', () => ({ logError: vi.fn() }));

const { pracujImport } = await import('./recruitment');

const application = { pracujId: 7, firstName: 'Anna', lastName: 'Testowa', email: 'anna@example.com', offer: 'Junior Trader', appliedAt: '2026-12-01T08:00:00Z', files: [{ fileName: 'cv.pdf', size: 1000 }] };
const call = (body: Row) => pracujImport(body, 'https://hub') as Promise<never>;
const upload = (r: { uploads: { signedUrl: string }[] }) => r.uploads.forEach((u) => storage.set(u.signedUrl.replace('https://files/', ''), 1000));

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  storage.clear();
  notify.mockReset();
  vi.stubEnv('VITE_HUB_MODULES', 'recruitment');
  vi.stubEnv('ANTHROPIC_API_KEY', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('pracujImport', () => {
  it('takes an application once, with its file', async () => {
    expect(await call({ action: 'new', ids: [7, 8] })).toEqual({ ids: [7, 8] });
    upload(await call({ action: 'candidate', application }));
    expect(await call({ action: 'saved', application })).toEqual({ files: 1 });
    expect(tables.recruitment_candidates).toHaveLength(1);
    expect(tables.recruitment_candidates[0]).toMatchObject({ source: 'pracuj', full_name: 'Anna Testowa', applied_for: 'Junior Trader', summary_state: 'pending' });
    expect(tables.recruitment_files).toHaveLength(1);
    expect(await call({ action: 'new', ids: [7, 8] })).toEqual({ ids: [8] });
  });

  it('a deleted person does not come back', async () => {
    tables.recruitment_pracuj = [{ pracuj_id: 7, announced: true }];
    await expect(call({ action: 'candidate', application })).rejects.toThrow('taken before');
    expect(tables.recruitment_candidates ?? []).toHaveLength(0);
  });

  it('a run that broke off is finished by the next one, on the same card', async () => {
    await call({ action: 'candidate', application });
    await expect(call({ action: 'saved', application })).rejects.toThrow('not uploaded');
    expect(await call({ action: 'new', ids: [7] })).toEqual({ ids: [7] });
    upload(await call({ action: 'candidate', application }));
    await call({ action: 'saved', application });
    expect(tables.recruitment_candidates).toHaveLength(1);
    expect(tables.recruitment_files).toHaveLength(1);
    expect(storage.size).toBe(1);
  });

  it('rings the bell once', async () => {
    upload(await call({ action: 'candidate', application }));
    await call({ action: 'saved', application });
    expect(await call({ action: 'finish' })).toMatchObject({ imported: 1 });
    expect(await call({ action: 'finish' })).toMatchObject({ imported: 0 });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('is off where the module is off', async () => {
    vi.stubEnv('VITE_HUB_MODULES', 'news');
    await expect(call({ action: 'new', ids: [1] })).rejects.toThrow('not available');
  });
});
