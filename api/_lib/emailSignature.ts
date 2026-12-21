// E-mail signature of an account (owner's decision of 21.12.2026, shared/signatureProfile.ts): the choices are kept in
// profiles.email_signature, the rest comes from the profile each time.
//
//   GET /api/people?resource=signature[&user=<id>] → SignatureView
//   PUT /api/people?resource=signature  body { id?, choices } → SignatureView
//
// The person themselves, administrators and "Edit user profiles" (canEditProfiles) see and change it. Add user saves
// the first choices with the new account (api/admin/users.ts).

import { createHash } from 'node:crypto';
import { canEditProfiles } from '../../shared/access.js';
import { isUuid } from '../../shared/profile.js';
import {
  buildSignature,
  choicesToKeep,
  cleanSignatureChoices,
  SignatureError,
  type BuiltSignature,
  type SignatureChoices,
  type SignaturePerson,
} from '../../shared/signatureProfile.js';
import { requireUser, type Profile } from './auth.js';
import { handle, HttpError, json, readJson } from './http.js';
import { logError } from './monitoring.js';
import { db } from './supabase.js';

export const isSignatureRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'signature';

/** What the signature card shows. */
export interface SignatureView {
  person: SignaturePerson;
  choices: SignatureChoices;
  signature: BuiltSignature;
  /** Whether the person has a profile photo without a public copy for signatures yet (made in My profile). */
  photoMissing: boolean;
}

const PHOTO_BUCKET = 'signature-photos';

/** The generator's file name of a signature photo (signaturePhoto.ts photoFileName): same photo → same file. */
export const photoFileName = (avatarPath: string) => `${createHash('sha256').update(avatarPath).digest('hex').slice(0, 16)}.jpg`;

/** The public copy of the profile photo for signatures, when one has been made. */
async function photoCopy(userId: string, avatarPath: string | null): Promise<string | null> {
  if (!avatarPath) return null;
  const name = photoFileName(avatarPath);
  const bucket = db().storage.from(PHOTO_BUCKET);
  const { data, error } = await bucket.list(userId, { search: name });
  if (error) {
    logError('signature.photo', error);
    return null;
  }
  return data?.some((f) => f.name === name) ? bucket.getPublicUrl(`${userId}/${name}`).data.publicUrl : null;
}

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** A person's signature profile and stored choices. */
export async function signatureOf(userId: string): Promise<{ person: SignaturePerson; choices: SignatureChoices; photoMissing: boolean }> {
  const { data: row, error } = await db()
    .from('profiles')
    .select('email, full_name, job_title, department, phone, mobile, linkedin_url, avatar_path, email_signature, office:offices(name, address)')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  if (!row) throw new HttpError(404, 'User not found.');
  const office = (Array.isArray(row.office) ? row.office[0] : row.office) as { name?: unknown; address?: unknown } | null;
  const avatarPath = text(row.avatar_path);
  const photoUrl = await photoCopy(userId, avatarPath);
  let choices: SignatureChoices = {};
  try {
    choices = cleanSignatureChoices(row.email_signature);
  } catch {
    // Stored choices that no longer pass (an older format) are ignored rather than breaking every e-mail.
  }
  return {
    person: {
      name: text(row.full_name),
      email: String(row.email ?? ''),
      jobTitle: text(row.job_title),
      department: text(row.department),
      phone: text(row.phone),
      mobile: text(row.mobile),
      linkedin: text(row.linkedin_url),
      officeAddress: text(office?.address) ?? text(office?.name),
      photoUrl,
    },
    choices,
    photoMissing: Boolean(avatarPath) && !photoUrl,
  };
}

/** The finished signature of a person, for e-mails sent as them. */
export async function builtSignatureOf(userId: string): Promise<BuiltSignature> {
  const { person, choices } = await signatureOf(userId);
  return buildSignature(person, choices);
}

async function view(userId: string): Promise<SignatureView> {
  const { person, choices, photoMissing } = await signatureOf(userId);
  return { person, choices, signature: buildSignature(person, choices), photoMissing };
}

/** Checks and stores the choices (only what differs from the profile). */
export async function saveSignatureChoices(userId: string, input: unknown): Promise<void> {
  let choices: SignatureChoices;
  try {
    choices = cleanSignatureChoices(input);
  } catch (error) {
    if (error instanceof SignatureError) throw new HttpError(400, error.message);
    throw error;
  }
  const { person } = await signatureOf(userId);
  const { error } = await db().from('profiles').update({ email_signature: choicesToKeep(person, choices) }).eq('id', userId);
  if (error) throw error;
}

function target(viewer: Profile, id: unknown): string {
  if (id === undefined || id === null || id === '' || id === viewer.id) return viewer.id;
  if (!isUuid(id)) throw new HttpError(400, 'User ID is invalid.');
  if (!canEditProfiles(viewer)) throw new HttpError(403, 'You can change only your own signature.');
  return id;
}

export function signatureGet(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await requireUser(request);
    const id = target(viewer, new URL(request.url).searchParams.get('user'));
    return json(await view(id));
  });
}

export function signaturePut(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await requireUser(request);
    const body = await readJson<{ id?: unknown; choices?: unknown }>(request);
    const id = target(viewer, body.id);
    await saveSignatureChoices(id, body.choices);
    return json(await view(id));
  });
}
