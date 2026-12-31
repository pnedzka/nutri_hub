// Recruitment (/recruitment, owner's decision of 12.12.2026): candidates' applications from join@nutripartners.co
// (the careers form of the website) catalogued in the Intranet: a list with statuses, the CV, a summary by Claude
// Haiku, notes and ratings, positions, and deletion after the time the GDPR allows. Rules and types shared by the
// server (api/_lib/recruitment.ts) and the screens (src/pages/recruitment/). Candidates' data is personal: nothing of
// it goes to the logs, Sentry or the tests (fixtures are made up).

import type { AppId, Role } from './access.ts';
import type { Interview, InterviewOffice, TeamMember } from './recruitmentInterviews.ts';
import type { BuiltSignature } from './signatureProfile.ts';

export const STATUSES = ['new', 'screening', 'interview', 'offer', 'hired', 'rejected'] as const;
export type CandidateStatus = (typeof STATUSES)[number];

export const STATUS_LABELS: Record<CandidateStatus, string> = {
  new: 'New',
  screening: 'Screening',
  interview: 'Interview',
  offer: 'Offer',
  hired: 'Hired',
  rejected: 'Rejected',
};

export const isStatus = (value: unknown): value is CandidateStatus => typeof value === 'string' && (STATUSES as readonly string[]).includes(value);

/** Hired and Rejected end the candidate's recruitment: the time to keep their data starts then. */
export const isClosedStatus = (status: CandidateStatus) => status === 'hired' || status === 'rejected';

/** An e-mail to join@ that is an application, or something else (an offer of a service, a newsletter). */
export type CandidateKind = 'application' | 'other';
/** join@, added by hand, or the package from Strefa Pracuj.pl (30.12.2026). */
export type CandidateSource = 'join' | 'manual' | 'pracuj';
/** The summary by Claude: waiting, written, failed (can be run again), or not possible (no CV nor text). */
export type SummaryState = 'pending' | 'done' | 'failed' | 'none';

export interface CandidateSummary {
  /** 3–4 sentences about the person's experience. */
  summary: string;
  education: string | null;
  languages: string[];
  location: string | null;
  yearsExperience: number | null;
  /** How the person fits the position, or the kind of work they look for (no position). */
  fit: string | null;
}

export interface Position {
  id: string;
  title: string;
  open: boolean;
  createdAt: string;
  closedAt: string | null;
  /** Candidates of the position (applications only). */
  candidates: number;
}

export interface CandidateListItem {
  id: string;
  kind: CandidateKind;
  source: CandidateSource;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  positionId: string | null;
  positionTitle: string | null;
  /** What the person wrote they apply for (from the form or the e-mail). */
  appliedFor: string | null;
  status: CandidateStatus;
  rating: number | null;
  receivedAt: string;
  /** The first sentence of the summary, for the list. */
  headline: string | null;
  summaryState: SummaryState;
  fileCount: number;
  /** When the data is deleted (YYYY-MM-DD), or null while the recruitment goes on. */
  deleteAfter: string | null;
  /** How many e-mails the person sent (their duplicates are merged into this card). */
  applications: number;
  /** The latest of them, when the person applied again. */
  lastReceivedAt: string | null;
  /** From the summary by Claude, for the filters and the search (shared/recruitmentFilters.ts). */
  languages: string[];
  location: string | null;
  yearsExperience: number | null;
  /** The whole summary and the education, only for the search. */
  searchText: string | null;
  futureConsent: boolean;
}

/** What the list needs from a summary. */
export const summaryFacts = (s: CandidateSummary | null): Pick<CandidateListItem, 'languages' | 'location' | 'yearsExperience' | 'searchText'> => ({
  languages: s?.languages ?? [],
  location: s?.location ?? null,
  yearsExperience: s?.yearsExperience ?? null,
  searchText: s ? [s.summary, s.education].filter(Boolean).join(' ') : null,
});

export interface CandidateFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  createdAt: string;
}

export interface CandidateNote {
  id: string;
  author: string | null;
  body: string;
  createdAt: string;
}

export const EVENT_ACTIONS = ['created', 'status', 'position', 'rating', 'consent', 'edited', 'file_added', 'file_opened', 'summary', 'note', 'merged', 'mail_sent', 'interview', 'interview_changed', 'interview_cancelled', 'interview_rated', 'candidate_answer', 'mail_received'] as const;
export type EventAction = (typeof EVENT_ACTIONS)[number];

export interface CandidateEvent {
  id: string;
  action: EventAction;
  details: Record<string, unknown>;
  actor: string | null;
  createdAt: string;
}

export interface Candidate extends CandidateListItem {
  mailFrom: string | null;
  mailSubject: string | null;
  /** The text of the e-mail or the note of the person who added the candidate. */
  message: string | null;
  summary: CandidateSummary | null;
  closedAt: string | null;
  files: CandidateFile[];
  notes: CandidateNote[];
  events: CandidateEvent[];
  /** E-mails sent to the candidate from join@ and their replies to join@ (stage 4), the newest first. */
  messages: SentMessage[];
  /** Other cards that may be the same person (the same name or phone, another e-mail): a person decides to merge them. */
  duplicates: { id: string; fullName: string | null; email: string | null; receivedAt: string }[];
  /** Interviews (stage 3), the newest first. */
  interviews: Interview[];
}

export interface SentMessage {
  id: string;
  /** 'out' = sent from join@ in the Intranet, 'in' = the candidate's reply to join@ (stage 4, 21.12.2026). */
  direction: 'out' | 'in';
  /** Who wrote it: the candidate's address for a reply, null for our e-mails. */
  from: string | null;
  to: string;
  subject: string;
  body: string;
  sentBy: string | null;
  sentAt: string;
}

export interface MailTemplate {
  id: string;
  name: string;
  subject: string;
  body: string;
  /** The status the candidate gets when the e-mail is sent, or null. */
  setsStatus: CandidateStatus | null;
}

export interface RecruitmentSettings {
  /** Months to keep an application after its recruitment ended. */
  retentionMonths: number;
  /** The same when the person agreed to future recruitments. */
  consentMonths: number;
  /** Days to keep an e-mail to join@ that is not an application. */
  otherDays: number;
}

export const DEFAULT_SETTINGS: RecruitmentSettings = { retentionMonths: 6, consentMonths: 12, otherDays: 30 };

export interface MailboxState {
  /** The password of join@ is in the project's variables. */
  configured: boolean;
  lastRunAt: string | null;
  /** The last run failed: why, in words for people. */
  lastError: string | null;
  lastImported: number;
}

export interface RecruitmentSetup {
  me: { isAdmin: boolean };
  positions: Position[];
  settings: RecruitmentSettings;
  mailbox: MailboxState;
  /** E-mails that are not applications, for the tab's counter. */
  otherCount: number;
  templates: MailTemplate[];
  /** E-mails to candidates can be sent from join@ here (the password is set; production only). */
  canSend: boolean;
  /** Stage 3: who can take part in interviews, and the offices for interviews on site. */
  team: TeamMember[];
  offices: InterviewOffice[];
  /** Interviews go to the company Google calendar here (production only). */
  calendar: boolean;
  /**
   * The person's e-mail signature, added below the e-mails they send to candidates (21.12.2026: the one signature of
   * the account, shared/signatureProfile.ts; set in My profile or User management → Edit).
   */
  signature: BuiltSignature;
}

export interface FetchResult {
  imported: number;
  skipped: number;
  summarised: number;
  /** Cards merged into an earlier card of the same e-mail address. */
  merged: number;
  /** Candidates' replies saved on their cards (stage 4). */
  replies: number;
  /** More e-mails wait (the time of one run ran out). */
  more: boolean;
}

/** One application from the Pracuj.pl package (shared/pracujPackage.ts); the files go to storage with one-time links. */
export interface PracujApplication {
  /** The candidate's number in Pracuj.pl: an application is taken only once. */
  pracujId: number;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  /** The title of the job advert. */
  offer: string | null;
  location: string | null;
  /** Answers, message and consents from the form. */
  text: string | null;
  appliedAt: string;
  files: { name: string; mime: string; size: number }[];
}

export interface PracujResult {
  imported: number;
  merged: number;
  summarised: number;
  /** Summaries still to write: the step can be called again. */
  waiting: number;
}

export const RECRUITMENT_API = '/api/people?resource=recruitment';

/** Administrators and "Recruitment administration": positions, deleting, settings. */
export const canManageRecruitment = (person: { role: Role; apps: readonly (AppId | string)[] }) =>
  person.role === 'admin' || person.apps.includes('recruitment-admin');

export class RecruitmentError extends Error {}

// --- keeping the data (GDPR) ----------------------------------------------------------------------------------------

/** The day `months` after a timestamp (YYYY-MM-DD, UTC); the 31st becomes the last day of a shorter month. */
export function addMonths(iso: string, months: number): string {
  const d = new Date(iso);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target.toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  return new Date(new Date(iso).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

export interface RetentionFacts {
  kind: CandidateKind;
  receivedAt: string;
  /** When the candidate got Hired or Rejected. */
  closedAt: string | null;
  futureConsent: boolean;
  /** Without a position: an open application ("Spontaneous applications"). */
  positionId: string | null;
  positionClosedAt: string | null;
}

/**
 * When the data of a candidate is deleted (owner's decision of 12.12.2026): 6 months after their recruitment ended,
 * 12 with the consent to future recruitments. It ends when the candidate is Hired or Rejected, or when their position
 * is closed; an open application without a position counts from the day it came. Not an application: 30 days.
 */
export function deleteAfter(c: RetentionFacts, settings: RecruitmentSettings = DEFAULT_SETTINGS): string | null {
  if (c.kind === 'other') return addDays(c.receivedAt, settings.otherDays);
  const start = c.closedAt ?? c.positionClosedAt ?? (c.positionId ? null : c.receivedAt);
  if (!start) return null;
  return addMonths(start, c.futureConsent ? settings.consentMonths : settings.retentionMonths);
}

/** Days left before the deletion (negative = overdue), counted in whole days. */
export function daysLeft(deleteOn: string, now = new Date()): number {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((Date.parse(`${deleteOn}T00:00:00Z`) - today) / 86_400_000);
}

/** Days before the deletion when the people of the module are told (the bell). */
export const WARN_DAYS = 7;

// --- input ----------------------------------------------------------------------------------------------------------

const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]{2,}$/;

function text(value: unknown, max: number, label: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new RecruitmentError(`${label} is not valid.`);
  const clean = value.replace(/\s+/g, ' ').trim();
  if (clean.length > max) throw new RecruitmentError(`${label} can have at most ${max} characters.`);
  return clean || null;
}

export interface CandidateInput {
  fullName: string;
  email: string | null;
  phone: string | null;
}

/** The person's name and contact details, typed by hand. */
export function cleanCandidate(body: unknown): CandidateInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const fullName = text(b.fullName, 120, 'The name');
  if (!fullName) throw new RecruitmentError('Enter the name of the candidate.');
  const email = text(b.email, 254, 'The e-mail')?.toLowerCase() ?? null;
  if (email && !EMAIL.test(email)) throw new RecruitmentError('The e-mail address is not valid.');
  const phone = text(b.phone, 40, 'The phone');
  if (phone && !/^[+()\d][\d\s()./-]{4,}$/.test(phone)) throw new RecruitmentError('The phone number is not valid.');
  return { fullName, email, phone };
}

const cut = (value: unknown, max: number): string | null => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);

/** The number of a candidate in Pracuj.pl (a positive whole number, also as text). */
export function pracujNumber(value: unknown): number {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0) throw new RecruitmentError('The Pracuj.pl number is not valid.');
  return n;
}

export function cleanPracujIds(value: unknown): number[] {
  if (!Array.isArray(value) || value.length > 2000) throw new RecruitmentError('Send a list of at most 2000 Pracuj.pl numbers.');
  return [...new Set(value.map(pracujNumber))];
}

/**
 * An application from Pracuj.pl. A person wrote these fields in another service, so a strange phone or e-mail is left
 * out instead of refusing the whole application; files of other types or too big are left out too.
 */
export function cleanPracujApplication(body: unknown, now = new Date()): PracujApplication {
  const b = (body ?? {}) as Record<string, unknown>;
  const email = cut(b.email, 254)?.toLowerCase() ?? null;
  const phone = cut(b.phone, 40);
  const at = typeof b.appliedAt === 'string' ? Date.parse(b.appliedAt) : NaN;
  const files: PracujApplication['files'] = [];
  for (const f of Array.isArray(b.files) ? b.files : []) {
    try {
      files.push(cleanUpload(f));
    } catch (error) {
      if (!(error instanceof RecruitmentError)) throw error;
    }
  }
  return {
    pracujId: pracujNumber(b.pracujId),
    fullName: [cut(b.firstName, 60), cut(b.lastName, 60)].filter(Boolean).join(' ').slice(0, 120) || null,
    email: email && EMAIL.test(email) ? email : null,
    phone: phone && /^[+()\d][\d\s()./-]{4,}$/.test(phone) ? phone : null,
    offer: cut(b.offer, 200),
    location: cut(b.location, 200),
    text: cut(b.text, 19_000),
    // A date from the future would keep the data longer than the GDPR settings allow.
    appliedAt: new Date(Number.isFinite(at) ? Math.min(at, now.getTime()) : now.getTime()).toISOString(),
    files: files.slice(0, MAX_FILES),
  };
}

export function cleanPositionTitle(value: unknown): string {
  const title = text(value, 120, 'The title');
  if (!title) throw new RecruitmentError('Enter the title of the position.');
  return title;
}

export function cleanNote(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new RecruitmentError('Write the note.');
  const body = value.trim();
  if (body.length > 4000) throw new RecruitmentError('A note can have at most 4000 characters.');
  return body;
}

/**
 * The rating of a candidate and of an interview: yes (green tick), maybe (orange circle) or no (red cross); Paweł
 * 30.12.2026, instead of 1–5 stars. The database keeps the number, so the stars given before stay as they were:
 * 4–5 read as yes, 3 as maybe, 1–2 as no.
 */
export const MARKS = ['yes', 'maybe', 'no'] as const;
export type CandidateMark = (typeof MARKS)[number];
export const MARK_LABELS: Record<CandidateMark, string> = { yes: 'Yes', maybe: 'Maybe', no: 'No' };
export const MARK_VALUES: Record<CandidateMark, number> = { yes: 5, maybe: 3, no: 1 };

export const markOf = (rating: number | null): CandidateMark | null => (!rating ? null : rating >= 4 ? 'yes' : rating === 3 ? 'maybe' : 'no');
export const markLabel = (rating: number): string => MARK_LABELS[markOf(rating) ?? 'no'];

/**
 * The status after a rating (31.12.2026, Paweł's decision): yes and maybe = Screening, no = Rejected, so New is only
 * for people nobody has rated. From Interview on, and for Hired, the rating changes nothing. Taking the rating off
 * brings back New only when a rating had set the status (`byRating`), never over a status chosen by a person.
 */
export function statusForRating(status: CandidateStatus, mark: CandidateMark | null, byRating: boolean): CandidateStatus {
  if (status !== 'new' && status !== 'screening' && status !== 'rejected') return status;
  if (!mark) return byRating ? 'new' : status;
  return mark === 'no' ? 'rejected' : 'screening';
}

export function cleanRating(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) throw new RecruitmentError('Choose yes, maybe or no.');
  return value;
}

export function cleanSettings(body: unknown): RecruitmentSettings {
  const b = (body ?? {}) as Record<string, unknown>;
  const whole = (value: unknown, min: number, max: number, label: string) => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new RecruitmentError(`${label} must be from ${min} to ${max}.`);
    return value;
  };
  const retentionMonths = whole(b.retentionMonths, 1, 24, 'Months to keep applications');
  const consentMonths = whole(b.consentMonths, 1, 36, 'Months with consent');
  if (consentMonths < retentionMonths) throw new RecruitmentError('With consent the data can be kept as long or longer, not shorter.');
  return { retentionMonths, consentMonths, otherDays: whole(b.otherDays, 1, 90, 'Days to keep other e-mails') };
}

/** Stored settings, with the defaults for anything missing or wrong. */
export function readSettings(value: unknown): RecruitmentSettings {
  try {
    return cleanSettings({ ...DEFAULT_SETTINGS, ...((value ?? {}) as object) });
  } catch {
    return DEFAULT_SETTINGS;
  }
}

// --- files ----------------------------------------------------------------------------------------------------------

export const MAX_FILE_MB = 15;
export const MAX_FILES = 10;

/** CVs and certificates: PDF, Word, OpenDocument, text and photos. */
export const FILE_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text',
  rtf: 'application/rtf',
  txt: 'text/plain',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

const extension = (name: string) => name.toLowerCase().match(/\.([a-z0-9]{1,5})$/)?.[1] ?? '';

/** The type of a file by its name, or null when the module does not keep such files. */
export function fileType(name: string): string | null {
  return FILE_TYPES[extension(name)] ?? null;
}

/** A file name safe for the storage path: letters, digits, dots, dashes; at most 80 characters. */
export function safeFileName(name: string): string {
  const ext = extension(name);
  const base = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70);
  return `${base || 'file'}${ext ? `.${ext}` : ''}`;
}

/** A file for the module, checked before an upload link is given. */
export function cleanUpload(body: unknown): { name: string; mime: string; size: number } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.fileName !== 'string' || !b.fileName.trim() || b.fileName.length > 200) throw new RecruitmentError('The file has no name.');
  const mime = fileType(b.fileName);
  if (!mime) throw new RecruitmentError('Add a PDF, Word (DOC, DOCX), ODT, RTF, TXT or a photo (JPG, PNG, WebP).');
  const size = typeof b.size === 'number' && Number.isFinite(b.size) ? Math.round(b.size) : -1;
  if (size <= 0) throw new RecruitmentError('The file is empty.');
  if (size > MAX_FILE_MB * 1024 * 1024) throw new RecruitmentError(`A file can have at most ${MAX_FILE_MB} MB.`);
  return { name: b.fileName.trim(), mime, size };
}

/** How a file is shown on the card; null = no preview (DOC, RTF). */
export function previewKind(mime: string): 'pdf' | 'image' | 'office' | 'text' | null {
  if (mime === 'application/pdf') return 'pdf';
  if (mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp') return 'image';
  if (mime.includes('wordprocessingml') || mime.includes('opendocument.text')) return 'office';
  return mime === 'text/plain' ? 'text' : null;
}

/** The files in the order to show them: the CV before letters and other files, what has a preview first, then the newest. */
export function filesForPreview<T extends Pick<CandidateFile, 'name' | 'mime' | 'createdAt'>>(files: readonly T[]): T[] {
  const score = (f: T) => {
    const name = foldText(f.name).replace(/[^a-z]+/g, ' ');
    const cv = /\b(cv|resume|curriculum|zyciorys)\b/.test(name);
    const other = /\b(list|letter|cover|motywacyjny|certyfikat|certificate|dyplom|diploma|referencje|references)\b/.test(name);
    return (previewKind(f.mime) ? 4 : 0) + (cv ? 2 : other ? 0 : 1);
  };
  return [...files].sort((a, b) => score(b) - score(a) || b.createdAt.localeCompare(a.createdAt));
}

export function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} kB`;
}

// --- e-mails to join@ -----------------------------------------------------------------------------------------------

export interface MailFacts {
  subject: string | null;
  from: string | null;
  /** The Auto-Submitted header (RFC 3834), lower case, or null. */
  autoSubmitted: string | null;
  /** E-mail addresses of the company's accounts (lower case). */
  employees: ReadonlySet<string>;
}

/**
 * E-mails to join@ that are never an application: replies in a thread (also our own answers), automatic messages
 * (out of office, delivery failures, our auto-reply) and e-mails from the company's own accounts. A careers form of
 * the website may send from an address of our domain that is no one's account, so the domain alone is not enough.
 */
export function skippedMail(m: MailFacts): string | null {
  const from = (m.from ?? '').toLowerCase();
  if (/^(re|odp|aw|sv|vs|antw)\s*:/i.test((m.subject ?? '').trim())) return 'reply';
  if (m.autoSubmitted && m.autoSubmitted !== 'no') return 'automatic';
  if (/^(mailer-daemon|postmaster|no-?reply|do-not-reply)@/.test(from)) return 'automatic';
  if (m.employees.has(from)) return 'employee';
  return null;
}

/** The Message-IDs named in In-Reply-To or References (lowercase, with the angle brackets). */
export function messageIdsIn(header: string | null | undefined): string[] {
  return [...new Set((header ?? '').match(/<[^<>\s]+>/g)?.map((id) => id.toLowerCase()) ?? [])];
}

/** One header of a raw header block (folded lines joined), or null. */
export function headerValue(raw: string, name: string): string | null {
  const lines = raw.replace(/\r/g, '').split('\n');
  const out: string[] = [];
  let on = false;
  for (const line of lines) {
    if (/^[\t ]/.test(line)) {
      if (on) out.push(line.trim());
      continue;
    }
    on = line.toLowerCase().startsWith(`${name.toLowerCase()}:`);
    if (on) out.push(line.slice(name.length + 1).trim());
  }
  return out.length ? out.join(' ') : null;
}

const QUOTE_START = [
  /^on .{3,200}wrote:\s*$/i,
  /^w dniu .{3,200}(pisze|napisał\(a\)|napisała|napisał):\s*$/i,
  /^dnia .{3,200}(pisze|napisał\(a\)|napisała|napisał):\s*$/i,
  /^am .{3,200}schrieb .{0,200}:\s*$/i,
  /^-{2,}\s*(original message|wiadomość oryginalna|oryginalna wiadomość|ursprüngliche nachricht)\s*-{2,}\s*$/i,
  /^_{10,}\s*$/,
  /^(from|od):\s.*(@|<).*$/i,
];

/**
 * The new part of a reply: the quoted e-mail below it (">" lines, "On … wrote:", "W dniu … pisze:", the Outlook header)
 * is cut off. When nothing would be left, the whole text stays. At most 6000 characters, as in the table.
 */
export function replyText(text: string): string {
  const lines = text.replace(/\r/g, '').split('\n');
  const kept: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (QUOTE_START.some((re) => re.test(t))) break;
    if (t.startsWith('>')) continue;
    kept.push(line);
  }
  const clean = (value: string) => value.replace(/\n{3,}/g, '\n\n').trim();
  const fresh = clean(kept.join('\n'));
  return (fresh || clean(text)).slice(0, 6000);
}

/** The file parts of an e-mail worth keeping for a candidate (by name). */
export function keptAttachment(name: string, encodedSize: number): boolean {
  return Boolean(fileType(name)) && encodedSize * 0.75 <= MAX_FILE_MB * 1024 * 1024;
}

// --- the summary by Claude ------------------------------------------------------------------------------------------

/** What Claude reads from an application (structured output, SUMMARY_SCHEMA). */
export interface ApplicationReading {
  isApplication: boolean;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  appliedFor: string | null;
  /** The id of an open position from the list given, or null. */
  positionId: string | null;
  futureConsent: boolean;
  summary: CandidateSummary | null;
}

const nullable = (type: string) => ({ type: [type, 'null'] });

/** The JSON schema of Claude's answer (structured outputs: every field required, no extra fields). */
export const SUMMARY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['isApplication', 'fullName', 'email', 'phone', 'appliedFor', 'positionId', 'futureConsent', 'summary', 'education', 'languages', 'location', 'yearsExperience', 'fit'],
  properties: {
    isApplication: { type: 'boolean' },
    fullName: nullable('string'),
    email: nullable('string'),
    phone: nullable('string'),
    appliedFor: nullable('string'),
    positionId: nullable('string'),
    futureConsent: { type: 'boolean' },
    summary: nullable('string'),
    education: nullable('string'),
    languages: { type: 'array', items: { type: 'string' } },
    location: nullable('string'),
    yearsExperience: nullable('number'),
    fit: nullable('string'),
  },
} as const;

const str = (value: unknown, max: number) => (typeof value === 'string' && value.trim() ? value.replace(/\s+/g, ' ').trim().slice(0, max) : null);

/** Claude's answer checked and trimmed; anything odd becomes null (a person reads the CV anyway). */
export function readApplication(raw: unknown, positionIds: readonly string[]): ApplicationReading {
  const r = (raw ?? {}) as Record<string, unknown>;
  const email = str(r.email, 254)?.toLowerCase() ?? null;
  const phone = str(r.phone, 40);
  const summary = str(r.summary, 1200);
  const years = typeof r.yearsExperience === 'number' && Number.isFinite(r.yearsExperience) && r.yearsExperience >= 0 && r.yearsExperience < 60 ? Math.round(r.yearsExperience * 10) / 10 : null;
  return {
    isApplication: r.isApplication !== false,
    fullName: str(r.fullName, 120),
    email: email && EMAIL.test(email) ? email : null,
    phone: phone && /\d{6,}/.test(phone.replace(/\D/g, '')) ? phone : null,
    appliedFor: str(r.appliedFor, 200),
    positionId: typeof r.positionId === 'string' && positionIds.includes(r.positionId) ? r.positionId : null,
    futureConsent: r.futureConsent === true,
    summary: summary
      ? {
          summary,
          education: str(r.education, 300),
          languages: Array.isArray(r.languages) ? r.languages.map((l) => str(l, 40)).filter((l): l is string => Boolean(l)).slice(0, 8) : [],
          location: str(r.location, 120),
          yearsExperience: years,
          fit: str(r.fit, 600),
        }
      : null,
  };
}

/** The first sentence of a summary, for the list. */
export function headline(summary: CandidateSummary | null): string | null {
  if (!summary) return null;
  const first = summary.summary.match(/^.*?[.!?](\s|$)/)?.[0] ?? summary.summary;
  return first.trim().slice(0, 200);
}

/** The text of a DOCX's word/document.xml: paragraphs as lines, without the XML. */
export function docxText(xml: string): string {
  return xml
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// --- the list -------------------------------------------------------------------------------------------------------

/** Text for searching: lower case, without Polish and other accents ("Łukasz" finds "lukasz" and back). */
export const foldText = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l');

/** Whether a card matches every word of the search; a phone number matches with or without spaces and dashes. */
export function matchesSearch(c: Pick<CandidateListItem, 'fullName' | 'email' | 'phone' | 'positionTitle' | 'appliedFor'> & Partial<Pick<CandidateListItem, 'headline' | 'languages' | 'location' | 'searchText'>>, q: string): boolean {
  const words = foldText(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = foldText([c.fullName, c.email, c.phone, c.positionTitle, c.appliedFor, c.searchText ?? c.headline, c.location, ...(c.languages ?? [])].filter(Boolean).join(' '));
  const digits = (c.phone ?? '').replace(/\D/g, '');
  const digitsOf = (w: string) => (/^[+\d()\-.]+$/.test(w) ? w.replace(/\D/g, '') : '');
  return words.every((w) => hay.includes(w) || (digitsOf(w).length >= 3 && digits.includes(digitsOf(w))));
}

export const CANDIDATE_SORTS = ['newest', 'oldest', 'latest', 'name', 'rating', 'status'] as const;
export type CandidateSort = (typeof CANDIDATE_SORTS)[number];

export const CANDIDATE_SORT_LABELS: Record<CandidateSort, string> = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  latest: 'Latest application',
  name: 'Name A–Z',
  rating: 'Rating (Yes → No)',
  status: 'Status (New → Rejected)',
};

/** Cards in the chosen order; ties go newest first, so the order never jumps. */
export function sortCandidates<T extends Pick<CandidateListItem, 'fullName' | 'email' | 'rating' | 'status' | 'receivedAt' | 'lastReceivedAt'>>(items: readonly T[], sort: CandidateSort): T[] {
  const rank = (rating: number | null) => MARK_VALUES[markOf(rating) ?? 'no'] * (rating ? 1 : 0);
  const newest = (a: T, b: T) => b.receivedAt.localeCompare(a.receivedAt);
  const by: Record<CandidateSort, (a: T, b: T) => number> = {
    newest,
    oldest: (a, b) => -newest(a, b),
    latest: (a, b) => (b.lastReceivedAt ?? b.receivedAt).localeCompare(a.lastReceivedAt ?? a.receivedAt),
    name: (a, b) => candidateName(a).localeCompare(candidateName(b), 'pl', { sensitivity: 'base' }),
    rating: (a, b) => rank(b.rating) - rank(a.rating),
    status: (a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status),
  };
  return [...items].sort((a, b) => by[sort](a, b) || newest(a, b));
}

export const isCandidateSort = (value: unknown): value is CandidateSort => CANDIDATE_SORTS.includes(value as CandidateSort);

/** A candidate's name for people: the name, the e-mail, or "Unknown candidate". */
export const candidateName = (c: Pick<CandidateListItem, 'fullName' | 'email'>) => c.fullName || c.email || 'Unknown candidate';

// --- one card per person (stage 2, owner's decision of 13.12.2026) ---------------------------------------------------

/** The facts of a card that decide how two cards of one person become one. */
export interface MergeFacts {
  receivedAt: string;
  lastReceivedAt: string | null;
  applications: number;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  appliedFor: string | null;
  positionId: string | null;
  rating: number | null;
  futureConsent: boolean;
  consentByPerson: boolean;
  status: CandidateStatus;
  closedAt: string | null;
}

const later = (a: string, b: string) => (Date.parse(a) >= Date.parse(b) ? a : b);
export const lastApplied = (c: { receivedAt: string; lastReceivedAt: string | null }) => (c.lastReceivedAt ? later(c.lastReceivedAt, c.receivedAt) : c.receivedAt);

/**
 * The changes (database columns) of the card that stays when `source` is merged into it: the e-mails are counted,
 * empty details are filled from the other card, the higher rating and any consent stay. A person rejected before who
 * applied again starts anew (New, without the old rating), and the time to keep the data counts from the latest application.
 */
export function mergePatch(kept: MergeFacts, source: MergeFacts, sourceHasFiles: boolean): Record<string, unknown> {
  const last = later(lastApplied(kept), lastApplied(source));
  const patch: Record<string, unknown> = {
    applications: kept.applications + source.applications,
    last_received_at: last === kept.receivedAt ? null : last,
    future_consent: kept.futureConsent || source.futureConsent,
    consent_by_person: kept.consentByPerson || source.consentByPerson,
    warned_at: null,
  };
  if (!kept.fullName && source.fullName) patch.full_name = source.fullName;
  if (!kept.email && source.email) patch.email = source.email;
  if (!kept.phone && source.phone) patch.phone = source.phone;
  if (!kept.appliedFor && source.appliedFor) patch.applied_for = source.appliedFor;
  if (!kept.positionId && source.positionId) patch.position_id = source.positionId;
  if (source.rating && (!kept.rating || source.rating > kept.rating)) patch.rating = source.rating;
  // The card that stays is the older one, but the team may have worked on the other (30.12.2026: an older application
  // from Pracuj.pl and a later e-mail to join@): its status stays.
  // So does the status of the higher rating, which is the one that stays (31.12.2026: No = Rejected, Yes = Screening).
  const better = kept.status === 'rejected' && source.status !== 'new' && source.status !== 'rejected' && (source.rating ?? 0) > (kept.rating ?? 0);
  const [worked, other] = (kept.status === 'new' && source.status !== 'new') || better ? [source, kept] : [kept, source];
  const again = worked.status === 'rejected' && worked.closedAt && Date.parse(lastApplied(other)) > Date.parse(worked.closedAt);
  // New = nobody has rated this application yet.
  if (again) patch.rating = other.rating;
  if (again && worked === kept) {
    patch.status = 'new';
    patch.closed_at = null;
  } else if (!again && worked === source) {
    patch.status = source.status;
    patch.closed_at = source.closedAt;
  }
  // The newest CV is read again, so the summary is of the person as they are now.
  if (sourceHasFiles) patch.summary_state = 'pending';
  return patch;
}

/** Most characters of `message` a card keeps (the column's check). */
export const MESSAGE_MAX = 20_000;

/**
 * The text of the kept card after a merge: its own e-mail, then the other card's e-mail under a line with its date,
 * sender and subject, so nothing the person wrote (a consent, a cover letter) is lost. Cut to MESSAGE_MAX.
 */
export function mergedMessage(kept: string | null, source: { receivedAt: string; from: string | null; subject: string | null; message: string | null }): string | null {
  const text = source.message?.trim();
  if (!text) return kept;
  const date = Number.isNaN(Date.parse(source.receivedAt)) ? source.receivedAt : new Date(source.receivedAt).toISOString().slice(0, 10);
  const head = ['--- E-mail of', date, source.from ? `from ${source.from}` : null, source.subject ? `(${source.subject})` : null].filter(Boolean).join(' ') + ' ---';
  const joined = kept?.trim() ? `${kept.trim()}\n\n${head}\n${text}` : `${head}\n${text}`;
  return joined.slice(0, MESSAGE_MAX);
}

/** The key of one person among the applications: the e-mail address, lower case (null: cannot be matched). */
export const personKey = (email: string | null | undefined) => (email && email.trim() ? email.trim().toLowerCase() : null);

/** The same name written the same way (case, accents and spaces aside): a hint for a person, never merged alone. */
export const sameName = (a: string | null, b: string | null) => {
  const norm = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').toLowerCase().replace(/\s+/g, ' ').trim();
  return Boolean(a && b && norm(a) && norm(a) === norm(b));
};

/** The same phone number (the last 9 digits, so with or without +48): also only a hint. */
export const samePhone = (a: string | null, b: string | null) => {
  const [x, y] = [a, b].map((p) => (p ?? '').replace(/\D/g, '').slice(-9));
  return x.length === 9 && x === y;
};

// --- answers from templates ------------------------------------------------------------------------------------------

export const TEMPLATE_FIELDS = ['{first_name}', '{position}', '{sender}'] as const;

/** The first name for "Hi {first_name}": the first word of the name, or "there" / empty. */
export function firstName(fullName: string | null): string {
  const first = (fullName ?? '').trim().split(/\s+/)[0] ?? '';
  return first.length > 1 ? first : '';
}

/** The position's title for a letter, without the place in brackets: "Junior Trader (Lublin)" → "Junior Trader". */
export const positionForLetter = (title: string | null) => (title ? title.replace(/\s*\([^)]*\)\s*$/, '').trim() || title : null);

/**
 * A template filled in for one candidate. Without a known position {position} stays, so the person writes it in
 * (an e-mail with a field in braces is not sent, `unfilledFields`).
 */
export function fillTemplate(
  text: string,
  facts: { fullName: string | null; position: string | null; sender: string; interview?: { date: string; time: string; place: string; link?: string | null } | null },
): string {
  const name = firstName(facts.fullName);
  let out = text.replace(/Hi \{first_name\},/g, name ? `Hi ${name},` : 'Hello,').replace(/\{first_name\}/g, name);
  if (facts.position) out = out.replace(/\{position\}/g, facts.position);
  // Stage 3 (13.12.2026): the details of the candidate's next interview, when there is one.
  if (facts.interview) {
    out = out
      .replace(/\{interview_date\}/g, facts.interview.date)
      .replace(/\{interview_time\}/g, facts.interview.time)
      .replace(/\{interview_place\}/g, facts.interview.place);
    // The link for the candidate to confirm or ask for another time (stage 3b): only the server knows it.
    if (facts.interview.link) out = out.replace(/\{interview_confirm_link\}/g, facts.interview.link);
  }
  return out.replace(/\{sender\}/g, facts.sender);
}

/** The template fields still in a text (to be filled in before sending). */
export const unfilledFields = (text: string) => [...new Set(text.match(/\{(first_name|position|sender|interview_date|interview_time|interview_place|interview_confirm_link)\}/g) ?? [])];

/** Filled in by the server when the e-mail goes out (the browser does not know the link). */
export const SERVER_FIELDS: readonly string[] = ['{interview_confirm_link}'];

/** The fields the person must still fill in before sending (the server fills SERVER_FIELDS). */
export const missingBeforeSending = (text: string) => unfilledFields(text).filter((f) => !SERVER_FIELDS.includes(f));

/** A template as typed in Settings. */
export function cleanTemplate(body: unknown): Omit<MailTemplate, 'id'> {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = text(b.name, 80, 'The name');
  if (!name) throw new RecruitmentError('Enter the name of the template.');
  const mail = cleanMail(b);
  const setsStatus = b.setsStatus === null || b.setsStatus === undefined || b.setsStatus === '' ? null : b.setsStatus;
  if (setsStatus !== null && (!isStatus(setsStatus) || setsStatus === 'new')) throw new RecruitmentError('Choose the status the template sets.');
  return { name, ...mail, setsStatus };
}

/** The subject and text of an e-mail to a candidate. */
export function cleanMail(body: unknown): { subject: string; body: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const subject = text(b.subject, 200, 'The subject');
  if (!subject) throw new RecruitmentError('Enter the subject.');
  if (typeof b.body !== 'string' || !b.body.trim()) throw new RecruitmentError('Write the e-mail.');
  const content = b.body.replace(/\r/g, '').trim();
  if (content.length > 6000) throw new RecruitmentError('An e-mail can have at most 6000 characters.');
  return { subject, body: content };
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Web addresses in (already escaped) text become links: the candidate's confirmation link must be clickable. */
const linkify = (html: string) => html.replace(/https:\/\/[^\s<]+[^\s<.,;:!?)]/g, (url) => `<a href="${url}" style="color:#cc1f1f;font-weight:bold">${url}</a>`);

/**
 * The HTML of an e-mail to a candidate: the text in paragraphs, the logo above, the sender's signature (its HTML,
 * shared/signatureProfile.ts) and the privacy note below.
 */
export function mailHtml(content: string, logoUrl: string, signatureHtml?: string | null): string {
  const paragraphs = content
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${linkify(escapeHtml(p)).replace(/\n/g, '<br>')}</p>`)
    .join('');
  return `<!doctype html><html><body style="margin:0;background:#f5f5f5;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f5;padding:24px 0"><tr><td align="center"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid #eeeeee;border-radius:8px"><tr><td style="padding:24px 32px 8px"><img src="${escapeHtml(logoUrl)}" width="150" height="29" alt="Nutri Partners" style="display:block;border:0"></td></tr><tr><td style="padding:16px 32px 8px;font-size:15px;line-height:1.55">${paragraphs}</td></tr>${signatureHtml ? `<tr><td style="padding:4px 32px 20px">${signatureHtml}</td></tr>` : ''}<tr><td style="padding:12px 32px 24px;border-top:1px solid #eeeeee;font-size:12px;line-height:1.5;color:#777777">Nutri Partners · <a href="https://nutripartners.co" style="color:#cc1f1f;text-decoration:none">nutripartners.co</a> · <a href="https://nutripartners.co/privacy-policy" style="color:#cc1f1f;text-decoration:none">Privacy Policy</a></td></tr></table></td></tr></table></body></html>`;
}
