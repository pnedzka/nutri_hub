import { describe, expect, it } from 'vitest';
import { grantableApps } from './access.ts';
import {
  alertRecipients, alertsOf, alertsToSend, alertSummary, canPreview, cleanDocument, cleanDocumentType, cleanEmployeeFile, completeness, currentDocument, endsInCalendar, filterPeople, gapsOf, isWeeklyReminderDay, problemsOf, seesEmployeeFiles, statusesOf, statusPhrase,
  type DocumentType, type FilePerson,
} from './employeeFiles.ts';

const TYPES: DocumentType[] = [
  { id: 'contract', name: 'Contract', required: 'everyone', expires: true, remindDays: 60 },
  { id: 'protocol', name: 'Protocol', required: 'equipment', expires: false, remindDays: 30 },
  { id: 'medical', name: 'Medical', required: 'optional', expires: true, remindDays: 45 },
];
const TODAY = '2027-01-04'; // a Monday
const person = (documents: [string, string | null][], more: { notNeeded?: string[]; hasEquipment?: boolean; left?: boolean } = {}): FilePerson => ({
  id: 'p1', name: 'Łucja Test', jobTitle: null, department: 'Trade', left: more.left ?? false, documents: documents.length,
  statuses: statusesOf(TYPES, { documents: documents.map(([typeId, validUntil]) => ({ typeId, validUntil })), notNeeded: more.notNeeded ?? [], hasEquipment: more.hasEquipment ?? false }, TODAY),
});
const states = (p: FilePerson) => p.statuses.map((s) => s.state);

describe('statuses', () => {
  it('ask for what is required: the protocol only from people with equipment', () => {
    expect(states(person([]))).toEqual(['missing', 'optional', 'optional']);
    expect(states(person([], { hasEquipment: true }))).toEqual(['missing', 'missing', 'optional']);
    expect(states(person([], { hasEquipment: true, notNeeded: ['contract', 'protocol'] }))).toEqual(['not-needed', 'not-needed', 'optional']);
  });
  it('know the end: the last day still counts, the alert starts remindDays before', () => {
    const contract = (until: string | null) => states(person([['contract', until]]))[0];
    expect(contract(null)).toBe('ok');
    expect(contract('2027-01-03')).toBe('expired');
    expect(contract(TODAY)).toBe('expiring');
    expect(contract('2027-03-05')).toBe('expiring');
    expect(contract('2027-03-06')).toBe('ok');
  });
  it('watch the end of an optional document too', () => {
    expect(states(person([['medical', '2026-12-01']]))[2]).toBe('expired');
  });
  it('count the document valid the longest', () => {
    expect(currentDocument([{ validUntil: '2027-01-01' }, { validUntil: '2028-01-01' }])).toEqual({ validUntil: '2028-01-01' });
    expect(currentDocument([{ validUntil: null }, { validUntil: '2028-01-01' }])).toEqual({ validUntil: null });
    expect(states(person([['contract', '2026-01-01'], ['contract', '2028-01-01']]))[0]).toBe('ok');
  });
  it('sum up a file', () => {
    expect(completeness(person([['contract', TODAY]], { hasEquipment: true }))).toEqual({ done: 1, total: 2 });
    expect(problemsOf(person([], { left: true }))).toEqual([]);
    expect(statusPhrase(person([['contract', TODAY]]).statuses[0])).toBe('Contract: ends 4 Jan 2027');
  });
});

describe('filters', () => {
  const people = [person([]), { ...person([['contract', null]]), id: 'p2', name: 'Ola' }, { ...person([['contract', null]], { left: true }), id: 'p3', name: 'Gone' }];
  it('show the people a chip names; former employees only on their own', () => {
    expect(filterPeople(people, 'all').map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(filterPeople(people, 'missing').map((p) => p.id)).toEqual(['p1']);
    expect(filterPeople(people, 'complete').map((p) => p.id)).toEqual(['p2']);
    expect(filterPeople(people, 'left').map((p) => p.id)).toEqual(['p3']);
    expect(filterPeople(people, 'all', 'lucja').map((p) => p.id)).toEqual(['p1']);
  });
});

describe('alerts', () => {
  const alerts = alertsOf([person([['contract', '2027-01-20']], { hasEquipment: true })]);
  it('missing documents come once a week, an end date at once', () => {
    expect(alertSummary(alerts)).toBe('1 missing, 1 ending soon');
    const told = new Set([alerts[0].key]);
    expect(alertsToSend(alerts, new Set(), '2027-01-05')).toEqual([alerts[0]]);
    expect(alertsToSend(alerts, told, '2027-01-05')).toEqual([]);
    expect(alertsToSend(alerts, new Set(alerts.map((a) => a.key)), '2027-01-05')).toEqual([]);
    expect(alertsToSend(alerts, told, TODAY)).toHaveLength(2);
  });
  it('come on the first working day of the week', () => {
    expect(['2027-01-04', '2027-01-05', '2027-01-08', '2027-01-09', '2027-01-10'].filter(isWeeklyReminderDay)).toEqual(['2027-01-04']);
    // Easter Monday: the reminder comes on Tuesday.
    expect(['2027-03-29', '2027-03-30', '2027-03-31'].filter(isWeeklyReminderDay)).toEqual(['2027-03-30']);
  });
  it('go to Administration, always to people who can open the files', () => {
    const p = (id: string, department: string, apps: string[], role: 'admin' | 'user' = 'user') => ({ id, department, apps, role });
    const ids = (people: ReturnType<typeof p>[]) => alertRecipients(people).map((x) => x.id);
    const [office, closed, other, admin] = [p('office', 'Administration', ['employee-files']), p('closed', 'Administration', []), p('other', 'Trade', ['employee-files']), p('admin', 'Board', [], 'admin')];
    expect(ids([office, closed, other, admin])).toEqual(['office']);
    expect(ids([closed, other, admin])).toEqual(['other']);
    expect(ids([closed, admin])).toEqual(['admin']);
  });
  it('put a mark on the card for what is missing or expired, not for what only ends soon', () => {
    expect(gapsOf(person([['contract', TODAY]]))).toEqual([]);
    expect(gapsOf(person([['contract', '2027-01-03']])).map((s) => s.state)).toEqual(['expired']);
    expect(gapsOf(person([])).map((s) => s.state)).toEqual(['missing']);
    expect(gapsOf(person([], { left: true }))).toEqual([]);
  });
  it('come again when the document ends, and for a new end date', () => {
    expect(alertsOf([person([['contract', '2027-01-03']])])[0].key).not.toBe(alerts[0].key);
    expect(alertsOf([person([['contract', '2027-01-21']])])[0].key).not.toBe(alerts[0].key);
  });
});

describe('calendar', () => {
  const labels = [{ id: 'l1', name: 'hr', color: '3' as const }];
  it('has the last day of the document that counts, once', () => {
    const p = person([['contract', '2027-01-20'], ['contract', '2027-01-10']]);
    expect(endsInCalendar([p], '2027-01-01', '2027-01-31', labels)).toEqual([expect.objectContaining({ title: 'Contract ends: Łucja Test', start: '2027-01-20', end: '2027-01-21', allDay: true, label: 'l1', employeeFile: 'p1' })]);
    expect(endsInCalendar([p], '2027-01-20', '2027-01-20', [])[0].label).toBeNull();
    expect(endsInCalendar([p], '2027-01-21', '2027-01-31', labels)).toEqual([]);
  });
  it('leaves out former employees, documents not needed and those without an end', () => {
    const day = '2027-01-20';
    const people = [person([['contract', day]], { left: true }), person([['contract', day]], { notNeeded: ['contract'] }), person([['contract', null], ['contract', day]])];
    expect(endsInCalendar(people, '2027-01-01', '2027-01-31', labels)).toEqual([]);
  });
});

describe('input', () => {
  const doc = { typeId: 'x', note: ' Annex 2 ', signedOn: '2026-12-01', validUntil: '2027-12-01', noEnd: false };
  it('needs an end date or "No end date"', () => {
    expect(cleanDocument(doc)).toEqual({ typeId: 'x', note: 'Annex 2', signedOn: '2026-12-01', validUntil: '2027-12-01' });
    expect(cleanDocument({ ...doc, noEnd: true }).validUntil).toBeNull();
    expect(() => cleanDocument({ ...doc, validUntil: '' })).toThrow('No end date');
    expect(() => cleanDocument({ ...doc, validUntil: '2026-11-30' })).toThrow('before');
    expect(() => cleanDocument({ ...doc, validUntil: '2027-02-30' })).toThrow('full date');
  });
  it('takes scans and Word files only', () => {
    expect(cleanEmployeeFile({ fileName: 'a/b.PDF', size: 10 })).toEqual({ fileName: 'a_b.PDF', size: 10, extension: 'pdf' });
    expect(() => cleanEmployeeFile({ fileName: 'a.html', size: 10 })).toThrow('type of file');
    expect(() => cleanEmployeeFile({ fileName: 'a.pdf', size: 26 * 1024 * 1024 })).toThrow('too big');
  });
  it('previews only what browsers show', () => {
    expect(['a.pdf', 'b.JPG', 'c.png', 'd.docx', 'e.heic'].map(canPreview)).toEqual([true, true, true, false, false]);
  });
  it('checks a kind of document', () => {
    expect(cleanDocumentType({ name: ' BHP  1', required: 'everyone', expires: true, remindDays: '45' })).toEqual({ name: 'BHP 1', required: 'everyone', expires: true, remindDays: 45 });
    expect(() => cleanDocumentType({ name: 'x', required: 'everyone', remindDays: '' })).toThrow('1 to 365');
  });
});

describe('access', () => {
  it('is its own permission, not part of creating accounts, and only administrators give it', () => {
    expect(seesEmployeeFiles({ role: 'user', apps: ['create-users', 'edit-users', 'onboarding'] })).toBe(false);
    expect(seesEmployeeFiles({ role: 'user', apps: ['employee-files'] })).toBe(true);
    expect(seesEmployeeFiles({ role: 'admin', apps: [] })).toBe(true);
    expect(grantableApps({ role: 'user', apps: ['create-users', 'employee-files'] })).not.toContain('employee-files');
    expect(grantableApps({ role: 'admin', apps: [] })).toContain('employee-files');
  });
});
