import type { Request } from '@playwright/test';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type WebAuthnCredential,
} from '@simplewebauthn/server';
import { canManageDoorCodes, cleanDoorCodes, resolveDoorCodes, sortOffices, type DoorCodeEvent, type DoorCodesState, type OfficeDoors } from '../shared/doorCodes.ts';
import type { AppId } from '../shared/access.ts';

// The Office door codes API (api/_lib/doorCodes.ts) in memory, with the real passkey checks of @simplewebauthn/server:
// the tests use Chromium's virtual authenticator (WebAuthn over the DevTools protocol), so a passkey is created,
// saved and verified as on a phone, only without Face ID.

const ORIGIN = 'http://localhost:5179';
const RP_ID = 'localhost';

export interface DoorCodesFake {
  offices: { id: string; name: string; codes: { id: string; label: string; code: string; updatedAt: string }[] }[];
  /** The person's own office (profiles.office_id). */
  myOffice: string | null;
  passkeys: WebAuthnCredential[];
  events: DoorCodeEvent[];
  /** Notifications sent when codes changed (titles). */
  notices: string[];
}

export function doorCodesFake(): DoorCodesFake {
  return {
    offices: [
      { id: '00000000-0000-4000-8000-0000000000a1', name: 'Rzeszów', codes: [
        { id: 'c1', label: 'Downstairs door', code: '1357', updatedAt: '2026-12-03T10:00:00Z' },
        { id: 'c2', label: 'Upstairs door', code: '2468', updatedAt: '2026-12-03T10:00:00Z' },
      ] },
      { id: '00000000-0000-4000-8000-0000000000b2', name: 'Lublin', codes: [{ id: 'c3', label: 'Entrance', code: '9090', updatedAt: '2026-12-03T10:00:00Z' }] },
    ],
    myOffice: '00000000-0000-4000-8000-0000000000b2',
    passkeys: [],
    events: [],
    notices: [],
  };
}

type Me = { name: string; role: 'admin' | 'user'; apps: string[] };
type Answer = { body: unknown; status?: number };

export async function doorCodesAnswer(fake: DoorCodesFake, request: Request, url: URL, me: Me, challenges: Map<string, string>): Promise<Answer> {
  const person = { role: me.role, apps: me.apps as AppId[] };
  const doors = (withCodes: boolean): OfficeDoors[] =>
    sortOffices(fake.offices.map((o) => ({
      officeId: o.id, office: o.name, mine: o.id === fake.myOffice,
      codes: o.codes.map((c) => ({ id: c.id, label: c.label, ...(withCodes ? { code: c.code } : {}) })),
      updatedAt: o.codes[0]?.updatedAt ?? null,
    })));
  const state = (): DoorCodesState => ({ offices: doors(false), hasPasskey: fake.passkeys.length > 0, canManage: canManageDoorCodes(person), isAdmin: me.role === 'admin' });
  const action = url.searchParams.get('action');
  const method = request.method();

  if (method === 'GET' && action === 'activity') {
    return me.role === 'admin' ? { body: { events: fake.events } } : { body: { error: 'This feature is available to administrators only.' }, status: 403 };
  }
  if (method === 'GET') return { body: state() };

  if (method === 'PUT') {
    if (!canManageDoorCodes(person)) return { body: { error: 'Only administrators and people allowed to manage door codes can change them.' }, status: 403 };
    const body = request.postDataJSON() as { officeId: string; codes: unknown };
    const office = fake.offices.find((o) => o.id === body.officeId)!;
    try {
      const codes = resolveDoorCodes(cleanDoorCodes(body.codes), office.codes);
      const old = new Set(office.codes.map((c) => c.code));
      office.codes = codes.map((c, i) => ({ id: `n${Date.now()}${i}`, ...c, updatedAt: new Date().toISOString() }));
      fake.events.unshift({ at: new Date().toISOString(), person: me.name, action: 'changed', office: office.name });
      if (codes.some((c) => !old.has(c.code))) fake.notices.push(`Door codes of ${office.name} changed`);
      return { body: state() };
    } catch (error) {
      return { body: { error: (error as Error).message }, status: 400 };
    }
  }

  // POST: the passkey steps, checked as the server checks them.
  try {
    switch (action) {
      case 'register-options': {
        const options = await generateRegistrationOptions({
          rpName: 'Nutri Partners Intranet', rpID: RP_ID, userName: 'test@example.com', attestationType: 'none',
          excludeCredentials: fake.passkeys.map((p) => ({ id: p.id })),
          authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
        });
        challenges.set('register', options.challenge);
        return { body: options };
      }
      case 'register': {
        const { response } = request.postDataJSON();
        const result = await verifyRegistrationResponse({ response, expectedChallenge: challenges.get('register')!, expectedOrigin: ORIGIN, expectedRPID: RP_ID, requireUserVerification: true });
        challenges.delete('register');
        if (!result.verified) return { body: { error: 'This device could not be set up. Try again.' }, status: 400 };
        fake.passkeys.push(result.registrationInfo.credential);
        return { body: { ok: true } };
      }
      case 'reveal-options': {
        if (!fake.passkeys.length) return { body: { error: 'Set up Face ID or fingerprint first.' }, status: 409 };
        const options = await generateAuthenticationOptions({ rpID: RP_ID, allowCredentials: fake.passkeys.map((p) => ({ id: p.id })), userVerification: 'required' });
        challenges.set('reveal', options.challenge);
        return { body: options };
      }
      case 'reveal': {
        const { response } = request.postDataJSON();
        const credential = fake.passkeys.find((p) => p.id === response.id);
        if (!credential) return { body: { error: 'This Face ID / fingerprint is not set up for your account. Set it up again.' }, status: 403 };
        const result = await verifyAuthenticationResponse({ response, expectedChallenge: challenges.get('reveal')!, expectedOrigin: ORIGIN, expectedRPID: RP_ID, credential, requireUserVerification: true });
        challenges.delete('reveal');
        if (!result.verified) return { body: { error: 'We could not confirm it is you. Try again.' }, status: 403 };
        credential.counter = result.authenticationInfo.newCounter;
        fake.events.unshift({ at: new Date().toISOString(), person: me.name, action: 'viewed', office: null });
        return { body: { offices: doors(true) } };
      }
      default:
        return { body: { error: 'Unknown action.' }, status: 400 };
    }
  } catch (error) {
    return { body: { error: (error as Error).message }, status: 403 };
  }
}
