import { APP_NAMES, canEditProfiles, canUse, isAvailable, toApps, type AppId, type Role } from '../../shared/access.js';
import { mfaProblem, tokenLevel } from '../../shared/mfa.js';
import { HttpError } from './http.js';
import { db } from './supabase.js';
import { logError } from './monitoring.js';

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  role: Role;
  apps: AppId[];
}

export const PROFILE_COLUMNS = 'id, email, full_name, role, apps';

export function toProfile(row: Record<string, unknown>): Profile {
  return {
    id: String(row.id),
    email: String(row.email ?? ''),
    full_name: (row.full_name as string | null) ?? null,
    role: row.role === 'admin' ? 'admin' : 'user',
    apps: toApps(row.apps),
  };
}

/**
 * Why Supabase Auth did not confirm a session, when the session is not to blame: the API gateway rejected the hub's
 * own SUPABASE_SECRET_KEY (401 "Invalid API key", e.g. the key of the other environment), or Auth did not answer.
 * Signing in again fixes neither. Anything else (expired token, signed out, account removed) ends the session.
 */
export function serverAuthProblem(error: { status?: number; code?: string; message?: string }): 'key' | 'unavailable' | null {
  if (error.status === 401 && /api.?key/i.test(`${error.code ?? ''} ${error.message ?? ''}`)) return 'key';
  if (!error.status || error.status >= 500) return 'unavailable';
  return null;
}

/** The signed-in user (from the Supabase access token in the Authorization header) and their profile. */
export async function requireUser(request: Request): Promise<Profile> {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Please sign in.');
  const { data, error } = await db().auth.getUser(token);
  const problem = error ? serverAuthProblem(error) : null;
  if (problem) {
    logError('auth.getUser', error, { status: error!.status, code: error!.code });
    throw new HttpError(
      503,
      problem === 'key'
        ? 'Server configuration problem: the user database rejected the Intranet\'s key. Tell your administrator.'
        : 'The sign-in service is not responding. Try again in a moment.',
    );
  }
  if (error || !data.user) throw new HttpError(401, 'Your session has expired. Please sign in again.');
  const { data: row, error: readError } = await db().from('profiles').select(`${PROFILE_COLUMNS}, deactivated_at`).eq('id', data.user.id).maybeSingle();
  if (readError) throw readError;
  if (!row) throw new HttpError(403, 'Your account has no profile yet. Ask your administrator.');
  // A deactivated account is also banned in Supabase Auth, but a session started before that still has a valid token.
  if (row.deactivated_at) throw new HttpError(403, 'Your account has been deactivated. Ask your administrator.');
  const profile = toProfile(row);
  // Two-step verification (shared/mfa.ts): administrators and everyone with an authenticator need an aal2 session.
  // The token was just accepted by Supabase Auth, so its claims can be read as they are.
  const hasAuthenticator = (data.user.factors ?? []).some((f) => f.status === 'verified');
  const mfa = mfaProblem(profile.role, tokenLevel(token), hasAuthenticator);
  if (mfa) throw new HttpError(403, mfa);
  return profile;
}

export async function requireAdmin(request: Request): Promise<Profile> {
  const profile = await requireUser(request);
  if (profile.role !== 'admin') throw new HttpError(403, 'This feature is available to administrators only.');
  return profile;
}

/** An administrator, or someone with "Edit user profiles" (canEditProfiles): User management without admin rights. */
export async function requireProfileEditor(request: Request): Promise<Profile> {
  const profile = await requireUser(request);
  if (!canEditProfiles(profile)) throw new HttpError(403, 'This feature is available to administrators only.');
  return profile;
}

/** A person using one of the hub's own modules (News, Leave). */
export interface AppUser {
  id: string;
  email: string;
  name: string | null;
  isAdmin: boolean;
  /** profiles.apps: the module's own permissions (e.g. leave-admin). */
  apps: AppId[];
}

/** The signed-in user, if they may use this module of the hub (administrators, or the module in `profiles.apps`). */
export async function requireApp(request: Request, app: AppId): Promise<AppUser> {
  // Modules still in development are off on production (VITE_HUB_MODULES, shared/access.ts).
  if (!isAvailable(app, process.env.VITE_HUB_MODULES)) throw new HttpError(404, `${APP_NAMES[app]} is not available yet.`);
  const profile = await requireUser(request);
  if (!canUse(profile, app)) throw new HttpError(403, `You don't have access to ${APP_NAMES[app]}. Ask your administrator.`);
  return { id: profile.id, email: profile.email.toLowerCase(), name: profile.full_name?.trim() || null, isAdmin: profile.role === 'admin', apps: profile.apps };
}
