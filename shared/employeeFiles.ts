// Employee files (Team → Employee files, /team/files, Paweł 29.12.2026: "taki moduł kadry"): each person's documents as attached files
// (contract, NDA, equipment handover protocol…), what is missing, until when they are valid and the alerts about both.
// Rules shared by the pages, api/_lib/employeeFiles.ts and the tests. README "Kartoteka pracowników".

import { canUse, type Role } from './access.js';
import type { CalendarItem, CalendarLabel } from './dashboard.js';
import { extensionOf } from './downloads.js';
import { formatDay } from './format.js';
import { isWorkingDay, parseDate, toIso } from './leave.js';

/** Input that cannot be saved, with a message for the person. */
export class EmployeeFileError extends Error {}

/** Personal data (pay, addresses): only administrators and people given "Employee files". */
export const seesEmployeeFiles = (person: { role: Role; apps: readonly string[] }) => canUse(person, 'employee-files');

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
/** Scans, photos of a signed page and text documents; never programs, web pages or archives. */
export const FILE_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png', 'heic', 'tif', 'tiff', 'doc', 'docx', 'odt'] as const;

/** What every browser shows by itself; the rest can only be downloaded. */
export const canPreview = (fileName: string) => ['pdf', 'jpg', 'jpeg', 'png'].includes(extensionOf(fileName));

/** Whom a kind of document is required from. 'equipment': people who have company equipment. */
export const REQUIREMENTS = ['everyone', 'equipment', 'optional'] as const;
export type Requirement = (typeof REQUIREMENTS)[number];
export const REQUIREMENT_NAMES: Record<Requirement, string> = { everyone: 'Everyone', equipment: 'People with company equipment', optional: 'Nobody (optional)' };

export interface DocumentTypeInput {
  name: string;
  required: Requirement;
  /** Usually has an end date: the form then asks for it. */
  expires: boolean;
  /** How many days before the end date the alert comes. */
  remindDays: number;
}
export interface DocumentType extends DocumentTypeInput {
  id: string;
}

export interface DocumentInput {
  typeId: string;
  /** What tells it apart, e.g. "Annex 2"; may be empty. */
  note: string;
  signedOn: string | null;
  /** The last day it is valid; null = no end date. */
  validUntil: string | null;
}
export interface EmployeeDocument extends DocumentInput {
  id: string;
  fileName: string;
  size: number;
  addedAt: string;
  addedBy: string | null;
}

/** 'optional': not there and nobody asks for it; 'not-needed': marked so for this person. */
export type DocumentState = 'missing' | 'expired' | 'expiring' | 'ok' | 'not-needed' | 'optional';
export interface TypeStatus {
  typeId: string;
  name: string;
  state: DocumentState;
  /** The end of the document that counts. */
  validUntil: string | null;
}

export interface FilePerson {
  id: string;
  name: string;
  jobTitle: string | null;
  department: string | null;
  /** Deactivated: the file is kept, nothing is asked for any more. */
  left: boolean;
  documents: number;
  statuses: TypeStatus[];
}
export interface FileEvent {
  id: string;
  action: string;
  document: string;
  actor: string | null;
  createdAt: string;
}
export const EVENT_NAMES: Record<string, string> = {
  added: 'Added', edited: 'Details changed', replaced: 'File replaced', opened: 'Downloaded', viewed: 'Viewed', deleted: 'Deleted', 'not-needed': 'Marked as not needed', needed: 'Needed again',
};

const addDays = (day: string, days: number) => {
  const date = parseDate(day)!;
  date.setUTCDate(date.getUTCDate() + days);
  return toIso(date);
};

/** The document that counts among those of one kind: without an end date, else the one valid the longest. */
export function currentDocument<T extends Pick<EmployeeDocument, 'validUntil'>>(documents: readonly T[]): T | undefined {
  return documents.reduce<T | undefined>((best, d) => (!best || (best.validUntil !== null && (d.validUntil === null || d.validUntil > best.validUntil)) ? d : best), undefined);
}

/** Every kind of document for one person: what is there, what is missing, what ends. */
export function statusesOf(
  types: readonly DocumentType[],
  person: { documents: readonly Pick<EmployeeDocument, 'typeId' | 'validUntil'>[]; notNeeded: readonly string[]; hasEquipment: boolean },
  today: string,
): TypeStatus[] {
  return types.map((type) => {
    const current = currentDocument(person.documents.filter((d) => d.typeId === type.id));
    const validUntil = current?.validUntil ?? null;
    const state = (): DocumentState => {
      if (person.notNeeded.includes(type.id)) return 'not-needed';
      if (!current) return type.required === 'everyone' || (type.required === 'equipment' && person.hasEquipment) ? 'missing' : 'optional';
      if (validUntil === null) return 'ok';
      if (validUntil < today) return 'expired';
      return validUntil <= addDays(today, type.remindDays) ? 'expiring' : 'ok';
    };
    return { typeId: type.id, name: type.name, state: state(), validUntil };
  });
}

const PROBLEMS: readonly DocumentState[] = ['missing', 'expired', 'expiring'];
export const problemsOf = (person: Pick<FilePerson, 'left' | 'statuses'>): TypeStatus[] => (person.left ? [] : person.statuses.filter((s) => PROBLEMS.includes(s.state)));

/** What a card in Team warns about: a document that is missing or no longer valid (one that only ends soon is still there). */
export const gapsOf = (person: Pick<FilePerson, 'left' | 'statuses'>): TypeStatus[] => problemsOf(person).filter((s) => s.state !== 'expiring');

/** How many of the required documents are there and valid: "2 of 3". */
export function completeness(person: Pick<FilePerson, 'statuses'>): { done: number; total: number } {
  const counted = person.statuses.filter((s) => s.state !== 'optional' && s.state !== 'not-needed');
  return { done: counted.filter((s) => s.state === 'ok' || s.state === 'expiring').length, total: counted.length };
}

export function statusText(status: TypeStatus): string {
  if (status.state === 'missing') return 'Missing';
  if (status.state === 'expired') return `Expired ${formatDay(status.validUntil)}`;
  if (status.state === 'expiring') return `Ends ${formatDay(status.validUntil)}`;
  if (status.state === 'ok') return status.validUntil ? `Valid until ${formatDay(status.validUntil)}` : 'Valid';
  return status.state === 'not-needed' ? 'Not needed' : 'Optional';
}

/** "NDA: missing", "Contract: ends 12 Jan 2027" */
export const statusPhrase = (status: TypeStatus): string => {
  const text = statusText(status);
  return `${status.name}: ${text[0].toLowerCase()}${text.slice(1)}`;
};

/** 'missing', 'expired', 'expiring': people with such a document; 'complete': nothing to do; 'left': deactivated accounts. */
export const FILTERS = ['all', 'missing', 'expired', 'expiring', 'complete', 'left'] as const;
export type FileFilter = (typeof FILTERS)[number];
export const FILTER_NAMES: Record<FileFilter, string> = { all: 'All', missing: 'Missing documents', expired: 'Expired', expiring: 'Ending soon', complete: 'Complete', left: 'Former employees' };

const fold = (value: string) => value.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/\p{M}/gu, '');
export function filterPeople(people: readonly FilePerson[], filter: FileFilter, query = ''): FilePerson[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return people.filter((p) => {
    const text = fold([p.name, p.jobTitle, p.department].filter(Boolean).join(' '));
    if (!words.every((w) => text.includes(w))) return false;
    if (filter === 'left') return p.left;
    if (p.left) return false;
    if (filter === 'all') return true;
    const problems = problemsOf(p);
    return filter === 'complete' ? problems.length === 0 : problems.some((s) => s.state === filter);
  });
}

// ─── Alerts ───────────────────────────────────────────────────────────────

export interface FileAlert {
  /** The same problem keeps its key, so it is told as new only once; a renewed document gets a new one. */
  key: string;
  person: string;
  status: TypeStatus;
}

export const alertsOf = (people: readonly FilePerson[]): FileAlert[] =>
  people.flatMap((p) => problemsOf(p).map((status) => ({ key: [p.id, status.typeId, status.state, status.validUntil ?? ''].join(':'), person: p.name, status })));

/** The first working day of its week: Monday, or the next day when Monday is a public holiday. */
export function isWeeklyReminderDay(today: string): boolean {
  const date = parseDate(today)!;
  if (!isWorkingDay(date)) return false;
  for (let back = date.getUTCDay() - 1; back > 0; back--) if (isWorkingDay(parseDate(addDays(today, -back))!)) return false;
  return true;
}

/**
 * What the morning run sends. Once a week everything still open; missing documents only then (Paweł 29.12.2026). On other
 * days only a document that has just started to end or has expired.
 */
export function alertsToSend(alerts: readonly FileAlert[], told: ReadonlySet<string>, today: string): FileAlert[] {
  return isWeeklyReminderDay(today) ? [...alerts] : alerts.filter((a) => a.status.state !== 'missing' && !told.has(a.key));
}

/** Who gets the alerts: Administration (Paweł 29.12.2026), else whoever has the permission ticked, else administrators. Always people who can open the files. */
export function alertRecipients<T extends { role: Role; apps: readonly string[]; department: string | null }>(people: readonly T[]): T[] {
  const able = people.filter(seesEmployeeFiles);
  const administration = able.filter((p) => p.department === 'Administration');
  const ticked = able.filter((p) => p.apps.includes('employee-files'));
  return administration.length ? administration : ticked.length ? ticked : able;
}

/** "2 missing, 1 expired, 1 ending soon" */
export function alertSummary(alerts: readonly FileAlert[]): string {
  const count = (state: DocumentState) => alerts.filter((a) => a.status.state === state).length;
  return ([['missing', 'missing'], ['expired', 'expired'], ['expiring', 'ending soon']] as const).flatMap(([state, name]) => (count(state) ? [`${count(state)} ${name}`] : [])).join(', ');
}

// ─── Calendar ─────────────────────────────────────────────────────────────

/** The label of these entries in the Intranet's calendar; its colour is chosen in Calendar → Labels. */
export const CALENDAR_LABEL = 'HR';

/** The last day of each document that counts, between two days (Paweł 29.12.2026). They stay in the Intranet: the Google calendar is seen by more people. */
export function endsInCalendar(people: readonly FilePerson[], from: string, to: string, labels: readonly CalendarLabel[]): CalendarItem[] {
  const label = labels.find((l) => l.name.trim().toLowerCase() === CALENDAR_LABEL.toLowerCase())?.id ?? null;
  return people.filter((p) => !p.left).flatMap((p) => p.statuses.flatMap((s) => (s.state === 'not-needed' || !s.validUntil || s.validUntil < from || s.validUntil > to ? [] : [{
    id: `file-${p.id}-${s.typeId}`, kind: 'event' as const, title: `${s.name} ends: ${p.name}`, detail: null, start: s.validUntil, end: addDays(s.validUntil, 1), allDay: true, location: null,
    description: 'From Employee files. It moves by itself when a new document or end date is added there.', label, employeeFile: p.id,
  }])));
}

// ─── Input ────────────────────────────────────────────────────────────────

const fields = (value: unknown) => (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

function day(value: unknown, problem: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !parseDate(value) || value < '1950-01-01' || value > '2100-12-31') throw new EmployeeFileError(problem);
  return value;
}

export function cleanEmployeeFile(input: { fileName?: unknown; size?: unknown }): { fileName: string; size: number; extension: string } {
  const given = text(input.fileName).normalize('NFC').replace(/[\\/:*?"<>|\p{Cc}]/gu, '_');
  const extension = extensionOf(given);
  if (!(FILE_EXTENSIONS as readonly string[]).includes(extension)) throw new EmployeeFileError('This type of file cannot be added. Use a PDF, a photo or a Word document.');
  const end = `.${extension}`;
  const fileName = given.length > 160 ? given.slice(0, 160 - end.length) + end : given;
  const size = Number(input.size);
  if (!Number.isSafeInteger(size) || size < 1) throw new EmployeeFileError('The file is empty.');
  if (size > MAX_FILE_BYTES) throw new EmployeeFileError('The file is too big (25 MB at most).');
  return { fileName, size, extension };
}

/** `noEnd` is ticked by hand, so a forgotten end date is not saved as "valid for ever". */
export function cleanDocument(value: unknown): DocumentInput {
  const v = fields(value);
  const typeId = text(v.typeId);
  if (!typeId) throw new EmployeeFileError('Choose the kind of document.');
  const note = text(v.note);
  if (note.length > 200) throw new EmployeeFileError('The note can have at most 200 characters.');
  const signedOn = day(v.signedOn, 'Enter the date of the document as a full date.');
  const validUntil = v.noEnd === true ? null : day(v.validUntil, 'Enter the end date as a full date.');
  if (v.noEnd !== true && !validUntil) throw new EmployeeFileError('Enter until when it is valid, or tick “No end date”.');
  if (signedOn && validUntil && validUntil < signedOn) throw new EmployeeFileError('The end date is before the date of the document.');
  return { typeId, note, signedOn, validUntil };
}

export function cleanDocumentType(value: unknown): DocumentTypeInput {
  const v = fields(value);
  const name = text(v.name).replace(/\s+/g, ' ');
  if (!name) throw new EmployeeFileError('Enter the name.');
  if (name.length > 80) throw new EmployeeFileError('The name can have at most 80 characters.');
  if (!(REQUIREMENTS as readonly unknown[]).includes(v.required)) throw new EmployeeFileError('Choose who needs it.');
  const remindDays = Number(v.remindDays);
  if (v.remindDays === '' || !Number.isInteger(remindDays) || remindDays < 1 || remindDays > 365) throw new EmployeeFileError('The alert can come 1 to 365 days before the end.');
  return { name, required: v.required as Requirement, expires: v.expires === true, remindDays };
}
