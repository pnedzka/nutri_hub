// Two-step verification (MFA, an authenticator app with 6-digit codes: TOTP in Supabase Auth), from 12.12.2026
// (security audit, owner's decision): required for administrators, optional for everyone else. Whoever has a verified
// authenticator must confirm each sign-in with a code too. The browser shows the step (src/pages/MfaPage.tsx) and the
// server checks the session's level on every request (requireUser in api/_lib/auth.ts). README, "Logowanie".

import type { Role } from './access.ts';

/** aal1 = password (or a one-time e-mail link) only; aal2 = also a code from the authenticator. */
export type AssuranceLevel = 'aal1' | 'aal2';

/** What the person still has to do before using the Intranet: set up an authenticator, enter a code, or nothing. */
export type MfaStep = 'enroll' | 'verify' | null;

/**
 * The step for a session. `current` is the session's level; `next` is aal2 when the account has a verified
 * authenticator (Supabase's getAuthenticatorAssuranceLevel).
 */
export function mfaStep(role: Role, current: string | null | undefined, next: string | null | undefined): MfaStep {
  if (current === 'aal2') return null;
  if (next === 'aal2') return 'verify';
  return role === 'admin' ? 'enroll' : null;
}

/** Why the server refuses the session, or null: administrators and people with an authenticator need aal2. */
export function mfaProblem(role: Role, level: string | null | undefined, hasAuthenticator: boolean): string | null {
  if (level === 'aal2') return null;
  if (hasAuthenticator) return 'Confirm your sign-in with the code from your authenticator app.';
  if (role === 'admin') return 'Administrators must set up two-step verification. Reload the page to set it up.';
  return null;
}

/** The `aal` claim of a Supabase access token (read only after Supabase Auth has accepted the token). */
export function tokenLevel(token: string): string | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const text = atob(payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '='));
    const aal = (JSON.parse(text) as { aal?: unknown }).aal;
    return typeof aal === 'string' ? aal : null;
  } catch {
    return null;
  }
}

/** A code as typed or pasted ("123 456") → six digits, or null. */
export function cleanCode(value: string): string | null {
  const digits = value.replace(/\s+/g, '');
  return /^\d{6}$/.test(digits) ? digits : null;
}
