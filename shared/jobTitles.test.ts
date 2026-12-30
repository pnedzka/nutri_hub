import { describe, expect, it } from 'vitest';
import { levelOfTitle, listedTitle, otherTitles, SALES_TITLES, signatureTitle, titleChangeProblem } from './jobTitles';
import { profileChanges } from './profile';
import { ICT_LEVELS } from './salesApi';
import { signatureData } from './signatureProfile';

describe('job titles', () => {
  it('every position of the sales team has a title that leads back to it', () => {
    expect(Object.keys(SALES_TITLES)).toEqual([...ICT_LEVELS]);
    for (const level of ICT_LEVELS) expect(levelOfTitle(SALES_TITLES[level])).toBe(level);
    expect(levelOfTitle(' senior  international commodity trader ')).toBe('Senior ICT');
    for (const title of ['Purchase Manager', 'Commodity Trader', '', null]) expect(levelOfTitle(title)).toBeNull();
  });

  it('a typed title that is on the list is saved in its one spelling', () => {
    expect(listedTitle('international commodity trader')).toBe('International Commodity Trader');
    expect(profileChanges({ jobTitle: ' purchase  manager' })).toEqual({ job_title: 'Purchase Manager' });
    expect(profileChanges({ jobTitle: 'Office Hero' })).toEqual({ job_title: 'Office Hero' });
  });

  it('offers titles already used, once and without the sales team', () => {
    const titles = otherTitles(['Office Hero', 'office hero', 'International Commodity Trader', null, 'purchase manager']);
    expect(titles.filter((t) => /hero|purchase|trader/i.test(t))).toEqual(['Office Hero', 'Purchase Manager']);
  });

  it('the signature leaves out "Junior"', () => {
    expect(signatureTitle(SALES_TITLES['Junior ICT'])).toBe('International Commodity Trader');
    expect(signatureTitle('Junior Buyer')).toBe('Junior Buyer');
    const person = { name: 'Anna Nowak', email: 'a@example.com', jobTitle: SALES_TITLES['Junior ICT'], department: null, phone: null, mobile: null, linkedin: null, officeAddress: null, photoUrl: null };
    expect(signatureData(person).position).toBe('International Commodity Trader');
  });

  it('nobody changes their own title, and sales titles are for administrators', () => {
    const editor = { id: 'e', role: 'user' };
    const trader = { id: 't', jobTitle: SALES_TITLES.ICT };
    const buyer = { id: 'b', jobTitle: 'Purchase Manager' };
    expect(titleChangeProblem({ id: 't', role: 'user' }, trader, SALES_TITLES['Senior ICT'])).toMatch(/set by an administrator/);
    expect(titleChangeProblem({ id: 't', role: 'user' }, trader, SALES_TITLES.ICT)).toBeNull();
    expect(titleChangeProblem(editor, trader, 'Purchase Manager')).toMatch(/administrators/);
    expect(titleChangeProblem(editor, buyer, SALES_TITLES['Junior ICT'])).toMatch(/administrators/);
    expect(titleChangeProblem(editor, buyer, 'Logistics Specialist')).toBeNull();
    expect(titleChangeProblem({ id: 't', role: 'admin' }, trader, SALES_TITLES['Senior ICT'])).toBeNull();
  });
});
