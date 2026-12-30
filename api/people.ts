// People of Nutri Partners: Team (everyone signed in), My profile and the list of offices.
//
//   GET    /api/people   → { people: TeamMember[], offices: Office[], me: string }
//   PATCH  /api/people   body ProfileInput & { id? } → { person: TeamMember }   (own profile; any profile: admins)
//   POST   /api/people   body { id? } → { path, token }   one-time upload link for a profile photo (JPEG)
//   PUT    /api/people   body { id?, name, address } → { offices: Office[] }   add or rename an office (admins)
//   DELETE /api/people   body { id } → { offices: Office[] }   remove an office; its people get none (admins)
//
// `?resource=contracts` is the Contract generator (api/_lib/contracts.ts, shared/contractsApi.ts).
// `?resource=complaints` is Complaints (api/_lib/complaints.ts, shared/complaintsApi.ts).
// `?resource=company-mailbox` is how full the company mailbox on dhosting is and its size (api/_lib/companyMailbox.ts).
// `?resource=mailbox` is "Mailbox in the knowledge base" on My profile (api/_lib/mailbox.ts, shared/mailboxApi.ts).
// `?resource=dashboard` is the data of the home page's sales widgets (api/_lib/dashboard.ts, shared/dashboard.ts).
// `?resource=door-codes` is Office door codes on the home page (api/_lib/doorCodes.ts, shared/doorCodes.ts).
// `?resource=client-transfers` is Client transfers: asking to take over a client from HubSpot owner lookup (api/_lib/clientTransfers.ts).
// `?resource=regulatory` is Regulatory status: may a product be sold in Poland (api/_lib/regulatory.ts, shared/regulatory.ts).
// `?resource=recruitment` is Recruitment: candidates' applications from join@ (api/_lib/recruitment.ts, shared/recruitment.ts).
// `?resource=interview-answer` is a candidate's answer to an interview (public, by the token in the e-mail; recruitment.ts).
// `?resource=apex` is the chat "Your personal Nutri APEX" (api/_lib/apexChat.ts, shared/apexChat.ts).
// `?resource=signature` is the person's e-mail signature (api/_lib/emailSignature.ts, shared/signatureProfile.ts).
// `?resource=tool-invoices` is Tool invoices: invoices of the online tools (api/_lib/toolInvoices.ts, shared/toolInvoices.ts).
// `?resource=onboarding` is Onboarding: tasks of new people and the register of equipment (api/_lib/onboarding.ts, shared/onboarding.ts).
// `?resource=contacts` is colleagues as a contact file for the phone (api/_lib/contacts.ts, shared/vcard.ts).
// `?resource=downloads` is Downloads: company files for everyone (api/_lib/downloads.ts, shared/downloads.ts).
// `?resource=employee-files` is Employee files: contracts, NDAs, protocols of each person (api/_lib/employeeFiles.ts, shared/employeeFiles.ts).
// `?resource=home-layout` is the person's own arrangement of the home page (api/_lib/homeLayout.ts, shared/homeLayout.ts).
// `?resource=quotes` is the quotes of the home page's welcome card (api/_lib/quotes.ts; public, cached by Vercel).
//
// Deactivated accounts are left out of Team. One function for all of it: the Hobby plan allows 12 functions.

import { randomUUID } from 'node:crypto';
import { avatarPath, cleanOffice, isUuid, profileChanges, ProfileError, type Office, type ProfileInput } from '../shared/profile.js';
import { titleChangeProblem } from '../shared/jobTitles.js';
import { canEditProfiles } from '../shared/access.js';
import { requireAdmin, requireUser, type Profile } from './_lib/auth.js';
import { apexGet, apexPost, isApexRequest } from './_lib/apexChat.js';
import { dashboardDelete, dashboardGet, dashboardPatch, dashboardPost, isDashboardRequest } from './_lib/dashboard.js';
import { clientTransfersGet, clientTransfersPost, isClientTransfersRequest } from './_lib/clientTransfers.js';
import { companyMailboxGet, companyMailboxPut, isCompanyMailboxRequest } from './_lib/companyMailbox.js';
import { complaintsGet, complaintsPost, isComplaintsRequest } from './_lib/complaints.js';
import { contactsGet, contactsPost, isContactsRequest } from './_lib/contacts.js';
import { contractsGet, contractsPost, isContractsRequest } from './_lib/contracts.js';
import { doorCodesGet, doorCodesPost, doorCodesPut, isDoorCodesRequest } from './_lib/doorCodes.js';
import { handle, HttpError, json, readJson } from './_lib/http.js';
import { homeLayoutGet, homeLayoutPut, isHomeLayoutRequest } from './_lib/homeLayout.js';
import { isQuotesRequest, quotesGet } from './_lib/quotes.js';
import { isSignatureRequest, signatureGet, signaturePut } from './_lib/emailSignature.js';
import { isRegulatoryRequest, regulatoryGet } from './_lib/regulatory.js';
import { interviewAnswerGet, interviewAnswerPost, isInterviewAnswerRequest, isRecruitmentRequest, recruitmentGet, recruitmentPost } from './_lib/recruitment.js';
import { isMailboxRequest, mailboxDelete, mailboxGet, mailboxPost } from './_lib/mailbox.js';
import { isToolInvoicesRequest, toolInvoicesGet, toolInvoicesPost } from './_lib/toolInvoices.js';
import { isOnboardingRequest, onboardingGet, onboardingPost } from './_lib/onboarding.js';
import { downloadsGet, downloadsPost, isDownloadsRequest } from './_lib/downloads.js';
import { employeeFilesGet, employeeFilesPost, isEmployeeFilesRequest } from './_lib/employeeFiles.js';
import { MEMBER_COLUMNS, saveProfile, signAvatars, toTeamMember } from './_lib/profiles.js';
import { savePosition } from './_lib/sales.js';
import { db } from './_lib/supabase.js';

async function offices(): Promise<Office[]> {
  const { data, error } = await db().from('offices').select('id, name, address').order('name');
  if (error) throw error;
  return (data ?? []).map((o) => ({ id: String(o.id), name: String(o.name), address: String(o.address ?? '') }));
}

/** The account whose profile is changed: the person themselves, or anyone when an administrator (or someone with "Edit user profiles") asks. */
function target(viewer: Profile, id: unknown): string {
  if (id === undefined || id === viewer.id) return viewer.id;
  if (!isUuid(id)) throw new HttpError(400, 'User ID is invalid.');
  if (!canEditProfiles(viewer)) throw new HttpError(403, 'You can change only your own profile.');
  return id;
}

/**
 * A new job title: who may give it, and the position in Sales performance that follows it. The position is saved
 * first, so when the central database does not answer nothing is saved and "Save" can be pressed again.
 */
async function changeTitle(viewer: Profile, id: string, input: ProfileInput) {
  let next: string | null;
  try {
    // Every field is checked here, so a wrong phone number does not leave the position changed alone.
    next = profileChanges(input).job_title;
  } catch (error) {
    if (error instanceof ProfileError) throw new HttpError(400, error.message);
    throw error;
  }
  const { data: person, error } = await db().from('profiles').select('id, email, full_name, job_title').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!person) throw new HttpError(404, 'User not found.');
  const problem = titleChangeProblem(viewer, { id, jobTitle: person.job_title }, next);
  if (problem) throw new HttpError(403, problem);
  await savePosition({ id, email: person.email, name: person.full_name }, person.job_title, next, viewer);
}

export function GET(request: Request): Promise<Response> {
  if (isContractsRequest(request)) return contractsGet(request);
  if (isClientTransfersRequest(request)) return clientTransfersGet(request);
  if (isComplaintsRequest(request)) return complaintsGet(request);
  if (isMailboxRequest(request)) return mailboxGet(request);
  if (isCompanyMailboxRequest(request)) return companyMailboxGet(request);
  if (isDashboardRequest(request)) return dashboardGet(request);
  if (isQuotesRequest(request)) return quotesGet();
  if (isHomeLayoutRequest(request)) return homeLayoutGet(request);
  if (isContactsRequest(request)) return contactsGet(request);
  if (isSignatureRequest(request)) return signatureGet(request);
  if (isDoorCodesRequest(request)) return doorCodesGet(request);
  if (isRegulatoryRequest(request)) return regulatoryGet(request);
  if (isRecruitmentRequest(request)) return recruitmentGet(request);
  if (isApexRequest(request)) return apexGet(request);
  if (isToolInvoicesRequest(request)) return toolInvoicesGet(request);
  if (isOnboardingRequest(request)) return onboardingGet(request);
  if (isDownloadsRequest(request)) return downloadsGet(request);
  if (isEmployeeFilesRequest(request)) return employeeFilesGet(request);
  if (isInterviewAnswerRequest(request)) return interviewAnswerGet(request);
  return handle(async () => {
    const viewer = await requireUser(request);
    const [{ data, error }, officeList] = await Promise.all([
      db().from('profiles').select(MEMBER_COLUMNS).is('deactivated_at', null),
      offices(),
    ]);
    if (error) throw error;
    const rows = data ?? [];
    const avatars = await signAvatars(rows.map((r) => r.avatar_path));
    const people = rows
      .map((row) => toTeamMember(row, avatars))
      .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email, 'pl'));
    return json({ people, offices: officeList, me: viewer.id });
  });
}

export function PATCH(request: Request): Promise<Response> {
  if (isDashboardRequest(request)) return dashboardPatch(request);
  return handle(async () => {
    const viewer = await requireUser(request);
    const body = await readJson<ProfileInput & { id?: unknown }>(request);
    const id = target(viewer, body.id);
    if (body.jobTitle !== undefined) await changeTitle(viewer, id, body);
    return json({ person: await saveProfile(id, body, viewer.id) });
  });
}

export function POST(request: Request): Promise<Response> {
  if (isContractsRequest(request)) return contractsPost(request);
  if (isClientTransfersRequest(request)) return clientTransfersPost(request);
  if (isComplaintsRequest(request)) return complaintsPost(request);
  if (isMailboxRequest(request)) return mailboxPost(request);
  if (isDashboardRequest(request)) return dashboardPost(request);
  if (isDoorCodesRequest(request)) return doorCodesPost(request);
  if (isContactsRequest(request)) return contactsPost(request);
  if (isRecruitmentRequest(request)) return recruitmentPost(request);
  if (isApexRequest(request)) return apexPost(request);
  if (isToolInvoicesRequest(request)) return toolInvoicesPost(request);
  if (isOnboardingRequest(request)) return onboardingPost(request);
  if (isDownloadsRequest(request)) return downloadsPost(request);
  if (isEmployeeFilesRequest(request)) return employeeFilesPost(request);
  if (isInterviewAnswerRequest(request)) return interviewAnswerPost(request);
  return handle(async () => {
    const viewer = await requireUser(request);
    const body = await readJson<{ id?: unknown }>(request);
    const id = target(viewer, body.id);
    const path = avatarPath(id, randomUUID());
    const { data, error } = await db().storage.from('intranet').createSignedUploadUrl(path);
    if (error) throw error;
    return json({ path, token: data.token });
  });
}

const officeInput = (body: { name?: unknown; address?: unknown }) => {
  try {
    return cleanOffice(body);
  } catch (error) {
    if (error instanceof ProfileError) throw new HttpError(400, error.message);
    throw error;
  }
};

export function PUT(request: Request): Promise<Response> {
  if (isDoorCodesRequest(request)) return doorCodesPut(request);
  if (isCompanyMailboxRequest(request)) return companyMailboxPut(request);
  if (isSignatureRequest(request)) return signaturePut(request);
  if (isHomeLayoutRequest(request)) return homeLayoutPut(request);
  return handle(async () => {
    await requireAdmin(request);
    const body = await readJson<{ id?: unknown; name?: unknown; address?: unknown }>(request);
    const office = officeInput(body);
    const query = body.id === undefined ? db().from('offices').insert(office) : isUuid(body.id) ? db().from('offices').update(office).eq('id', body.id) : null;
    if (!query) throw new HttpError(400, 'Office ID is invalid.');
    const { error } = await query;
    if (error) {
      if (error.code === '23505') throw new HttpError(400, `There is already an office called ${office.name}.`);
      throw error;
    }
    return json({ offices: await offices() });
  });
}

export function DELETE(request: Request): Promise<Response> {
  if (isMailboxRequest(request)) return mailboxDelete(request);
  if (isDashboardRequest(request)) return dashboardDelete(request);
  return handle(async () => {
    await requireAdmin(request);
    const body = await readJson<{ id?: unknown }>(request);
    if (!isUuid(body.id)) throw new HttpError(400, 'Office ID is invalid.');
    // People of the office keep their accounts and get no office (on delete set null).
    const { error } = await db().from('offices').delete().eq('id', body.id);
    if (error) throw error;
    return json({ offices: await offices() });
  });
}
