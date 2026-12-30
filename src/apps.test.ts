import { describe, expect, it } from 'vitest';
import { APP_IDS } from '../shared/access';
import { APPS, navSectionsFor, sectionsFor, tileTarget } from './apps';

const MODULES = 'news,leave,calls,purchase';
const ids = (user: Parameters<typeof sectionsFor>[0], modules: string | undefined = MODULES) =>
  sectionsFor(user, APPS, modules).map((s) => [s.title, s.apps.map((a) => a.id)]);

describe('sectionsFor', () => {
  it('shows a user only the apps they may use', () => {
    expect(ids({ role: 'user', apps: ['neutralizer', 'intranet' as never] })).toEqual([['Your apps', ['neutralizer', 'team', 'downloads']]]);
  });

  it('opens User profiles, with Add user on it, to people allowed to create accounts (28.12.2026), not to administrators', () => {
    expect(ids({ role: 'user', apps: ['neutralizer', 'create-users'] })).toEqual([['Your apps', ['neutralizer', 'team', 'downloads', 'edit-users']]]);
    expect(ids({ role: 'user', apps: ['create-users', 'edit-users'] })).toEqual([['Your apps', ['team', 'downloads', 'edit-users']]]);
    expect(ids({ role: 'admin', apps: ['edit-users'] })[0][1]).not.toContain('edit-users');
  });

  it('shows only Team and Downloads to a user without apps', () => {
    expect(ids({ role: 'user', apps: [] })).toEqual([['Your apps', ['team', 'downloads']]]);
  });

  it('shows News, Leave and Purchase Manager, modules of the hub, as paths inside it', () => {
    expect(ids({ role: 'user', apps: ['leave', 'news'] })).toEqual([['Your apps', ['news', 'leave', 'calendar', 'team', 'downloads']]]);
    expect(ids({ role: 'user', apps: ['purchase'] })).toEqual([['Your apps', ['purchase', 'team', 'downloads']]]);
    expect(APPS.filter((a) => ['news', 'leave', 'purchase'].includes(a.id)).map((a) => a.url)).toEqual(['/news', '/leave', '/purchase']);
  });

  it('hides News, Leave and Phone calls analyser where VITE_HUB_MODULES does not list them (production)', () => {
    expect(ids({ role: 'admin', apps: [] }, '')).toEqual([
      ['Your apps', ['neutralizer', 'owner-lookup', 'calendar', 'purchase', 'client-transfers', 'team', 'downloads']],
      ['Administration', ['users', 'contests']],
    ]);
    expect(ids({ role: 'user', apps: ['news', 'leave', 'purchase', 'neutralizer'] }, 'news')).toEqual([['Your apps', ['neutralizer', 'news', 'purchase', 'team', 'downloads']]]);
  });

  it('shows the Calendar module to the people who see the calendar widget (9.12.2026)', () => {
    expect(ids({ role: 'user', apps: ['calendar-all'] })).toEqual([['Your apps', ['calendar', 'team', 'downloads']]]);
    expect(ids({ role: 'user', apps: ['calendar-events'] })).toEqual([['Your apps', ['calendar', 'team', 'downloads']]]);
    expect(ids({ role: 'user', apps: ['calendar-labels'] })).toEqual([['Your apps', ['team', 'downloads']]]);
    expect(ids({ role: 'user', apps: ['leave'] }, '')).toEqual([['Your apps', ['team', 'downloads']]]);
    expect(APPS.find((a) => a.id === 'calendar')?.url).toBe('/calendar');
  });

  it('shows Sales performance to admins only where VITE_HUB_MODULES lists it', () => {
    expect(ids({ role: 'admin', apps: [] }, 'calls,sales').at(-1)).toEqual(['Administration', ['users', 'calls', 'sales', 'contests']]);
    expect(ids({ role: 'user', apps: ['news'] }, 'news,sales')).toEqual([['Your apps', ['news', 'team', 'downloads']]]);
  });

  it('shows Sales performance to a user with the permission, where the module is on (29.12.2026)', () => {
    expect(ids({ role: 'user', apps: ['sales'] }, 'sales')).toEqual([['Your apps', ['team', 'downloads', 'sales']]]);
    expect(ids({ role: 'user', apps: ['sales'] }, 'news')).toEqual([['Your apps', ['team', 'downloads']]]);
    expect(ids({ role: 'admin', apps: ['sales'] }, 'sales')[0][1]).not.toContain('sales');
  });

  it('shows Phone calls analyser to a user with the permission, where the module is on (12.12.2026)', () => {
    expect(ids({ role: 'user', apps: ['phone-calls'] })).toEqual([['Your apps', ['team', 'downloads', 'phone-calls']]]);
    expect(ids({ role: 'user', apps: ['phone-calls'] }, 'news')).toEqual([['Your apps', ['team', 'downloads']]]);
    expect(ids({ role: 'admin', apps: ['phone-calls'] })[0][1]).not.toContain('phone-calls');
    expect(APPS.find((a) => a.id === 'phone-calls')?.url).toBe('/calls');
  });

  it('shows Sales contests to a user with the permission (22.12.2026)', () => {
    expect(ids({ role: 'user', apps: ['contests'] }, '')).toEqual([['Your apps', ['team', 'downloads', 'contests']]]);
    expect(ids({ role: 'admin', apps: ['contests'] })[0][1]).not.toContain('contests');
  });

  it('shows Onboarding with its permission and to people who create user accounts (27.12.2026)', () => {
    expect(ids({ role: 'user', apps: ['onboarding'] }, 'onboarding')).toEqual([['Your apps', ['team', 'downloads', 'onboarding', 'equipment']]]);
    expect(ids({ role: 'user', apps: ['create-users'] }, 'onboarding')).toEqual([['Your apps', ['team', 'downloads', 'edit-users', 'onboarding', 'equipment']]]);
    expect(ids({ role: 'user', apps: ['equipment'] }, 'onboarding')).toEqual([['Your apps', ['team', 'downloads', 'equipment']]]);
    expect(ids({ role: 'user', apps: ['onboarding', 'equipment'] }, '')).toEqual([['Your apps', ['team', 'downloads']]]);
  });

  it('shows an admin every app and the Administration section', () => {
    expect(ids({ role: 'admin', apps: [] })).toEqual([
      ['Your apps', ['neutralizer', 'owner-lookup', 'news', 'leave', 'calendar', 'purchase', 'client-transfers', 'team', 'downloads']],
      ['Administration', ['users', 'calls', 'contests']],
    ]);
  });
});

describe('APPS', () => {
  it('has a tile for every app id', () => {
    // The extra permissions of the Contract generator, Leave and Complaints share their module's tile; "Add calendar events", "Full calendar" and "Manage calendar labels" work in the Calendar widget and module, "Manage door codes" in the Office door codes widget, "Hand over own clients" on Client transfers, "Create HubSpot accounts" only brings to-dos. "Sales contests" and "Sales performance" open the administrators' tiles; Onboarding also opens for people who create user accounts, and Equipment for everyone who opens Onboarding. "Create user accounts" opens User profiles. "Manage downloads" works on Downloads, which everyone opens; "Employee files" is a tab of Team and "Commission settlements" of Sales performance.
    const withTiles = APP_IDS.filter((id) => !id.startsWith('contracts-') && id !== 'leave-admin' && id !== 'complaints-admin' && id !== 'calendar-events' && id !== 'calendar-all' && id !== 'calendar-labels' && id !== 'door-codes-admin' && id !== 'client-handover' && id !== 'hubspot-accounts' && id !== 'contests' && id !== 'sales' && id !== 'commissions' && id !== 'recruitment-admin' && id !== 'onboarding' && id !== 'equipment' && id !== 'create-users' && id !== 'downloads-admin' && id !== 'employee-files');
    expect(APPS.filter((a) => a.audience === 'app').map((a) => a.id)).toEqual(withTiles);
  });

  it('has unique ids, https addresses or hub paths', () => {
    expect(new Set(APPS.map((a) => a.id)).size).toBe(APPS.length);
    for (const app of APPS) expect(app.url.startsWith('/') || new URL(app.url).protocol === 'https:').toBe(true);
  });

  it('opens no tile in a new tab since the old intranet was switched off', () => {
    expect(APPS.filter((a) => a.newTab).map((a) => a.id)).toEqual([]);
  });
});

describe('navSectionsFor', () => {
  const nav = (user: Parameters<typeof navSectionsFor>[0]) => navSectionsFor(user, APPS, MODULES).map((s) => [s.title, s.apps.map((a) => a.id)]);

  it('splits the apps into modules of the hub, separate apps and administration', () => {
    expect(nav({ role: 'user', apps: ['news', 'owner-lookup', 'create-users'] })).toEqual([
      ['Work', ['news', 'client-transfers', 'team', 'downloads']],
      ['Tools', ['owner-lookup']],
      ['Administration', ['edit-users']],
    ]);
  });

  it('gives an admin every app, with User management and Phone calls analyser under Administration', () => {
    const sections = nav({ role: 'admin', apps: [] });
    expect(sections.map(([title]) => title)).toEqual(['Work', 'Tools', 'Administration']);
    expect(sections[2][1]).toEqual(['users', 'calls', 'contests']);
  });

  it('puts Sales contests under Administration for a user with the permission', () => {
    expect(nav({ role: 'user', apps: ['contests'] })).toEqual([['Work', ['team', 'downloads']], ['Administration', ['contests']]]);
  });

  it('shows only Team and Downloads to a user without apps', () => {
    expect(nav({ role: 'user', apps: [] })).toEqual([['Work', ['team', 'downloads']]]);
  });
});

describe('tileTarget', () => {
  const tile = (id: string) => APPS.find((a) => a.id === id)!;
  it('keeps hub paths, sends our apps through one sign-in', () => {
    expect(tileTarget(tile('news'), () => false)).toEqual({ path: '/news' });
    expect(tileTarget(tile('owner-lookup'), (id) => id === 'owner-lookup')).toEqual({ path: '/sso?app=owner-lookup' });
  });
});

describe('Contract generator tile', () => {
  const tiles = (apps: string[]) => sectionsFor({ role: 'user', apps: apps as never }, APPS, 'contracts').flatMap((s) => s.apps.map((a) => a.id));
  it('shows for traders, administration and signers, and only where the module is on', () => {
    expect(tiles(['contracts'])).toContain('contracts');
    expect(tiles(['contracts-admin'])).toContain('contracts');
    expect(tiles(['contracts-sign'])).toContain('contracts');
    expect(tiles(['news'])).not.toContain('contracts');
    expect(sectionsFor({ role: 'user', apps: ['contracts'] }, APPS, '').flatMap((s) => s.apps.map((a) => a.id))).not.toContain('contracts');
  });
});

describe('Client transfers in the menu (23.12.2026)', () => {
  const sees = (role: 'user' | 'admin', apps: string[], modules = 'contracts') =>
    navSectionsFor({ role, apps: apps as never }, APPS, modules).some((s) => s.apps.some((a) => a.id === 'client-transfers'));
  it('is for people who ask for a client, decide or hand over', () => {
    for (const app of ['contracts', 'contracts-admin', 'owner-lookup', 'client-handover']) expect(sees('user', [app]), app).toBe(true);
    expect(sees('admin', [])).toBe(true);
    expect(sees('user', ['news', 'contracts-view'])).toBe(false);
    expect(sees('user', ['contracts'], '')).toBe(false);
  });
});
