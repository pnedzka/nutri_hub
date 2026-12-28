// Contact files (Paweł 28.12.2026): a colleague, or everyone in Team, as a .vcf file for the phone's contacts
// (shared/vcard.ts). Made from the profiles at the moment of the download, so it is always up to date.
//
//   POST /api/people?resource=contacts   body { id? } → { url }   a link to the person's file; without id: everyone's
//   GET  /api/people?resource=contacts&who=<id|all>&until=…&sig=…  → text/vcard
//
// Why a link and not the file: an iPhone opens the contact ("Create New Contact") only when the browser goes to an
// address, and such a request carries no session. So the link is signed and works for a few minutes, only for that file.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { isUuid, type Office } from '../../shared/profile.js';
import { vcard, vcardFileName } from '../../shared/vcard.js';
import { requireUser } from './auth.js';
import { handle, HttpError, json, readJson } from './http.js';
import { logError } from './monitoring.js';
import { MEMBER_COLUMNS, toTeamMember } from './profiles.js';
import { db } from './supabase.js';

const LINK_MS = 5 * 60_000;
/** Photos (base64) in one file: Vercel answers with at most 4.5 MB. People past the limit come without a photo. */
const PHOTOS_MAX = 3_500_000;

export const isContactsRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'contacts';

function signature(who: string, until: string): Buffer {
  const key = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
  if (!key) throw new HttpError(503, 'Contact files are not configured (SUPABASE_SECRET_KEY is missing).');
  return createHmac('sha256', key).update(`contacts|${who}|${until}`).digest();
}

/** The link for `who` (a person's id or "all"), valid for a few minutes. */
export function contactsLink(who: string, now = Date.now()): string {
  const until = String(now + LINK_MS);
  return `/api/people?${new URLSearchParams({ resource: 'contacts', who, until, sig: signature(who, until).toString('base64url') })}`;
}

/** Whose file a link opens; throws when it is not ours or has expired. */
export function readContactsLink(url: URL, now = Date.now()): string {
  const [who, until, sig] = ['who', 'until', 'sig'].map((name) => url.searchParams.get(name) ?? '');
  const given = Buffer.from(sig, 'base64url');
  const expected = signature(who, until);
  if (given.length !== expected.length || !timingSafeEqual(given, expected) || !(Number(until) > now)) {
    throw new HttpError(403, 'This link has expired. Go back to the Intranet and download the contact again.');
  }
  return who;
}

export function contactsPost(request: Request): Promise<Response> {
  return handle(async () => {
    await requireUser(request);
    const { id } = await readJson<{ id?: unknown }>(request);
    if (id === undefined) return json({ url: contactsLink('all') });
    if (!isUuid(id)) throw new HttpError(400, 'User ID is invalid.');
    const { data, error } = await db().from('profiles').select('id').eq('id', id).is('deactivated_at', null).maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'This person no longer has an account.');
    return json({ url: contactsLink(id) });
  });
}

/** A photo in base64, or null when there is none or it cannot be read (the contact matters more). */
async function photoOf(path: unknown): Promise<string | null> {
  if (typeof path !== 'string' || !path) return null;
  const { data, error } = await db().storage.from('intranet').download(path);
  if (error || !data) {
    logError('contacts.photo', error ?? new Error('empty'));
    return null;
  }
  return Buffer.from(await data.arrayBuffer()).toString('base64');
}

export function contactsGet(request: Request): Promise<Response> {
  return handle(async () => {
    const who = readContactsLink(new URL(request.url));
    const everyone = db().from('profiles').select(MEMBER_COLUMNS).is('deactivated_at', null);
    const [{ data, error }, { data: offices, error: officesError }] = await Promise.all([
      who === 'all' ? everyone : everyone.eq('id', who),
      db().from('offices').select('id, name, address'),
    ]);
    if (error) throw error;
    if (officesError) throw officesError;
    const rows = data ?? [];
    if (!rows.length) throw new HttpError(404, 'This person no longer has an account.');
    const officeById = new Map((offices ?? []).map((o) => [String(o.id), { id: String(o.id), name: String(o.name), address: String(o.address ?? '') } satisfies Office]));
    const photos = await Promise.all(rows.map((row) => photoOf(row.avatar_path)));
    let left = PHOTOS_MAX;
    const people = rows
      .map((row, i) => ({ person: toTeamMember(row, new Map()), photo: photos[i] }))
      .sort((a, b) => (a.person.name || a.person.email).localeCompare(b.person.name || b.person.email, 'pl'));
    const cards = people.map(({ person, photo }) => {
      const fits = photo !== null && photo.length <= left;
      if (fits) left -= photo.length;
      return vcard(person, officeById.get(person.officeId ?? ''), fits ? photo : null);
    });
    const name = who === 'all' ? 'Nutri Partners contacts' : people[0].person.name || people[0].person.email;
    return new Response(cards.join(''), {
      headers: {
        'content-type': 'text/vcard; charset=utf-8',
        // "inline": an iPhone shows the contact at once; computers save the file either way.
        'content-disposition': `inline; filename="${vcardFileName(name)}"`,
        'cache-control': 'no-store',
      },
    });
  });
}
