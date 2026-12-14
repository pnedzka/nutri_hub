// A company mailbox on dhosting, created together with a new account (User management → Add user, 13.12.2026,
// owner's decision; rules in shared/companyMailbox.ts, README "Uprawnienia"). Uses the same API account as the
// out-of-office replies (api/_lib/awayMail.ts): production only, so dev never creates real mailboxes.
//
// The start password is made here, returned once to the administrator who created the account (and, with a phone
// number, sent by dhosting in a text message). It is never saved, logged or sent to Sentry.

import { randomInt } from 'node:crypto';
import { dhostingPhone, inCompanyDomain, mailboxErrorText, DEFAULT_MAILBOX_SIZE, type MailboxSize } from '../../shared/companyMailbox.js';
import { dhostingConfig, type DhostingConfig } from './awayMail.js';
import { HttpError } from './http.js';
import { logError } from './monitoring.js';

/** The domains where Add user can create a mailbox: none outside production or without the API account. */
export const mailboxDomains = (vars: Record<string, string | undefined> = process.env): string[] =>
  dhostingConfig(vars) ? (vars.MAILBOX_DOMAINS?.trim() || 'nutripartners.co').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean) : [];

/** A start password: 16 characters with upper and lower case, digits and a sign, without look-alikes. */
export function mailboxPassword(pick: (max: number) => number = randomInt): string {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#%*-_+'];
  const all = sets.join('');
  const chars = sets.map((set) => set[pick(set.length)]);
  while (chars.length < 16) chars.push(all[pick(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export interface CreateMailboxBody {
  MailboxName: string;
  Password: string;
  mailboxDescription: string;
  PhoneNumber?: string;
  SendSms?: boolean;
  Quota?: number;
  mailboxQuotaUnlimited?: boolean;
}

/**
 * The body of /email/createMailbox: a text message with the password when there is a phone; the size in GB (Quota,
 * 1.0 = 1 GB; 5 GB by default) or unlimited within the plan.
 */
export function createMailboxBody(email: string, password: string, description: string, phone: string | null, size: MailboxSize = DEFAULT_MAILBOX_SIZE): CreateMailboxBody {
  const body: CreateMailboxBody = { MailboxName: email, Password: password, mailboxDescription: description.slice(0, 100) };
  if (phone) Object.assign(body, { PhoneNumber: phone, SendSms: true });
  if (size === 'unlimited') body.mailboxQuotaUnlimited = true;
  else Object.assign(body, { Quota: Number(size), mailboxQuotaUnlimited: false });
  return body;
}

/** The dhosting error code in an answer ("120460"), or null. */
export const dhostingErrorCode = (text: string) => text.match(/\b(12\d{4})\b/)?.[1] ?? null;

async function call(config: DhostingConfig, method: string, path: string, body: unknown, fetcher: typeof fetch): Promise<{ ok: boolean; status: number; text: string }> {
  const response = await fetcher(`${config.url}${path}`, {
    method,
    headers: {
      authorization: `Basic ${Buffer.from(`${config.user}:${config.password}`).toString('base64')}`,
      accept: 'application/json',
      'content-type': 'application/json',
      'accept-language': 'pl',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  return { ok: response.ok, status: response.status, text: await response.text().catch(() => '') };
}

/** The mailbox is already on the list of its domain (the answer names it, with or without the domain). */
export function listHasMailbox(text: string, email: string): boolean {
  const lower = text.toLowerCase();
  const [local] = email.toLowerCase().split('@');
  return lower.includes(`"${email.toLowerCase()}"`) || lower.includes(`"${local}"`);
}

export type MailboxResult = { status: 'created'; password: string; sms: boolean } | { status: 'exists' };

/**
 * Creates the mailbox, or says it already exists. Throws HttpError (502) with words for the administrator when
 * dhosting refuses, before the account is made, so the administrator can simply try again.
 */
export async function createCompanyMailbox(
  input: { email: string; fullName: string | null; phone: string; description?: string; size?: MailboxSize },
  fetcher: typeof fetch = fetch,
): Promise<MailboxResult> {
  const config = dhostingConfig();
  const domains = mailboxDomains();
  if (!config || !domains.length) throw new HttpError(400, 'Company mailboxes can be created only in the production Intranet.');
  const email = input.email.trim().toLowerCase();
  if (!inCompanyDomain(email, domains)) throw new HttpError(400, `A company mailbox needs an address in ${domains.join(', ')}.`);
  const phone = input.phone.trim() ? dhostingPhone(input.phone) : null;
  if (input.phone.trim() && !phone) throw new HttpError(400, 'Enter the mobile number with the country code, for example +48 600 100 200.');

  const list = await call(config, 'POST', '/email/getMailboxList', { Domain: email.split('@')[1] }, fetcher).catch((e) => {
    logError('companyMailbox.list', e);
    throw new HttpError(502, 'dhosting did not answer. Try again in a moment.');
  });
  if (!list.ok) {
    logError('companyMailbox.list', new Error(`dhosting getMailboxList: HTTP ${list.status}`), { code: dhostingErrorCode(list.text) });
    throw new HttpError(502, 'dhosting did not answer. Try again in a moment.');
  }
  if (listHasMailbox(list.text, email)) return { status: 'exists' };

  const password = mailboxPassword();
  const created = await call(config, 'POST', '/email/createMailbox', createMailboxBody(email, password, input.description?.trim() || input.fullName || email, phone, input.size ?? DEFAULT_MAILBOX_SIZE), fetcher).catch((e) => {
    logError('companyMailbox.create', e);
    throw new HttpError(502, 'dhosting did not answer. Try again in a moment.');
  });
  if (!created.ok) {
    const code = dhostingErrorCode(created.text);
    logError('companyMailbox.create', new Error(`dhosting createMailbox: HTTP ${created.status}`), { code });
    throw new HttpError(502, `${mailboxErrorText(code)} The account was not created.`);
  }
  return { status: 'created', password, sms: Boolean(phone) };
}
