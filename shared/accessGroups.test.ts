import { describe, expect, it } from 'vitest';
import { APP_IDS, type AppId } from './access.ts';
import { GROUPS, SUB, TEMPLATES, accessChanges, applyTemplate, matchesSearch, matchingTemplate, moduleSummary } from './accessGroups.ts';

describe('groups of User management', () => {
  it('show every app and permission exactly once', () => {
    const listed = GROUPS.flatMap((g) => g.ids.flatMap((id) => [id, ...(SUB[id] ?? [])]));
    expect([...listed].sort()).toEqual([...APP_IDS].sort());
  });
});

describe('templates by department', () => {
  const shown = APP_IDS.filter((id) => id !== 'purchase');
  const trade = TEMPLATES.find((t) => t.id === 'trade')!;
  const admin = TEMPLATES.find((t) => t.id === 'administration')!;
  it('traders do not make their own e-mail signatures; administration does', () => {
    expect(trade.apps).not.toContain('signatures');
    expect(admin.apps).toContain('signatures');
  });
  it('leave the old intranet and complaint administration to be ticked by hand', () => {
    for (const t of TEMPLATES) {
      expect(t.apps).not.toContain('intranet');
      expect(t.apps).not.toContain('complaints-admin');
    }
  });
  it('give a module role only with its module', () => {
    for (const t of TEMPLATES)
      for (const [parent, subs] of Object.entries(SUB)) for (const sub of subs ?? []) if (t.apps.includes(sub)) expect(t.apps).toContain(parent);
  });
  it('replace the ticks that can be given here and keep the rest', () => {
    const value: AppId[] = ['purchase', 'intranet', 'contracts-sign', 'contracts'];
    const next = applyTemplate(trade, value, shown);
    expect(next).toContain('purchase');
    expect(next).not.toContain('intranet');
    expect(next).not.toContain('contracts-sign');
    expect(matchingTemplate(next, shown)?.id).toBe('trade');
    expect(matchingTemplate([...next, 'intranet'], shown)).toBeUndefined();
  });
});

describe('summary, changes and search', () => {
  it('says which roles of a module the person has', () => {
    expect(moduleSummary('contracts', ['contracts', 'contracts-admin', 'contracts-packing'])).toBe('On: Accept, Packing lists');
    expect(moduleSummary('contracts', [])).toBe('Off');
    expect(moduleSummary('leave', ['leave'])).toBe('On');
  });
  it('lists what saving would give and take away', () => {
    expect(accessChanges(['leave', 'news'], ['news', 'contracts', 'contracts-packing'])).toEqual({ added: ['Contracts', 'Prepare packing lists'], removed: ['Leave'] });
  });
  it('finds entries by full or short name and description', () => {
    expect(matchesSearch('contracts-packing', ['packing'])).toBe(true);
    expect(matchesSearch('contracts-admin', ['accept'])).toBe(true);
    expect(matchesSearch('leave', ['enova'], 'sick leave')).toBe(false);
  });
});
