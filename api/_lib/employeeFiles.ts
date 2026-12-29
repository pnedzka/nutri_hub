// Employee files (Team → Employee files, /team/files, 29.12.2026): documents of each person, what is missing and what ends. Served by
// api/people.ts with ?resource=employee-files (12-function limit). Shapes and rules: shared/employeeFiles.ts, tables
// employee_* and the private bucket "employee-files". README "Kartoteka pracowników".
//
// Personal data: every request needs the permission, each look and download is written to the person's history before the link
// is given, the link works for a minute, and nothing about a document goes to logs.
//
//   GET                          → { people: FilePerson[], types: DocumentType[] }
//   GET ?view=person&id=         → PersonFile
//   GET ?view=file&id=           → { url } to download; with &show=1 to look at in the browser (PDF, photo)
//   POST { action, … }           → upload { fileName, size } → { path, token }; save { id?, userId, document, upload? };
//                                  delete { id }; needed { userId, typeId, needed }; typeSave { id?, type }; typeRemove { id }

import { randomUUID } from 'node:crypto';
import {
  alertRecipients, alertsOf, alertsToSend, alertSummary, canPreview, cleanDocument, cleanDocumentType, cleanEmployeeFile, endsInCalendar, EmployeeFileError, FILE_EXTENSIONS, isWeeklyReminderDay, problemsOf, seesEmployeeFiles, statusesOf, statusPhrase,
  type DocumentType, type EmployeeDocument, type FileAlert, type FileEvent, type FilePerson, type Requirement,
} from '../../shared/employeeFiles.js';
import { toApps } from '../../shared/access.js';
import type { CalendarItem, CalendarLabel } from '../../shared/dashboard.js';
import { extensionOf } from '../../shared/downloads.js';
import type { HeldDevice } from '../../shared/onboarding.js';
import { isUuid } from '../../shared/profile.js';
import { requireUser, type Profile } from './auth.js';
import { handle, HttpError, json, readJson } from './http.js';
import { todayInPoland } from './leave.js';
import { logError } from './monitoring.js';
import { notify, resolveTodos, type Recipient } from './notifications.js';
import { heldBy } from './onboarding.js';
import { db } from './supabase.js';

const BUCKET = 'employee-files';
const LINK_SECONDS = 60;
const PATH = new RegExp(`^[0-9a-f-]{36}\\.(${FILE_EXTENSIONS.join('|')})$`);
const ATTENTION = 'employee-files.attention';
const SUBJECT = 'employee-files';

export const isEmployeeFilesRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'employee-files';

export interface PersonFile {
  person: FilePerson;
  documents: EmployeeDocument[];
  types: DocumentType[];
  equipment: HeldDevice[];
  events: FileEvent[];
}

type Row = Record<string, unknown>;
const str = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

async function requireFiles(request: Request): Promise<Profile> {
  const me = await requireUser(request);
  if (!seesEmployeeFiles(me)) throw new HttpError(403, "You don't have access to Employee files. Ask your administrator.");
  return me;
}

function idOf(value: unknown, what: string): string {
  if (!isUuid(value)) throw new HttpError(400, `${what} is invalid.`);
  return value;
}

function checked<T>(clean: () => T): T {
  try {
    return clean();
  } catch (error) {
    if (error instanceof EmployeeFileError) throw new HttpError(400, error.message);
    throw error;
  }
}

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}

async function documentTypes(): Promise<DocumentType[]> {
  const found = await rows(db().from('employee_document_types').select('id, name, required, expires, remind_days').order('position').order('name'));
  return found.map((r) => ({ id: String(r.id), name: String(r.name), required: r.required as Requirement, expires: Boolean(r.expires), remindDays: Number(r.remind_days) }));
}

const nameOf = (row: Row) => str(row.full_name)?.trim() || String(row.email ?? '');

/** Everyone with an account (former employees only when they have documents), with the state of every kind of document. */
async function overview(): Promise<{ people: FilePerson[]; types: DocumentType[]; profiles: Row[] }> {
  const [types, profiles, documents, notNeeded, devices] = await Promise.all([
    documentTypes(),
    rows(db().from('profiles').select('id, email, full_name, job_title, department, role, apps, deactivated_at')),
    rows(db().from('employee_documents').select('user_id, type_id, valid_until').limit(10_000)),
    rows(db().from('employee_documents_not_needed').select('user_id, type_id').limit(10_000)),
    rows(db().from('equipment').select('holder_id').eq('status', 'assigned').not('holder_id', 'is', null)),
  ]);
  const today = todayInPoland();
  const holders = new Set(devices.map((d) => String(d.holder_id)));
  const people = profiles
    .map((p): FilePerson => {
      const id = String(p.id);
      const own = documents.filter((d) => d.user_id === id).map((d) => ({ typeId: String(d.type_id), validUntil: str(d.valid_until) }));
      return {
        id, name: nameOf(p), jobTitle: str(p.job_title), department: str(p.department), left: Boolean(p.deactivated_at), documents: own.length,
        statuses: statusesOf(types, { documents: own, notNeeded: notNeeded.filter((n) => n.user_id === id).map((n) => String(n.type_id)), hasEquipment: holders.has(id) }, today),
      };
    })
    .filter((p) => !p.left || p.documents > 0)
    .sort((a, b) => a.name.localeCompare(b.name, 'pl'));
  return { people, types, profiles };
}

async function personFile(id: string): Promise<PersonFile> {
  const [{ people, types, profiles }, documents, events, equipment] = await Promise.all([
    overview(),
    rows(db().from('employee_documents').select('id, type_id, note, signed_on, valid_until, file_name, size_bytes, added_at, added_by').eq('user_id', id).order('added_at', { ascending: false })),
    rows(db().from('employee_file_events').select('id, action, document, actor_id, created_at').eq('user_id', id).order('id', { ascending: false }).limit(100)),
    heldBy(id),
  ]);
  const person = people.find((p) => p.id === id);
  if (!person) throw new HttpError(404, 'This person has no account or no documents any more.');
  const names = new Map(profiles.map((p) => [String(p.id), nameOf(p)]));
  return {
    person, types, equipment,
    documents: documents.map((d) => ({
      id: String(d.id), typeId: String(d.type_id), note: String(d.note), signedOn: str(d.signed_on), validUntil: str(d.valid_until), fileName: String(d.file_name), size: Number(d.size_bytes),
      addedAt: String(d.added_at), addedBy: names.get(String(d.added_by)) ?? null,
    })),
    events: events.map((e) => ({ id: String(e.id), action: String(e.action), document: String(e.document), actor: names.get(String(e.actor_id)) ?? null, createdAt: String(e.created_at) })),
  };
}

/** Before a download it must succeed (`strict`); after a change that is already saved a failure is only logged. */
async function log(userId: string, action: string, document: string, actorId: string, strict = false): Promise<void> {
  const { error } = await db().from('employee_file_events').insert({ user_id: userId, action, document, actor_id: actorId });
  if (error && strict) throw error;
  if (error) logError('employeeFiles.event', error, { action });
}

interface Stored {
  userId: string;
  path: string;
  fileName: string;
  /** "NDA (Annex 2)", for the history. */
  label: string;
}

const labelOf = (type: string, note: string) => (note ? `${type} (${note})` : type);

async function storedDocument(id: unknown): Promise<Stored> {
  const { data, error } = await db().from('employee_documents').select('user_id, path, file_name, note, type_id').eq('id', idOf(id, 'The document')).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, 'This document is no longer here. Refresh the page.');
  return { userId: String(data.user_id), path: String(data.path), fileName: String(data.file_name), label: labelOf(await typeName(String(data.type_id)), String(data.note)) };
}

async function typeName(id: string): Promise<string> {
  const { data, error } = await db().from('employee_document_types').select('name').eq('id', idOf(id, 'The kind of document')).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(400, 'This kind of document no longer exists. Refresh the page.');
  return String(data.name);
}

/** Takes a file out of storage. The entry is already gone, so a failure is only logged. */
async function removeStored(path: string): Promise<void> {
  const { error } = await db().storage.from(BUCKET).remove([path]);
  if (error) logError('employeeFiles.remove', error);
}

/** The uploaded file as storage has it: its real size, not the one the browser gave. */
async function uploaded(upload: { path?: unknown; fileName?: unknown }): Promise<{ path: string; file_name: string; size_bytes: number }> {
  const path = typeof upload.path === 'string' ? upload.path : '';
  if (!PATH.test(path)) throw new HttpError(400, 'The file was not uploaded.');
  // A path that already belongs to a document must not be attached (or removed below) again.
  const used = await db().from('employee_documents').select('id').eq('path', path).maybeSingle();
  if (used.error) throw used.error;
  if (used.data) throw new HttpError(400, 'This file is already in a document.');
  const { data, error } = await db().storage.from(BUCKET).list('', { search: path });
  if (error) throw error;
  const stored = (data ?? []).find((f) => f.name === path);
  if (!stored) throw new HttpError(400, 'The file was not uploaded. Try again.');
  const { fileName, size, extension } = checked(() => cleanEmployeeFile({ fileName: upload.fileName, size: stored.metadata?.size }));
  if (extension !== extensionOf(path)) throw new HttpError(400, 'The file was not uploaded. Try again.');
  return { path, file_name: fileName, size_bytes: size };
}

/** Closes the to-do once nobody's documents need attention. The change is saved either way. */
async function settle(by: { name: string }): Promise<void> {
  try {
    const { people } = await overview();
    if (!people.some((p) => problemsOf(p).length)) await resolveTodos(SUBJECT, by);
  } catch (error) {
    logError('employeeFiles.settle', error);
  }
}

// ─── The daily run ────────────────────────────────────────────────────────

const POLISH_STATE = (a: FileAlert): string => {
  const date = a.status.validUntil?.split('-').reverse().join('.') ?? '';
  return a.status.state === 'missing' ? 'brak dokumentu' : a.status.state === 'expired' ? `wygasł ${date}` : `ważny do ${date}`;
};
const MAIL_ROWS = 40;

function recipients(profiles: readonly Row[]): Recipient[] {
  const active = profiles.filter((p) => !p.deactivated_at);
  return alertRecipients(active.map((p) => ({ id: String(p.id), email: String(p.email ?? ''), name: nameOf(p), role: p.role === 'admin' ? 'admin' as const : 'user' as const, apps: toApps(p.apps), department: str(p.department) })))
    .map(({ id, email, name }) => ({ id, email, name }));
}

/** Working days, every morning: documents that end or expired at once; once a week everything open, also what is missing; one to-do for all of it. */
export async function remindEmployeeFiles(baseUrl: string, today: string): Promise<number> {
  const [{ people, profiles }, known] = await Promise.all([overview(), rows(db().from('employee_file_alerts').select('key').limit(10_000))]);
  const alerts = alertsOf(people);
  const told = new Set(known.map((r) => String(r.key)));
  const gone = [...told].filter((key) => !alerts.some((a) => a.key === key));
  for (let i = 0; i < gone.length; i += 100) {
    const { error } = await db().from('employee_file_alerts').delete().in('key', gone.slice(i, i + 100));
    if (error) throw error;
  }
  if (!alerts.length) await resolveTodos(SUBJECT, null);
  const send = alertsToSend(alerts, told, today);
  if (!send.length) return 0;
  const fresh = alerts.filter((a) => !told.has(a.key)).map(({ key }) => ({ key }));
  // Remembered first: a failure here must not send the same e-mail every morning.
  if (fresh.length) {
    const { error } = await db().from('employee_file_alerts').upsert(fresh, { onConflict: 'key' });
    if (error) throw error;
  }
  const to = recipients(profiles);
  // One open to-do about the files, with the latest list.
  await resolveTodos(SUBJECT, null);
  const details = send.slice(0, MAIL_ROWS).map((a): [string, string] => [a.person, `${a.status.name}: ${POLISH_STATE(a)}`]);
  if (send.length > MAIL_ROWS) details.push(['…', `i jeszcze ${send.length - MAIL_ROWS}, pełna lista w Intranecie`]);
  await notify(baseUrl, {
    module: 'employee-files', kind: ATTENTION, to, actorId: null, subject: SUBJECT, link: '/team/files',
    title: `Employee documents: ${alertSummary(send)}`,
    body: send.slice(0, 8).map((a) => `${a.person}, ${statusPhrase(a.status)}`).join('; ') + (send.length > 8 ? '…' : ''),
    email: {
      module: 'Kartoteka pracowników', title: 'Dokumenty pracowników do uzupełnienia', lead: `${isWeeklyReminderDay(today) ? 'Cotygodniowe przypomnienie. Brakujące, wygasłe' : 'Wygasłe'} lub kończące się dokumenty: ${send.length}.`,
      todo: 'Dodaj brakujący albo nowy dokument w kartotece osoby lub oznacz go jako niepotrzebny. Zadanie zamknie się samo, gdy wszystko będzie kompletne.',
      details, button: 'Otwórz kartotekę',
    },
  });
  return to.length;
}

/** The calendar of someone with the permission (dashboard.ts): when documents end. */
export const fileEnds = async (from: string, to: string, labels: readonly CalendarLabel[]): Promise<CalendarItem[]> => endsInCalendar((await overview()).people, from, to, labels);

/** For the AI Assistant: which documents people have and until when; never the files or notes. */
export async function employeeFilesForChat() {
  const { people } = await overview();
  return {
    page: '/team/files',
    people: people.map((p) => ({ person: p.name, department: p.department, ...(p.left ? { formerEmployee: true } : {}), page: `/team/files/${p.id}`, documents: p.statuses.filter((s) => s.state !== 'optional').map((s) => ({ document: s.name, state: s.state, validUntil: s.validUntil })) })),
  };
}

// ─── The API of the pages ─────────────────────────────────────────────────

export function employeeFilesGet(request: Request): Promise<Response> {
  return handle(async () => {
    const me = await requireFiles(request);
    const params = new URL(request.url).searchParams;
    if (params.get('view') === 'person') return json(await personFile(idOf(params.get('id'), 'The person')));
    if (params.get('view') === 'file') {
      const file = await storedDocument(params.get('id'));
      const show = params.get('show') === '1';
      if (show && !canPreview(file.fileName)) throw new HttpError(400, 'This file can only be downloaded.');
      await log(file.userId, show ? 'viewed' : 'opened', file.label, me.id, true);
      const { data, error } = await db().storage.from(BUCKET).createSignedUrl(file.path, LINK_SECONDS, show ? {} : { download: file.fileName });
      if (error) throw error;
      return json({ url: data.signedUrl });
    }
    const { people, types } = await overview();
    return json({ people, types });
  });
}

interface Body {
  action?: unknown;
  id?: unknown;
  userId?: unknown;
  typeId?: unknown;
  needed?: unknown;
  type?: unknown;
  document?: unknown;
  fileName?: unknown;
  size?: unknown;
  upload?: { path?: unknown; fileName?: unknown };
}

export function employeeFilesPost(request: Request): Promise<Response> {
  return handle(async () => {
    const me = await requireFiles(request);
    const by = { name: me.full_name || me.email };
    const body = await readJson<Body>(request);
    switch (body.action) {
      case 'upload': {
        const { extension } = checked(() => cleanEmployeeFile(body));
        const path = `${randomUUID()}.${extension}`;
        const { data, error } = await db().storage.from(BUCKET).createSignedUploadUrl(path);
        if (error) throw error;
        return json({ path, token: data.token });
      }
      case 'save': {
        const input = checked(() => cleanDocument(body.document));
        const label = labelOf(await typeName(input.typeId), input.note);
        const old = body.id === undefined ? null : await storedDocument(body.id);
        const userId = old?.userId ?? idOf(body.userId, 'The person');
        if (!old && !body.upload) throw new HttpError(400, 'Choose a file.');
        const stored = body.upload ? await uploaded(body.upload) : null;
        const values = {
          type_id: input.typeId, note: input.note, signed_on: input.signedOn, valid_until: input.validUntil,
          ...(stored && { ...stored, added_at: new Date().toISOString(), added_by: me.id }),
        };
        const { data, error } = old
          ? await db().from('employee_documents').update(values).eq('id', String(body.id)).select('id').maybeSingle()
          : await db().from('employee_documents').insert({ ...values, user_id: userId }).select('id').maybeSingle();
        if (error || !data) {
          if (stored) await removeStored(stored.path);
          if (error) throw error;
          throw new HttpError(404, 'Someone has just deleted this document.');
        }
        if (old && stored) await removeStored(old.path);
        await log(userId, old ? (stored ? 'replaced' : 'edited') : 'added', label, me.id);
        await settle(by);
        return json({ id: String(data.id) });
      }
      case 'delete': {
        const file = await storedDocument(body.id);
        const { error } = await db().from('employee_documents').delete().eq('id', String(body.id));
        if (error) throw error;
        await removeStored(file.path);
        await log(file.userId, 'deleted', file.label, me.id);
        await settle(by);
        return json({ ok: true });
      }
      case 'needed': {
        const row = { user_id: idOf(body.userId, 'The person'), type_id: idOf(body.typeId, 'The kind of document') };
        const name = await typeName(row.type_id);
        const table = db().from('employee_documents_not_needed');
        const { error } = body.needed === false ? await table.upsert(row) : await table.delete().match(row);
        if (error) throw error;
        await log(row.user_id, body.needed === false ? 'not-needed' : 'needed', name, me.id);
        await settle(by);
        return json({ ok: true });
      }
      case 'typeSave': {
        const type = checked(() => cleanDocumentType(body.type));
        const values = { name: type.name, required: type.required, expires: type.expires, remind_days: type.remindDays };
        const table = db().from('employee_document_types');
        const { data, error } = body.id === undefined
          ? await table.insert({ ...values, position: 100 }).select('id').maybeSingle()
          : await table.update(values).eq('id', idOf(body.id, 'The kind of document')).select('id').maybeSingle();
        if (error?.code === '23505') throw new HttpError(409, 'There is already a kind of document with this name.');
        if (error) throw error;
        if (!data) throw new HttpError(404, 'This kind of document no longer exists. Refresh the page.');
        await settle(by);
        return json({ id: String(data.id) });
      }
      case 'typeRemove': {
        const { error } = await db().from('employee_document_types').delete().eq('id', idOf(body.id, 'The kind of document'));
        // Foreign key: someone has a document of this kind.
        if (error?.code === '23503') throw new HttpError(409, 'Some people have documents of this kind, so it cannot be removed. Make it optional instead.');
        if (error) throw error;
        await settle(by);
        return json({ ok: true });
      }
      default:
        throw new HttpError(400, 'Unknown action.');
    }
  });
}
