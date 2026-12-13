// Company mailbox on dhosting created with a new account (User management → Add user, 13.12.2026, owner's decision).
// Pure rules, shared by the form and the server (api/_lib/companyMailbox.ts, README "Uprawnienia").

/** The domain of an address, lower case ("" without one). */
export const mailDomain = (email: string) => email.trim().toLowerCase().split('@')[1] ?? '';

/** The address is in one of the company mail domains (only those mailboxes are on dhosting). */
export const inCompanyDomain = (email: string, domains: readonly string[]) => {
  const domain = mailDomain(email);
  return Boolean(domain) && domains.includes(domain);
};

/**
 * A mobile number in the form dhosting wants ("+48.600100200"), or null when it is not one. Polish numbers may be
 * written without the country code; others need it ("+420 …"). Spaces, dashes and brackets are ignored.
 */
export function dhostingPhone(value: string): string | null {
  const raw = value.trim();
  if (!raw) return null;
  const plus = raw.startsWith('+') || raw.startsWith('00');
  const digits = raw.replace(/^00/, '').replace(/\D/g, '');
  if (!plus && digits.length === 9) return `+48.${digits}`;
  if (digits.startsWith('48') && digits.length === 11) return `+48.${digits.slice(2)}`;
  if (plus && digits.length >= 8 && digits.length <= 15) {
    // Country codes have 1–3 digits; without a list, the national part is taken as the last 9 digits.
    const national = digits.slice(-9);
    const country = digits.slice(0, -9);
    if (country.length >= 1 && country.length <= 3) return `+${country}.${national}`;
  }
  return null;
}

/** Mailbox sizes offered in Add user, in GB ("unlimited" = no limit within the plan); 5 GB by default (owner, 13.12.2026). */
export const MAILBOX_SIZES = ['1', '2', '5', '10', '20', 'unlimited'] as const;
export type MailboxSize = (typeof MAILBOX_SIZES)[number];

export const DEFAULT_MAILBOX_SIZE = '5';

/** The size from a request: a known choice, or the default 5 GB. */
export const mailboxSize = (value: unknown): MailboxSize =>
  (MAILBOX_SIZES as readonly string[]).includes(String(value)) ? (String(value) as MailboxSize) : DEFAULT_MAILBOX_SIZE;

/** Why dhosting refused, in words for the administrator (error codes from the API documentation). */
export function mailboxErrorText(code: string | null): string {
  switch (code) {
    case '120460':
      return 'The mail plan has no room for another mailbox (dhosting limit).';
    case '120450':
      return 'dhosting does not accept this address.';
    case '120452':
      return 'dhosting did not accept the generated password. Try again.';
    case '120451':
    case '120458':
      return 'dhosting did not accept the phone number.';
    case '120457':
      return 'The mailbox size is over the plan limit.';
    default:
      return 'dhosting could not create the mailbox.';
  }
}
