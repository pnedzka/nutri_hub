// A Microsoft 365 account for a new person (User management → Add user; owner's decision of 24.12.2026; rules in
// shared/microsoft365.ts, README "Uprawnienia"), through Microsoft Graph.
//
// No password or secret of Microsoft is kept: Vercel signs a short-lived token for every request to a function
// (header x-vercel-oidc-token) and the app "Nutri Intranet" in Microsoft Entra trusts it, but only for the production
// environment of this project (federated credential). The app may create accounts (User.Create), give licences
// (LicenseAssignment.ReadWrite.All) and list them (LicenseAssignment.Read.All), nothing else.
//
// The start password is made here, returned once and changed by the person at the first sign-in. It is never saved,
// logged or sent to Sentry.

import { microsoftLogin, seatFor, toLicenses, type GraphSku, type MicrosoftLicense, type MicrosoftResult } from '../../shared/microsoft365.js';
import { inCompanyDomain } from '../../shared/companyMailbox.js';
import { mailboxPassword } from './companyMailbox.js';
import { HttpError } from './http.js';
import { logError } from './monitoring.js';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const NO_ANSWER = 'Microsoft 365 did not answer. Try again in a moment.';

interface Config {
  tenant: string;
  client: string;
}

type Vars = Record<string, string | undefined>;

/** Production only, so dev never creates real accounts. */
export function microsoftConfig(vars: Vars = process.env): Config | null {
  const tenant = vars.MS365_TENANT_ID?.trim();
  const client = vars.MS365_CLIENT_ID?.trim();
  return tenant && client && vars.VERCEL_ENV === 'production' ? { tenant, client } : null;
}

/** The domains where Add user can create a Microsoft 365 account (empty: the step is not shown). */
export const microsoftDomains = (vars: Vars = process.env): string[] =>
  microsoftConfig(vars) ? (vars.MS365_DOMAINS?.trim() || 'nutripartners.co').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean) : [];

/** The domain of the Microsoft logins, when it is not the one of the company addresses (….onmicrosoft.com). */
export const microsoftAccountDomain = (vars: Vars = process.env): string | null => vars.MS365_ACCOUNT_DOMAIN?.trim().toLowerCase() || null;

/** A refusal of Graph: its status and error code; the message stays out of the logs (it may name the person). */
class GraphError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: string;
  constructor(what: string, status: number, code: string, detail: string) {
    super(`Microsoft ${what}: HTTP ${status} ${code}`.trim());
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

/** Exchanges the token Vercel signed for this request for one of Microsoft Graph. */
async function accessToken(request: Request, config: Config, fetcher: typeof fetch): Promise<string> {
  const assertion = request.headers.get('x-vercel-oidc-token');
  if (!assertion) throw new Error('Microsoft token: no x-vercel-oidc-token on the request');
  const response = await fetcher(`https://login.microsoftonline.com/${encodeURIComponent(config.tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: config.client,
      scope: 'https://graph.microsoft.com/.default',
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: assertion,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const answer = (await response.json().catch(() => ({}))) as { access_token?: string; error?: string; error_codes?: number[] };
  if (!response.ok || !answer.access_token) throw new GraphError('token', response.status, [answer.error, ...(answer.error_codes ?? [])].filter(Boolean).join(' '), '');
  return answer.access_token;
}

async function graph<T>(token: string, what: string, path: string, body: unknown, fetcher: typeof fetch): Promise<T> {
  const response = await fetcher(`${GRAPH}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const answer = (await response.json().catch(() => ({}))) as T & { error?: { code?: string; message?: string } };
  if (!response.ok) throw new GraphError(what, response.status, answer.error?.code ?? '', answer.error?.message ?? '');
  return answer;
}

const skus = async (token: string, fetcher: typeof fetch) => (await graph<{ value?: GraphSku[] }>(token, 'subscribedSkus', '/subscribedSkus', undefined, fetcher)).value ?? [];

function noAnswer(where: string, error: unknown): HttpError {
  logError(where, error);
  return new HttpError(502, error instanceof GraphError ? 'Microsoft 365 refused the Intranet. An administrator should check the app "Nutri Intranet" in Microsoft Entra.' : NO_ANSWER);
}

/** The company's licences with how many are free. */
export async function microsoftLicenses(request: Request, fetcher: typeof fetch = fetch): Promise<MicrosoftLicense[]> {
  const config = microsoftConfig();
  if (!config) throw new HttpError(400, 'Microsoft 365 accounts can be created only in the production Intranet.');
  try {
    return toLicenses(await skus(await accessToken(request, config, fetcher), fetcher));
  } catch (error) {
    throw noAnswer('microsoft365.licenses', error);
  }
}

export interface MicrosoftPerson {
  email: string;
  fullName: string | null;
  jobTitle?: string;
  department?: string;
}

/** The body of POST /users: `email` is the Microsoft login; Polish usage location (a licence needs one), a password to change at the first sign-in. */
export function microsoftUserBody(person: MicrosoftPerson, password: string) {
  const [first, ...rest] = (person.fullName ?? '').trim().split(/\s+/).filter(Boolean);
  return {
    accountEnabled: true,
    userPrincipalName: person.email,
    mailNickname: person.email.split('@')[0],
    displayName: person.fullName?.trim() || person.email,
    ...(rest.length ? { givenName: first, surname: rest.join(' ') } : {}),
    ...(person.jobTitle?.trim() ? { jobTitle: person.jobTitle.trim() } : {}),
    ...(person.department?.trim() ? { department: person.department.trim() } : {}),
    usageLocation: 'PL',
    passwordProfile: { password, forceChangePasswordNextSignIn: true },
  };
}

const assignLicense = (token: string, accountId: string, skuId: string, fetcher: typeof fetch) =>
  graph(token, 'assignLicense', `/users/${encodeURIComponent(accountId)}/assignLicense`, { addLicenses: [{ skuId }], removeLicenses: [] }, fetcher);

/**
 * Gives the free seats to the people who wait, in the given order. For each: the licence they got, 'gone' when their
 * Microsoft account no longer exists, 'failed' when Microsoft refused, null while there is no free seat.
 */
export async function assignWaiting(request: Request, waiting: readonly { accountId: string; skuId: string; name: string }[], fetcher: typeof fetch = fetch): Promise<({ license: string } | 'gone' | 'failed' | null)[]> {
  const config = microsoftConfig();
  if (!config || !waiting.length) return waiting.map(() => null);
  const token = await accessToken(request, config, fetcher);
  const licenses = toLicenses(await skus(token, fetcher));
  const results: ({ license: string } | 'gone' | 'failed' | null)[] = [];
  for (const person of waiting) {
    const seat = seatFor(person, licenses);
    if (!seat) {
      results.push(null);
      continue;
    }
    try {
      await assignLicense(token, person.accountId, seat.id, fetcher);
      seat.free--;
      results.push({ license: seat.name });
    } catch (error) {
      if (noSeat(error)) results.push(null);
      else if (error instanceof GraphError && error.status === 404) results.push('gone');
      else {
        logError('microsoft365.assignWaiting', error);
        results.push('failed');
      }
    }
  }
  return results;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A person whose account is made and whose licence has to be bought first. */
export interface WaitingAccount {
  accountId: string;
  login: string;
  skuId: string;
  name: string;
}

const noSeat = (error: unknown) => error instanceof GraphError && /available licenses|CountViolation/i.test(`${error.code} ${error.detail}`);

/**
 * Checks everything that can be checked before the Intranet account is made (access to Microsoft, the licence) and
 * returns the function that creates the Microsoft 365 account afterwards. That one never throws: the Intranet account
 * already exists then, so a failure is only reported. Without a free seat the account is made all the same and `queue`
 * saves that it waits for a licence (microsoftLicenseRequests.ts).
 */
export async function prepareMicrosoftAccount(
  request: Request,
  input: { email: string; license: string },
  fetcher: typeof fetch = fetch,
  pause: (ms: number) => Promise<unknown> = wait,
): Promise<(person: MicrosoftPerson, queue: (waiting: WaitingAccount) => Promise<void>) => Promise<MicrosoftResult>> {
  const config = microsoftConfig();
  const domains = microsoftDomains();
  if (!config) throw new HttpError(400, 'Microsoft 365 accounts can be created only in the production Intranet.');
  if (!inCompanyDomain(input.email, domains)) throw new HttpError(400, `A Microsoft 365 account needs an address in ${domains.join(', ')}.`);
  let token: string;
  let sku: MicrosoftLicense | null = null;
  try {
    token = await accessToken(request, config, fetcher);
    if (input.license) {
      sku = toLicenses(await skus(token, fetcher)).find((l) => l.id === input.license) ?? null;
      if (!sku) throw new HttpError(400, 'Choose the Microsoft 365 licence from the list.');
    }
  } catch (error) {
    throw error instanceof HttpError ? error : noAnswer('microsoft365.prepare', error);
  }

  return async (someone, queue) => {
    const login = microsoftLogin(someone.email, microsoftAccountDomain());
    const person = { ...someone, email: login };
    const password = mailboxPassword();
    let id: string;
    try {
      id = (await graph<{ id: string }>(token, 'create user', '/users', microsoftUserBody(person, password), fetcher)).id;
    } catch (error) {
      if (error instanceof GraphError && error.status === 400 && /already exists/i.test(error.detail)) return { status: 'exists', login };
      logError('microsoft365.create', error);
      if (error instanceof GraphError && /domain/i.test(error.detail)) return { status: 'failed', message: `the domain of ${login} is not verified in Microsoft 365.` };
      // Without an answer the account may exist all the same.
      return { status: 'failed', message: error instanceof GraphError ? 'Microsoft refused the account.' : 'Microsoft did not answer; the account may have been created.' };
    }
    if (!sku) return { status: 'created', login, password, license: null, warning: null };
    const { id: skuId, name } = sku;
    const unassigned = `The licence ${name} was not assigned. Assign it in the Microsoft admin center.`;
    const waitForSeat = async (): Promise<MicrosoftResult> => {
      try {
        await queue({ accountId: id, login, skuId, name });
        return { status: 'created', login, password, license: null, waiting: name, warning: null };
      } catch (error) {
        logError('microsoft365.queue', error);
        return { status: 'created', login, password, license: null, warning: unassigned };
      }
    };
    if (!sku.free) return waitForSeat();
    // A new account can take a few seconds to be visible everywhere in Microsoft.
    for (let attempt = 1; ; attempt++) {
      try {
        await assignLicense(token, id, skuId, fetcher);
        return { status: 'created', login, password, license: name, warning: null };
      } catch (error) {
        // Someone took the last seat in the meantime.
        if (noSeat(error)) return waitForSeat();
        if (attempt < 4) {
          await pause(attempt * 2000);
          continue;
        }
        logError('microsoft365.license', error);
        return { status: 'created', login, password, license: null, warning: unassigned };
      }
    }
  };
}
