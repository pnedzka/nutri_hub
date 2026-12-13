import { describe, expect, it } from 'vitest';
import { isAvailable } from './access.ts';
import { SUB } from './accessGroups.ts';
import {
  addMonths,
  canManageRecruitment,
  cleanCandidate,
  cleanSettings,
  cleanUpload,
  daysLeft,
  deleteAfter,
  docxText,
  headline,
  readApplication,
  readSettings,
  safeFileName,
  skippedMail,
  type RetentionFacts,
} from './recruitment.ts';

// Made-up people only: candidates' data never goes into the repository.

const base: RetentionFacts = { kind: 'application', receivedAt: '2026-12-12T09:00:00Z', closedAt: null, futureConsent: false, positionId: 'p1', positionClosedAt: null };

describe('deleteAfter (GDPR, owner decision 12.12.2026)', () => {
  it('keeps the data while the recruitment of a position goes on', () => {
    expect(deleteAfter(base)).toBeNull();
  });
  it('counts 6 months from hired / rejected, 12 with consent', () => {
    expect(deleteAfter({ ...base, closedAt: '2027-01-31T10:00:00Z' })).toBe('2027-07-31');
    expect(deleteAfter({ ...base, closedAt: '2027-01-31T10:00:00Z', futureConsent: true })).toBe('2028-01-31');
  });
  it('counts from the closing of the position', () => {
    expect(deleteAfter({ ...base, positionClosedAt: '2027-03-01T10:00:00Z' })).toBe('2027-09-01');
  });
  it('counts a spontaneous application from the day it came', () => {
    expect(deleteAfter({ ...base, positionId: null })).toBe('2027-06-12');
  });
  it('keeps an e-mail that is not an application 30 days', () => {
    expect(deleteAfter({ ...base, kind: 'other' })).toBe('2027-01-11');
  });
  it('uses the settings', () => {
    expect(deleteAfter({ ...base, positionId: null }, { retentionMonths: 3, consentMonths: 12, otherDays: 30 })).toBe('2027-03-12');
  });
});

describe('dates', () => {
  it('addMonths keeps the end of a month', () => {
    expect(addMonths('2027-08-31T12:00:00Z', 6)).toBe('2028-02-29');
    expect(addMonths('2026-12-12T00:00:00Z', 1)).toBe('2027-01-12');
  });
  it('daysLeft counts whole days', () => {
    const now = new Date('2026-12-12T20:00:00Z');
    expect(daysLeft('2026-12-19', now)).toBe(7);
    expect(daysLeft('2026-12-12', now)).toBe(0);
    expect(daysLeft('2026-12-10', now)).toBe(-2);
  });
});

describe('access', () => {
  it('Recruitment administration belongs to the module and is on where the module is', () => {
    expect(SUB.recruitment).toEqual(['recruitment-admin']);
    expect(isAvailable('recruitment-admin', 'recruitment')).toBe(true);
    expect(isAvailable('recruitment', 'news,leave')).toBe(false);
    expect(isAvailable('recruitment-admin', '')).toBe(false);
  });
  it('managers are administrators and Recruitment administration', () => {
    expect(canManageRecruitment({ role: 'admin', apps: [] })).toBe(true);
    expect(canManageRecruitment({ role: 'user', apps: ['recruitment', 'recruitment-admin'] })).toBe(true);
    expect(canManageRecruitment({ role: 'user', apps: ['recruitment'] })).toBe(false);
  });
});

describe('input', () => {
  it('needs a name and checks the e-mail and phone', () => {
    expect(cleanCandidate({ fullName: '  Jan   Testowy ', email: 'Jan@Example.com', phone: '+48 600 000 000' })).toEqual({ fullName: 'Jan Testowy', email: 'jan@example.com', phone: '+48 600 000 000' });
    expect(() => cleanCandidate({ fullName: '' })).toThrow('Enter the name');
    expect(() => cleanCandidate({ fullName: 'A', email: 'nope' })).toThrow('e-mail');
    expect(() => cleanCandidate({ fullName: 'A', phone: 'abc' })).toThrow('phone');
  });
  it('accepts CVs and photos only, up to 15 MB', () => {
    expect(cleanUpload({ fileName: 'CV.PDF', size: 1000 })).toEqual({ name: 'CV.PDF', mime: 'application/pdf', size: 1000 });
    expect(cleanUpload({ fileName: 'cv.docx', size: 10 }).mime).toContain('wordprocessingml');
    expect(() => cleanUpload({ fileName: 'virus.exe', size: 10 })).toThrow('Add a PDF');
    expect(() => cleanUpload({ fileName: 'cv.pdf', size: 16 * 1024 * 1024 })).toThrow('15 MB');
  });
  it('makes file names safe for storage', () => {
    expect(safeFileName('Życiorys Łukasz (2026).pdf')).toBe('Zyciorys-Lukasz-2026.pdf');
    expect(safeFileName('../../etc.pdf')).not.toContain('/');
    expect(safeFileName('.pdf')).toBe('file.pdf');
  });
  it('settings: consent not shorter than the usual time', () => {
    expect(cleanSettings({ retentionMonths: 6, consentMonths: 12, otherDays: 30 })).toEqual({ retentionMonths: 6, consentMonths: 12, otherDays: 30 });
    expect(() => cleanSettings({ retentionMonths: 12, consentMonths: 6, otherDays: 30 })).toThrow('not shorter');
    expect(readSettings({ retentionMonths: 'x' })).toEqual({ retentionMonths: 6, consentMonths: 12, otherDays: 30 });
  });
});

describe('skippedMail', () => {
  const employees = new Set(['anna@nutripartners.co']);
  it('skips replies, automatic messages and employees', () => {
    expect(skippedMail({ subject: 'Re: Application', from: 'x@example.com', autoSubmitted: null, employees })).toBe('reply');
    expect(skippedMail({ subject: 'Odp: CV', from: 'x@example.com', autoSubmitted: null, employees })).toBe('reply');
    expect(skippedMail({ subject: 'Out of office', from: 'x@example.com', autoSubmitted: 'auto-replied', employees })).toBe('automatic');
    expect(skippedMail({ subject: 'Undelivered', from: 'MAILER-DAEMON@example.com', autoSubmitted: null, employees })).toBe('automatic');
    expect(skippedMail({ subject: 'CV', from: 'anna@nutripartners.co', autoSubmitted: null, employees })).toBe('employee');
  });
  it('keeps the website form even from our domain', () => {
    expect(skippedMail({ subject: 'New application: Junior Trader', from: 'wordpress@nutripartners.co', autoSubmitted: 'no', employees })).toBeNull();
  });
});

describe('readApplication', () => {
  it('trims the answer and drops what is not valid', () => {
    const r = readApplication(
      { isApplication: true, fullName: ' Jan Testowy ', email: 'JAN@EXAMPLE.COM', phone: '12', appliedFor: 'Trader', positionId: 'unknown', futureConsent: true, summary: 'Five years in B2B sales. Speaks English.', education: null, languages: ['English C1', ''], location: 'Rzeszów', yearsExperience: 5, fit: 'Good.' },
      ['p1'],
    );
    expect(r.fullName).toBe('Jan Testowy');
    expect(r.email).toBe('jan@example.com');
    expect(r.phone).toBeNull();
    expect(r.positionId).toBeNull();
    expect(r.futureConsent).toBe(true);
    expect(r.summary?.languages).toEqual(['English C1']);
    expect(headline(r.summary)).toBe('Five years in B2B sales.');
  });
  it('no summary without one', () => {
    expect(readApplication({ isApplication: false, summary: null }, []).summary).toBeNull();
    expect(readApplication({ isApplication: false }, []).isApplication).toBe(false);
  });
});

it('docxText reads paragraphs', () => {
  expect(docxText('<w:p><w:r><w:t>Jan &amp; Co</w:t></w:r></w:p><w:p><w:t>Sales</w:t></w:p>')).toBe('Jan & Co\nSales');
});
