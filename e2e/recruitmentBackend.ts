import type { Request } from '@playwright/test';
import {
  DEFAULT_SETTINGS,
  RecruitmentError,
  canManageRecruitment,
  cleanCandidate,
  cleanMail,
  cleanTemplate,
  cleanNote,
  cleanRating,
  cleanSettings,
  cleanUpload,
  deleteAfter,
  fillTemplate,
  unfilledFields,
  headline,
  isClosedStatus,
  isStatus,
  type Candidate,
  type CandidateEvent,
  type MailTemplate,
  type Position,
  type RecruitmentSetup,
} from '../shared/recruitment.ts';
import type { Role } from '../shared/access.ts';

// The Recruitment API (api/_lib/recruitment.ts) in memory, with the same rules (shared/recruitment.ts). Made-up people.

export interface RecruitmentFake {
  positions: Position[];
  candidates: Candidate[];
  /** Every POST body, in order. */
  posts: Record<string, unknown>[];
  deletions: { reason: string }[];
  templates: MailTemplate[];
  /** E-mails "sent" to candidates: to, subject, body. */
  sent: { to: string; subject: string; body: string }[];
}

export function recruitmentFake(): RecruitmentFake {
  const positions: Position[] = [{ id: '00000000-0000-4000-8000-00000000f001', title: 'Junior Trader', open: true, createdAt: '2026-12-01T09:00:00Z', closedAt: null, candidates: 1 }];
  const candidate: Candidate = {
    id: '00000000-0000-4000-8000-00000000c001',
    kind: 'application',
    source: 'join',
    fullName: 'Jan Testowy',
    email: 'jan.testowy@example.com',
    phone: '+48 600 100 200',
    positionId: positions[0].id,
    positionTitle: 'Junior Trader',
    appliedFor: 'Junior Trader',
    status: 'new',
    rating: null,
    receivedAt: '2026-12-11T08:30:00Z',
    headline: null,
    summaryState: 'done',
    fileCount: 1,
    deleteAfter: null,
    mailFrom: 'Careers form <careers@example.com>',
    mailSubject: 'New application: Junior Trader',
    message: 'Hello, I would like to apply for the Junior Trader position.',
    summary: { summary: 'Three years in B2B sales of food ingredients. Worked with clients in Germany.', education: 'MSc Economics', languages: ['English C1', 'German B2'], location: 'Rzeszów', yearsExperience: 3, fit: 'Has trading experience; no supplements yet.' },
    futureConsent: false,
    closedAt: null,
    files: [{ id: '00000000-0000-4000-8000-00000000d001', name: 'CV_Jan_Testowy.pdf', mime: 'application/pdf', size: 120_000, createdAt: '2026-12-11T08:30:00Z' }],
    notes: [],
    events: [{ id: '1', action: 'created', details: { source: 'join' }, actor: null, createdAt: '2026-12-11T08:30:00Z' }],
    messages: [],
    duplicates: [],
    applications: 1,
    lastReceivedAt: null,
  };
  candidate.headline = headline(candidate.summary);
  // The same person from another e-mail address (a hint to merge).
  const namesake: Candidate = {
    ...candidate,
    id: '00000000-0000-4000-8000-00000000c002',
    email: 'jan.t@example.org',
    positionId: null,
    positionTitle: null,
    receivedAt: '2026-12-12T10:00:00Z',
    files: [{ id: '00000000-0000-4000-8000-00000000d002', name: 'CV_2026.pdf', mime: 'application/pdf', size: 90_000, createdAt: '2026-12-12T10:00:00Z' }],
    events: [{ id: '1', action: 'created', details: { source: 'join' }, actor: null, createdAt: '2026-12-12T10:00:00Z' }],
  };
  const templates: MailTemplate[] = [
    { id: '00000000-0000-4000-8000-00000000e001', name: 'Interview invitation (EN)', subject: 'Your application to Nutri Partners', body: 'Hi {first_name},\n\nThank you for applying for {position}. We would like to meet you.\n\nBest regards,\n{sender}\nNutri Partners', setsStatus: 'interview' },
    { id: '00000000-0000-4000-8000-00000000e002', name: 'Rejection (EN)', subject: 'Your application to Nutri Partners', body: 'Hi {first_name},\n\nThank you for applying for {position}. We will not continue this time.\n\nBest regards,\n{sender}', setsStatus: 'rejected' },
  ];
  return { positions, candidates: [candidate, namesake], posts: [], deletions: [], templates, sent: [] };
}

interface Me {
  id: string;
  name: string;
  role: Role;
  apps: readonly string[];
}

type Answer = { body: unknown; status?: number };

function refresh(fake: RecruitmentFake, c: Candidate): Candidate {
  const position = fake.positions.find((p) => p.id === c.positionId);
  c.positionTitle = position?.title ?? null;
  c.fileCount = c.files.length;
  c.duplicates = fake.candidates
    .filter((x) => x !== c && x.kind === 'application' && x.fullName && x.fullName.toLowerCase() === c.fullName?.toLowerCase())
    .map((x) => ({ id: x.id, fullName: x.fullName, email: x.email, receivedAt: x.receivedAt }));
  c.deleteAfter = deleteAfter({ kind: c.kind, receivedAt: c.receivedAt, closedAt: c.closedAt, futureConsent: c.futureConsent, positionId: c.positionId, positionClosedAt: position?.closedAt ?? null }, DEFAULT_SETTINGS);
  return c;
}

export function recruitmentAnswer(fake: RecruitmentFake, request: Request, url: URL, me: Me): Answer {
  if (!me.apps.includes('recruitment') && !canManageRecruitment(me)) return { body: { error: "You don't have access to Recruitment." }, status: 403 };
  const manager = canManageRecruitment(me);
  const event = (c: Candidate, action: CandidateEvent['action'], details: Record<string, unknown> = {}) =>
    c.events.unshift({ id: String(c.events.length + 1), action, details, actor: me.name, createdAt: new Date().toISOString() });
  if (request.method() === 'GET') {
    const view = url.searchParams.get('view');
    if (view === 'setup') {
      return { body: { me: { isAdmin: manager }, positions: fake.positions, settings: DEFAULT_SETTINGS, mailbox: { configured: true, lastRunAt: '2026-12-12T08:00:00Z', lastError: null, lastImported: 1 }, otherCount: fake.candidates.filter((c) => c.kind === 'other').length, templates: fake.templates, canSend: true } satisfies RecruitmentSetup };
    }
    if (view === 'list') {
      const kind = url.searchParams.get('kind') === 'other' ? 'other' : 'application';
      return { body: { items: fake.candidates.filter((c) => c.kind === kind).map((c) => refresh(fake, c)) } };
    }
    if (view === 'candidate') {
      const c = fake.candidates.find((x) => x.id === url.searchParams.get('id'));
      return c ? { body: { candidate: refresh(fake, c) } } : { body: { error: 'This candidate was not found.' }, status: 404 };
    }
    if (view === 'file') {
      const c = fake.candidates.find((x) => x.files.some((f) => f.id === url.searchParams.get('id')));
      const f = c?.files.find((x) => x.id === url.searchParams.get('id'));
      if (!c || !f) return { body: { error: 'This file was not found.' }, status: 404 };
      event(c, 'file_opened', { file: f.name });
      return { body: { url: `http://files.test/recruitment/${f.name}` } };
    }
    return { body: { error: 'Unknown view.' }, status: 400 };
  }
  const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
  fake.posts.push(body);
  const c = fake.candidates.find((x) => x.id === body.id);
  try {
    switch (body.action) {
      case 'create': {
        const data = cleanCandidate(body);
        const created: Candidate = {
          id: `00000000-0000-4000-8000-0000000c${String(fake.candidates.length + 1).padStart(4, '0')}`,
          kind: 'application', source: 'manual', ...data, positionId: (body.positionId as string | null) ?? null, positionTitle: null, appliedFor: null, status: 'new', rating: null,
          receivedAt: new Date().toISOString(), headline: null, summaryState: 'pending', fileCount: 0, deleteAfter: null, mailFrom: null, mailSubject: null,
          message: (body.note as string) || null, summary: null, futureConsent: false, closedAt: null, files: [], notes: [], events: [],
          messages: [], duplicates: [], applications: 1, lastReceivedAt: null,
        };
        event(created, 'created', { source: 'manual' });
        fake.candidates.unshift(created);
        return { body: { id: created.id }, status: 201 };
      }
      case 'uploadUrl': {
        cleanUpload(body);
        return { body: { path: `candidates/${String(body.id)}/x-${String(body.fileName)}`, signedUrl: `http://files.test/upload/${String(body.fileName)}` } };
      }
      case 'position.save': {
        if (!manager) return { body: { error: 'Only administrators and Recruitment administration can do this.' }, status: 403 };
        if (body.id) {
          const p = fake.positions.find((x) => x.id === body.id)!;
          if (typeof body.open === 'boolean') Object.assign(p, { open: body.open, closedAt: body.open ? null : new Date().toISOString() });
        } else fake.positions.push({ id: `00000000-0000-4000-8000-00000000f00${fake.positions.length + 1}`, title: String(body.title), open: true, createdAt: new Date().toISOString(), closedAt: null, candidates: 0 });
        return { body: { positions: fake.positions } };
      }
      case 'template.save': {
        if (!manager) return { body: { error: 'Only administrators and Recruitment administration can do this.' }, status: 403 };
        const t = cleanTemplate(body);
        const existing = fake.templates.find((x) => x.id === body.id);
        if (existing) Object.assign(existing, t);
        else fake.templates.push({ id: `00000000-0000-4000-8000-00000000e0${String(fake.templates.length + 10)}`, ...t });
        return { body: { templates: fake.templates } };
      }
      case 'template.delete':
        if (!manager) return { body: { error: 'Only administrators and Recruitment administration can do this.' }, status: 403 };
        fake.templates = fake.templates.filter((x) => x.id !== body.id);
        return { body: { templates: fake.templates } };
      case 'settings':
        if (!manager) return { body: { error: 'Only administrators and Recruitment administration can do this.' }, status: 403 };
        return { body: { settings: cleanSettings(body) } };
    }
    if (!c) return { body: { error: 'This candidate was not found.' }, status: 404 };
    switch (body.action) {
      case 'addFile':
        c.files.push({ id: `00000000-0000-4000-8000-0000000d${String(c.files.length + 10).padStart(4, '0')}`, name: String(body.fileName), mime: cleanUpload(body).mime, size: Number(body.size), createdAt: new Date().toISOString() });
        event(c, 'file_added', { file: body.fileName });
        break;
      case 'summarise':
        c.summary = { summary: 'Two years as a purchasing assistant. Fluent English.', education: null, languages: ['English C1'], location: null, yearsExperience: 2, fit: null };
        c.summaryState = 'done';
        c.headline = headline(c.summary);
        event(c, 'summary', { state: 'done' });
        return { body: { state: 'done' } };
      case 'status':
        if (!isStatus(body.status)) throw new RecruitmentError('Choose a status.');
        c.status = body.status;
        c.closedAt = isClosedStatus(body.status) ? new Date().toISOString() : null;
        event(c, 'status', { to: body.status });
        break;
      case 'rating':
        c.rating = cleanRating(body.rating);
        event(c, 'rating', { rating: c.rating });
        break;
      case 'consent':
        c.futureConsent = Boolean(body.value);
        event(c, 'consent', { value: c.futureConsent });
        break;
      case 'note':
        c.notes.push({ id: String(c.notes.length + 1), author: me.name, body: cleanNote(body.body), createdAt: new Date().toISOString() });
        event(c, 'note');
        break;
      case 'kind':
        c.kind = body.kind === 'other' ? 'other' : 'application';
        event(c, 'edited', { kind: c.kind });
        break;
      case 'merge': {
        const source = fake.candidates.find((x) => x.id === body.sourceId);
        if (!source || source === c) return { body: { error: 'This candidate was not found.' }, status: 404 };
        c.files.push(...source.files);
        c.notes.push(...source.notes);
        c.applications += source.applications;
        c.lastReceivedAt = source.receivedAt > c.receivedAt ? source.receivedAt : c.lastReceivedAt;
        c.positionId ??= source.positionId;
        fake.candidates = fake.candidates.filter((x) => x !== source);
        event(c, 'merged', { receivedAt: source.receivedAt, files: source.files.length });
        break;
      }
      case 'send': {
        const mail = cleanMail(body);
        const facts = { fullName: c.fullName, position: c.positionTitle, sender: me.name };
        const subject = fillTemplate(mail.subject, facts);
        const text = fillTemplate(mail.body, facts);
        const missing = unfilledFields(`${subject}\n${text}`);
        if (missing.length) return { body: { error: `Fill in ${missing.join(', ')} before sending.` }, status: 400 };
        fake.sent.push({ to: c.email!, subject, body: text });
        c.messages.unshift({ id: String(c.messages.length + 1), to: c.email!, subject, body: text, sentBy: me.name, sentAt: new Date().toISOString() });
        event(c, 'mail_sent', { subject });
        if (isStatus(body.setStatus)) {
          c.status = body.setStatus;
          c.closedAt = isClosedStatus(body.setStatus) ? new Date().toISOString() : null;
          event(c, 'status', { to: body.setStatus });
        }
        break;
      }
      case 'delete':
        if (!manager) return { body: { error: 'Only administrators and Recruitment administration can do this.' }, status: 403 };
        fake.candidates = fake.candidates.filter((x) => x !== c);
        fake.deletions.push({ reason: String(body.reason) });
        break;
      default:
        return { body: { error: 'Unknown action.' }, status: 400 };
    }
    return { body: { ok: true } };
  } catch (error) {
    if (error instanceof RecruitmentError) return { body: { error: error.message }, status: 400 };
    throw error;
  }
}
