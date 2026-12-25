import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assignWaiting } from './microsoft365';
import { giveBoughtLicenses, isLicenseTime, requestLicense } from './microsoftLicenseRequests';
import { notify, resolveTodos } from './notifications';

const state = vi.hoisted(() => ({ waiting: [] as Record<string, unknown>[], profiles: [] as Record<string, unknown>[], inserted: [] as unknown[], updates: [] as { ids: string[]; fields: Record<string, string> }[] }));
vi.mock('./monitoring.js', () => ({ logError: vi.fn() }));
vi.mock('./profiles.js', () => ({ logProfileEvent: vi.fn() }));
vi.mock('./notifications.js', () => ({ notify: vi.fn(), resolveTodos: vi.fn() }));
vi.mock('./microsoft365.js', () => ({ assignWaiting: vi.fn(), microsoftConfig: () => ({ tenant: 't', client: 'c' }) }));
vi.mock('./supabase.js', () => ({
  db: () => ({
    from: (table: string) => {
      const data = table === 'profiles' ? state.profiles : state.waiting;
      const query: Record<string, unknown> = {
        insert: (row: unknown) => (state.inserted.push(row), Promise.resolve({ error: null })),
        update: (fields: Record<string, string>) => ({ in: (_: string, ids: string[]) => (state.updates.push({ ids, fields }), Promise.resolve({ error: null })) }),
        maybeSingle: () => Promise.resolve({ data: data[0] ?? null, error: null }),
        then: (done: (answer: unknown) => unknown) => Promise.resolve({ data, error: null }).then(done),
      };
      for (const name of ['select', 'eq', 'is', 'order']) query[name] = () => query;
      return query;
    },
  }),
}));

const request = new Request('https://intranet.example/api/microsoft-licenses');
const row = (id: string, more: Record<string, unknown> = {}) => ({ id, user_id: `u-${id}`, account_id: `ms-${id}`, login: `${id}@x`, sku_id: 'std', license: 'Standard', requested_by: 'klaudia', failed_at: null, person: { full_name: `Person ${id}`, email: `${id}@example.com`, deactivated_at: null }, ...more });

describe('Microsoft 365 licences to be bought', () => {
  beforeEach(() => {
    Object.assign(state, { waiting: [], inserted: [], updates: [], profiles: [{ id: 'admin', email: 'admin@example.com', full_name: 'Admin' }] });
  });
  afterEach(() => vi.clearAllMocks());

  it('asks every administrator to buy one, also the one who made the account', async () => {
    await requestLicense('https://intranet.example', { id: 'anna', name: 'Anna', email: 'a@example.com' }, { id: 'admin', name: 'Admin', email: 'admin@example.com' }, { accountId: 'ms', login: 'a@x', skuId: 'std', name: 'Standard' });
    expect(state.inserted).toEqual([expect.objectContaining({ user_id: 'anna', account_id: 'ms', sku_id: 'std', license: 'Standard', requested_by: 'admin' })]);
    expect(notify).toHaveBeenCalledWith('https://intranet.example', expect.objectContaining({ kind: 'account.microsoft-license', actorId: null, to: [expect.objectContaining({ id: 'admin' })], subject: 'microsoft-license:anna' }));
  });

  it('runs every hour from 9:00 to 17:00 in Poland, in winter and summer time', () => {
    // The hours of the cron in vercel.json (UTC).
    const runs = (day: string) => [7, 8, 9, 10, 11, 12, 13, 14, 15, 16].filter((hour) => isLicenseTime(new Date(`${day}T${String(hour).padStart(2, '0')}:00:05Z`)));
    expect(runs('2026-12-28')).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16]);
    expect(runs('2027-07-01')).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15]);
  });

  it('gives bought licences, closes the to-dos and keeps the others waiting', async () => {
    state.profiles = [{ id: 'klaudia', email: 'klaudia@example.com', full_name: 'Klaudia' }];
    state.waiting = [row('1'), row('2'), row('left', { person: { full_name: 'X', email: 'x', deactivated_at: '2026-12-01' } }), row('3')];
    vi.mocked(assignWaiting).mockResolvedValue([{ license: 'Standard' }, null, 'failed']);
    expect(await giveBoughtLicenses(request, 'https://intranet.example')).toBe(1);
    expect(vi.mocked(assignWaiting).mock.calls[0][1].map((p) => p.accountId)).toEqual(['ms-1', 'ms-2', 'ms-3']);
    expect(state.updates.map((u) => [u.ids[0], u.fields.status ?? 'retry'])).toEqual([['left', 'cancelled'], ['1', 'assigned'], ['3', 'retry']]);
    expect(vi.mocked(resolveTodos).mock.calls.map((c) => c[0])).toEqual(['microsoft-license:u-left', 'microsoft-license:u-1']);
    // The person who made the account gets the bell and the e-mail.
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('https://intranet.example', expect.objectContaining({ kind: 'account.microsoft-license-assigned', to: [expect.objectContaining({ email: 'klaudia@example.com' })], email: expect.objectContaining({ title: 'Licencja przypisana: Person 1', details: [['Licencja', 'Standard'], ['Login', '1@x']] }) }));
  });

  it('keeps the queue when Microsoft does not answer, and does nothing when nobody waits', async () => {
    expect(await giveBoughtLicenses(request, '')).toBe(0);
    expect(assignWaiting).not.toHaveBeenCalled();
    state.waiting = [row('1')];
    vi.mocked(assignWaiting).mockRejectedValue(new Error('timeout'));
    await expect(giveBoughtLicenses(request, '')).rejects.toThrow('timeout');
    expect(state.updates).toEqual([{ ids: ['1'], fields: { failed_at: expect.any(String) } }]);
  });
});
