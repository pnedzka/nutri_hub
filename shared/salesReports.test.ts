import { describe, expect, it } from 'vitest';
import { TEAM_SCHEMA, TRADER_SCHEMA, monthChoices, monthNamePl, previousMonth, reportFileName, reportMonth, toTeamText, toTraderText } from './salesReports';

// Made-up content only: the repo is public.

describe('report text', () => {
  it('fills every field of a trader report and clips what is too long', () => {
    const text = toTraderText({ rating: '  Dobry miesiąc. ', summary: { contracts: 'x'.repeat(5000) }, risks: ['A', '', 7, 'B'], pipeline: [{ client: 'Example Ltd', stage: 'Oferta' }, {}, 'x'] });
    expect(text).not.toBeNull();
    expect(text!.rating).toBe('Dobry miesiąc.');
    expect(text!.summary.contracts).toHaveLength(2000);
    expect(text!.summary.market).toBe('');
    expect(text!.risks).toEqual(['A', 'B']);
    expect(text!.pipeline).toEqual([{ client: 'Example Ltd', country: '', topic: '', stage: 'Oferta' }]);
    expect(text!.lost).toEqual([]);
  });

  it('refuses a report without a rating', () => {
    expect(toTraderText({ summary: {} })).toBeNull();
    expect(toTeamText({ rating: '   ' })).toBeNull();
    expect(toTeamText(null)).toBeNull();
  });

  it('keeps a team report', () => {
    const text = toTeamText({ rating: 'Ok', intro: 'Wstęp', conclusions: ['W1'], opportunities: [{ client: 'C', trader: 'T', topic: 'P', value: '–', stage: 'Oferta', extra: 'no' }] });
    expect(text!.opportunities).toEqual([{ client: 'C', trader: 'T', topic: 'P', value: '–', stage: 'Oferta' }]);
  });

  it('asks Claude for every field and nothing else', () => {
    expect(TRADER_SCHEMA.required).toEqual(Object.keys(TRADER_SCHEMA.properties));
    expect(TEAM_SCHEMA.required).toEqual(Object.keys(TEAM_SCHEMA.properties));
    expect(TRADER_SCHEMA.properties.pipeline.items.required).toEqual(['client', 'country', 'topic', 'stage']);
  });
});

describe('months', () => {
  it('accepts only the first day of a month', () => {
    expect(reportMonth('2026-11-01')).toBe('2026-11-01');
    expect(reportMonth('2026-11-02')).toBeNull();
    expect(reportMonth('2026-13-01')).toBeNull();
    expect(reportMonth(20261101)).toBeNull();
  });

  it('finds the month a run on the 1st reports on', () => {
    expect(previousMonth('2026-12-01')).toBe('2026-11-01');
    expect(previousMonth('2027-01-01')).toBe('2026-12-01');
  });

  it('offers the months from January 2026 to now, newest first', () => {
    const months = monthChoices('2026-12-04');
    expect(months[0]).toBe('2026-12-01');
    expect(months.at(-1)).toBe('2026-01-01');
    expect(months).toHaveLength(12);
  });

  it('names months and files in Polish without diacritics in file names', () => {
    expect(monthNamePl('2026-11-01')).toBe('listopad 2026');
    expect(reportFileName('2026-11-01', 'Łukasz Żółć')).toBe('2026-11 Lukasz Zolc.pdf');
    expect(reportFileName('2026-11-01', null)).toBe('2026-11 Zespol.pdf');
  });
});
