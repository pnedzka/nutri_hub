// A company mailbox on dhosting, created together with a new account (User management → Add user, 13.12.2026,
// owner's decision; rules in shared/companyMailbox.ts, README "Uprawnienia"). Uses the same API account as the
// out-of-office replies (api/_lib/awayMail.ts): production only, so dev never creates real mailboxes.
//
// The start password is made here, returned once to the administrator who created the account (and, with a phone
// number, sent by dhosting in a text message). It is never saved, logged or sent to Sentry.

import { randomInt } from 'node:crypto';
import { canEditProfiles } from '../../shared/access.js';
import { ADMINISTRATION } from '../../shared/dashboard.js';
import { isUuid } from '../../shared/profile.js';
import {
  dhostingPhone,
  formatMb,
  inCompanyDomain,
  mailboxErrorText,
  mailboxSize,
  needsAdminConsent,
  answerShape,
  parseMailboxInfo,
  sizeChanger,
  sizeLabel,
  usageLevel,
  usedPercent,
  ADMINISTRATION_MAX_GB,
  DEFAULT_MAILBOX_SIZE,
  FULL_PERCENT,
  type CompanyMailboxAnswer,
  type MailboxSize,
  type MailboxUsage,
  type UsageLevel,
} from '../../shared/companyMailbox.js';
import { requireUser } from './auth.js';
import { dhostingConfig, type DhostingConfig } from './awayMail.js';
import { appUrl, handle, HttpError, json, readJson } from './http.js';
import { logError } from './monitoring.js';
import { notify, resolveTodos, type Recipient } from './notifications.js';
import { logProfileEvent } from './profiles.js';
import { db } from './supabase.js';

/** The domains where Add user can create a mailbox: none outside production or without the API account. */
export const mailboxDomains = (vars: Record<string, string | undefined> = process.env): string[] =>
  dhostingConfig(vars) ? (vars.MAILBOX_DOMAINS?.trim() || 'nutripartners.co').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean) : [];

/** A start password: 16 characters with upper and lower case, digits and a sign, without look-alikes. */
export function mailboxPassword(pick: (max: number) => number = randomInt): string {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#%*-_+'];
  const all = sets.join('');
  const chars = sets.map((set) => set[pick(set.length)]);
  while (chars.length < 16) chars.push(all[pick(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export interface CreateMailboxBody {
  MailboxName: string;
  Password: string;
  mailboxDescription: string;
  PhoneNumber?: string;
  SendSms?: boolean;
  Quota?: number;
  mailboxQuotaUnlimited?: boolean;
}

/**
 * The body of /email/createMailbox: a text message with the password when there is a phone; the size in GB (Quota,
 * 1.0 = 1 GB; 5 GB by default) or unlimited within the plan.
 */
export function createMailboxBody(email: string, password: string, description: string, phone: string | null, size: MailboxSize = DEFAULT_MAILBOX_SIZE): CreateMailboxBody {
  const body: CreateMailboxBody = { MailboxName: email, Password: password, mailboxDescription: description.slice(0, 100) };
  if (phone) Object.assign(body, { PhoneNumber: phone, SendSms: true });
  if (size === 'unlimited') body.mailboxQuotaUnlimited = true;
  else Object.assign(body, { Quota: Number(size), mailboxQuotaUnlimited: false });
  return body;
}

/** The dhosting error code in an answer ("120460"), or null. */
export const dhostingErrorCode = (text: string) => text.match(/\b(12\d{4})\b/)?.[1] ?? null;

async function call(config: DhostingConfig, method: string, path: string, body: unknown, fetcher: typeof fetch): Promise<{ ok: boolean; status: number; text: string }> {
  const response = await fetcher(`${config.url}${path}`, {
    method,
    headers: {
      authorization: `Basic ${Buffer.from(`${config.user}:${config.password}`).toString('base64')}`,
      accept: 'application/json',
      'content-type': 'application/json',
      'accept-language': 'pl',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  return { ok: response.ok, status: response.status, text: await response.text().catch(() => '') };
}

/** The mailbox is already on the list of its domain (the answer names it, with or without the domain). */
export function listHasMailbox(text: string, email: string): boolean {
  const lower = text.toLowerCase();
  const [local] = email.toLowerCase().split('@');
  return lower.includes(`"${email.toLowerCase()}"`) || lower.includes(`"${local}"`);
}

export type MailboxResult = { status: 'created'; password: string; sms: boolean } | { status: 'exists' };

/**
 * Creates the mailbox, or says it already exists. Throws HttpError (502) with words for the administrator when
 * dhosting refuses, before the account is made, so the administrator can simply try again.
 */
export async function createCompanyMailbox(
  input: { email: string; fullName: string | null; phone: string; description?: string; size?: MailboxSize },
  fetcher: typeof fetch = fetch,
): Promise<MailboxResult> {
  const config = dhostingConfig();
  const domains = mailboxDomains();
  if (!config || !domains.length) throw new HttpError(400, 'Company mailboxes can be created only in the production Intranet.');
  const email = input.email.trim().toLowerCase();
  if (!inCompanyDomain(email, domains)) throw new HttpError(400, `A company mailbox needs an address in ${domains.join(', ')}.`);
  const phone = input.phone.trim() ? dhostingPhone(input.phone) : null;
  if (input.phone.trim() && !phone) throw new HttpError(400, 'Enter the mobile number with the country code, for example +48 600 100 200.');

  const list = await call(config, 'POST', '/email/getMailboxList', { Domain: email.split('@')[1] }, fetcher).catch((e) => {
    logError('companyMailbox.list', e);
    throw new HttpError(502, 'dhosting did not answer. Try again in a moment.');
  });
  if (!list.ok) {
    logError('companyMailbox.list', new Error(`dhosting getMailboxList: HTTP ${list.status}`), { code: dhostingErrorCode(list.text) });
    throw new HttpError(502, 'dhosting did not answer. Try again in a moment.');
  }
  if (listHasMailbox(list.text, email)) return { status: 'exists' };

  const password = mailboxPassword();
  const created = await call(config, 'POST', '/email/createMailbox', createMailboxBody(email, password, input.description?.trim() || input.fullName || email, phone, input.size ?? DEFAULT_MAILBOX_SIZE), fetcher).catch((e) => {
    logError('companyMailbox.create', e);
    throw new HttpError(502, 'dhosting did not answer. Try again in a moment.');
  });
  if (!created.ok) {
    const code = dhostingErrorCode(created.text);
    logError('companyMailbox.create', new Error(`dhosting createMailbox: HTTP ${created.status}`), { code });
    throw new HttpError(502, `${mailboxErrorText(code)} The account was not created.`);
  }
  return { status: 'created', password, sms: Boolean(phone) };
}

// --- How full a company mailbox is, and its size (14.12.2026, owner: warn the person and Administration) ---
//
//   GET /api/people?resource=company-mailbox[&user=<id>] → CompanyMailboxAnswer   own mailbox; anyone's: admins and "Edit user profiles"
//   PUT /api/people?resource=company-mailbox  body { user, size } → CompanyMailboxAnswer   new size on dhosting: admins any,
//       Administration up to 10 GB, above that a request (mailbox_size_requests) for an administrator
//   PUT /api/people?resource=company-mailbox  body { user, decision: 'approve' | 'reject' } → CompanyMailboxAnswer   (admins)

export const isCompanyMailboxRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'company-mailbox';

const loggedShapes = new Set<string>();

/** The usage of a mailbox from dhosting, or null when dhosting did not answer or said nothing about the size. */
export async function mailboxUsage(email: string, fetcher: typeof fetch = fetch): Promise<MailboxUsage | null> {
  const config = dhostingConfig();
  if (!config) return null;
  const answer = await call(config, 'POST', '/email/getMailboxInformation', { MailboxName: email }, fetcher);
  if (!answer.ok) {
    logError('companyMailbox.info', new Error(`dhosting getMailboxInformation: HTTP ${answer.status}`), { code: dhostingErrorCode(answer.text) });
    return null;
  }
  const usage = parseMailboxInfo(answer.text);
  if (!usage || usage.usedMb === null) {
    // The documentation has no example answer: the shape (names and kinds, never the values) shows what to read. Once
    // per shape and server, because the daily check asks about every mailbox.
    const shape = answerShape(answer.text);
    if (!loggedShapes.has(shape)) {
      loggedShapes.add(shape);
      logError('companyMailbox.info', new Error('dhosting getMailboxInformation: size not found in the answer'), { shape });
    }
  }
  return usage;
}

/** The body of /email/changeMailboxQuota (-1 = no own limit within the plan). */
export const quotaBody = (email: string, size: MailboxSize) => ({ MailboxName: email, Quota: size === 'unlimited' ? -1 : Number(size) });

/** Sets a new size on dhosting; HttpError 502 with words for the administrator when it refuses. */
export async function changeMailboxQuota(email: string, size: MailboxSize, fetcher: typeof fetch = fetch): Promise<void> {
  const config = dhostingConfig();
  if (!config) throw new HttpError(400, 'Mailbox sizes can be changed only in the production Intranet.');
  const answer = await call(config, 'PUT', '/email/changeMailboxQuota', quotaBody(email, size), fetcher).catch((e) => {
    logError('companyMailbox.quota', e);
    throw new HttpError(502, 'dhosting did not answer. Try again in a moment.');
  });
  if (!answer.ok) {
    const code = dhostingErrorCode(answer.text);
    logError('companyMailbox.quota', new Error(`dhosting changeMailboxQuota: HTTP ${answer.status}`), { code });
    throw new HttpError(502, code === '120460' ? 'This size is over what the mail plan has left (dhosting limit).' : 'dhosting could not change the size.');
  }
}

type Viewer = Awaited<ReturnType<typeof requireUser>> & { department: string | null };

async function viewerOf(request: Request): Promise<Viewer> {
  const viewer = await requireUser(request);
  const { data, error } = await db().from('profiles').select('department').eq('id', viewer.id).maybeSingle();
  if (error) throw error;
  return { ...viewer, department: (data?.department as string | null) ?? null };
}

async function targetOf(viewer: Viewer, userId: unknown): Promise<{ id: string; email: string; name: string }> {
  if (userId === undefined || userId === null || userId === '' || userId === viewer.id) return { id: viewer.id, email: viewer.email, name: viewer.full_name || viewer.email };
  if (!isUuid(userId)) throw new HttpError(400, 'User ID is invalid.');
  if (!canEditProfiles(viewer)) throw new HttpError(403, 'You can see only your own mailbox.');
  const { data, error } = await db().from('profiles').select('id, email, full_name').eq('id', userId).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, 'This account no longer exists.');
  return { id: String(data.id), email: String(data.email ?? ''), name: String(data.full_name || data.email || '') };
}

async function openRequest(userId: string): Promise<{ id: string; size: MailboxSize; requestedById: string | null; requestedBy: string; at: string } | null> {
  const { data, error } = await db().from('mailbox_size_requests').select('id, size, requested_by, created_at').eq('user_id', userId).eq('status', 'pending').maybeSingle();
  if (error) throw error;
  if (!data) return null;
  let requestedBy = 'Administration';
  if (data.requested_by) {
    const { data: who } = await db().from('profiles').select('full_name, email').eq('id', data.requested_by).maybeSingle();
    requestedBy = String(who?.full_name || who?.email || requestedBy);
  }
  return { id: String(data.id), size: mailboxSize(data.size), requestedById: (data.requested_by as string | null) ?? null, requestedBy, at: String(data.created_at) };
}

async function answerFor(viewer: Viewer, target: { id: string; email: string }): Promise<CompanyMailboxAnswer> {
  const email = target.email.trim().toLowerCase();
  const available = inCompanyDomain(email, mailboxDomains());
  const changer = sizeChanger(viewer);
  const ownOnly = target.id === viewer.id && changer !== 'admin';
  const request = available && !ownOnly ? await openRequest(target.id) : null;
  return {
    available,
    email,
    usage: available ? await mailboxUsage(email).catch((e) => (logError('companyMailbox.info', e), null)) : null,
    // Administration does not set its own size; an administrator does.
    canChange: available && Boolean(changer) && !(changer === 'administration' && target.id === viewer.id),
    maxSize: changer === 'administration' ? (String(ADMINISTRATION_MAX_GB) as MailboxSize) : null,
    pending: request ? { size: request.size, requestedBy: request.requestedBy, at: request.at } : null,
    canDecide: available && changer === 'admin',
  };
}

export function companyMailboxGet(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await viewerOf(request);
    const target = await targetOf(viewer, new URL(request.url).searchParams.get('user') ?? undefined);
    return json(await answerFor(viewer, target));
  });
}

/** Sets the size on dhosting, logs it and closes an open request (approved when it asked for this size). */
async function applySize(viewer: Viewer, target: { id: string; email: string }, size: MailboxSize, open: Awaited<ReturnType<typeof openRequest>>): Promise<void> {
  await changeMailboxQuota(target.email, size);
  await logProfileEvent(target.id, viewer.id, 'mailbox-size', { size });
  if (open) {
    const status = open.size === size ? 'approved' : 'replaced';
    const { error } = await db().from('mailbox_size_requests').update({ status, decided_by: viewer.id, decided_at: new Date().toISOString() }).eq('id', open.id);
    if (error) throw error;
    await resolveTodos(`mailbox-size:${target.id}`, { name: viewer.full_name || viewer.email });
  }
}

export function companyMailboxPut(request: Request): Promise<Response> {
  return handle(async () => {
    const body = await readJson<{ user?: unknown; size?: unknown; decision?: unknown }>(request);
    const viewer = await viewerOf(request);
    const changer = sizeChanger(viewer);
    if (!changer) throw new HttpError(403, 'Only administrators and Administration change mailbox sizes.');
    const target = await targetOf(viewer, body.user);
    if (!inCompanyDomain(target.email, mailboxDomains())) throw new HttpError(400, 'This account has no company mailbox on dhosting.');
    if (changer === 'administration' && target.id === viewer.id) throw new HttpError(403, 'An administrator changes the size of your own mailbox.');
    const open = await openRequest(target.id);
    const baseUrl = appUrl(request);

    if (body.decision !== undefined) {
      if (changer !== 'admin') throw new HttpError(403, 'Only administrators approve bigger mailboxes.');
      if (!open) throw new HttpError(409, 'There is no request waiting for this mailbox.');
      if (body.decision === 'approve') await applySize(viewer, target, open.size, open);
      else if (body.decision === 'reject') {
        const { error } = await db().from('mailbox_size_requests').update({ status: 'rejected', decided_by: viewer.id, decided_at: new Date().toISOString() }).eq('id', open.id);
        if (error) throw error;
        await logProfileEvent(target.id, viewer.id, 'mailbox-size-rejected', { size: open.size });
        await resolveTodos(`mailbox-size:${target.id}`, { name: viewer.full_name || viewer.email });
      } else throw new HttpError(400, 'Choose approve or reject.');
      if (open.requestedById) {
        const { data: asker } = await db().from('profiles').select('id, email, full_name').eq('id', open.requestedById).maybeSingle();
        if (asker)
          await notify(baseUrl, {
            module: 'mailbox',
            kind: body.decision === 'approve' ? 'mailbox.size-approved' : 'mailbox.size-rejected',
            to: [{ id: String(asker.id), email: String(asker.email ?? ''), name: String(asker.full_name || asker.email || '') }],
            actorId: viewer.id,
            title: `${body.decision === 'approve' ? 'Approved' : 'Not approved'}: ${sizeLabel(open.size)} mailbox for ${target.name}`,
            body: `${viewer.full_name || viewer.email} ${body.decision === 'approve' ? 'approved' : 'did not approve'} the bigger mailbox ${target.email}.`,
            link: `/users/${target.id}`,
          });
      }
      return json(await answerFor(viewer, target));
    }

    const size = mailboxSize(body.size);
    if (changer === 'admin' || !needsAdminConsent(size)) {
      await applySize(viewer, target, size, open);
      return json(await answerFor(viewer, target));
    }
    // Administration asks for more than 10 GB: a request for an administrator (a newer one replaces the open one).
    if (open) {
      const { error } = await db().from('mailbox_size_requests').update({ status: 'replaced', decided_by: viewer.id, decided_at: new Date().toISOString() }).eq('id', open.id);
      if (error) throw error;
      await resolveTodos(`mailbox-size:${target.id}`, null);
    }
    const { error } = await db().from('mailbox_size_requests').insert({ user_id: target.id, size, requested_by: viewer.id });
    if (error) throw error;
    await logProfileEvent(target.id, viewer.id, 'mailbox-size-request', { size });
    const { data: admins, error: adminError } = await db().from('profiles').select('id, email, full_name').eq('role', 'admin').is('deactivated_at', null);
    if (adminError) throw adminError;
    const asker = viewer.full_name || viewer.email;
    await notify(baseUrl, {
      module: 'mailbox',
      kind: 'mailbox.size-request',
      to: (admins ?? []).map((a) => ({ id: String(a.id), email: String(a.email ?? ''), name: String(a.full_name || a.email || '') })),
      actorId: viewer.id,
      title: `${asker} asks for a ${sizeLabel(size)} mailbox for ${target.name}`,
      body: `Above ${ADMINISTRATION_MAX_GB} GB an administrator approves. Approve or reject it in User management → Edit.`,
      link: `/users/${target.id}`,
      subject: `mailbox-size:${target.id}`,
      email: {
        module: 'Poczta',
        title: `Większa skrzynka dla ${target.name}`,
        lead: `${asker} prosi o skrzynkę ${size === 'unlimited' ? 'bez limitu (w ramach planu)' : `${size} GB`} dla ${target.name} (${target.email}).`,
        todo: `Powyżej ${ADMINISTRATION_MAX_GB} GB potrzebna jest zgoda administratora: zatwierdź albo odrzuć w User management → Edit.`,
        button: 'Otwórz konto',
      },
    });
    return json(await answerFor(viewer, target));
  });
}

/** The bell and e-mail (Nutri APEX) of a warning, for the person themselves or for Administration. */
export function usageNotice(level: Exclude<UsageLevel, 'ok'>, usage: MailboxUsage, person: { name: string; email: string }, forOwner: boolean) {
  const percent = usedPercent(usage) ?? 0;
  const used = formatMb(usage.usedMb ?? 0);
  const quota = formatMb(usage.quotaMb ?? 0);
  const full = level === 'full';
  const next = full ? 'Gdy skrzynka się zapełni, nowe wiadomości nie będą dochodzić.' : `Przy ${FULL_PERCENT}% przyjdzie kolejne ostrzeżenie.`;
  const details: [string, string][] = [
    ['Skrzynka', person.email],
    ['Zajęte', `${used} z ${quota} (${percent}%)`],
  ];
  if (forOwner)
    return {
      title: full ? `Your mailbox is almost full: ${percent}%` : `Your mailbox is filling up: ${percent}%`,
      body: `${person.email}: ${used} of ${quota} used. Delete old e-mails with large attachments, or ask Administration for a bigger mailbox.`,
      email: {
        module: 'Poczta',
        title: full ? 'Twoja skrzynka jest prawie pełna' : 'Twoja skrzynka się zapełnia',
        lead: `Twoja skrzynka zajmuje już ${percent}% miejsca. ${next}`,
        todo: 'Usuń stare wiadomości z dużymi załącznikami (także z Wysłanych i Kosza) albo poproś administrację o większą skrzynkę.',
        details,
        button: 'Otwórz mój profil',
      },
    };
  return {
    title: `${full ? 'Almost full' : 'Filling up'}: mailbox of ${person.name} (${percent}%)`,
    body: `${person.email}: ${used} of ${quota} used. An administrator changes the size in User management → Edit.`,
    email: {
      module: 'Poczta',
      title: `Skrzynka ${person.name}: ${percent}% zajęte`,
      lead: `Skrzynka ${person.name} zajmuje już ${percent}% miejsca. ${next}`,
      todo: 'Daj znać tej osobie albo poproś administratora o większą skrzynkę (User management → Edit).',
      details,
      button: 'Otwórz konto',
    },
  };
}

/** How long a warning of the same level is not repeated. */
const REPEAT_DAYS = 7;

/**
 * The daily check (api/_lib/daily.ts, working days): every active account in the company domains; from WARN_PERCENT
 * a bell and an e-mail to the person and to Administration (department), administrators only the bell. The same level
 * again after REPEAT_DAYS; going up to "full" warns at once.
 */
export async function mailboxWarnings(baseUrl: string, fetcher: typeof fetch = fetch): Promise<number> {
  const domains = mailboxDomains();
  if (!domains.length) return 0;
  const { data, error } = await db().from('profiles').select('id, email, full_name, role, department').is('deactivated_at', null);
  if (error) throw error;
  const people = (data ?? []).map((row) => ({
    id: String(row.id),
    email: String(row.email ?? '').toLowerCase(),
    name: (row.full_name as string | null)?.trim() || String(row.email ?? ''),
    role: row.role === 'admin' ? 'admin' : 'user',
    department: (row.department as string | null) ?? null,
  }));
  const administration = people.filter((p) => p.department === ADMINISTRATION);
  const admins = people.filter((p) => p.role === 'admin');
  const office: Recipient[] = [...administration, ...admins];
  const since = new Date(Date.now() - REPEAT_DAYS * 86_400_000).toISOString();
  const { data: recent, error: recentError } = await db().from('notifications').select('subject, kind').eq('module', 'mailbox').like('kind', 'mailbox.usage-%').gte('created_at', since);
  if (recentError) throw recentError;
  const warned = new Set((recent ?? []).map((r) => `${r.subject}|${r.kind}`));

  let sent = 0;
  for (const person of people.filter((p) => inCompanyDomain(p.email, domains))) {
    const usage = await mailboxUsage(person.email, fetcher).catch((e) => (logError('daily.mailboxUsage', e), null));
    const level = usageLevel(usage);
    if (!usage || !level || level === 'ok') continue;
    const kind = `mailbox.usage-${level}`;
    const subject = `company-mailbox:${person.id}`;
    if (warned.has(`${subject}|${kind}`)) continue;
    const own = usageNotice(level, usage, person, true);
    await notify(baseUrl, {
      module: 'mailbox',
      kind,
      to: [person],
      title: own.title,
      body: own.body,
      link: '/profile',
      subject,
      email: own.email,
    });
    const forOffice = usageNotice(level, usage, person, false);
    await notify(baseUrl, {
      module: 'mailbox',
      kind,
      to: office.filter((r) => r.id !== person.id),
      title: forOffice.title,
      body: forOffice.body,
      link: `/users/${person.id}`,
      subject,
      email: forOffice.email,
      emailTo: administration.map((p) => p.id),
    });
    sent++;
  }
  return sent;
}
