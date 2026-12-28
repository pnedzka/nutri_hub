import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_DESCRIPTIONS, APP_DESCRIPTIONS_PL } from './appDescriptions';
import { GROUPS, TEMPLATES } from '../../shared/accessGroups';
import { LEAVE_DAYS_PROBLEM } from '../../shared/leave';
import { STEP_LABELS, STEP_TITLES } from '../../shared/newUserWizard';
import { fillIn, PL, toPolish } from '../../shared/polish';

const missing = (texts: string[]) => texts.filter((t) => !Object.hasOwn(PL, t));

describe('the Polish of Onboarding (28.12.2026)', () => {
  it('has the steps of Add user, the groups and templates of apps, and every description', () => {
    expect(missing([...Object.values(STEP_LABELS), ...Object.values(STEP_TITLES)])).toEqual([]);
    expect(missing([...GROUPS.map((g) => g.title), ...TEMPLATES.map((t) => t.description), LEAVE_DAYS_PROBLEM])).toEqual([]);
    const shown = GROUPS.flatMap((g) => g.ids).filter((id) => APP_DESCRIPTIONS[id]);
    expect(shown.filter((id) => !APP_DESCRIPTIONS_PL[id])).toEqual([]);
  });

  it('has the errors of the server that an onboarding can meet', () => {
    // Written out in the code, without values inside; the register of equipment stays in English.
    const source = readFileSync('api/_lib/onboarding.ts', 'utf8').split("case 'equipmentSave'")[0];
    const errors = [...source.matchAll(/new HttpError\(\d+, (?:'([^']+)'|"([^"]+)")\)/g)].map((m) => m[1] ?? m[2]);
    expect(errors.length).toBeGreaterThan(8);
    expect(missing(errors.filter((e) => !/Equipment|own equipment|Unknown status/.test(e)))).toEqual([]);
  });

  it('keeps the values of a text', () => {
    const names = (text: string) => [...text.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();
    for (const [english, polish] of Object.entries(PL)) expect([english, names(polish)]).toEqual([english, names(english)]);
  });

  it('translates messages with values, and leaves an unknown text as it is', () => {
    expect(toPolish('You can only give apps you have yourself (not: Purchase).')).toBe('Możesz nadać tylko aplikacje, które masz (bez: Purchase).');
    expect(toPolish('constructor')).toBe('constructor');
    expect(fillIn('{n} apps {x}', { n: 3 })).toBe('3 apps {x}');
  });

  it('no onboarding screen is left with an English button or label', () => {
    const files = readdirSync('src/pages/onboarding').filter((f) => f.endsWith('.tsx'));
    const english = files.flatMap((f) => readFileSync(`src/pages/onboarding/${f}`, 'utf8').match(/>(?:Save|Cancel|Edit|Delete|Remove|Back|Next|Add|Close|Finish)\b[^<]*</g) ?? []);
    expect(english).toEqual([]);
  });
});
