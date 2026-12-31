import { buildSignature } from '../shared/signatureProfile';
import type { Request } from '@playwright/test';
import {
  DEFAULT_SETTINGS,
  RecruitmentError,
  canManageRecruitment,
  cleanCandidate,
  cleanMail,
  cleanTemplate,
  cleanNote,
  cleanPracujApplication,
  cleanRating,
  cleanSettings,
  cleanUpload,
  deleteAfter,
  fillTemplate,
  unfilledFields,
  headline,
  isClosedStatus,
  isStatus,
  markOf,
  statusForRating,
  summaryFacts,
  type Candidate,
  type CandidateEvent,
  type MailTemplate,
  type Position,
  type RecruitmentSetup,
} from '../shared/recruitment.ts';
import { cleanAnswer, cleanInterview, cleanScore, interviewFacts, type InterviewInvite, nextInterview, officePlace, overlaps, type Interview, type InterviewConflict, type InterviewOffice, type TeamMember } from '../shared/recruitmentInterviews.ts';
import { overviewName, ratingProgress, type RecruitmentOverview } from '../shared/recruitmentOverview.ts';
import type { Role } from '../shared/access.ts';

// The Recruitment API (api/_lib/recruitment.ts) in memory, with the same rules (shared/recruitment.ts). Made-up people.

export interface RecruitmentFake {
  positions: Position[];
  candidates: Candidate[];
  /** The widget on the home page: who waits (a test sets it; the server's own rules are tested in api/_lib). */
  waiting: RecruitmentOverview['waiting'];
  /** Every POST body, in order. */
  posts: Record<string, unknown>[];
  deletions: { reason: string }[];
  /** Numbers of the applications taken from Pracuj.pl. */
  pracuj: number[];
  templates: MailTemplate[];
  /** E-mails "sent" to candidates: to, subject, body. */
  sent: { to: string; subject: string; body: string }[];
  /** Stage 3: other people of the team (the signed-in person is added) and the offices. */
  team: TeamMember[];
  offices: InterviewOffice[];
}

/** Made-up colleagues: Lena has Recruitment, Marek does not and is on leave (a clash on any day). */
export const LENA = '00000000-0000-4000-8000-00000000a001';
export const MAREK = '00000000-0000-4000-8000-00000000a002';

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
    interviews: [],
    applications: 1,
    lastReceivedAt: null,
    ...summaryFacts(null),
  };
  candidate.headline = headline(candidate.summary);
  // The same person from another e-mail address (a hint to merge).
  const namesake: Candidate = {
    ...candidate,
    id: '00000000-0000-4000-8000-00000000c002',
    email: 'jan.t@example.org',
    // A reply to join@ (stage 4): the candidate answers an e-mail.
    messages: [{ id: 'r1', direction: 'in', from: 'jan.t@example.org', to: 'join@nutripartners.co', subject: 'Re: Your application to Nutri Partners', body: 'Thank you, Tuesday at 10 works for me.', sentBy: null, sentAt: '2026-12-14T09:00:00Z' }],
    positionId: null,
    positionTitle: null,
    receivedAt: '2026-12-12T10:00:00Z',
    files: [{ id: '00000000-0000-4000-8000-00000000d002', name: 'CV_2026.pdf', mime: 'application/pdf', size: 90_000, createdAt: '2026-12-12T10:00:00Z' }],
    events: [{ id: '1', action: 'created', details: { source: 'join' }, actor: null, createdAt: '2026-12-12T10:00:00Z' }],
    interviews: [],
  };
  const templates: MailTemplate[] = [
    { id: '00000000-0000-4000-8000-00000000e001', name: 'Interview invitation (EN)', subject: 'Your application to Nutri Partners', body: 'Hi {first_name},\n\nThank you for applying for {position}. We would like to meet you.\n\nBest regards,\n{sender}\nNutri Partners', setsStatus: 'interview' },
    { id: '00000000-0000-4000-8000-00000000e003', name: 'Interview details (EN)', subject: 'Interview at Nutri Partners', body: 'Hi {first_name},\n\nThank you for applying for {position} at Nutri Partners. We have read your application with interest and would like to invite you to a recruitment interview:\n\nDate: {interview_date}\nTime: {interview_time}\nPlace: {interview_place}\n\nPlease confirm your attendance, or ask for another time, here:\n{interview_confirm_link}\n\nBest regards,\n{sender}', setsStatus: 'interview' },
    { id: '00000000-0000-4000-8000-00000000e002', name: 'Rejection (EN)', subject: 'Your application to Nutri Partners', body: 'Hi {first_name},\n\nThank you for applying for {position}. We will not continue this time.\n\nBest regards,\n{sender}', setsStatus: 'rejected' },
  ];
  const team: TeamMember[] = [
    { id: LENA, name: 'Lena Lublin', recruitment: true },
    { id: MAREK, name: 'Marek Sales', recruitment: false },
  ];
  const offices: InterviewOffice[] = [
    { id: '00000000-0000-4000-8000-00000000b001', name: 'Lublin', address: 'Example Street 1, Lublin, Poland' },
    { id: '00000000-0000-4000-8000-00000000b002', name: 'Rzeszów', address: 'Sample Street 2, Rzeszów, Poland' },
  ];
  return { positions, candidates: [candidate, namesake], waiting: [], posts: [], deletions: [], pracuj: [], templates, sent: [], team, offices };
}

interface Me {
  id: string;
  email: string;
  name: string;
  role: Role;
  apps: readonly string[];
}

type Answer = { body: unknown; status?: number };

const teamOf = (fake: RecruitmentFake, me: Me): TeamMember[] => [{ id: me.id, name: me.name, recruitment: true }, ...fake.team].sort((a, b) => a.name.localeCompare(b.name, 'pl'));

function conflicts(fake: RecruitmentFake, me: Me, clean: ReturnType<typeof cleanInterview>, excludeId: unknown): InterviewConflict[] {
  const names = new Map(teamOf(fake, me).map((t) => [t.id, t.name]));
  const out: InterviewConflict[] = [];
  if (clean.people.includes(MAREK)) out.push({ userId: MAREK, name: 'Marek Sales', kind: 'leave', title: 'Absent', start: clean.startsAt, end: clean.endsAt, allDay: true });
  for (const c of fake.candidates)
    for (const i of c.interviews)
      if (i.id !== excludeId && i.status === 'scheduled' && overlaps(i.startsAt, i.endsAt, clean.startsAt, clean.endsAt))
        for (const p of i.people) if (clean.people.includes(p.id)) out.push({ userId: p.id, name: names.get(p.id) ?? null, kind: 'interview', title: 'Another interview', start: i.startsAt, end: i.endsAt, allDay: false });
  return out;
}

function refresh(fake: RecruitmentFake, c: Candidate): Candidate {
  const position = fake.positions.find((p) => p.id === c.positionId);
  c.positionTitle = position?.title ?? null;
  c.fileCount = c.files.length;
  Object.assign(c, summaryFacts(c.summary));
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
      return { body: { me: { isAdmin: manager }, positions: fake.positions, settings: DEFAULT_SETTINGS, mailbox: { configured: true, lastRunAt: '2026-12-12T08:00:00Z', lastError: null, lastImported: 1 }, otherCount: fake.candidates.filter((c) => c.kind === 'other').length, templates: fake.templates, canSend: true, team: teamOf(fake, me), offices: fake.offices, calendar: false, signature: buildSignature({ name: me.name, email: me.email, jobTitle: 'Recruitment Specialist', department: null, phone: null, mobile: '+48 600 000 000', linkedin: null, officeAddress: 'Sample Street 1, Rzeszów, Poland', photoUrl: null }) } satisfies RecruitmentSetup };
    }
    if (view === 'list') {
      const kind = url.searchParams.get('kind') === 'other' ? 'other' : 'application';
      return { body: { items: fake.candidates.filter((c) => c.kind === kind).map((c) => refresh(fake, c)) } };
    }
    if (view === 'overview') {
      const now = Date.now();
      const interviews = fake.candidates.flatMap((c) => c.interviews.filter((i) => i.status === 'scheduled' && Date.parse(i.startsAt) > now).map((i) => ({ id: i.id, candidateId: c.id, name: overviewName(c.fullName), position: refresh(fake, c).positionTitle, startsAt: i.startsAt, mode: i.mode, answer: i.candidateAnswer })));
      return { body: { ...ratingProgress(fake.candidates.filter((c) => c.kind === 'application'), fake.positions, new Date()), waiting: fake.waiting, interviews } satisfies RecruitmentOverview };
    }
    if (view === 'candidate') {
      const c = fake.candidates.find((x) => x.id === url.searchParams.get('id'));
      return c ? { body: { candidate: refresh(fake, c) } } : { body: { error: 'This candidate was not found.' }, status: 404 };
    }
    if (view === 'file') {
      const c = fake.candidates.find((x) => x.files.some((f) => f.id === url.searchParams.get('id')));
      const f = c?.files.find((x) => x.id === url.searchParams.get('id'));
      if (!c || !f) return { body: { error: 'This file was not found.' }, status: 404 };
      const preview = url.searchParams.get('preview') === '1';
      if (!preview || !c.events.some((e) => e.details.preview && e.details.file === f.name)) event(c, 'file_opened', { file: f.name, ...(preview ? { preview: true } : {}) });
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
          messages: [], duplicates: [], interviews: [], applications: 1, ...summaryFacts(null), lastReceivedAt: null,
        };
        event(created, 'created', { source: 'manual' });
        fake.candidates.unshift(created);
        return { body: { id: created.id }, status: 201 };
      }
      case 'pracuj': {
        const application = body.application as Record<string, unknown> | undefined;
        if (body.step === 'new') return { body: { ids: (body.ids as number[]).filter((id) => !fake.pracuj.includes(id)) } };
        if (body.step === 'finish') return { body: { imported: fake.pracuj.length, merged: 0, summarised: 0, waiting: 0 } };
        const a = cleanPracujApplication(application);
        if (body.step === 'candidate') return { body: { uploads: a.files.map((f) => ({ fileName: f.name, mime: f.mime, signedUrl: `http://files.test/upload/${f.name}` })) } };
        fake.pracuj.push(a.pracujId);
        const template = fake.candidates[0];
        fake.candidates.unshift({ ...template, id: `00000000-0000-4000-8000-0000000c${String(fake.candidates.length + 1).padStart(4, '0')}`, source: 'pracuj', fullName: a.fullName, email: a.email, appliedFor: a.offer, positionId: null, positionTitle: null, receivedAt: a.appliedAt, message: a.text });
        return { body: { files: a.files.length } };
      }
      case 'uploadUrl': {
        cleanUpload(body);
        return { body: { path: `candidates/${String(body.id)}/x-${String(body.fileName)}`, signedUrl: `http://files.test/upload/${String(body.fileName)}` } };
      }
      case 'position.save': {
        if (!manager) return { body: { error: 'Only administrators and Recruitment administration can do this.' }, status: 403 };
        if (body.id) {
          const p = fake.positions.find((x) => x.id === body.id)!;
          p.title = String(body.title);
          for (const c of fake.candidates) if (c.positionId === p.id) c.positionTitle = p.title;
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
      case 'interview.check': {
        const clean = cleanInterview(body);
        return { body: { conflicts: conflicts(fake, me, clean, body.interviewId), calendarChecked: false } };
      }
      case 'interview.save': {
        const target = fake.candidates.find((x) => x.id === body.candidateId);
        if (!target) return { body: { error: 'This candidate was not found.' }, status: 404 };
        const clean = cleanInterview(body);
        const office = fake.offices.find((o) => o.id === clean.officeId);
        const names = new Map(teamOf(fake, me).map((t) => [t.id, t.name]));
        const existing = target.interviews.find((i) => i.id === body.interviewId);
        const people = clean.people.map((id) => existing?.people.find((p) => p.id === id) ?? { id, name: names.get(id) ?? 'Someone', response: null, rating: null, note: null, ratedAt: null });
        const saved: Interview = {
          id: existing?.id ?? `00000000-0000-4000-8000-0000000a${String(target.interviews.length + 1).padStart(4, '0')}`,
          startsAt: clean.startsAt, endsAt: clean.endsAt, mode: clean.mode, officeId: clean.officeId, place: office ? officePlace(office) : null,
          meetingUrl: clean.meetingUrl, status: 'scheduled', createdBy: me.id, inCalendar: false, people,
          candidateAnswer: null, candidateNote: null, candidateAnsweredAt: null,
        };
        if (existing && existing.startsAt === saved.startsAt && existing.endsAt === saved.endsAt && existing.mode === saved.mode && existing.place === saved.place && existing.meetingUrl === saved.meetingUrl) {
          Object.assign(saved, { candidateAnswer: existing.candidateAnswer, candidateNote: existing.candidateNote, candidateAnsweredAt: existing.candidateAnsweredAt });
        }
        if (existing) {
          Object.assign(existing, saved);
          event(target, 'interview_changed', { at: saved.startsAt });
        } else {
          target.interviews.unshift(saved);
          event(target, 'interview', { at: saved.startsAt });
          if (target.status === 'new' || target.status === 'screening') {
            target.status = 'interview';
            event(target, 'status', { to: 'interview' });
          }
        }
        return { body: { id: saved.id, status: target.status } };
      }
      case 'interview.cancel':
      case 'interview.rate': {
        const owner = fake.candidates.find((x) => x.interviews.some((i) => i.id === body.id));
        const i = owner?.interviews.find((x) => x.id === body.id);
        if (!owner || !i) return { body: { error: 'This interview was not found.' }, status: 404 };
        if (body.action === 'interview.cancel') {
          i.status = 'cancelled';
          event(owner, 'interview_cancelled');
        } else {
          const score = cleanScore(body);
          const p = i.people.find((x) => x.id === me.id);
          if (!p) return { body: { error: 'Only the participants rate the interview.' }, status: 403 };
          if (new Date(i.startsAt).getTime() > Date.now()) return { body: { error: 'You can rate the interview once it has started.' }, status: 400 };
          Object.assign(p, { rating: score.rating, note: score.note, ratedAt: new Date().toISOString() });
          event(owner, 'interview_rated', { rating: score.rating });
        }
        return { body: { ok: true } };
      }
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
      case 'rating': {
        c.rating = cleanRating(body.rating);
        event(c, 'rating', { rating: c.rating });
        const last = c.events.find((e) => e.action === 'status');
        const to = statusForRating(c.status, markOf(c.rating), last?.details.byRating === true && last.details.to === c.status);
        if (to === c.status) return { body: { status: null } };
        c.status = to;
        c.closedAt = isClosedStatus(to) ? new Date().toISOString() : null;
        event(c, 'status', { to, byRating: true });
        return { body: { status: to } };
      }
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
        const next = nextInterview(c.interviews);
        const facts = { fullName: c.fullName, position: c.positionTitle, sender: me.name, interview: next ? { ...interviewFacts(next), link: `${url.origin}/interview/${inviteToken(next.id)}` } : null };
        const subject = fillTemplate(mail.subject, facts);
        const text = fillTemplate(mail.body, facts);
        const missing = unfilledFields(`${subject}\n${text}`);
        if (missing.length) return { body: { error: `Fill in ${missing.join(', ')} before sending.` }, status: 400 };
        fake.sent.push({ to: c.email!, subject, body: text });
        c.messages.unshift({ id: String(c.messages.length + 1), direction: 'out', from: null, to: c.email!, subject, body: text, sentBy: me.name, sentAt: new Date().toISOString() });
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

/** The candidate's token in the fake: the interview's id without dashes, twice (64 hexadecimal characters). */
export const inviteToken = (interviewId: string) => interviewId.replace(/-/g, '').repeat(2);

/** The public page of the candidate (/api/people?resource=interview-answer), without signing in, as the server. */
export function interviewAnswer(fake: RecruitmentFake, request: Request, url: URL): Answer {
  const body = request.method() === 'GET' ? {} : ((request.postDataJSON() ?? {}) as Record<string, unknown>);
  const token = request.method() === 'GET' ? url.searchParams.get('token') : body.token;
  const owner = fake.candidates.find((c) => c.interviews.some((i) => inviteToken(i.id) === token));
  const i = owner?.interviews.find((x) => inviteToken(x.id) === token);
  if (!owner || !i) return { body: { error: 'This link is not valid. / Ten link jest nieprawidłowy.' }, status: 404 };
  const view = (): InterviewInvite => {
    const f = interviewFacts(i);
    return { date: f.date, time: f.time, mode: i.mode, place: i.place, meetingUrl: i.meetingUrl, state: i.status === 'cancelled' ? 'cancelled' : new Date(i.endsAt).getTime() <= Date.now() ? 'over' : 'scheduled', answer: i.candidateAnswer, note: i.candidateNote };
  };
  if (request.method() === 'GET') return { body: view() };
  if (view().state !== 'scheduled') return { body: { error: 'This interview is over. / Ta rozmowa już się odbyła.' }, status: 400 };
  try {
    const a = cleanAnswer(body);
    Object.assign(i, { candidateAnswer: a.answer, candidateNote: a.note, candidateAnsweredAt: new Date().toISOString() });
    owner.events.unshift({ id: String(owner.events.length + 1), action: 'candidate_answer', details: { answer: a.answer }, actor: null, createdAt: new Date().toISOString() });
  } catch (error) {
    return { body: { error: (error as Error).message }, status: 400 };
  }
  return { body: view() };
}
