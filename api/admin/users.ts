// User accounts (administrator only; GET and PATCH of the name, manager, start date and buddy also for "Edit user profiles",
// canEditProfiles in shared/access.ts). There is no public sign-up: an administrator creates every account, or someone
// with the "Create user accounts" permission (POST and `?resource=new-user` only: the whole Add user wizard, but only
// users with apps they have themselves, newAccountProblem in shared/access.ts; owner's decision of 13.12.2026).
//
// By default a new account gets an invitation e-mail with a link to set the password (see _lib/mail.ts). A start
// password set by the administrator remains as a fallback.
//
// `apps` is the list of apps the person may use (ids from shared/access.ts); administrators may use every app.
//
// Contact details (job title, phones, office, photo) are saved with PATCH /api/people, by the person or an
// administrator; every change of an account is noted in its history (profile_events).
//
//   GET   /api/admin/users              → { users: (Profile & { created_at, documents, status, last_sign_in_at, profile })[] }
//   GET   /api/admin/users?history=<id> → { events: ProfileEvent[] }
//   GET   /api/admin/users?resource=new-user → { mailboxDomains, knowledgeBase, microsoftDomains, microsoftAccountDomain }   what the Add user wizard may offer
//   GET   /api/admin/users?resource=new-user-microsoft → { licenses: MicrosoftLicense[] }   for its Microsoft 365 step
//   POST  /api/admin/users   body { email, fullName?, role?, apps?, invite?, password?, managerId?, startDate?, buddyId?,
//                                   profile?: { jobTitle?, department?, mobile?, officeId? },
//                                   mailbox?: { phone?, description?, size?, knowledgeBase? }, microsoft?: { license? }, hubspot?: boolean, leave?: { annualDays, firstYearDays },
//                                   signature?: SignatureChoices, onboardingId?, laptop?: 'mac' | 'none' }
//                            → { user, invited, mailbox: { status: 'created', password, sms } | { status: 'exists' } | null,
//                                knowledgeBase: KnowledgeBaseResult | null, microsoft: MicrosoftResult | null,
//                                hubspot: 'requested' | 'exists' | 'failed' | null,   the to-do for who creates HubSpot accounts
//                                onboarding: the id of the person's onboarding list | 'failed' | null,   (api/_lib/onboarding.ts)
//                                leave: whether the days of leave were saved | null }
//
// `mailbox.knowledgeBase: true` connects the new dhosting mailbox to the knowledge base with its new password (as under
// Edit → Mailbox in the knowledge base); a failure there does not undo the account.
//   PATCH /api/admin/users   body { id, role?, fullName?, apps?, password?, sendLink?, active?, managerId?, startDate?, buddyId?, resetMfa? } → { user, sent? }
//
// `resetMfa: true` removes the person's authenticators (two-step verification, shared/mfa.ts), e.g. after a lost phone:
// an administrator then sets up a new one at the next sign-in, anyone else may turn it on again in My profile.
//
// `managerId` is the person's manager (profiles.manager_id, set only by administrators; null = none): approves their
// leave (api/_lib/leave.ts). `startDate` (YYYY-MM-DD) is the first day at work and `buddyId` the colleague who helps in the
// first weeks (profiles.start_date, buddy_id; null = none), changed by the same people as the manager.
//   DELETE /api/admin/users  body { id } → { deleted: email }
//
// `active: false` deactivates an account (someone who left): it is banned in Supabase Auth, cannot sign in and is
// hidden from Team and the modules, while its documents, leave and posts stay. `active: true` restores it.
//
// `?resource=calls` is Phone calls analyser (api/_lib/calls.ts) and `?resource=purchase` Purchase Manager
// (api/_lib/purchase.ts, not only administrators) and `?resource=contests` sales contests (api/_lib/contests.ts) and `?resource=sales` Sales performance
// (api/_lib/sales.ts, administrators only), `?resource=commissions` quarterly commissions (api/_lib/commissions.ts), here because the Hobby plan's 12 functions are used.

import type { User } from '@supabase/supabase-js';
import { canUse, newAccountProblem, toApps } from '../../shared/access.js';
import { isLeaveDays, LEAVE_DAYS_PROBLEM } from '../../shared/leave.js';
import { mailboxSize } from '../../shared/companyMailbox.js';
import { createCompanyMailbox, mailboxDomains } from '../_lib/companyMailbox.js';
import { requestHubSpotAccount } from '../_lib/hubspotAccounts.js';
import { accountCreated } from '../_lib/onboarding.js';
import { saveFirstLeave } from '../_lib/leave.js';
import { requestLicense } from '../_lib/microsoftLicenseRequests.js';
import { microsoftAccountDomain, microsoftDomains, microsoftLicenses, prepareMicrosoftAccount } from '../_lib/microsoft365.js';
import { PROFILE_COLUMNS, requireAdmin, requireProfileEditor, requireUser, toProfile, type Profile } from '../_lib/auth.js';
import { HttpError, appUrl, handle, json, readJson } from '../_lib/http.js';
import { createInvitedUser, issueAccountLink, linkExpires } from '../_lib/accountLinks.js';
import { notifyAccessChanged } from '../_lib/accountNotices.js';
import { sendAccountMail } from '../_lib/mail.js';
import { db } from '../_lib/supabase.js';
import { logError } from '../_lib/monitoring.js';
import { cleanSignatureChoices, SignatureError } from '../../shared/signatureProfile.js';
import { saveSignatureChoices } from '../_lib/emailSignature.js';
import { cleanStartDate, isUuid, profileChanges, ProfileError, type ProfileEvent, type ProfileInput } from '../../shared/profile.js';
import { CONTACT_COLUMNS, logProfileEvent, signAvatars, toTeamMember } from '../_lib/profiles.js';
import { callsGet, callsPost, isCallsRequest } from '../_lib/calls.js';
import { isPurchaseRequest, purchaseGet, purchasePost } from '../_lib/purchase.js';
import { contestsDelete, contestsGet, contestsPost, isContestsRequest } from '../_lib/contests.js';
import { aiCostsGet, aiCostsPost, isAiCostsRequest } from '../_lib/aiCosts.js';
import { commissionsGet, commissionsPost, isCommissionsRequest } from '../_lib/commissions.js';
import { isSalesRequest, salesGet, salesPost, savePosition } from '../_lib/sales.js';
import { connectNewMailbox, type KnowledgeBaseResult } from '../_lib/mailbox.js';
import { saveProfile } from '../_lib/profiles.js';

const MIN_PASSWORD = 10;

/** active: has signed in; invited: invitation not used yet; created: start password, never signed in. */
export type AccountStatus = 'active' | 'invited' | 'created' | 'deactivated';

/** "Never" for a ban: Supabase Auth takes a duration, 100 years is the usual way to block an account for good. */
const BAN_FOREVER = '876000h';

function accountStatus(user: User | undefined, deactivated = false): AccountStatus {
  if (deactivated) return 'deactivated';
  if (user?.last_sign_in_at) return 'active';
  return user?.invited_at && !user.email_confirmed_at ? 'invited' : 'created';
}

async function authUsers(): Promise<Map<string, User>> {
  const users = new Map<string, User>();
  for (let page = 1; ; page++) {
    const { data, error } = await db().auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    for (const user of data.users) users.set(user.id, user);
    if (data.users.length < 1000) return users;
  }
}

/** The history of one account, newest first, with the names of who made each change. */
async function history(id: string): Promise<ProfileEvent[]> {
  const { data, error } = await db()
    .from('profile_events')
    .select('id, action, details, created_at, actor:profiles!profile_events_actor_id_fkey(full_name, email)')
    .eq('profile_id', id)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data ?? []).map((e) => {
    const actor = (Array.isArray(e.actor) ? e.actor[0] : e.actor) as { full_name?: string | null; email?: string } | null;
    return {
      id: String(e.id),
      action: String(e.action),
      details: (e.details ?? {}) as Record<string, unknown>,
      createdAt: String(e.created_at),
      actor: actor ? actor.full_name?.trim() || actor.email || null : null,
    };
  });
}

export function GET(request: Request): Promise<Response> {
  if (isCallsRequest(request)) return callsGet(request);
  if (isPurchaseRequest(request)) return purchaseGet(request);
  if (isContestsRequest(request)) return contestsGet(request);
  if (isCommissionsRequest(request)) return commissionsGet(request);
  if (isSalesRequest(request)) return salesGet(request);
  if (isAiCostsRequest(request)) return aiCostsGet(request);
  return handle(async () => {
    const resource = new URL(request.url).searchParams.get('resource');
    if (resource === 'new-user' || resource === 'new-user-microsoft') {
      const creator = await requireUser(request);
      if (creator.role !== 'admin' && !canUse(creator, 'create-users')) throw new HttpError(403, 'Only administrators and people allowed to create user accounts can do this.');
      // Apart from the rest, because Microsoft may take a few seconds.
      if (resource === 'new-user-microsoft') return json({ licenses: await microsoftLicenses(request) });
      // Domains of company mailboxes made on dhosting (production with its API account) and whether they can be
      // connected to the knowledge base (the hub's n8n set-up; checked again for the address on saving).
      return json({ mailboxDomains: mailboxDomains(), knowledgeBase: ['MAIL_IMAP_HOST', 'N8N_API_URL', 'N8N_API_KEY'].every((name) => process.env[name]?.trim()), microsoftDomains: microsoftDomains(), microsoftAccountDomain: microsoftAccountDomain() });
    }
    await requireProfileEditor(request);
    const historyOf = new URL(request.url).searchParams.get('history');
    if (historyOf !== null) {
      if (!isUuid(historyOf)) throw new HttpError(400, 'User ID is invalid.');
      return json({ events: await history(historyOf) });
    }
    const { data, error } = await db().from('profiles').select(`${PROFILE_COLUMNS}, ${CONTACT_COLUMNS}, created_at, deactivated_at, manager_id, start_date, buddy_id`).order('email');
    if (error) throw error;
    const { data: docs, error: docsError } = await db().from('documents').select('owner_id');
    if (docsError) throw docsError;
    const counts = new Map<string, number>();
    for (const d of docs ?? []) counts.set(d.owner_id, (counts.get(d.owner_id) ?? 0) + 1);
    const [accounts, avatars] = await Promise.all([authUsers(), signAvatars((data ?? []).map((u) => u.avatar_path))]);
    return json({
      users: (data ?? []).map((u) => {
        const account = accounts.get(u.id);
        return {
          ...toProfile(u),
          created_at: u.created_at,
          documents: counts.get(u.id) ?? 0,
          status: accountStatus(account, Boolean(u.deactivated_at)),
          last_sign_in_at: account?.last_sign_in_at ?? null,
          mfa: (account?.factors ?? []).some((f) => f.status === 'verified'),
          manager_id: (u.manager_id as string | null) ?? null,
          start_date: (u.start_date as string | null) ?? null,
          buddy_id: (u.buddy_id as string | null) ?? null,
          profile: toTeamMember(u, avatars),
        };
      }),
      // Add user can create a company mailbox in these domains (production with the dhosting API account).
      mailboxDomains: mailboxDomains(),
    });
  });
}

const role = (value: unknown): Profile['role'] => (value === 'admin' ? 'admin' : 'user');

/** A manager or buddy from the request: undefined = not given, null = none; otherwise an active account other than the person. */
async function colleagueFrom(value: unknown, personId: string | null, as: 'manager' | 'buddy'): Promise<string | null | undefined> {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !isUuid(value)) throw new HttpError(400, `Choose the ${as} from the list.`);
  if (value === personId) throw new HttpError(400, `A person cannot be their own ${as}.`);
  const { data, error } = await db().from('profiles').select('id, deactivated_at').eq('id', value).maybeSingle();
  if (error) throw error;
  if (!data || data.deactivated_at) throw new HttpError(400, `The ${as} must have an active account.`);
  return value;
}

/** The first day at work from the request: undefined = not given, null = none. */
function startDateFrom(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  try {
    return cleanStartDate(value);
  } catch (error) {
    if (error instanceof ProfileError) throw new HttpError(400, error.message);
    throw error;
  }
}

/** The name of a manager or buddy for the history, or null for none. */
async function colleagueName(id: string | null): Promise<string | null> {
  if (!id) return null;
  const { data } = await db().from('profiles').select('full_name, email').eq('id', id).maybeSingle();
  return data ? String(data.full_name || data.email) : null;
}

export function POST(request: Request): Promise<Response> {
  if (isCallsRequest(request)) return callsPost(request);
  if (isPurchaseRequest(request)) return purchasePost(request);
  if (isContestsRequest(request)) return contestsPost(request);
  if (isCommissionsRequest(request)) return commissionsPost(request);
  if (isSalesRequest(request)) return salesPost(request);
  if (isAiCostsRequest(request)) return aiCostsPost(request);
  return handle(async () => {
    const creator = await requireUser(request);
    const body = await readJson<{ email?: unknown; fullName?: unknown; password?: unknown; role?: unknown; apps?: unknown; invite?: unknown; managerId?: unknown; startDate?: unknown; buddyId?: unknown; mailbox?: unknown; microsoft?: unknown; hubspot?: unknown; leave?: unknown; profile?: unknown; signature?: unknown; onboardingId?: unknown; laptop?: unknown }>(request);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const fullName = typeof body.fullName === 'string' && body.fullName.trim() ? body.fullName.trim().slice(0, 200) : null;
    const invite = body.invite !== false;
    const password = typeof body.password === 'string' ? body.password : '';
    const problem = newAccountProblem(creator, { role: role(body.role), apps: toApps(body.apps) });
    if (problem) throw new HttpError(403, problem);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Invalid e-mail address.');
    if (!invite && password.length < MIN_PASSWORD) throw new HttpError(400, `The password must be at least ${MIN_PASSWORD} characters long.`);
    const managerId = (await colleagueFrom(body.managerId, null, 'manager')) ?? null;
    const buddyId = (await colleagueFrom(body.buddyId, null, 'buddy')) ?? null;
    const startDate = startDateFrom(body.startDate) ?? null;
    // Supabase reuses an account that was invited but never signed in, so without this the profile below would
    // overwrite its role and apps.
    const { data: existing, error: existingError } = await db().from('profiles').select('id').eq('email', email).maybeSingle();
    if (existingError) throw existingError;
    if (existing) throw new HttpError(400, 'A user with this address already exists.');

    // Contact details of the profile, checked before anything is created (the same rules as My profile).
    const given = (body.profile && typeof body.profile === 'object' ? body.profile : {}) as Record<string, unknown>;
    const contact: ProfileInput = {};
    for (const key of ['jobTitle', 'department', 'mobile'] as const) if (typeof given[key] === 'string' && given[key].trim()) contact[key] = given[key] as string;
    if (typeof given.officeId === 'string' && given.officeId) contact.officeId = given.officeId;
    try {
      profileChanges(contact);
    } catch (error) {
      if (error instanceof ProfileError) throw new HttpError(400, error.message);
      throw error;
    }
    // The e-mail signature chosen in the wizard (shared/signatureProfile.ts), checked before anything is created too.
    try {
      cleanSignatureChoices(body.signature);
    } catch (error) {
      if (error instanceof SignatureError) throw new HttpError(400, error.message);
      throw error;
    }

    // Days of leave, for who gets Leave (Paweł, 28.12.2026): whoever creates the account sets them, also without
    // Leave administration, but only for this new person.
    const days = body.leave && typeof body.leave === 'object' ? (body.leave as { annualDays?: unknown; firstYearDays?: unknown }) : null;
    if (days && !(isLeaveDays(days.annualDays) && isLeaveDays(days.firstYearDays))) throw new HttpError(400, LEAVE_DAYS_PROBLEM);
    const leave = days && (role(body.role) === 'admin' || toApps(body.apps).includes('leave')) ? { annualDays: Number(days.annualDays), firstYearDays: Number(days.firstYearDays) } : null;

    // Microsoft 365: access and the licence are checked before anything is created (one without a free seat may be
    // chosen: the administrators are asked to buy it); the account itself is made after
    // the Intranet account, because it takes a paid licence.
    const microsoftWish = body.microsoft && typeof body.microsoft === 'object' ? (body.microsoft as { license?: unknown }) : null;
    const createMicrosoft = microsoftWish ? await prepareMicrosoftAccount(request, { email, license: typeof microsoftWish.license === 'string' ? microsoftWish.license : '' }) : null;

    // A company mailbox on dhosting, made first: when dhosting refuses, nothing is created yet.
    const wantsMailbox = body.mailbox !== undefined && body.mailbox !== null && body.mailbox !== false;
    const box = (wantsMailbox && typeof body.mailbox === 'object' ? body.mailbox : {}) as { phone?: unknown; description?: unknown; size?: unknown; knowledgeBase?: unknown };
    const mailbox = wantsMailbox
      ? await createCompanyMailbox({
          email,
          fullName,
          phone: typeof box.phone === 'string' ? box.phone : '',
          description: typeof box.description === 'string' ? box.description.slice(0, 100) : '',
          size: mailboxSize(box.size),
        })
      : null;

    const created = invite
      ? await createInvitedUser(email, fullName)
      : await db().auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: fullName } }).then(({ data, error }) => ({ user: data.user, error }));
    if (created.error || !created.user) {
      const error = created.error as { code?: string; message?: string } | null;
      if (error && (error.code === 'email_exists' || /already/i.test(error.message ?? ''))) throw new HttpError(400, 'A user with this address already exists.');
      logError('users.create', error);
      throw new HttpError(400, 'Could not create the account.');
    }
    const profile: Profile = { id: created.user.id, email, full_name: fullName, role: role(body.role), apps: toApps(body.apps) };
    const { error: profileError } = await db().from('profiles').upsert({ ...profile, manager_id: managerId, start_date: startDate, buddy_id: buddyId });
    if (profileError) throw profileError;
    await logProfileEvent(profile.id, creator.id, 'created', { role: profile.role, apps: profile.apps });
    if (managerId) await logProfileEvent(profile.id, creator.id, 'manager', { to: await colleagueName(managerId) });
    if (startDate) await logProfileEvent(profile.id, creator.id, 'start_date', { to: startDate });
    if (buddyId) await logProfileEvent(profile.id, creator.id, 'buddy', { to: await colleagueName(buddyId) });
    if (mailbox) await logProfileEvent(profile.id, creator.id, 'mailbox', { status: mailbox.status, sms: mailbox.status === 'created' && mailbox.sms });
    if (Object.keys(contact).length) await saveProfile(profile.id, contact, creator.id);
    // The position in Sales performance follows the title; a failure does not undo the account: the answer says so.
    const position = await savePosition({ id: profile.id, email, name: fullName }, null, contact.jobTitle ?? null, creator).then(() => true, (error) => (logError('users.position', error), false));
    // Nor does a failure here: the answer says to set the days in Leave.
    const leaveSaved = leave ? await saveFirstLeave(profile.id, creator.id, leave, startDate).then(() => true, (error) => (logError('users.leave', error), false)) : null;
    // A failure here does not undo the account: the signature can be set again in Edit.
    if (body.signature) await saveSignatureChoices(profile.id, body.signature).catch((error) => logError('users.signature', error));
    // The new mailbox in the knowledge base, with the password dhosting just accepted (only a mailbox made now).
    const knowledgeBase: KnowledgeBaseResult | null =
      mailbox?.status === 'created' && box.knowledgeBase === true ? await connectNewMailbox(profile, creator, mailbox.password) : null;
    // A failure here does not undo the account either: the answer says what to do.
    const microsoft = createMicrosoft ? await createMicrosoft({ email, fullName, jobTitle: contact.jobTitle ?? undefined, department: contact.department ?? undefined }, (waiting) =>
      requestLicense(appUrl(request), { id: profile.id, name: fullName ?? email, email }, { id: creator.id, name: creator.full_name || creator.email, email: creator.email }, waiting)) : null;
    if (microsoft) await logProfileEvent(profile.id, creator.id, 'microsoft', { status: microsoft.status, license: microsoft.status === 'created' ? microsoft.license : null, waiting: microsoft.status === 'created' ? (microsoft.waiting ?? null) : null });
    const hubspot =
      body.hubspot === true
        ? await requestHubSpotAccount(appUrl(request), { id: profile.id, name: fullName ?? email, email, jobTitle: contact.jobTitle, department: contact.department }, { id: creator.id, name: creator.full_name || creator.email })
        : null;
    // The person's onboarding list: the one Add user was opened from, or a new one (`laptop` says with which equipment).
    const onboarding = await accountCreated(appUrl(request), creator, { id: profile.id, name: fullName ?? email }, {
      onboardingId: body.onboardingId, laptop: body.laptop, jobTitle: contact.jobTitle?.trim() || null, department: contact.department?.trim() || null, startDate,
      mailbox: mailbox ? 'done' : 'skipped',
      microsoft: !microsoft ? 'skipped' : microsoft.status === 'failed' ? 'open' : 'done',
      hubspot: hubspot === null ? 'skipped' : hubspot === 'exists' ? 'done' : 'open',
    });
    if (invite) {
      try {
        const expires = linkExpires('invite', startDate);
        const url = await issueAccountLink('invite', created.user.id, appUrl(request), expires);
        await sendAccountMail({
          kind: 'invite',
          email,
          url,
          appUrl: appUrl(request),
          invitedBy: creator.full_name || creator.email,
          apps: profile.role === 'admin' ? 'all' : profile.apps,
          expires,
        });
        await logProfileEvent(profile.id, creator.id, 'invited');
      } catch (error) {
        const reason = error instanceof HttpError ? error.message : 'sending failed.';
        const again = creator.role === 'admin' ? 'Send it again from the account list ("⋯" → Resend invitation).' : 'Ask an administrator to send it again.';
        const box = mailbox?.status === 'created' ? ` The company mailbox was created; its password: ${mailbox.password}` : '';
        const ms = microsoft?.status === 'created' ? ` The Microsoft 365 account ${microsoft.login} was created; its password: ${microsoft.password}` : '';
        throw new HttpError(502, `The account was created, but the invitation was not sent: ${reason} ${again}${box}${ms}`);
      }
    }
    return json({ user: profile, invited: invite, mailbox, knowledgeBase, microsoft, hubspot, onboarding, leave: leaveSaved, position }, 201);
  });
}

export function PATCH(request: Request): Promise<Response> {
  return handle(async () => {
    const admin = await requireProfileEditor(request);
    const body = await readJson<{ id?: unknown; role?: unknown; fullName?: unknown; apps?: unknown; password?: unknown; sendLink?: unknown; active?: unknown; managerId?: unknown; startDate?: unknown; buddyId?: unknown; resetMfa?: unknown }>(request);
    if (typeof body.id !== 'string') throw new HttpError(400, 'User ID is missing.');
    // "Edit user profiles": only the name, manager, start date and buddy; access and the account itself stay with administrators.
    if (admin.role !== 'admin' && (body.role !== undefined || body.apps !== undefined || body.password !== undefined || body.sendLink !== undefined || body.active !== undefined || body.resetMfa !== undefined)) {
      throw new HttpError(403, 'Only administrators can change roles, apps, passwords, two-step verification and account status.');
    }
    if (body.id === admin.id && body.role !== undefined && role(body.role) !== 'admin') {
      throw new HttpError(400, 'You cannot remove administrator rights from yourself.');
    }
    if (body.id === admin.id && body.active === false) throw new HttpError(400, 'You cannot deactivate your own account.');
    const { data: current, error: currentError } = await db().from('profiles').select(`${PROFILE_COLUMNS}, deactivated_at, manager_id, start_date, buddy_id`).eq('id', body.id).maybeSingle();
    if (currentError) throw currentError;
    if (!current) throw new HttpError(404, 'User not found.');
    if (current.deactivated_at && body.sendLink === true) {
      throw new HttpError(400, 'This account is deactivated. Reactivate it before sending an e-mail link.');
    }
    const changes: Partial<Profile> & { deactivated_at?: string | null; manager_id?: string | null; start_date?: string | null; buddy_id?: string | null } = {};
    const managerId = await colleagueFrom(body.managerId, body.id, 'manager');
    if (managerId !== undefined && managerId !== ((current.manager_id as string | null) ?? null)) changes.manager_id = managerId;
    const buddyId = await colleagueFrom(body.buddyId, body.id, 'buddy');
    if (buddyId !== undefined && buddyId !== ((current.buddy_id as string | null) ?? null)) changes.buddy_id = buddyId;
    const startDate = startDateFrom(body.startDate);
    if (startDate !== undefined && startDate !== ((current.start_date as string | null) ?? null)) changes.start_date = startDate;
    if (body.role !== undefined) changes.role = role(body.role);
    if (typeof body.fullName === 'string') changes.full_name = body.fullName.trim().slice(0, 200) || null;
    if (body.apps !== undefined) {
      if (!Array.isArray(body.apps)) throw new HttpError(400, 'Invalid list of apps.');
      changes.apps = toApps(body.apps);
    }
    if (body.password !== undefined) {
      if (typeof body.password !== 'string' || body.password.length < MIN_PASSWORD) {
        throw new HttpError(400, `The password must be at least ${MIN_PASSWORD} characters long.`);
      }
      const { error } = await db().auth.admin.updateUserById(body.id, { password: body.password });
      if (error) throw new HttpError(400, 'Could not change the password.');
      await logProfileEvent(body.id, admin.id, 'password');
    }
    if (body.resetMfa === true) {
      const { data: found, error } = await db().auth.admin.mfa.listFactors({ userId: body.id });
      if (error) {
        logError('users.mfa.list', error);
        throw new HttpError(500, 'Could not reset two-step verification.');
      }
      for (const factor of found.factors) {
        const { error: deleteError } = await db().auth.admin.mfa.deleteFactor({ id: factor.id, userId: body.id });
        if (deleteError) {
          logError('users.mfa.delete', deleteError);
          throw new HttpError(500, 'Could not reset two-step verification.');
        }
      }
      await logProfileEvent(body.id, admin.id, 'mfa_reset');
    }
    if (typeof body.active === 'boolean' && body.active === Boolean(current.deactivated_at)) {
      const { error } = await db().auth.admin.updateUserById(body.id, { ban_duration: body.active ? 'none' : BAN_FOREVER });
      if (error) {
        logError('users.ban', error);
        throw new HttpError(500, body.active ? 'Could not reactivate the account.' : 'Could not deactivate the account.');
      }
      changes.deactivated_at = body.active ? null : new Date().toISOString();
    }
    if ('full_name' in changes) {
      // The other apps of the shared user base (e.g. HubSpot owner lookup) read the name from the account's metadata.
      const { error } = await db().auth.admin.updateUserById(body.id, { user_metadata: { full_name: changes.full_name } });
      if (error) throw new HttpError(400, 'Could not change the name.');
    }
    let sent: 'invite' | 'recovery' | undefined;
    if (body.sendLink === true) {
      const { data: found, error } = await db().auth.admin.getUserById(body.id);
      if (error || !found.user?.email) throw new HttpError(404, 'User not found.');
      const person = toProfile(current);
      // An unused invitation is sent again; anyone else gets a password-reset link.
      sent = accountStatus(found.user) === 'invited' ? 'invite' : 'recovery';
      const expires = linkExpires(sent, (current.start_date as string | null) ?? null);
      const url = await issueAccountLink(sent, found.user.id, appUrl(request), expires);
      await sendAccountMail({
        kind: sent,
        email: found.user.email,
        url,
        appUrl: appUrl(request),
        invitedBy: admin.full_name || admin.email,
        apps: person.role === 'admin' ? 'all' : person.apps,
        expires,
      });
      await logProfileEvent(body.id, admin.id, 'link', { kind: sent });
    }
    const query = Object.keys(changes).length ? db().from('profiles').update(changes) : db().from('profiles').select();
    const { data, error } = await query.eq('id', body.id).select(PROFILE_COLUMNS).maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'User not found.');
    const before = toProfile(current);
    const after = toProfile(data);
    if (after.role !== before.role) await logProfileEvent(body.id, admin.id, 'role', { from: before.role, to: after.role });
    if (after.apps.join() !== before.apps.join()) await logProfileEvent(body.id, admin.id, 'apps', { from: before.apps, to: after.apps });
    if (after.full_name !== before.full_name) await logProfileEvent(body.id, admin.id, 'profile', { fields: ['name'] });
    if ('deactivated_at' in changes) await logProfileEvent(body.id, admin.id, changes.deactivated_at ? 'deactivated' : 'reactivated');
    if ('manager_id' in changes) await logProfileEvent(body.id, admin.id, 'manager', { to: await colleagueName(changes.manager_id ?? null) });
    if ('start_date' in changes) await logProfileEvent(body.id, admin.id, 'start_date', { to: changes.start_date ?? null });
    if ('buddy_id' in changes) await logProfileEvent(body.id, admin.id, 'buddy', { to: await colleagueName(changes.buddy_id ?? null) });
    const deactivated = 'deactivated_at' in changes ? Boolean(changes.deactivated_at) : Boolean(current.deactivated_at);
    if (!deactivated) await notifyAccessChanged(appUrl(request), admin.id, before, after);
    return json({ user: after, sent });
  });
}

/**
 * Deletes an account. Only accounts without documents and without entries in any document's history: documents
 * are binding and their history must stay complete, so such accounts are kept (they can be given a new password or
 * left unused instead).
 */
export function DELETE(request: Request): Promise<Response> {
  if (isContestsRequest(request)) return contestsDelete(request);
  return handle(async () => {
    const admin = await requireAdmin(request);
    const body = await readJson<{ id?: unknown }>(request);
    if (typeof body.id !== 'string') throw new HttpError(400, 'User ID is missing.');
    if (body.id === admin.id) throw new HttpError(400, 'You cannot delete your own account.');

    const { data: found, error: findError } = await db().auth.admin.getUserById(body.id);
    if (findError || !found.user) throw new HttpError(404, 'User not found.');
    const count = async (table: 'documents' | 'document_events', column: string) => {
      const { count: n, error } = await db().from(table).select('id', { count: 'exact', head: true }).eq(column, body.id);
      if (error) throw error;
      return n ?? 0;
    };
    const { count: files, error: filesError } = await db().from('employee_documents').select('id', { count: 'exact', head: true }).eq('user_id', body.id);
    if (filesError) throw filesError;
    if (files) throw new HttpError(409, `This account cannot be deleted: it has ${files} document(s) in Employee files. Deactivate it instead, the documents stay.`);
    const [documents, finalized, events] = await Promise.all([
      count('documents', 'owner_id'),
      count('documents', 'finalized_by'),
      count('document_events', 'actor_id'),
    ]);
    if (documents) throw new HttpError(409, `This account cannot be deleted: it has ${documents} document(s) in Document neutralizer. Documents and their history must be kept.`);
    if (finalized || events) throw new HttpError(409, 'This account cannot be deleted: it appears in the change history of documents, which must be kept.');

    // The profile and the account's e-mail links are deleted with the account (foreign keys with ON DELETE CASCADE).
    const { error } = await db().auth.admin.deleteUser(body.id);
    if (error) {
      logError('users.delete', error);
      throw new HttpError(500, 'Could not delete the account.');
    }
    console.info('[users] deleted', found.user.email, 'by', admin.email);
    return json({ deleted: found.user.email });
  });
}
