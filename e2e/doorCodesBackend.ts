import type { Request } from '@playwright/test';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type WebAuthnCredential,
} from '@simplewebauthn/server';
import { canManageDoorCodes, cleanDoorCodes, resolveDoorCodes, sortOffices, type DoorCodeEvent, type DoorCodeHolder, type DoorCodesState, type OfficeDoors } from '../shared/doorCodes.ts';
import type { AppId } from '../shared/access.ts';

// The Office door codes API (api/_lib/doorCodes.ts) in memory, with the real passkey checks of @simplewebauthn/server:
// the tests use Chromium's virtual authenticator (WebAuthn over the DevTools protocol), so a passkey is created,
// saved and verified as on a phone, only without Face ID. A code with `userId` is that person's own (personal).

const ORIGIN = 'http://localhost:5179';
const RP_ID = 'localhost';

type FakeCode = { id: string; userId: string | null; label: string; code: string; updatedAt: string };

export interface DoorCodesFake {
  offices: { id: string; name: string; codes: FakeCode[] }[];
  /** The person's own office (profiles.office_id). */
  myOffice: string | null;
  passkeys: WebAuthnCredential[];
  events: DoorCodeEvent[];
  /** Notifications sent when codes changed: title and how many people got it. */
  notices: { title: string; to: string[] }[];
}

/** Rzeszów: a shared downstairs code and the trader's own upstairs code; Lublin: a personal code of each trader. */
export function doorCodesFake(trader: string, otherTrader: string): DoorCodesFake {
  const at = '2026-12-03T10:00:00Z';
  return {
    offices: [
      { id: '00000000-0000-4000-8000-0000000000a1', name: 'Rzeszów', codes: [
        { id: 'c1', userId: null, label: 'Downstairs door', code: '1357', updatedAt: at },
        { id: 'c2', userId: trader, label: 'Upstairs door', code: '2468', updatedAt: at },
      ] },
      { id: '00000000-0000-4000-8000-0000000000b2', name: 'Lublin', codes: [
        { id: 'c3', userId: trader, label: 'Entrance', code: '9090', updatedAt: at },
        { id: 'c4', userId: otherTrader, label: 'Entrance', code: '5555', updatedAt: at },
      ] },
    ],
    myOffice: '00000000-0000-4000-8000-0000000000b2',
    passkeys: [],
    events: [],
    notices: [],
  };
}

type Me = { id: string; name: string; role: 'admin' | 'user'; apps: string[] };
type Person = { id: string; name: string };
type Answer = { body: unknown; status?: number };

export async function doorCodesAnswer(fake: DoorCodesFake, request: Request, url: URL, me: Me, challenges: Map<string, string>, people: Person[]): Promise<Answer> {
  const person = { role: me.role, apps: me.apps as AppId[] };
  const doors = (withCodes: boolean): OfficeDoors[] =>
    sortOffices(fake.offices.map((o) => {
      const seen = o.codes.filter((c) => c.userId === null || c.userId === me.id);
      return {
        officeId: o.id, office: o.name, mine: o.id === fake.myOffice,
        codes: seen.map((c) => ({ id: c.id, label: c.label, personal: c.userId !== null, ...(withCodes ? { code: c.code } : {}) })),
        updatedAt: seen[0]?.updatedAt ?? null,
      };
    }));
  const state = (): DoorCodesState => ({ offices: doors(false), hasPasskey: fake.passkeys.length > 0, canManage: canManageDoorCodes(person), isAdmin: me.role === 'admin' });
  const action = url.searchParams.get('action');
  const method = request.method();

  if (method === 'GET' && action === 'activity') {
    return me.role === 'admin' ? { body: { events: fake.events } } : { body: { error: 'This feature is available to administrators only.' }, status: 403 };
  }
  if (method === 'GET' && action === 'holders') {
    if (!canManageDoorCodes(person)) return { body: { error: 'Only administrators and people allowed to manage door codes can see this.' }, status: 403 };
    const holders: DoorCodeHolder[] = people
      .map((p) => ({
        id: p.id, name: p.name, deactivated: false,
        codes: fake.offices.flatMap((o) => o.codes.filter((c) => c.userId === p.id).map((c) => ({ id: c.id, officeId: o.id, label: c.label }))),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { body: { holders } };
  }
  if (method === 'GET') return { body: state() };

  if (method === 'PUT') {
    if (!canManageDoorCodes(person)) return { body: { error: 'Only administrators and people allowed to manage door codes can change them.' }, status: 403 };
    const body = request.postDataJSON() as { officeId: string; userId: string | null; codes: unknown };
    const office = fake.offices.find((o) => o.id === body.officeId)!;
    const owner = body.userId ?? null;
    const before = office.codes.filter((c) => c.userId === owner);
    try {
      const codes = resolveDoorCodes(cleanDoorCodes(body.codes), before);
      const old = new Set(before.map((c) => c.code));
      office.codes = [
        ...office.codes.filter((c) => c.userId !== owner),
        ...codes.map((c, i) => ({ id: `n${Date.now()}${i}`, userId: owner, ...c, updatedAt: new Date().toISOString() })),
      ];
      const holder = owner ? people.find((p) => p.id === owner)?.name ?? null : null;
      fake.events.unshift({ at: new Date().toISOString(), person: me.name, action: 'changed', office: office.name, holder });
      if (codes.some((c) => !old.has(c.code))) {
        fake.notices.push(owner
          ? { title: `Your door code for ${office.name} is ready`, to: owner === me.id ? [] : [holder ?? owner] }
          : { title: `Door codes of ${office.name} changed`, to: people.map((p) => p.name) });
      }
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
