import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closeHubSpotTodos, requestHubSpotAccount } from './hubspotAccounts';
import { notify, resolveTodos } from './notifications';
import { logProfileEvent } from './profiles';

const state = vi.hoisted(() => ({ profiles: [] as Record<string, unknown>[], todos: [] as { subject: string }[], owners: [] as string[], down: false, filters: [] as unknown[][] }));
vi.mock('./monitoring.js', () => ({ logError: vi.fn() }));
vi.mock('./profiles.js', () => ({ logProfileEvent: vi.fn() }));
vi.mock('./notifications.js', () => ({ notify: vi.fn(), resolveTodos: vi.fn() }));
vi.mock('./central.js', () => ({
  centralDb: () => ({ schema: () => ({ rpc: async () => (state.down ? { data: null, error: new Error('down') } : { data: state.owners, error: null }) }) }),
}));
vi.mock('./supabase.js', () => ({
  db: () => ({
    from: (table: string) => {
      const data = table === 'profiles' ? state.profiles : state.todos;
      const query: Record<string, unknown> = { then: (done: (answer: unknown) => unknown) => Promise.resolve({ data, error: null }).then(done) };
      for (const name of ['select', 'eq', 'is', 'in']) query[name] = (...args: unknown[]) => (state.filters.push([table, name, ...args]), query);
      return query;
    },
  }),
}));

const HUB = 'https://intranet.example';
const anna = { id: 'anna', name: 'Anna Nowak', email: 'Anna@example.com', jobTitle: 'Trader', department: null };
const klaudia = { id: 'klaudia', name: 'Klaudia' };

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state, { profiles: [{ id: 'admin', email: 'admin@example.com', full_name: 'Admin', role: 'admin', apps: [] }], todos: [], owners: ['someone@example.com'], down: false, filters: [] });
});

describe('HubSpot account of a new person', () => {
  it('asks every administrator, also the one who made the account, and people with "Create HubSpot accounts"', async () => {
    state.profiles.push({ id: 'jaga', email: 'jaga@example.com', full_name: 'Jaga', role: 'user', apps: ['news', 'hubspot-accounts'] }, { id: 'tom', email: 'tom@example.com', full_name: 'Tom', role: 'user', apps: ['create-users'] });
    expect(await requestHubSpotAccount(HUB, anna, { id: 'admin', name: 'Admin' })).toBe('requested');
    expect(notify).toHaveBeenCalledWith(HUB, expect.objectContaining({
      kind: 'account.hubspot', actorId: null, subject: 'hubspot-account:anna', to: [expect.objectContaining({ id: 'admin' }), expect.objectContaining({ id: 'jaga' })], link: expect.stringMatching(/^https:\/\/app-eu1\.hubspot\.com\//),
      email: expect.objectContaining({ details: [['Imię i nazwisko', 'Anna Nowak'], ['E-mail', 'Anna@example.com'], ['Stanowisko', 'Trader']] }),
    }));
    expect(state.filters).toEqual(expect.arrayContaining([['profiles', 'is', 'deactivated_at', null]]));
  });

  it('asks nobody when the person has an account already', async () => {
    state.owners = ['anna@example.com'];
    expect(await requestHubSpotAccount(HUB, anna, klaudia)).toBe('exists');
    expect(notify).not.toHaveBeenCalled();
  });

  it('still asks when the central database does not answer, and never throws', async () => {
    state.down = true;
    expect(await requestHubSpotAccount(HUB, anna, klaudia)).toBe('requested');
    vi.mocked(notify).mockRejectedValueOnce(new Error('x'));
    expect(await requestHubSpotAccount(HUB, anna, klaudia)).toBe('failed');
  });
});

describe('closing the to-dos every morning', () => {
  it('closes those of people who are in HubSpot or left, once per person, and keeps the rest', async () => {
    // Two administrators have the same to-do about Anna.
    state.todos = ['anna', 'anna', 'ben', 'leo', 'gone'].map((id) => ({ subject: `hubspot-account:${id}` }));
    state.profiles = [
      { id: 'anna', email: 'Anna@example.com', deactivated_at: null },
      { id: 'ben', email: 'ben@example.com', deactivated_at: null },
      { id: 'leo', email: 'leo@example.com', deactivated_at: '2026-12-01' },
    ];
    state.owners = ['anna@example.com'];
    expect(await closeHubSpotTodos()).toBe(3);
    expect(vi.mocked(resolveTodos).mock.calls.map((c) => c[0])).toEqual(['hubspot-account:anna', 'hubspot-account:leo', 'hubspot-account:gone']);
    expect(vi.mocked(logProfileEvent).mock.calls).toEqual([['anna', null, 'hubspot', { status: 'ready' }]]);
  });

  it('closes nothing when nobody waits or the central database does not answer', async () => {
    expect(await closeHubSpotTodos()).toBe(0);
    state.todos = [{ subject: 'hubspot-account:anna' }];
    state.profiles = [{ id: 'anna', email: 'anna@example.com', deactivated_at: null }];
    state.down = true;
    await expect(closeHubSpotTodos()).rejects.toThrow('down');
    expect(resolveTodos).not.toHaveBeenCalled();
  });
});
