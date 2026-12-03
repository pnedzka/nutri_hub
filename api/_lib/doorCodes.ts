// Door codes of the offices (3.12.2026, owner's request; README "Kody do drzwi"), behind /api/people?resource=door-codes
// (the Hobby plan allows 12 functions):
//
//   GET    …&resource=door-codes                     → DoorCodesState (labels only, never the codes)
//   GET    …&resource=door-codes&action=activity     → { events: DoorCodeEvent[] }   who looked and changed (administrators)
//   GET    …&resource=door-codes&action=holders      → { holders: DoorCodeHolder[] }  personal codes by person, labels only (Manage door codes)
//   POST   …&resource=door-codes&action=register-options → passkey creation options (Face ID / fingerprint, once per device)
//   POST   …&resource=door-codes&action=register     body { response } → { ok }
//   POST   …&resource=door-codes&action=reveal-options   → passkey request options
//   POST   …&resource=door-codes&action=reveal       body { response } → { offices: OfficeDoors[] } with the codes
//   PUT    …&resource=door-codes                     body { officeId, userId, codes } → DoorCodesState   (Manage door codes)
//
// A code is shared (user_id null, everyone active sees it) or personal (one employee's own PIN; only they see it,
// owner's decision of 3.12.2026). Whoever manages the codes enters them but never gets anyone's personal code back.
//
// The codes leave the server only after a passkey assertion with user verification (Face ID, fingerprint or the
// device's screen lock), checked here against the public key saved at registration and a one-time challenge. Every
// reveal and change is logged (door_code_events). The codes never go to logs, Sentry or e-mails.

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import {
  canManageDoorCodes,
  cleanDoorCodes,
  DoorCodeError,
  resolveDoorCodes,
  sortOffices,
  type DoorCodeEvent,
  type DoorCodeHolder,
  type DoorCodesState,
  type OfficeDoors,
} from '../../shared/doorCodes.js';
import { isUuid } from '../../shared/profile.js';
import { requireUser, type Profile } from './auth.js';
import { appUrl, handle, HttpError, json, readJson } from './http.js';
import { logError } from './monitoring.js';
import { notify } from './notifications.js';
import { db } from './supabase.js';

export const isDoorCodesRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'door-codes';

const CHALLENGE_MINUTES = 5;

/** The site the passkeys belong to: the address the browser called (production, dev and each preview separately). */
function site(request: Request): { rpID: string; origin: string } {
  const url = new URL(request.url);
  return { rpID: url.hostname, origin: url.origin };
}

function deviceName(request: Request): string {
  const ua = request.headers.get('user-agent') ?? '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (/Macintosh/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows';
  return 'Device';
}

interface PasskeyRow {
  id: string;
  public_key: string;
  counter: number;
  transports: string[] | null;
}

async function passkeysOf(userId: string): Promise<PasskeyRow[]> {
  const { data, error } = await db().from('passkeys').select('id, public_key, counter, transports').eq('user_id', userId);
  if (error) throw error;
  return (data ?? []) as PasskeyRow[];
}

async function saveChallenge(userId: string, purpose: 'register' | 'reveal', challenge: string): Promise<void> {
  const expires = new Date(Date.now() + CHALLENGE_MINUTES * 60_000).toISOString();
  const { error } = await db().from('webauthn_challenges').upsert({ user_id: userId, purpose, challenge, expires_at: expires });
  if (error) throw error;
}

/** The challenge sent to this person for this purpose, used once: it is deleted whatever the answer. */
async function takeChallenge(userId: string, purpose: 'register' | 'reveal'): Promise<string> {
  const { data, error } = await db().from('webauthn_challenges').delete().eq('user_id', userId).eq('purpose', purpose).select('challenge, expires_at');
  if (error) throw error;
  const row = data?.[0];
  if (!row || new Date(String(row.expires_at)).getTime() < Date.now()) throw new HttpError(400, 'The confirmation took too long. Try again.');
  return String(row.challenge);
}

async function logEvent(userId: string, action: 'viewed' | 'changed', officeId: string | null, holderId: string | null = null): Promise<void> {
  const { error } = await db().from('door_code_events').insert({ user_id: userId, action, office_id: officeId, holder_id: holderId });
  if (error) throw error;
}

/** Every office with the codes the person sees: shared ones and their own (labels only, unless `withCodes`), the
 * person's own office first. Shared codes come before personal ones. */
async function officeDoors(viewer: Profile, withCodes: boolean): Promise<OfficeDoors[]> {
  const [offices, codes, me] = await Promise.all([
    db().from('offices').select('id, name'),
    db()
      .from('office_door_codes')
      .select(withCodes ? 'id, office_id, user_id, label, code, position, updated_at' : 'id, office_id, user_id, label, position, updated_at')
      .or(`user_id.is.null,user_id.eq.${viewer.id}`)
      .order('position'),
    db().from('profiles').select('office_id').eq('id', viewer.id).maybeSingle(),
  ]);
  for (const r of [offices, codes, me]) if (r.error) throw r.error;
  const rows = ((codes.data ?? []) as unknown as { id: string; office_id: string; user_id: string | null; label: string; code?: string; updated_at: string }[])
    .sort((a, b) => Number(a.user_id !== null) - Number(b.user_id !== null));
  return sortOffices(
    (offices.data ?? []).map((o) => {
      const own = rows.filter((c) => c.office_id === o.id);
      return {
        officeId: String(o.id),
        office: String(o.name),
        mine: me.data?.office_id === o.id,
        codes: own.map((c) => ({ id: String(c.id), label: c.label, personal: c.user_id !== null, ...(withCodes ? { code: String(c.code) } : {}) })),
        updatedAt: own.reduce<string | null>((max, c) => (!max || c.updated_at > max ? c.updated_at : max), null),
      };
    }),
  );
}

async function state(viewer: Profile): Promise<DoorCodesState> {
  const [offices, passkeys] = await Promise.all([officeDoors(viewer, false), passkeysOf(viewer.id)]);
  return { offices, hasPasskey: passkeys.length > 0, canManage: canManageDoorCodes(viewer), isAdmin: viewer.role === 'admin' };
}

const action = (request: Request) => new URL(request.url).searchParams.get('action');

export function doorCodesGet(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await requireUser(request);
    if (action(request) === 'activity') {
      if (viewer.role !== 'admin') throw new HttpError(403, 'This feature is available to administrators only.');
      const [events, people, offices] = await Promise.all([
        db().from('door_code_events').select('user_id, action, office_id, holder_id, created_at').order('created_at', { ascending: false }).limit(100),
        db().from('profiles').select('id, full_name, email'),
        db().from('offices').select('id, name'),
      ]);
      for (const r of [events, people, offices]) if (r.error) throw r.error;
      const names = new Map((people.data ?? []).map((p) => [String(p.id), (p.full_name as string | null)?.trim() || String(p.email ?? '')]));
      const officeNames = new Map((offices.data ?? []).map((o) => [String(o.id), String(o.name)]));
      const list: DoorCodeEvent[] = (events.data ?? []).map((e) => ({
        at: String(e.created_at),
        person: (e.user_id && names.get(String(e.user_id))) || 'Former user',
        action: e.action === 'changed' ? 'changed' : 'viewed',
        office: e.office_id ? officeNames.get(String(e.office_id)) ?? null : null,
        holder: e.holder_id ? names.get(String(e.holder_id)) ?? 'Former user' : null,
      }));
      return json({ events: list });
    }
    if (action(request) === 'holders') {
      if (!canManageDoorCodes(viewer)) throw new HttpError(403, 'Only administrators and people allowed to manage door codes can see this.');
      const [people, codes] = await Promise.all([
        db().from('profiles').select('id, full_name, email, deactivated_at'),
        db().from('office_door_codes').select('id, office_id, user_id, label').not('user_id', 'is', null).order('position'),
      ]);
      for (const r of [people, codes]) if (r.error) throw r.error;
      const rows = codes.data ?? [];
      const holders: DoorCodeHolder[] = (people.data ?? [])
        .map((p) => ({
          id: String(p.id),
          name: (p.full_name as string | null)?.trim() || String(p.email ?? ''),
          deactivated: Boolean(p.deactivated_at),
          codes: rows.filter((c) => c.user_id === p.id).map((c) => ({ id: String(c.id), officeId: String(c.office_id), label: String(c.label) })),
        }))
        .filter((h) => !h.deactivated || h.codes.length)
        .sort((a, b) => a.name.localeCompare(b.name, 'pl'));
      return json({ holders });
    }
    return json(await state(viewer));
  });
}

export function doorCodesPost(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await requireUser(request);
    const { rpID, origin } = site(request);
    switch (action(request)) {
      case 'register-options': {
        const existing = await passkeysOf(viewer.id);
        const options = await generateRegistrationOptions({
          rpName: 'Nutri Partners Intranet',
          rpID,
          userName: viewer.email,
          userDisplayName: viewer.full_name?.trim() || viewer.email,
          userID: new TextEncoder().encode(viewer.id),
          attestationType: 'none',
          excludeCredentials: existing.map((p) => ({ id: p.id, transports: p.transports ?? undefined })),
          // A passkey of this device (Face ID, Touch ID, fingerprint, Windows Hello), always with user verification.
          authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
        });
        await saveChallenge(viewer.id, 'register', options.challenge);
        return json(options);
      }
      case 'register': {
        const body = await readJson<{ response?: RegistrationResponseJSON }>(request);
        if (!body.response) throw new HttpError(400, 'Invalid request data.');
        const expectedChallenge = await takeChallenge(viewer.id, 'register');
        const result = await verifyRegistrationResponse({
          response: body.response,
          expectedChallenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
        }).catch((error: unknown) => {
          logError('doorCodes.register', error);
          throw new HttpError(400, 'This device could not be set up. Try again.');
        });
        if (!result.verified) throw new HttpError(400, 'This device could not be set up. Try again.');
        const { credential } = result.registrationInfo;
        const { error } = await db().from('passkeys').upsert({
          id: credential.id,
          user_id: viewer.id,
          public_key: isoBase64URL.fromBuffer(credential.publicKey),
          counter: credential.counter,
          transports: credential.transports ?? [],
          device: deviceName(request),
        });
        if (error) throw error;
        return json({ ok: true });
      }
      case 'reveal-options': {
        const passkeys = await passkeysOf(viewer.id);
        if (!passkeys.length) throw new HttpError(409, 'Set up Face ID or fingerprint first.');
        const options = await generateAuthenticationOptions({
          rpID,
          allowCredentials: passkeys.map((p) => ({ id: p.id, transports: (p.transports ?? undefined) as never })),
          userVerification: 'required',
        });
        await saveChallenge(viewer.id, 'reveal', options.challenge);
        return json(options);
      }
      case 'reveal': {
        const body = await readJson<{ response?: AuthenticationResponseJSON }>(request);
        if (!body.response?.id) throw new HttpError(400, 'Invalid request data.');
        const expectedChallenge = await takeChallenge(viewer.id, 'reveal');
        // Only a passkey of this person: someone else's device cannot show the codes to this account.
        const passkey = (await passkeysOf(viewer.id)).find((p) => p.id === body.response!.id);
        if (!passkey) throw new HttpError(403, 'This Face ID / fingerprint is not set up for your account. Set it up again.');
        const result = await verifyAuthenticationResponse({
          response: body.response,
          expectedChallenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          credential: { id: passkey.id, publicKey: isoBase64URL.toBuffer(passkey.public_key), counter: Number(passkey.counter), transports: passkey.transports ?? undefined },
          requireUserVerification: true,
        }).catch((error: unknown) => {
          logError('doorCodes.reveal', error);
          throw new HttpError(403, 'We could not confirm it is you. Try again.');
        });
        if (!result.verified) throw new HttpError(403, 'We could not confirm it is you. Try again.');
        const { error } = await db().from('passkeys').update({ counter: result.authenticationInfo.newCounter, last_used_at: new Date().toISOString() }).eq('id', passkey.id);
        if (error) throw error;
        await logEvent(viewer.id, 'viewed', null);
        return json({ offices: await officeDoors(viewer, true) });
      }
      default:
        throw new HttpError(400, 'Unknown action.');
    }
  });
}

export function doorCodesPut(request: Request): Promise<Response> {
  return handle(async () => {
    const viewer = await requireUser(request);
    if (!canManageDoorCodes(viewer)) throw new HttpError(403, 'Only administrators and people allowed to manage door codes can change them.');
    const body = await readJson<{ officeId?: unknown; userId?: unknown; codes?: unknown }>(request);
    if (!isUuid(body.officeId)) throw new HttpError(400, 'Office ID is invalid.');
    if (body.userId != null && !isUuid(body.userId)) throw new HttpError(400, 'Person ID is invalid.');
    const holderId = (body.userId as string | null | undefined) ?? null;
    const { data: office, error: officeError } = await db().from('offices').select('id, name').eq('id', body.officeId).maybeSingle();
    if (officeError) throw officeError;
    if (!office) throw new HttpError(404, 'This office no longer exists.');
    let holder: { id: string; email: string; name: string; active: boolean } | null = null;
    if (holderId) {
      const { data, error } = await db().from('profiles').select('id, email, full_name, deactivated_at').eq('id', holderId).maybeSingle();
      if (error) throw error;
      if (!data) throw new HttpError(404, 'This person no longer exists.');
      holder = { id: String(data.id), email: String(data.email ?? ''), name: (data.full_name as string | null)?.trim() || '', active: !data.deactivated_at };
    }
    const saved = db().from('office_door_codes').select('id, label, code').eq('office_id', office.id);
    const { data: before, error: beforeError } = await (holderId ? saved.eq('user_id', holderId) : saved.is('user_id', null)).order('position');
    if (beforeError) throw beforeError;
    let codes: { label: string; code: string }[];
    try {
      codes = resolveDoorCodes(cleanDoorCodes(body.codes), (before ?? []).map((b) => ({ id: String(b.id), code: String(b.code) })));
    } catch (error) {
      if (error instanceof DoorCodeError) throw new HttpError(400, error.message);
      throw error;
    }
    const same = JSON.stringify((before ?? []).map((c) => [c.label, c.code])) === JSON.stringify(codes.map((c) => [c.label, c.code]));
    if (!same) {
      const remove = db().from('office_door_codes').delete().eq('office_id', office.id);
      const { error: deleteError } = await (holderId ? remove.eq('user_id', holderId) : remove.is('user_id', null));
      if (deleteError) throw deleteError;
      if (codes.length) {
        const now = new Date().toISOString();
        const { error } = await db()
          .from('office_door_codes')
          .insert(codes.map((c, i) => ({ office_id: office.id, user_id: holderId, label: c.label, code: c.code, position: i, updated_at: now, updated_by: viewer.id })));
        if (error) throw error;
      }
      await logEvent(viewer.id, 'changed', String(office.id), holderId);
      // Whoever sees the codes is told that they changed, without the codes (they are shown only after Face ID):
      // everyone active for a shared code, the person alone for a personal one. Only a new code is news; renaming a
      // door or removing a code is not.
      const oldCodes = new Set((before ?? []).map((b) => String(b.code)));
      if (codes.some((c) => !oldCodes.has(c.code))) {
        let to: { id: string; email: string; name: string }[];
        if (holder) {
          to = holder.active && holder.id !== viewer.id ? [holder] : [];
        } else {
          const { data: people, error } = await db().from('profiles').select('id, email, full_name').is('deactivated_at', null);
          if (error) throw error;
          to = (people ?? []).map((p) => ({ id: String(p.id), email: String(p.email ?? ''), name: (p.full_name as string | null)?.trim() || '' }));
        }
        if (to.length) {
          await notify(appUrl(request), {
            module: 'offices',
            kind: 'door-codes.changed',
            actorId: viewer.id,
            to,
            title: holder ? `Your door code for ${office.name} is ready` : `Door codes of ${office.name} changed`,
            body: holder ? 'Open the Intranet home page to see your code.' : 'Open the Intranet home page to see the new codes.',
            link: '/',
            email: holder
              ? {
                  module: 'Biura',
                  title: `Twój kod do drzwi: ${office.name}`,
                  lead: `Masz nowy osobisty kod do drzwi w biurze ${office.name}.`,
                  todo: 'Kod zobaczysz na stronie głównej Intranetu, w karcie „Office door codes”, po potwierdzeniu Face ID lub odciskiem palca. To Twój osobisty kod: nie przekazuj go nikomu. Ze względów bezpieczeństwa nie wysyłamy kodów e-mailem.',
                  button: 'Otwórz Intranet',
                  footer: 'Dostajesz tę wiadomość, bo masz konto w Intranecie Nutri Partners.',
                }
              : {
                  module: 'Biura',
                  title: `Nowe kody do drzwi: ${office.name}`,
                  lead: `Zmieniły się kody do drzwi w biurze ${office.name}.`,
                  todo: 'Nowe kody zobaczysz na stronie głównej Intranetu, w karcie „Office door codes”, po potwierdzeniu Face ID lub odciskiem palca. Ze względów bezpieczeństwa nie wysyłamy kodów e-mailem.',
                  button: 'Otwórz Intranet',
                  footer: 'Dostajesz tę wiadomość, bo masz konto w Intranecie Nutri Partners.',
                },
          });
        }
      }
    }
    return json(await state(viewer));
  });
}
