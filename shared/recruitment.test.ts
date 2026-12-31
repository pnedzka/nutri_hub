import { describe, expect, it } from 'vitest';
import { isAvailable } from './access.ts';
import { SUB } from './accessGroups.ts';
import {
  addMonths,
  canManageRecruitment,
  cleanCandidate,
  cleanMail,
  cleanTemplate,
  fillTemplate,
  lastApplied,
  mailHtml,
  mergePatch,
  mergedMessage,
  MESSAGE_MAX,
  personKey,
  positionForLetter,
  sameName,
  samePhone,
  unfilledFields,
  type MergeFacts,
  cleanSettings,
  cleanPracujApplication,
  cleanPracujIds,
  cleanUpload,
  daysLeft,
  deleteAfter,
  docxText,
  filesForPreview,
  markOf,
  statusForRating,
  previewKind,
  headline,
  readApplication,
  readSettings,
  safeFileName,
  skippedMail,
  headerValue,
  messageIdsIn,
  replyText,
  type RetentionFacts,
  isCandidateSort,
  matchesSearch,
  sortCandidates,
  type CandidateListItem,
  type CandidateSort,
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

it('the stars given before read as yes, maybe or no', () => {
  expect([null, 1, 2, 3, 4, 5].map(markOf)).toEqual([null, 'no', 'no', 'maybe', 'yes', 'yes']);
});

it('the newest CV is shown first, then other files, and last what has no preview', () => {
  const file = (name: string, day: number, mime = 'application/pdf') => ({ name, mime, createdAt: `2026-12-0${day}T10:00:00Z` });
  const files = [file('CV_old.pdf', 1), file('CV.doc', 5, 'application/msword'), file('List motywacyjny.pdf', 4), file('Życiorys_2026.pdf', 3), file('jan.pdf', 2)];
  expect(filesForPreview(files).map((f) => f.name)).toEqual(['Życiorys_2026.pdf', 'CV_old.pdf', 'jan.pdf', 'List motywacyjny.pdf', 'CV.doc']);
  expect(previewKind('application/vnd.oasis.opendocument.text')).toBe('office');
  expect(previewKind('application/rtf')).toBeNull();
});

it('docxText reads paragraphs', () => {
  expect(docxText('<w:p><w:r><w:t>Jan &amp; Co</w:t></w:r></w:p><w:p><w:t>Sales</w:t></w:p>')).toBe('Jan & Co\nSales');
});

describe('one card per person (stage 2)', () => {
  const base: MergeFacts = {
    receivedAt: '2026-11-01T10:00:00Z',
    lastReceivedAt: null,
    applications: 1,
    fullName: 'Jan Testowy',
    email: 'jan@example.com',
    phone: null,
    appliedFor: null,
    positionId: null,
    rating: 3,
    futureConsent: false,
    consentByPerson: false,
    status: 'screening',
    closedAt: null,
  };

  it('counts the e-mails, fills empty details and keeps the higher rating and any consent', () => {
    const patch = mergePatch(base, { ...base, receivedAt: '2026-12-01T10:00:00Z', phone: '+48 600 100 200', positionId: 'p1', rating: 5, futureConsent: true, applications: 2 }, true);
    expect(patch).toMatchObject({ applications: 3, last_received_at: '2026-12-01T10:00:00Z', phone: '+48 600 100 200', position_id: 'p1', rating: 5, future_consent: true, summary_state: 'pending', warned_at: null });
    expect(patch).not.toHaveProperty('status');
  });

  it('keeps what the card already has; no new files, no new summary', () => {
    const patch = mergePatch({ ...base, positionId: 'p0', rating: 4 }, { ...base, receivedAt: '2026-10-01T10:00:00Z', positionId: 'p1', rating: 2 }, false);
    expect(patch).not.toHaveProperty('position_id');
    expect(patch).not.toHaveProperty('rating');
    expect(patch).not.toHaveProperty('summary_state');
    expect(patch.last_received_at).toBeNull();
  });

  it('a person rejected before who applies again starts anew', () => {
    const rejected = { ...base, status: 'rejected' as const, closedAt: '2026-11-15T10:00:00Z' };
    expect(mergePatch(rejected, { ...base, receivedAt: '2026-12-01T10:00:00Z' }, true)).toMatchObject({ status: 'new', closed_at: null });
    expect(mergePatch(rejected, { ...base, receivedAt: '2026-11-10T10:00:00Z' }, true)).not.toHaveProperty('status');
  });

  it('keeps the work of the team when the card that stays is an older, untouched one', () => {
    const older = { ...base, status: 'new' as const, rating: null, receivedAt: '2026-10-01T10:00:00Z' };
    const rejected = { ...base, status: 'rejected' as const, closedAt: '2026-12-20T10:00:00Z' };
    expect(mergePatch(older, base, true)).toMatchObject({ status: 'screening', closed_at: null, rating: 3 });
    expect(mergePatch(older, rejected, true)).toMatchObject({ status: 'rejected', closed_at: '2026-12-20T10:00:00Z' });
    // Applied again after the rejection: the card stays New.
    expect(mergePatch({ ...older, lastReceivedAt: '2026-12-28T10:00:00Z' }, rejected, true)).not.toHaveProperty('status');
  });

  it('a new application after a No waits for a new rating; otherwise the status goes with the rating that stays', () => {
    const no = { ...base, status: 'rejected' as const, rating: 1, closedAt: '2026-11-15T10:00:00Z' };
    const fresh = { ...base, status: 'new' as const, rating: null, receivedAt: '2026-12-01T10:00:00Z' };
    expect(mergePatch(no, fresh, true)).toMatchObject({ status: 'new', closed_at: null, rating: null });
    expect(mergePatch(no, { ...base, rating: 5 }, true)).toMatchObject({ status: 'screening', closed_at: null, rating: 5 });
    expect(mergePatch({ ...base, rating: 5 }, no, true)).not.toHaveProperty('status');
  });

  it('matches people by e-mail and hints by the same name or phone', () => {
    expect(samePhone('+48 600 100 200', '600-100-200')).toBe(true);
    expect(samePhone('600 100 200', '600 100 201')).toBe(false);
    expect(samePhone(null, null)).toBe(false);
    expect(personKey(' Jan@Example.com ')).toBe('jan@example.com');
    expect(personKey(null)).toBeNull();
    expect(sameName('Paweł  Rzonca', 'pawel rzonca')).toBe(true);
    expect(sameName('Jan Testowy', 'Jan Testowy-Nowak')).toBe(false);
    expect(lastApplied({ receivedAt: '2026-11-01T10:00:00Z', lastReceivedAt: '2026-12-01T10:00:00Z' })).toBe('2026-12-01T10:00:00Z');
  });
});

describe('the status after a rating (31.12.2026)', () => {
  it('yes and maybe = Screening, no = Rejected, until the interview', () => {
    for (const status of ['new', 'screening', 'rejected'] as const) {
      expect(statusForRating(status, 'yes', false)).toBe('screening');
      expect(statusForRating(status, 'maybe', false)).toBe('screening');
      expect(statusForRating(status, 'no', false)).toBe('rejected');
    }
    for (const status of ['interview', 'offer', 'hired'] as const) for (const mark of ['yes', 'no', null] as const) expect(statusForRating(status, mark, true)).toBe(status);
  });
  it('taking the rating off brings New back, but not over a status chosen by a person', () => {
    expect(statusForRating('rejected', null, true)).toBe('new');
    expect(statusForRating('rejected', null, false)).toBe('rejected');
    expect(statusForRating('screening', null, false)).toBe('screening');
  });
});

describe('answers from templates (stage 2)', () => {
  it('fills in the name, the position without the city and the sender', () => {
    const text = 'Hi {first_name},\n\nThank you for applying for {position}.\n\n{sender}';
    expect(fillTemplate(text, { fullName: 'Jan Testowy', position: positionForLetter('Junior International Commodity Trader (Lublin)'), sender: 'Rita Recruiter' })).toBe(
      'Hi Jan,\n\nThank you for applying for Junior International Commodity Trader.\n\nRita Recruiter',
    );
    expect(fillTemplate(text, { fullName: null, position: null, sender: 'Rita' })).toBe('Hello,\n\nThank you for applying for {position}.\n\nRita');
    expect(unfilledFields('for {position} and {position}')).toEqual(['{position}']);
  });

  it('checks a template and an e-mail', () => {
    expect(cleanTemplate({ name: ' Rejection ', subject: 'Your application', body: 'Hi', setsStatus: 'rejected' })).toEqual({ name: 'Rejection', subject: 'Your application', body: 'Hi', setsStatus: 'rejected' });
    expect(() => cleanTemplate({ name: 'X', subject: 'S', body: 'B', setsStatus: 'new' })).toThrow('Choose the status');
    expect(() => cleanMail({ subject: '', body: 'x' })).toThrow('Enter the subject.');
    expect(() => cleanMail({ subject: 'x', body: 'a'.repeat(6001) })).toThrow('at most 6000');
  });

  it('writes the HTML with the text escaped', () => {
    const html = mailHtml('Hi <Jan>,\n\nLine one\nline two', 'https://nutripartners.vercel.app/logo.png');
    expect(html).toContain('<p style="margin:0 0 14px">Hi &lt;Jan&gt;,</p>');
    expect(html).toContain('Line one<br>line two');
    expect(html).toContain('https://nutripartners.co/privacy-policy');
  });
});

describe('mergedMessage', () => {
  const source = { receivedAt: '2026-12-12T10:00:00Z', from: 'jan@example.com', subject: 'CV', message: 'I agree to future recruitments.' };
  it('keeps the other e-mail under a line with its date, sender and subject', () => {
    expect(mergedMessage('First e-mail.', source)).toBe('First e-mail.\n\n--- E-mail of 2026-12-12 from jan@example.com (CV) ---\nI agree to future recruitments.');
  });
  it('keeps the card as it was when the other e-mail had no text', () => {
    expect(mergedMessage('First e-mail.', { ...source, message: '  ' })).toBe('First e-mail.');
    expect(mergedMessage(null, { ...source, message: null })).toBeNull();
  });
  it('fits the column', () => {
    expect(mergedMessage('x'.repeat(MESSAGE_MAX), source)!.length).toBe(MESSAGE_MAX);
  });
});

describe('replies of candidates (stage 4)', () => {
  it('keeps only the new part of a reply', () => {
    expect(replyText('Tuesday at 10 works.\n\nJan\n\nOn Mon, 14 Dec 2026 at 09:00, Nutri Partners <join@nutripartners.co> wrote:\n> Hi Jan,\n> old text')).toBe('Tuesday at 10 works.\n\nJan');
    expect(replyText('Pasuje mi.\n\nW dniu 14.12.2026 o 09:00 Nutri Partners pisze:\n> stary tekst')).toBe('Pasuje mi.');
    expect(replyText('Ok.\n-----Original Message-----\nFrom: join@nutripartners.co')).toBe('Ok.');
    expect(replyText('Fine.\nOd: Nutri Partners <join@nutripartners.co>\nWysłano: …')).toBe('Fine.');
    expect(replyText('From: January I can start.')).toBe('From: January I can start.');
    expect(replyText('> only quoted')).toBe('> only quoted');
    expect(replyText('x'.repeat(7000))).toHaveLength(6000);
  });
  it('reads Message-IDs and headers', () => {
    expect(messageIdsIn('<A@x.pl> <b@y.pl>\r\n <a@x.pl>')).toEqual(['<a@x.pl>', '<b@y.pl>']);
    expect(messageIdsIn(null)).toEqual([]);
    const raw = 'Auto-Submitted: auto-replied\r\nReferences: <1@x.pl>\r\n <2@x.pl>\r\nIn-Reply-To: <2@x.pl>\r\n\r\n';
    expect(headerValue(raw, 'references')).toBe('<1@x.pl> <2@x.pl>');
    expect(headerValue(raw, 'auto-submitted')).toBe('auto-replied');
    expect(headerValue(raw, 'x-missing')).toBeNull();
  });
});

describe('the e-mail signature', () => {
  it('goes into the HTML below the text', () => {
    const html = mailHtml('Hi', 'https://x/logo.png', '<div id="sig">Anna</div>');
    expect(html.indexOf('<div id="sig">Anna</div>')).toBeGreaterThan(html.indexOf('Hi'));
    expect(mailHtml('Hi', 'https://x/logo.png')).not.toContain('id="sig"');
  });
});

describe('candidate list search and order', () => {
  const card = (over: Partial<CandidateListItem>): CandidateListItem => ({
    id: 'x',
    kind: 'application',
    source: 'join',
    fullName: null,
    email: null,
    phone: null,
    positionId: null,
    positionTitle: null,
    appliedFor: null,
    status: 'new',
    rating: null,
    receivedAt: '2026-12-01T10:00:00Z',
    headline: null,
    summaryState: 'done',
    fileCount: 0,
    deleteAfter: null,
    applications: 1,
    lastReceivedAt: null,
    languages: [], location: null, yearsExperience: null, searchText: null, futureConsent: false, ...over,
  });

  it('finds names without Polish letters and phones without spaces', () => {
    const c = card({ fullName: 'Łukasz Żółć', phone: '+48 600 100 200' });
    expect(matchesSearch(c, 'lukasz zolc')).toBe(true);
    expect(matchesSearch(c, 'ŁUK')).toBe(true);
    expect(matchesSearch(c, '600100')).toBe(true);
    expect(matchesSearch(c, '600-100-200')).toBe(true);
    expect(matchesSearch(c, 'lukasz 999')).toBe(false);
  });

  it('sorts by name, rating, status and date, newest first on ties', () => {
    const a = card({ id: 'a', fullName: 'Zofia', rating: 3, status: 'interview', receivedAt: '2026-12-03T00:00:00Z' });
    const b = card({ id: 'b', fullName: 'Ćwik Adam', rating: 5, status: 'new', receivedAt: '2026-12-01T00:00:00Z', lastReceivedAt: '2026-12-10T00:00:00Z' });
    const c = card({ id: 'c', fullName: 'Anna', rating: null, status: 'new', receivedAt: '2026-12-02T00:00:00Z' });
    const ids = (sort: CandidateSort) => sortCandidates([a, b, c], sort).map((x) => x.id);
    expect(ids('newest')).toEqual(['a', 'c', 'b']);
    expect(ids('oldest')).toEqual(['b', 'c', 'a']);
    expect(ids('latest')).toEqual(['b', 'a', 'c']);
    expect(ids('name')).toEqual(['c', 'b', 'a']);
    expect(ids('rating')).toEqual(['b', 'a', 'c']);
    expect(ids('status')).toEqual(['c', 'b', 'a']);
    expect(isCandidateSort('rating')).toBe(true);
    expect(isCandidateSort('bogus')).toBe(false);
  });
});

describe('applications from Pracuj.pl (30.12.2026)', () => {
  const now = new Date('2026-12-30T12:00:00Z');
  const application = {
    pracujId: 123, firstName: ' Anna ', lastName: 'Testowa', email: 'Anna.Testowa@Example.com', phone: '+48 500 000 000',
    offer: 'Junior Trader', location: 'Lublin', appliedAt: '2026-12-01T08:00:00Z', files: [{ fileName: 'cv.pdf', size: 1000 }],
  };

  it('reads the fields', () => {
    expect(cleanPracujApplication(application, now)).toEqual({
      pracujId: 123, fullName: 'Anna Testowa', email: 'anna.testowa@example.com', phone: '+48 500 000 000', offer: 'Junior Trader', location: 'Lublin', text: null,
      appliedAt: '2026-12-01T08:00:00.000Z', files: [{ name: 'cv.pdf', mime: 'application/pdf', size: 1000 }],
    });
  });

  it('leaves out what cannot be used instead of losing the application', () => {
    const a = cleanPracujApplication({ ...application, email: 'brak', phone: 'x', files: [{ fileName: 'a.exe', size: 5 }, { fileName: 'cv.pdf', size: 0 }, null] }, now);
    expect(a).toMatchObject({ email: null, phone: null, files: [] });
  });

  it('never dates an application in the future', () => {
    expect(cleanPracujApplication({ ...application, appliedAt: '2030-01-01T00:00:00Z' }, now).appliedAt).toBe(now.toISOString());
    expect(cleanPracujApplication({ ...application, appliedAt: 'x' }, now).appliedAt).toBe(now.toISOString());
  });

  it('needs a number from Pracuj.pl', () => {
    expect(cleanPracujIds([1, '2', 2])).toEqual([1, 2]);
    expect(() => cleanPracujIds([0])).toThrow('not valid');
    expect(() => cleanPracujIds('1')).toThrow('a list');
    expect(() => cleanPracujApplication({ ...application, pracujId: 'abc' }, now)).toThrow('not valid');
  });
});
