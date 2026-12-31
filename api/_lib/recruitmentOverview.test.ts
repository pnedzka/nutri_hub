import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
let fail = false;

/** Just enough of the Supabase client: filters, order and pages. */
function from(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let sort: [string, boolean] | null = null;
  let page: [number, number] | null = null;
  const q = {
    select: () => q,
    limit: () => q,
    range: (a: number, b: number) => ((page = [a, b]), q),
    order: (k: string, o?: { ascending: boolean }) => ((sort = [k, o?.ascending !== false]), q),
    eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
    in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
    gte: (k: string, v: string | number) => (filters.push((r) => r[k] != null && (r[k] as string) >= (v as string)), q),
    lt: (k: string, v: string) => (filters.push((r) => (r[k] as string) < v), q),
    then: (ok: (v: unknown) => unknown) => {
      if (fail) return Promise.resolve({ data: null, error: { code: '42P01', message: 'secret row' } }).then(ok);
      let hit = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      if (sort) hit = [...hit].sort((a, b) => String(a[sort![0]]).localeCompare(String(b[sort![0]])) * (sort![1] ? 1 : -1));
      return Promise.resolve({ data: page ? hit.slice(page[0], page[1] + 1) : hit, error: null }).then(ok);
    },
  };
  return q;
}
vi.mock('./supabase.js', () => ({ db: () => ({ from }) }));
vi.mock('./calendarInvites.js', () => ({ guestsOf: async () => new Map(), whenInPolish: () => '', changeGuests: vi.fn(), dropGuests: vi.fn(), invitablePeople: vi.fn() }));
const logError = vi.fn();
vi.mock('./monitoring.js', () => ({ logError: (...a: unknown[]) => logError(...a) }));

const { overview } = await import('./recruitmentOverview');

const card = (id: string, more: Row = {}): Row => ({ id, kind: 'application', full_name: `Kandydat ${id}`, email: `${id}@example.com`, position_id: null, status: 'screening', rating: 3, received_at: '2027-01-04T10:00:00.000Z', last_received_at: null, ...more });
const interview = (id: string, candidate: string, start: string, more: Row = {}): Row => ({ id, candidate_id: candidate, starts_at: start, ends_at: new Date(Date.parse(start) + 3_600_000).toISOString(), mode: 'online', status: 'scheduled', candidate_answer: null, ...more });
const positions = Promise.resolve([{ id: 'p1', title: 'Trader', open: true }]);

beforeEach(() => {
  for (const t of Object.keys(tables)) delete tables[t];
  Object.assign(tables, { recruitment_candidates: [], recruitment_messages: [], recruitment_events: [], recruitment_interviews: [], recruitment_interview_people: [], recruitment_positions: [{ id: 'p1', title: 'Trader' }], notifications: [], profiles: [{ id: 'u1', full_name: 'Lena Lublin', email: 'l@example.com' }] });
  fail = false;
  logError.mockClear();
  vi.useFakeTimers({ now: new Date('2027-01-15T09:00:00Z'), toFake: ['Date'] }); // a Friday
});

describe('the Recruitment widget', () => {
  it('names who waits for an answer, a next step or a rating, and the interviews ahead', async () => {
    tables.recruitment_candidates = [
      card('mail'),
      card('answered'),
      card('stuck', { rating: 5 }),
      card('met', { full_name: null }),
      card('closed', { status: 'rejected' }),
      card('soon', { position_id: 'p1', rating: null }),
      card('other', { kind: 'other', rating: null }),
    ];
    const mail = (candidate_id: string, direction: string, sent_at: string) => ({ candidate_id, direction, sent_at, subject: 'Re', sent_by: null });
    tables.recruitment_messages = [mail('mail', 'in', '2027-01-12T10:00:00.000Z'), mail('answered', 'in', '2027-01-11T10:00:00.000Z'), mail('answered', 'out', '2027-01-12T10:00:00.000Z'), mail('closed', 'in', '2027-01-11T10:00:00.000Z')];
    tables.recruitment_interviews = [
      interview('i1', 'met', '2027-01-14T10:00:00.000Z'),
      interview('i2', 'soon', '2027-01-18T10:00:00.000Z', { candidate_answer: 'confirmed' }),
      interview('i3', 'soon', '2027-01-19T10:00:00.000Z', { status: 'cancelled' }),
      interview('i4', 'soon', '2027-02-19T10:00:00.000Z'),
    ];
    tables.recruitment_interview_people = [{ interview_id: 'i1', user_id: 'u1', rating: null, note: null, rated_at: null }];
    const data = await overview(positions);
    expect(data.waiting.map((w) => [w.kind, w.name, w.days, w.people])).toEqual([
      ['step', 'Kandydat stuck', 8, undefined],
      ['reply', 'Kandydat mail', 3, undefined],
      ['rate', 'Name not read', 1, ['Lena Lublin']],
    ]);
    expect(data.interviews.map((i) => [i.id, i.name, i.position, i.answer])).toEqual([['i2', 'Kandydat soon', 'Trader', 'confirmed']]);
    expect([data.toRate, data.positions.map((p) => p.title)]).toEqual([1, ['Trader']]);
    // Names only: no contact details leave the server for the home page.
    expect(JSON.stringify(data)).not.toContain('@');
  });

  it('counts everyone when there are more cards than one page', async () => {
    tables.recruitment_candidates = Array.from({ length: 1001 }, (_, i) => card(`c${i}`, { rating: null }));
    expect((await overview(positions)).toRate).toBe(1001);
  });

  it('logs a failure by its code only', async () => {
    fail = true;
    await expect(overview(positions)).rejects.toThrow();
    expect(logError.mock.calls.length).toBeGreaterThan(0);
    expect(JSON.stringify(logError.mock.calls.map((c) => [String(c[1]), c[2]]))).not.toContain('secret row');
  });
});
