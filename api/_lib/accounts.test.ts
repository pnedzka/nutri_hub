import { beforeEach, describe, expect, it, vi } from 'vitest';

// Start date and buddy on the server (owner's request of 25.12.2026): POST, PATCH and GET of /api/admin/users against
// tables in memory.
type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ profiles: [] as Row[], events: [] as Row[], created: 0, tables: {} as Record<string, Row[]> }));
const NEW_ID = '00000000-0000-4000-8000-0000000000ff';

vi.mock('./supabase.js', () => {
  const from = (table: string) => {
    const rows = table === 'profiles' ? state.profiles : table === 'profile_events' ? state.events : (state.tables[table] ??= []);
    const tests: ((r: Row) => boolean)[] = [];
    let patch: Row | null = null;
    const run = () => {
      const hit = rows.filter((r) => tests.every((t) => t(r)));
      if (patch) hit.forEach((r) => Object.assign(r, patch));
      return hit.map((r) => ({ ...r }));
    };
    const query = {
      select: () => query,
      order: () => query,
      limit: () => query,
      eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), query),
      update: (p: Row) => ((patch = p), query),
      insert: async (r: Row) => (rows.push(r), { error: null }),
      upsert: async (r: Row) => (rows.push({ deactivated_at: null, ...r }), { error: null }),
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (done: (v: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(done),
    };
    return query;
  };
  const auth = {
    getUser: async (token: string) => ({ data: { user: { id: JSON.parse(atob(token.split('.')[1])).sub, factors: [] } }, error: null }),
    admin: {
      createUser: async () => (state.created++, { data: { user: { id: NEW_ID } }, error: null }),
      listUsers: async () => ({ data: { users: [] }, error: null }),
    },
  };
  return { db: () => ({ from, auth }) };
});
vi.mock('./accountNotices.js', () => ({ notifyAccessChanged: vi.fn() }));
vi.mock('./monitoring.js', () => ({ logError: vi.fn((where: string, e: unknown) => console.error(where, e)), flushErrors: async () => {}, hasLoggedErrors: () => false }));

import { GET, PATCH, POST } from '../admin/users';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const [ADMIN, EDITOR, CREATOR, ANNA, BEN, LEFT] = [1, 2, 3, 4, 5, 6].map(id);
const person = (pid: string, name: string, over: Row = {}): Row => ({
  id: pid, email: `${name.toLowerCase()}@example.com`, full_name: name, role: 'user', apps: [], deactivated_at: null, manager_id: null, start_date: null, buddy_id: null, ...over,
});

const call = async (handler: (r: Request) => Promise<Response>, method: string, as: string, body?: Row) => {
  const token = `h.${btoa(JSON.stringify({ sub: as, aal: 'aal2' }))}.s`;
  const res = await handler(new Request('https://hub.test/api/admin/users', { method, headers: { authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const patch = (body: Row, as = ADMIN) => call(PATCH, 'PATCH', as, { id: ANNA, ...body });
const post = (body: Row, as = ADMIN) => call(POST, 'POST', as, { email: 'new@example.com', fullName: 'New', invite: false, password: 'long-enough-password', ...body });
const row = (pid: string) => state.profiles.find((p) => p.id === pid);
const events = () => state.events.map((e) => [e.action, e.details]);

beforeEach(() => {
  state.profiles = [
    person(ADMIN, 'Ada', { role: 'admin' }),
    person(EDITOR, 'Edith', { apps: ['edit-users'] }),
    person(CREATOR, 'Cara', { apps: ['create-users'] }),
    person(ANNA, 'Anna'),
    person(BEN, 'Ben'),
    person(LEFT, 'Leo', { deactivated_at: '2026-12-01T00:00:00Z' }),
  ];
  state.events = [];
  state.created = 0;
  state.tables = {};
});

describe('PATCH: start date and buddy', () => {
  it('saves both and notes them in the history, once', async () => {
    expect((await patch({ startDate: '2027-01-04', buddyId: BEN })).status).toBe(200);
    expect(row(ANNA)).toMatchObject({ start_date: '2027-01-04', buddy_id: BEN });
    expect(events()).toEqual([['start_date', { to: '2027-01-04' }], ['buddy', { to: 'Ben' }]]);
    await patch({ startDate: '2027-01-04', buddyId: BEN });
    expect(state.events).toHaveLength(2);
  });

  it('clears with null and leaves alone what is not given', async () => {
    Object.assign(row(ANNA)!, { start_date: '2027-01-04', buddy_id: BEN, manager_id: ADMIN });
    await patch({ startDate: null });
    expect(row(ANNA)).toMatchObject({ start_date: null, buddy_id: BEN, manager_id: ADMIN });
    await patch({ buddyId: null });
    expect(row(ANNA)).toMatchObject({ buddy_id: null, manager_id: ADMIN });
    expect(events()).toEqual([['start_date', { to: null }], ['buddy', { to: null }]]);
  });

  it.each([
    [{ buddyId: ANNA }, 'A person cannot be their own buddy.'],
    [{ buddyId: LEFT }, 'The buddy must have an active account.'],
    [{ buddyId: id(9) }, 'The buddy must have an active account.'],
    [{ buddyId: 'ben' }, 'Choose the buddy from the list.'],
    [{ startDate: '2027-02-31' }, 'Start date: choose a day from the calendar.'],
    [{ startDate: 20270104 }, 'Start date: choose a day from the calendar.'],
    [{ startDate: '2027-01-04', buddyId: LEFT }, 'The buddy must have an active account.'],
  ])('refuses %j and changes nothing', async (body, error) => {
    expect(await patch(body)).toEqual({ status: 400, body: { error } });
    expect(row(ANNA)).toMatchObject({ start_date: null, buddy_id: null });
    expect(state.events).toEqual([]);
  });

  it('changes the date while the saved buddy has left', async () => {
    row(ANNA)!.buddy_id = LEFT;
    expect((await patch({ startDate: '2027-01-04' })).status).toBe(200);
    expect(row(ANNA)).toMatchObject({ start_date: '2027-01-04', buddy_id: LEFT });
  });

  it('is open to "Edit user profiles" and "Create user accounts", and closed to everyone else', async () => {
    expect((await patch({ startDate: '2027-01-04', buddyId: BEN }, EDITOR)).status).toBe(200);
    expect((await patch({ startDate: '2027-01-05' }, CREATOR)).status).toBe(200);
    expect((await patch({ startDate: '2027-01-06' }, ANNA)).status).toBe(403);
    expect(row(ANNA)!.start_date).toBe('2027-01-05');
  });
});

describe('POST: start date and buddy', () => {
  it('creates the account with both, also with "Create user accounts"', async () => {
    expect((await post({ startDate: '2027-01-04', buddyId: BEN }, CREATOR)).status).toBe(201);
    expect(row(NEW_ID)).toMatchObject({ start_date: '2027-01-04', buddy_id: BEN, manager_id: null });
    expect(events().slice(1)).toEqual([['start_date', { to: '2027-01-04' }], ['buddy', { to: 'Ben' }]]);
  });

  it('creates the account without them, and without entries in the history', async () => {
    expect((await post({ startDate: null, buddyId: null })).status).toBe(201);
    expect(row(NEW_ID)).toMatchObject({ start_date: null, buddy_id: null });
    expect(events().map(([action]) => action)).toEqual(['created']);
  });

  it.each([{ buddyId: LEFT }, { startDate: '4.01.2027' }])('refuses %j before the account is made', async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(state.created).toBe(0);
    expect(row(NEW_ID)).toBeUndefined();
  });
});

describe('POST: days of leave (Paweł, 28.12.2026)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T10:00:00Z') });
    state.profiles.find((p) => p.id === CREATOR)!.apps = ['create-users', 'leave'];
    return () => vi.useRealTimers();
  });

  it('saves them from the year of the first day, without Leave administration', async () => {
    const answer = await post({ apps: ['leave'], startDate: '2027-07-01', leave: { annualDays: 26, firstYearDays: 13 } }, CREATOR);
    expect(answer.body.leave).toBe(true);
    expect(state.tables.leave_settings).toMatchObject([{ user_id: NEW_ID, annual_days: 26, start_year: 2027, carried_over: 0, updated_by: CREATOR }]);
    expect(state.tables.leave_allowances).toMatchObject([{ user_id: NEW_ID, year: 2027, days: 13 }]);
  });

  it('keeps no separate first year when it is a whole one, and nothing for someone without Leave', async () => {
    await post({ apps: ['leave'], startDate: '2027-01-04', leave: { annualDays: 20, firstYearDays: 20 } }, CREATOR);
    expect(state.tables.leave_allowances).toBeUndefined();
    state.tables = {};
    expect((await post({ email: 'two@example.com', apps: [], leave: { annualDays: 20, firstYearDays: 20 } })).body.leave).toBeNull();
    expect(state.tables.leave_settings).toBeUndefined();
  });

  it('refuses a wrong number before the account is made', async () => {
    expect((await post({ apps: ['leave'], leave: { annualDays: 26.3, firstYearDays: 20 } })).status).toBe(400);
    expect(state.created).toBe(0);
  });
});

it('GET gives both to User management', async () => {
  Object.assign(row(ANNA)!, { start_date: '2027-01-04', buddy_id: BEN });
  const users = (await call(GET, 'GET', EDITOR)).body.users as Row[];
  expect(users.find((u) => u.id === ANNA)).toMatchObject({ start_date: '2027-01-04', buddy_id: BEN });
  expect(users.find((u) => u.id === BEN)).toMatchObject({ start_date: null, buddy_id: null });
});
