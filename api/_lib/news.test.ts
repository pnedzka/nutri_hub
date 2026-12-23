import { beforeEach, describe, expect, it, vi } from 'vitest';

// Scheduled posts (publishDue): what is due goes out once, a post published before is not announced again.
type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ rows: [] as Row[], notified: [] as { to: { id: string }[]; title: string }[] }));

vi.mock('./supabase.js', () => {
  const from = () => {
    const tests: ((r: Row) => boolean)[] = [];
    let patch: Row = {};
    const query = {
      update: (p: Row) => ((patch = p), query),
      eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), query),
      lte: (c: string, v: string) => (tests.push((r) => r[c] !== null && Date.parse(String(r[c])) <= Date.parse(v)), query),
      is: (c: string, v: null) => (tests.push((r) => r[c] === v), query),
      not: (c: string, _op: string, v: null) => (tests.push((r) => r[c] !== v), query),
      select: async () => {
        const hit = state.rows.filter((r) => tests.every((t) => t(r)));
        hit.forEach((r) => Object.assign(r, patch));
        return { data: hit.map((r) => ({ ...r })), error: null };
      },
    };
    return query;
  };
  return { db: () => ({ from }) };
});
vi.mock('./people.js', () => {
  const people = ['anna', 'ben', 'cara'].map((id) => ({ id, name: id, email: `${id}@example.com` }));
  return { appPeople: async () => people, personOf: (map: Map<string, unknown>, id: unknown) => map.get(String(id)) ?? null };
});
vi.mock('./notifications.js', () => ({ notify: async (_url: string, n: (typeof state.notified)[number]) => void state.notified.push(n) }));

import { publishDue, readPost } from './news';

const request = new Request('https://hub.test/api/news-publish');
const post = (over: Row): Row => ({ id: 'p1', title: 'Hello', summary: '', body: 'Text', images: [], status: 'draft', author_id: 'anna', updated_by: 'ben', published_at: null, scheduled_at: '2026-01-01T09:00:00Z', ...over });

beforeEach(() => {
  state.rows = [];
  state.notified = [];
});

describe('publishDue', () => {
  it('publishes what is due once and tells everyone but the author and the person who scheduled it', async () => {
    state.rows = [post({}), post({ id: 'p2', scheduled_at: '2999-01-01T09:00:00Z' }), post({ id: 'p3', scheduled_at: null })];
    expect(await publishDue(request)).toBe(1);
    expect(state.rows.map((r) => r.status)).toEqual(['published', 'draft', 'draft']);
    expect(state.rows[0]).toMatchObject({ scheduled_at: null, published_at: expect.any(String) });
    expect(state.notified).toHaveLength(1);
    expect(state.notified[0].to.map((p) => p.id)).toEqual(['cara']);
    expect(await publishDue(request)).toBe(0);
    expect(state.notified).toHaveLength(1);
  });

  it('puts back a post published before with its date and without another e-mail', async () => {
    state.rows = [post({ published_at: '2025-05-05T08:00:00Z' })];
    expect(await publishDue(request)).toBe(1);
    expect(state.rows[0]).toMatchObject({ status: 'published', published_at: '2025-05-05T08:00:00Z' });
    expect(state.notified).toHaveLength(0);
  });
});

describe('readPost', () => {
  const read = (over: Row) => readPost({ title: 'Hello', body: 'Text', ...over }, new Set(['anna']), 'anna');
  it('takes a time only for a draft, and only a later one', () => {
    const at = new Date(Date.now() + 86_400_000).toISOString();
    expect(read({ status: 'draft', scheduledAt: at }).scheduled_at).toBe(at);
    expect(read({ status: 'draft' }).scheduled_at).toBeNull();
    expect(() => read({ status: 'published', scheduledAt: at })).toThrow('Invalid request.');
    expect(() => read({ status: 'draft', scheduledAt: '2020-01-01T00:00:00Z' })).toThrow('already passed');
  });
});
