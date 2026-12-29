import type { Request } from '@playwright/test';
import { cleanDocument, cleanDocumentType, cleanEmployeeFile, endsInCalendar, EmployeeFileError, seesEmployeeFiles, statusesOf, type DocumentType, type EmployeeDocument, type FileEvent, type FilePerson } from '../shared/employeeFiles.ts';
import type { CalendarItem, CalendarLabel } from '../shared/dashboard.ts';
import type { Role } from '../shared/access.ts';
import type { HeldDevice } from '../shared/onboarding.ts';
import type { TeamMember } from '../shared/profile.ts';

// Employee files (api/_lib/employeeFiles.ts) in memory, with the server's rules. Every document is made up.

type Doc = EmployeeDocument & { userId: string };
export interface EmployeeFilesFake {
  types: DocumentType[];
  documents: Doc[];
  notNeeded: { userId: string; typeId: string }[];
  events: (FileEvent & { userId: string })[];
}

const uuid = (kind: string, n: number) => `00000000-0000-4000-8000-${kind}${String(n).padStart(12 - kind.length, '0')}`;
export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });
export const inDays = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Everything there for `complete`; for `ending` a contract that ends in ten days and no NDA. */
export function employeeFilesFake(complete: string, ending: string): EmployeeFilesFake {
  const type = (n: number, name: string, required: DocumentType['required'], expires: boolean, remindDays: number): DocumentType => ({ id: uuid('e1', n), name, required, expires, remindDays });
  const document = (n: number, userId: string, typeId: string, fileName: string, validUntil: string | null): Doc => ({
    id: uuid('e2', n), userId, typeId, fileName, note: '', signedOn: '2026-01-02', validUntil, size: 240 * 1024, addedAt: '2026-12-28T10:00:00Z', addedBy: 'Ada Admin',
  });
  return {
    types: [type(1, 'Contract', 'everyone', true, 60), type(2, 'NDA', 'everyone', false, 30), type(3, 'Equipment handover protocol', 'everyone', false, 30), type(4, 'Medical certificate', 'optional', true, 45)],
    documents: [document(1, complete, uuid('e1', 1), 'Contract.pdf', null), document(2, complete, uuid('e1', 2), 'NDA.pdf', null), document(4, complete, uuid('e1', 3), 'Protocol.pdf', null), document(3, ending, uuid('e1', 1), 'Contract until end.pdf', inDays(10))],
    notNeeded: [],
    events: [],
  };
}

type Account = { name: string; role: Role; apps: string[] };

/** The calendar of someone with the permission. */
export const employeeFileEnds = (fake: EmployeeFilesFake, me: Account, team: TeamMember[], from: string, to: string, labels: CalendarLabel[]): CalendarItem[] =>
  (seesEmployeeFiles(me) ? endsInCalendar(filePeople(fake, team, new Set(), () => []), from, to, labels) : []);

function filePeople(fake: EmployeeFilesFake, team: TeamMember[], deactivated: ReadonlySet<string>, heldBy: (id: string) => HeldDevice[]): FilePerson[] {
  return team
    .map((p): FilePerson => {
      const documents = fake.documents.filter((d) => d.userId === p.id);
      return {
        id: p.id, name: p.name ?? p.email, jobTitle: p.jobTitle, department: p.department, left: deactivated.has(p.id), documents: documents.length,
        statuses: statusesOf(fake.types, { documents, notNeeded: fake.notNeeded.filter((n) => n.userId === p.id).map((n) => n.typeId), hasEquipment: heldBy(p.id).length > 0 }, today()),
      };
    })
    .filter((p) => !p.left || p.documents > 0);
}

export function employeeFilesAnswer(fake: EmployeeFilesFake, request: Request, url: URL, me: Account, team: TeamMember[], deactivated: ReadonlySet<string>, heldBy: (id: string) => HeldDevice[]): { body: unknown; status?: number } {
  if (!seesEmployeeFiles(me)) return { status: 403, body: { error: "You don't have access to Employee files. Ask your administrator." } };
  const people = filePeople(fake, team, deactivated, heldBy);
  const nameOf = (typeId: string) => fake.types.find((t) => t.id === typeId)?.name ?? '';
  const log = (userId: string, action: string, document: string) => fake.events.unshift({ id: String(fake.events.length + 1), userId, action, document, actor: me.name, createdAt: new Date().toISOString() });

  if (request.method() === 'GET') {
    const id = url.searchParams.get('id') ?? '';
    if (url.searchParams.get('view') === 'person') {
      const person = people.find((p) => p.id === id);
      if (!person) return { status: 404, body: { error: 'This person has no account or no documents any more.' } };
      return { body: { person, types: fake.types, equipment: heldBy(id), documents: fake.documents.filter((d) => d.userId === id), events: fake.events.filter((e) => e.userId === id) } };
    }
    if (url.searchParams.get('view') === 'file') {
      const found = fake.documents.find((d) => d.id === id)!;
      log(found.userId, url.searchParams.get('show') ? 'viewed' : 'opened', nameOf(found.typeId));
      return { body: { url: `http://supabase.test/storage/v1/object/sign/employee-files/${id}${url.searchParams.get('show') ? '?show' : ''}` } };
    }
    return { body: { people, types: fake.types } };
  }
  const body = request.postDataJSON() as { action: string; id?: string; userId: string; typeId: string; needed?: boolean; type?: unknown; document?: unknown; fileName?: string; size?: number; upload?: { path: string; fileName: string } };
  try {
    if (body.action === 'upload') {
      const { extension, size } = cleanEmployeeFile(body);
      return { body: { path: `${size}.${extension}`, token: 'once' } };
    }
    if (body.action === 'save') {
      const input = cleanDocument(body.document);
      const stored = body.upload && { fileName: body.upload.fileName, size: parseInt(body.upload.path, 10), addedAt: new Date().toISOString(), addedBy: me.name };
      const old = fake.documents.find((d) => d.id === body.id);
      if (old) Object.assign(old, input, stored);
      else fake.documents.unshift({ id: uuid('e2', 10 + fake.documents.length), userId: body.userId, ...input, ...stored! });
      log(old?.userId ?? body.userId, old ? (stored ? 'replaced' : 'edited') : 'added', nameOf(input.typeId));
    } else if (body.action === 'delete') {
      const found = fake.documents.find((d) => d.id === body.id)!;
      fake.documents = fake.documents.filter((d) => d !== found);
      log(found.userId, 'deleted', nameOf(found.typeId));
    } else if (body.action === 'needed') {
      fake.notNeeded = fake.notNeeded.filter((n) => n.userId !== body.userId || n.typeId !== body.typeId);
      if (body.needed === false) fake.notNeeded.push({ userId: body.userId, typeId: body.typeId });
      log(body.userId, body.needed === false ? 'not-needed' : 'needed', nameOf(body.typeId));
    } else if (body.action === 'typeSave') {
      const input = cleanDocumentType(body.type);
      const old = fake.types.find((t) => t.id === body.id);
      if (old) Object.assign(old, input);
      else fake.types.push({ id: uuid('e1', 10 + fake.types.length), ...input });
    } else if (body.action === 'typeRemove') {
      if (fake.documents.some((d) => d.typeId === body.id)) return { status: 409, body: { error: 'Some people have documents of this kind, so it cannot be removed. Make it optional instead.' } };
      fake.types = fake.types.filter((t) => t.id !== body.id);
    }
    return { body: { ok: true } };
  } catch (error) {
    if (error instanceof EmployeeFileError) return { status: 400, body: { error: error.message } };
    throw error;
  }
}
