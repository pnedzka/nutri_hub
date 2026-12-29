import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Equipment, OnboardingDetail } from '../../shared/onboarding';
import { dropHubSpotRequest, requestHubSpotAccount } from './hubspotAccounts';
import { logError } from './monitoring';
import { notify, resolveTodos } from './notifications';
import { accountCreated, hubspotReady, onboardingForChat, onboardingGet, onboardingPost, remindOnboarding } from './onboarding';

// The server of Onboarding on tables in memory. Columns are checked against db/schema.sql, so a misspelt one fails here.

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, columns: {} as Record<string, Set<string>>, me: {} as Record<string, unknown>, next: 1, fail: '' }));

vi.mock('./monitoring.js', () => ({ logError: vi.fn(), flushErrors: vi.fn() }));
vi.mock('./hubspotAccounts.js', () => ({ dropHubSpotRequest: vi.fn(), requestHubSpotAccount: vi.fn() }));
vi.mock('./notifications.js', () => ({ notify: vi.fn(), resolveTodos: vi.fn() }));
vi.mock('./auth.js', () => ({ requireUser: async () => state.me }));
vi.mock('./leave.js', () => ({ todayInPoland: () => '2027-01-07' }));
vi.mock('./supabase.js', () => ({
  db: () => ({
    from: (table: string) => {
      const known = (column: string) => {
        if (state.columns[table] && !state.columns[table].has(column)) throw new Error(`${table}.${column} is not in db/schema.sql`);
        return column;
      };
      const filters: ((r: Row) => boolean)[] = [];
      let kind: 'select' | 'insert' | 'update' | 'delete' = 'select';
      let values: Row[] = [];
      let one: 'single' | 'maybe' | null = null;
      const run = () => {
        if (state.fail === `${table}.${kind}`) return { data: null, error: new Error('down') };
        const rows = (state.tables[table] ??= []);
        const hit = rows.filter((r) => filters.every((f) => f(r)));
        let data = hit;
        if (kind === 'insert') {
          if (table === 'equipment' && values.some((v) => v.code && rows.some((r) => String(r.code).toLowerCase() === String(v.code).toLowerCase()))) return { data: null, error: { code: '23505' } };
          const defaults: Record<string, Row> = {
            onboardings: { closed_at: null, handed_over_on: null, accessories: '', remarks: '', user_id: null }, onboarding_items: { status: 'open', done_at: null, done_by: null },
            equipment: { status: 'available', holder_id: null, holder_name: null, onboarding_id: null }, onboarding_tasks: { auto: null },
          };
          data = values.map((v) => ({ id: uuid(state.next++), created_at: new Date(state.next * 1000).toISOString(), ...defaults[table], ...v }));
          rows.push(...data);
        }
        if (kind === 'update') hit.forEach((r) => Object.assign(r, values[0]));
        if (kind === 'delete') {
          state.tables[table] = rows.filter((r) => !hit.includes(r));
          if (table === 'onboardings') state.tables.onboarding_items = (state.tables.onboarding_items ?? []).filter((i) => !hit.some((r) => r.id === i.onboarding_id));
        }
        const copies = data.map((r) => ({ ...r }));
        return one ? { data: copies[0] ?? null, error: null } : { data: copies, error: null };
      };
      const query: Record<string, unknown> = {
        select: (list = '*') => (list !== '*' && String(list).split(',').forEach((c) => known(c.trim())), query),
        insert: (v: Row | Row[]) => ((kind = 'insert'), (values = Array.isArray(v) ? v : [v]), values.forEach((r) => Object.keys(r).forEach(known)), query),
        update: (v: Row) => ((kind = 'update'), (values = [v]), Object.keys(v).forEach(known), query),
        delete: () => ((kind = 'delete'), query),
        eq: (c: string, v: unknown) => (filters.push((r) => r[known(c)] === v), query),
        is: (c: string, v: unknown) => (filters.push((r) => (r[known(c)] ?? null) === v), query),
        in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[known(c)])), query),
        order: (c: string) => (known(c), query),
        limit: () => query,
        single: () => ((one = 'single'), query),
        maybeSingle: () => ((one = 'maybe'), query),
        then: (done: (a: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.resolve().then(run).then(done, fail),
      };
      return query;
    },
  }),
}));

function uuid(n: number) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}
const [ADMIN, LEAD, NET, NEW] = [901, 902, 903, 904].map(uuid);
const HUB = 'https://intranet.example';

// Column names of the module's tables, from the schema itself.
const schema = readFileSync('db/schema.sql', 'utf8');
for (const table of ['onboardings', 'equipment', 'equipment_events', 'onboarding_tasks', 'onboarding_items']) {
  const body = schema.split(`create table if not exists public.${table} (`)[1].split('\n);')[0];
  state.columns[table] = new Set(body.split('\n').map((l) => /^ {2}([a-z_]+) /.exec(l)?.[1]).filter((c): c is string => Boolean(c)));
}

const task = (id: number, stage: string, title: string, rest: Row = {}) => ({ id: uuid(id), stage, title, instructions: '', scope: 'any', departments: [], offset_days: 0, auto: null, assignee_id: null, position: id, ...rest });
const device = (id: number, type: string, rest: Row = {}) => ({ id: uuid(id), type, model: `Test ${type}`, code: `T_${id}`, serial: null, notes: null, status: 'available', holder_id: null, holder_name: null, onboarding_id: null, ...rest });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.VITE_HUB_MODULES = 'onboarding';
  const person = (id: string, name: string, rest: Row) => ({ id, email: `${name.split(' ')[0].toLowerCase()}@example.com`, full_name: name, role: 'user', apps: [], deactivated_at: null, start_date: null, ...rest });
  state.next = 1;
  state.fail = '';
  state.tables = {
    profiles: [person(ADMIN, 'Ada Admin', { role: 'admin' }), person(LEAD, 'Lea Lead', { apps: ['create-users'] }), person(NET, 'Ned Net', { apps: ['onboarding'] }), person(NEW, 'Nina New', { start_date: '2027-01-11' })],
    onboarding_tasks: [
      task(11, 'equipment', 'Reserve', { scope: 'equipment', offset_days: -5 }),
      task(12, 'account', 'Create the account', { auto: 'account', offset_days: -3 }),
      task(13, 'account', 'HubSpot', { auto: 'hubspot', offset_days: -1 }),
      task(14, 'laptop', 'MacBook', { scope: 'equipment', offset_days: -1 }),
      task(16, 'tools', 'Synology', { departments: ['Trade'] }),
      task(17, 'laptop', 'VPN', { scope: 'equipment', assignee_id: NET }),
      task(18, 'handover', 'Hand over', { auto: 'handover', scope: 'equipment' }),
    ],
    equipment: [device(21, 'phone'), device(22, 'laptop'), device(23, 'monitor', { status: 'assigned', holder_name: 'Old Person' })],
  };
  state.me = { id: LEAD, email: 'lea@example.com', full_name: 'Lea Lead', role: 'user', apps: ['create-users'] };
});

const call = async (body: Row) => {
  const answer = await onboardingPost(new Request(`${HUB}/api/people?resource=onboarding`, { method: 'POST', body: JSON.stringify(body) }));
  return { status: answer.status, body: (await answer.json()) as { id: string; error: string; onboarding: OnboardingDetail } };
};
const get = async (query: string) => {
  const answer = await onboardingGet(new Request(`${HUB}/api/people?resource=onboarding&${query}`));
  return { status: answer.status, body: await answer.json() };
};
const nina = { fullName: 'Nina New', jobTitle: 'Trader', department: 'Trade', startDate: '2027-01-11', laptop: 'mac' };
const start = async (input: Row = nina) => (await call({ action: 'start', onboarding: input })).body.id;
const detail = async (id: string) => (await get(`view=one&id=${id}`)).body.onboarding as OnboardingDetail;
const titles = (o: OnboardingDetail, status?: string) => o.items.filter((i) => !status || i.status === status).map((i) => i.title);
const creator = () => state.me as never;
const outcome = { onboardingId: undefined, laptop: undefined, jobTitle: 'Trader', department: 'Trade', startDate: '2027-01-11' };

describe('who gets in', () => {
  it('refuses others, and everyone where the module is off', async () => {
    state.me = { ...state.me, apps: ['news'] };
    expect((await get('view=board')).status).toBe(403);
    expect((await call({ action: 'start', onboarding: nina })).status).toBe(403);
    state.me = { ...state.me, role: 'admin' };
    process.env.VITE_HUB_MODULES = 'news';
    expect((await get('view=board')).status).toBe(404);
    expect(await accountCreated(HUB, creator(), { id: NEW, name: 'Nina New' }, { ...outcome, laptop: 'mac' })).toBeNull();
    expect(await remindOnboarding(HUB, '2027-01-07')).toBe(0);
  });
});

describe('a list', () => {
  it('gets the tasks of the equipment and department, with due dates in working days, and tells whoever has a task of their own', async () => {
    const o = await detail(await start());
    expect(titles(o)).toEqual(['Reserve', 'Create the account', 'HubSpot', 'MacBook', 'VPN', 'Synology', 'Hand over']);
    // 6 January is a holiday, 9–10 a weekend: 5 working days before Monday 11 January.
    expect(o.items[0]).toMatchObject({ dueOn: '2026-12-31', assigneeName: 'Lea Lead' });
    expect(o.items.find((i) => i.title === 'VPN')).toMatchObject({ dueOn: '2027-01-11', assigneeName: 'Ned Net' });
    expect(o).toMatchObject({ done: 0, total: 7, overdue: 2 });
    expect(vi.mocked(notify).mock.calls.map((c) => [c[1].kind, c[1].to.map((p) => p.id), c[1].body])).toEqual([['onboarding.started', [NET], 'VPN']]);
  });

  it('changes with the person: open tasks that no longer apply go, done ones stay', async () => {
    const id = await start();
    const before = await detail(id);
    const done = before.items.find((i) => i.title === 'Synology')!;
    await call({ action: 'item', id, task: { id: done.id }, status: 'done' });
    const { body } = await call({ action: 'edit', id, onboarding: { ...nina, laptop: 'none', department: 'Logistics' } });
    expect(titles(body.onboarding)).toEqual(['Create the account', 'HubSpot', 'Synology']);
    expect(body.onboarding.items.find((i) => i.title === 'Synology')).toMatchObject({ status: 'done', doneBy: 'Lea Lead' });
  });

  it('closes when nothing is open and opens again', async () => {
    const id = await start({ ...nina, laptop: 'none', department: null });
    const o = await detail(id);
    expect(titles(o)).toEqual(['Create the account', 'HubSpot']);
    await call({ action: 'item', id, task: { id: o.items[0].id }, status: 'done' });
    expect((await call({ action: 'item', id, task: { id: o.items[1].id }, status: 'skipped' })).body.onboarding.closedAt).toBeTruthy();
    expect((await call({ action: 'item', id, task: { id: o.items[1].id }, status: 'open' })).body.onboarding.closedAt).toBeNull();
    expect((await call({ action: 'item', id, task: { id: uuid(777) }, status: 'done' })).status).toBe(404);
  });

  it('leaves no list without tasks when they could not be added', async () => {
    state.fail = 'onboarding_items.insert';
    expect((await call({ action: 'start', onboarding: nina })).status).toBe(500);
    expect(state.tables.onboardings).toEqual([]);
  });

  it('is led only by someone who can open it', async () => {
    const id = await start();
    expect((await call({ action: 'lead', id, userId: NEW })).status).toBe(400);
    expect((await call({ action: 'lead', id, userId: NET })).body.onboarding.items[0].assigneeName).toBe('Ned Net');
  });
});

describe('Add user', () => {
  it('links the account to the list it was opened from and ticks what was made', async () => {
    const id = await start();
    expect(await accountCreated(HUB, creator(), { id: NEW, name: 'Nina New' }, { ...outcome, onboardingId: id, hubspot: 'skipped', mailbox: 'done' })).toBe(id);
    const o = await detail(id);
    expect(o.userId).toBe(NEW);
    expect(titles(o, 'done')).toEqual(['Create the account']);
    expect(titles(o, 'skipped')).toEqual(['HubSpot']);
    // Ticked by the Intranet; the start date is now the account's.
    expect(o.items[1]).toMatchObject({ doneBy: null });
    state.tables.profiles.find((p) => p.id === NEW)!.start_date = '2027-01-18';
    expect((await detail(id)).items.find((i) => i.title === 'VPN')!.dueOn).toBe('2027-01-18');
  });

  it('finds an open list with the same name; otherwise makes one, or none', async () => {
    const id = await start();
    expect(await accountCreated(HUB, creator(), { id: NEW, name: ' nina new ' }, { ...outcome, laptop: 'mac' })).toBe(id);
    expect(state.tables.onboardings).toHaveLength(1);
    // The list has an account now, so another account does not take it.
    expect(await accountCreated(HUB, creator(), { id: NET, name: 'Nina New' }, outcome)).toBeNull();
    const own = await accountCreated(HUB, creator(), { id: NET, name: 'Ned Net' }, { ...outcome, laptop: 'none' });
    expect(titles(await detail(own!))).toEqual(['Create the account', 'HubSpot', 'Synology']);
  });

  it('never throws: the account is already there', async () => {
    state.fail = 'onboardings.select';
    expect(await accountCreated(HUB, creator(), { id: NEW, name: 'Nina New' }, { ...outcome, laptop: 'mac' })).toBe('failed');
    expect(logError).toHaveBeenCalled();
  });

  it('ticks HubSpot once the account is there', async () => {
    const id = await start();
    await accountCreated(HUB, creator(), { id: NEW, name: 'Nina New' }, { ...outcome, onboardingId: id, hubspot: 'open' });
    expect(titles(await detail(id), 'open')).toContain('HubSpot');
    await hubspotReady(NEW);
    expect(titles(await detail(id), 'done')).toContain('HubSpot');
    await expect(hubspotReady(ADMIN)).resolves.toBeUndefined();
  });
});

describe('the HubSpot task crossed out on the list', () => {
  const hubspot = async (id: string, status: string) => {
    const item = (await detail(id)).items.find((i) => i.title === 'HubSpot')!;
    return call({ action: 'item', id, task: { id: item.id }, status });
  };

  it('takes the request back once the account is there, and asks again when it is needed after all', async () => {
    const id = await start();
    await accountCreated(HUB, creator(), { id: NEW, name: 'Nina New' }, { ...outcome, onboardingId: id, hubspot: 'open' });
    await hubspot(id, 'skipped');
    expect(vi.mocked(dropHubSpotRequest).mock.calls).toEqual([[NEW, { name: 'Lea Lead' }]]);
    expect(requestHubSpotAccount).not.toHaveBeenCalled();
    await hubspot(id, 'open');
    expect(requestHubSpotAccount).toHaveBeenCalledWith(HUB, expect.objectContaining({ id: NEW, name: 'Nina New', email: 'nina@example.com', department: 'Trade' }), { id: LEAD, name: 'Lea Lead' });
  });

  it('touches no request without an account or for another task', async () => {
    const id = await start();
    await hubspot(id, 'skipped');
    await hubspot(id, 'open');
    await accountCreated(HUB, creator(), { id: NEW, name: 'Nina New' }, { ...outcome, onboardingId: id, hubspot: 'open' });
    const other = (await detail(id)).items.find((i) => i.title === 'Synology')!;
    await call({ action: 'item', id, task: { id: other.id }, status: 'skipped' });
    expect(dropHubSpotRequest).not.toHaveBeenCalled();
    expect(requestHubSpotAccount).not.toHaveBeenCalled();
  });
});

describe('equipment', () => {
  const list = async () => (await get('view=equipment')).body.equipment as Equipment[];
  const events = () => state.tables.equipment_events.map((e) => [e.action, e.person]);

  it('is reserved once, handed over with the account, and ticks the task', async () => {
    const id = await start();
    const other = await start({ ...nina, fullName: 'Olaf Other' });
    expect((await call({ action: 'reserve', id, equipmentId: uuid(21) })).body.onboarding).toMatchObject({ equipment: [{ id: uuid(21), status: 'reserved', holderName: 'Nina New' }], free: [{ id: uuid(22) }] });
    expect((await call({ action: 'reserve', id: other, equipmentId: uuid(21) })).status).toBe(409);
    expect((await call({ action: 'release', id: other, equipmentId: uuid(21) })).status).toBe(409);
    expect((await call({ action: 'handover', id })).body.error).toMatch(/Create the account first/);
    await accountCreated(HUB, creator(), { id: NEW, name: 'Nina New' }, { ...outcome, onboardingId: id });
    const { body } = await call({ action: 'handover', id });
    expect(body.onboarding).toMatchObject({ handedOverOn: '2027-01-07', equipment: [{ status: 'assigned', holderId: NEW }] });
    expect(body.onboarding.items.at(-1)).toMatchObject({ title: 'Hand over', status: 'done', doneBy: 'Lea Lead' });
    expect(events()).toEqual([['reserved', 'Nina New'], ['assigned', 'Nina New']]);
    expect((await call({ action: 'handover', id })).status).toBe(400);
  });

  it('is free again when the list is deleted, unless handed over', async () => {
    const id = await start();
    await call({ action: 'reserve', id, equipmentId: uuid(21) });
    expect((await call({ action: 'remove', id })).status).toBe(200);
    expect((await list()).find((e) => e.id === uuid(21))).toMatchObject({ status: 'available', holderName: null });
    expect(state.tables.onboarding_items).toEqual([]);
    expect(events().at(-1)).toEqual(['released', 'Nina New']);
  });

  it('shows what to take back, and returns, repairs and assigns it', async () => {
    expect((await list()).find((e) => e.id === uuid(23))).toMatchObject({ holderLeft: true, holderName: 'Old Person' });
    expect((await call({ action: 'equipmentStatus', equipmentId: uuid(23), status: 'retired' })).status).toBe(409);
    await call({ action: 'equipmentReturn', equipmentId: uuid(23) });
    expect(events().at(-1)).toEqual(['returned', 'Old Person']);
    await call({ action: 'equipmentStatus', equipmentId: uuid(23), status: 'repair' });
    await call({ action: 'equipmentStatus', equipmentId: uuid(23), status: 'available' });
    await call({ action: 'equipmentAssign', equipmentId: uuid(23), userId: NEW });
    expect((await list()).find((e) => e.id === uuid(23))).toMatchObject({ status: 'assigned', holderName: 'Nina New', holderLeft: false });
    expect((await call({ action: 'equipmentStatus', equipmentId: uuid(23), status: 'reserved' })).status).toBe(400);
  });

  it('passes from one person to another in one step, and each person sees only their own', async () => {
    expect((await call({ action: 'equipmentAssign', equipmentId: uuid(23), userId: NEW })).status).toBe(200);
    expect((await call({ action: 'equipmentAssign', equipmentId: uuid(23), userId: NEW })).status).toBe(400);
    expect(state.tables.equipment_events.map((e) => [e.action, e.person])).toEqual([['returned', 'Old Person'], ['assigned', 'Nina New']]);
    expect((await get(`view=held&user=${NEW}`)).body.equipment).toHaveLength(1);
    expect((await get('view=held')).body).toEqual({ equipment: [] });

    state.tables.equipment[2].notes = 'Check where it is';
    state.me = { ...state.me, id: NEW, apps: ['news'] };
    expect((await get('view=held')).body).toEqual({ equipment: [{ id: uuid(23), type: 'monitor', model: 'Test monitor', code: 'T_23', serial: null }] });
    expect((await get(`view=held&user=${LEAD}`)).status).toBe(403);
    process.env.VITE_HUB_MODULES = '';
    expect((await get('view=held')).status).toBe(404);
  });

  it('refuses a second device with the same code', async () => {
    expect((await call({ action: 'equipmentSave', equipment: { type: 'mouse', model: 'Mouse', code: 't_21' } })).body.error).toMatch(/already has the code/);
    expect((await call({ action: 'equipmentSave', equipment: { type: 'mouse', model: 'Mouse', code: 'T_30' } })).status).toBe(200);
    expect(await list()).toHaveLength(4);
  });
});

describe('the task list', () => {
  it('moves tasks within a stage and keeps those the Intranet ticks', async () => {
    await call({ action: 'taskMove', id: uuid(17), up: true });
    const laptop = async () => ((await get('view=tasks')).body.tasks as { stage: string; title: string }[]).filter((t) => t.stage === 'laptop').map((t) => t.title);
    expect(await laptop()).toEqual(['VPN', 'MacBook']);
    await call({ action: 'taskMove', id: uuid(17), up: true });
    expect(await laptop()).toEqual(['VPN', 'MacBook']);
    await call({ action: 'taskRemove', id: uuid(17) });
    await call({ action: 'taskRemove', id: uuid(12) });
    expect(state.tables.onboarding_tasks.map((t) => t.id)).toEqual(expect.not.arrayContaining([uuid(17)]));
    expect(state.tables.onboarding_tasks.map((t) => t.id)).toContain(uuid(12));
    expect((await call({ action: 'taskSave', task: { stage: 'tools', title: 'X', scope: 'any', offsetDays: 1, assigneeId: NEW } })).status).toBe(400);
  });
});

describe('every morning', () => {
  it('reminds each person once about their late tasks, and settles the to-do when they are done', async () => {
    const id = await start();
    await start({ ...nina, fullName: 'Later', startDate: null });
    vi.mocked(notify).mockClear();
    expect(await remindOnboarding(HUB, '2027-01-12')).toBe(2);
    const calls = vi.mocked(notify).mock.calls.map((c) => c[1]);
    expect(calls.map((c) => [c.to[0].id, c.title])).toEqual([[LEAD, 'Zaległe zadania przy wdrożeniu: Nina New (6)'], [NET, 'Zaległe zadania przy wdrożeniu: Nina New (1)']]);
    expect(calls[1].email!.details).toEqual([['Do 11.01.2027', 'VPN']]);

    // They have the to-do already.
    state.tables.notifications = [LEAD, NET].map((user_id) => ({ user_id, kind: 'onboarding.overdue', subject: `onboarding:${id}`, resolved_at: null }));
    expect(await remindOnboarding(HUB, '2027-01-13')).toBe(0);
    // Today is 7 January: only the tasks before it are late, both Lea's.
    vi.mocked(resolveTodos).mockClear();
    const o = await detail(id);
    for (const item of o.items.filter((i) => i.dueOn! < '2027-01-07')) await call({ action: 'item', id, task: { id: item.id }, status: 'done' });
    expect(vi.mocked(resolveTodos).mock.calls.at(-1)).toEqual([`onboarding:${id}`, { name: 'Lea Lead' }, expect.arrayContaining([LEAD])]);
  });

  it('tells the administrators when whoever leads has left', async () => {
    await start();
    state.tables.profiles.find((p) => p.id === LEAD)!.deactivated_at = '2027-01-02';
    vi.mocked(notify).mockClear();
    await remindOnboarding(HUB, '2027-01-07');
    expect(vi.mocked(notify).mock.calls.map((c) => c[1].to[0].id)).toEqual([ADMIN]);
  });
});

it('answers the AI Assistant with what is left and who has what', async () => {
  const id = await start();
  const answer = await onboardingForChat({ role: 'user', apps: ['onboarding'] });
  expect(answer.onboardings![0]).toMatchObject({ person: 'Nina New', done: 0, tasks: 7, page: `/onboarding/${id}` });
  expect(answer.onboardings![0].open[0]).toMatchObject({ task: 'Reserve', due: '2026-12-31', who: 'Lea Lead', late: true });
  expect(answer.equipment.find((e) => e.stickerCode === 'T_23')).toMatchObject({ type: 'Monitor', status: 'In use', person: 'Old Person', personLeft: true });
  // With the register alone, new people stay out of the answer.
  const register = await onboardingForChat({ role: 'user', apps: ['equipment'] });
  expect(register.onboardings).toBeUndefined();
  expect(register.equipment).toHaveLength(answer.equipment.length);
});

// Paweł 28.12.2026: the register is a module of its own, with its own permission.
it('"Equipment" alone opens the register and nothing of Onboarding', async () => {
  const id = await start();
  state.me = { ...state.me, role: 'user', apps: ['equipment'] };
  const get = async (view: string) => (await onboardingGet(new Request(`${HUB}/api/people?resource=onboarding&view=${view}`))).status;
  const post = async (body: Row) => (await onboardingPost(new Request(`${HUB}/api/people?resource=onboarding`, { method: 'POST', body: JSON.stringify(body) }))).status;
  const device = String(state.tables.equipment[0].id);
  expect([await get('equipment'), await get(`equipment-history&id=${device}`), await get(`held&user=${LEAD}`)]).toEqual([200, 200, 200]);
  expect([await get('board'), await get(`one&id=${id}`), await get('tasks')]).toEqual([403, 403, 403]);
  expect(await post({ action: 'equipmentSave', equipment: { type: 'mouse', model: 'Mouse' } })).toBe(200);
  expect([await post({ action: 'remove', id }), await post({ action: 'reserve', id, equipmentId: device }), await post({})]).toEqual([403, 403, 403]);
  state.me = { ...state.me, apps: ['contracts'] };
  expect([await get('equipment'), await post({ action: 'equipmentSave' })]).toEqual([403, 403]);
});
