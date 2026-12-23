import { describe, expect, it } from 'vitest';
import { APPS } from '../apps';
import { pageTitle } from './pageTitle';

describe('pageTitle', () => {
  it('names the module of the path', () => {
    expect(pageTitle('/')).toBe('Home – Nutri Partners');
    expect(pageTitle('/leave/calendar')).toBe('Leave – Nutri Partners');
    expect(pageTitle('/contracts/14-S-TT-2026')).toBe('Contracts – Nutri Partners');
    expect(pageTitle('/users/abc')).toBe('User management – Nutri Partners');
  });
  it('names every module of the menu, so a new one does not stay "Intranet"', () => {
    const unnamed = APPS.filter((a) => a.url.startsWith('/') && pageTitle(a.url).startsWith('Intranet')).map((a) => a.id);
    expect(unnamed).toEqual([]);
  });
  it('keeps "Intranet" for other paths', () => {
    expect(pageTitle('/sso')).toBe('Intranet – Nutri Partners');
  });
});
