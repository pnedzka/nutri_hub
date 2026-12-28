import { describe, expect, it } from 'vitest';
import { APP_IDS, DEFAULT_APPS, canEditProfiles, canUse, grantableApps, isAvailable, newAccountProblem, toApps } from './access';

describe('toApps', () => {
  it('keeps known apps once, in a fixed order', () => {
    expect(toApps(['intranet', 'signatures', 'neutralizer', 'neutralizer', 'crm', 7])).toEqual(['neutralizer']);
    expect(toApps(null)).toEqual([]);
    expect(toApps(['leave', 'news', 'owner-lookup'])).toEqual(['owner-lookup', 'news', 'leave']);
  });
});

describe('canUse', () => {
  it('lets administrators use every app and users only their own', () => {
    expect(canUse({ role: 'admin', apps: [] }, 'owner-lookup')).toBe(true);
    expect(canUse({ role: 'user', apps: ['owner-lookup'] }, 'owner-lookup')).toBe(true);
    expect(canUse({ role: 'user', apps: ['owner-lookup'] }, 'neutralizer')).toBe(false);
  });
});

describe('isAvailable', () => {
  it('keeps modules in development off unless VITE_HUB_MODULES lists them', () => {
    expect(isAvailable('neutralizer', undefined)).toBe(true);
    expect(isAvailable('news', undefined)).toBe(false);
    expect(isAvailable('leave', '')).toBe(false);
    expect(isAvailable('news', 'news, leave')).toBe(true);
    expect(isAvailable('leave', 'news')).toBe(false);
    expect(isAvailable('calls', 'news,leave')).toBe(false);
    expect(isAvailable('leave-admin', 'news,leave')).toBe(true);
    expect(isAvailable('leave-admin', 'news')).toBe(false);
    expect(isAvailable('calls', 'news,leave,calls')).toBe(true);
    // Purchase Manager is released (29.10.2026): available everywhere.
    expect(isAvailable('purchase', 'news,leave,calls')).toBe(true);
    expect(isAvailable('purchase', '')).toBe(true);
    // The permissions of Contracts follow the module.
    expect(isAvailable('contracts-for-others', 'contracts')).toBe(true);
    expect(isAvailable('contracts-for-others', 'calls')).toBe(false);
  });
});

describe('DEFAULT_APPS', () => {
  it('leaves Purchase Manager and creating accounts out of a new account', () => {
    expect(DEFAULT_APPS).not.toContain('purchase');
    expect(DEFAULT_APPS).not.toContain('create-users');
    expect(DEFAULT_APPS).not.toContain('contracts-for-others');
    expect(DEFAULT_APPS).toContain('neutralizer');
  });
});

describe('creating accounts', () => {
  const creator = { role: 'user' as const, apps: ['create-users', 'owner-lookup', 'neutralizer'] };
  const invite = (apps: ('owner-lookup' | 'neutralizer' | 'purchase' | 'create-users')[], role: 'user' | 'admin' = 'user') => ({ role, apps });

  it('lets administrators create any account', () => {
    expect(newAccountProblem({ role: 'admin', apps: [] }, { role: 'admin', apps: [] })).toBeNull();
    expect(grantableApps({ role: 'admin', apps: [] })).toContain('purchase');
  });

  it('lets a person with the permission invite users with their own apps', () => {
    expect(newAccountProblem(creator, invite(['owner-lookup', 'create-users']))).toBeNull();
    expect(grantableApps(creator)).toEqual(['neutralizer', 'owner-lookup', 'create-users']);
  });

  it('refuses everyone else, administrator accounts and apps the creator does not have', () => {
    expect(newAccountProblem({ role: 'user', apps: ['owner-lookup'] }, invite(['owner-lookup']))).toMatch(/Only administrators/);
    expect(newAccountProblem(creator, invite([], 'admin'))).toMatch(/administrator accounts/);
    expect(newAccountProblem(creator, { role: 'user', apps: [] })).toBeNull();
    expect(newAccountProblem(creator, invite(['owner-lookup', 'purchase']))).toMatch(/not: Purchase/);
  });
});

describe('edit-users', () => {
  it('is not ticked by default and only administrators give it', () => {
    expect(DEFAULT_APPS).not.toContain('edit-users');
    const creator = { role: 'user' as const, apps: ['create-users', 'edit-users', 'owner-lookup'] };
    expect(grantableApps(creator)).toEqual(['owner-lookup', 'create-users']);
    expect(newAccountProblem(creator, { role: 'user', apps: ['edit-users'] })).toMatch(/Edit user profiles/);
    expect(grantableApps({ role: 'admin', apps: [] })).toContain('edit-users');
  });

  it('lets its holder and administrators edit profiles', () => {
    expect(canEditProfiles({ role: 'user', apps: ['edit-users'] })).toBe(true);
    expect(canEditProfiles({ role: 'admin', apps: [] })).toBe(true);
    expect(canEditProfiles({ role: 'user', apps: ['news'] })).toBe(false);
  });
});

describe('create-users (Paweł, 28.12.2026)', () => {
  it('opens what the wizard and an onboarding take, and nothing else', () => {
    const creator = { role: 'user' as const, apps: ['create-users'] };
    expect(APP_IDS.filter((id) => canUse(creator, id)).sort()).toEqual(['create-users', 'door-codes-admin', 'edit-users', 'equipment', 'onboarding']);
    // Opened, not ticked: it is not passed on to a new account.
    expect(grantableApps(creator)).toEqual(['create-users']);
  });
});
