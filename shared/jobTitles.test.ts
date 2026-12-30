import { describe, expect, it } from 'vitest';
import { levelOfTitle, listedTitle, otherTitles, PLAN_TITLES, signatureTitle, titleChangeProblem } from './jobTitles';
import { profileChanges } from './profile';
import { ICT_LEVELS } from './salesApi';
import { signatureData } from './signatureProfile';

describe('job titles', () => {
  it('every position with a commission plan has a title that leads back to it', () => {
    expect(Object.keys(PLAN_TITLES)).toEqual([...ICT_LEVELS]);
    for (const level of ICT_LEVELS) expect(levelOfTitle(PLAN_TITLES[level])).toBe(level);
    expect(levelOfTitle(' senior  international commodity trader ')).toBe('Senior ICT');
    for (const title of ['Logistics Specialist', 'Commodity Trader', '', null]) expect(levelOfTitle(title)).toBeNull();
  });

  it('a typed title that is on the list is saved in its one spelling', () => {
    expect(listedTitle('international commodity trader')).toBe('International Commodity Trader');
    expect(profileChanges({ jobTitle: ' purchase  manager' })).toEqual({ job_title: 'Purchase Manager' });
    expect(profileChanges({ jobTitle: 'Office Hero' })).toEqual({ job_title: 'Office Hero' });
  });

  it('offers titles already used, once and without those with a commission plan', () => {
    const titles = otherTitles(['Office Hero', 'office hero', 'International Commodity Trader', null, 'logistics specialist']);
    expect(titles.filter((t) => /hero|logistics|purchase|trader/i.test(t))).toEqual(['Logistics Specialist', 'Office Hero']);
  });

  it('the signature leaves out "Junior"', () => {
    expect(signatureTitle(PLAN_TITLES['Junior ICT'])).toBe('International Commodity Trader');
    expect(signatureTitle('Junior Buyer')).toBe('Junior Buyer');
    const person = { name: 'Anna Nowak', email: 'a@example.com', jobTitle: PLAN_TITLES['Junior ICT'], department: null, phone: null, mobile: null, linkedin: null, officeAddress: null, photoUrl: null };
    expect(signatureData(person).position).toBe('International Commodity Trader');
  });

  it('nobody changes their own title, and titles with a plan are for administrators', () => {
    const editor = { id: 'e', role: 'user' };
    const trader = { id: 't', jobTitle: PLAN_TITLES.ICT };
    const buyer = { id: 'b', jobTitle: 'Administrative Assistant' };
    expect(titleChangeProblem({ id: 't', role: 'user' }, trader, PLAN_TITLES['Senior ICT'])).toMatch(/set by an administrator/);
    expect(titleChangeProblem({ id: 't', role: 'user' }, trader, PLAN_TITLES.ICT)).toBeNull();
    expect(titleChangeProblem(editor, trader, 'Administrative Assistant')).toMatch(/administrators/);
    expect(titleChangeProblem(editor, buyer, PLAN_TITLES['Junior ICT'])).toMatch(/administrators/);
    expect(titleChangeProblem(editor, buyer, 'Logistics Specialist')).toBeNull();
    expect(titleChangeProblem({ id: 't', role: 'admin' }, trader, PLAN_TITLES['Senior ICT'])).toBeNull();
  });
});
