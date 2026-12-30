import { beforeEach, describe, expect, it, vi } from 'vitest';
import { homeLayoutGet, homeLayoutPut } from './homeLayout';

// The server of the home page's layout on a table in memory.

type Row = { user_id: string; device: string; layout: unknown };
const state = vi.hoisted(() => ({ rows: [] as { user_id: string; device: string; layout: unknown }[], me: 'me' }));

vi.mock('./monitoring.js', () => ({ logError: vi.fn(), flushErrors: vi.fn(), hasLoggedErrors: () => true }));
vi.mock('./auth.js', () => ({ requireUser: async () => ({ id: state.me }) }));
vi.mock('./supabase.js', () => ({
  db: () => ({
    from: () => ({
      select: () => ({ eq: async (_: string, id: string) => ({ data: state.rows.filter((r) => r.user_id === id), error: null }) }),
      delete: () => ({
        eq: (_: string, id: string) => ({
          in: async (__: string, devices: string[]) => {
            state.rows = state.rows.filter((r) => r.user_id !== id || !devices.includes(r.device));
            return { error: null };
          },
        }),
      }),
      upsert: async (rows: Row[]) => {
        state.rows = [...state.rows.filter((r) => !rows.some((n) => n.user_id === r.user_id && n.device === r.device)), ...rows];
        return { error: null };
      },
    }),
  }),
}));

const put = (body: unknown) => homeLayoutPut(new Request('https://hub.test/api/people?resource=home-layout', { method: 'PUT', body: JSON.stringify(body) }));
const get = async () => (await homeLayoutGet(new Request('https://hub.test/api/people?resource=home-layout'))).json();
const NEWS = { shown: [{ id: 'news', size: 'full' }], hidden: ['calendar'] };

beforeEach(() => {
  state.rows = [{ user_id: 'other', device: 'phone', layout: NEWS }];
  state.me = 'me';
});

describe('home layout', () => {
  it('saves one kind of screen of the person only', async () => {
    expect((await put({ device: 'phone', layout: NEWS })).status).toBe(200);
    expect(await get()).toEqual({ layouts: { phone: NEWS } });
    state.me = 'third';
    expect(await get()).toEqual({ layouts: {} });
  });

  it('saves and resets everywhere, leaving others alone', async () => {
    await put({ device: 'phone', layout: NEWS, everywhere: true });
    expect(Object.keys((await get()).layouts)).toEqual(['phone', 'tablet', 'desktop']);
    await put({ device: 'tablet', layout: null });
    expect(Object.keys((await get()).layouts)).toEqual(['phone', 'desktop']);
    await put({ device: 'phone', layout: null, everywhere: true });
    expect(await get()).toEqual({ layouts: {} });
    expect(state.rows).toHaveLength(1);
  });

  it('refuses what is not a layout', async () => {
    expect((await put({ device: 'watch', layout: NEWS })).status).toBe(400);
    expect((await put({ device: 'phone', layout: 'x' })).status).toBe(400);
    expect((await put(null)).status).toBe(400);
  });
});
