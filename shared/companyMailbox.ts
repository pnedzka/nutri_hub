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

// --- How full the mailbox is (14.12.2026, owner: a warning for the person and for Administration) ---

/** What dhosting says about a mailbox (/email/getMailboxInformation), in MB; null where it did not say. */
export interface MailboxUsage {
  usedMb: number | null;
  /** null with `unlimited` (no own limit within the plan) or when dhosting did not say. */
  quotaMb: number | null;
  unlimited: boolean;
  /** email_status, e.g. "Active", "Blocked by Admin". */
  status: string | null;
}

/** From this share of the size on the person and Administration are warned; from FULL_PERCENT again, more urgently. */
export const WARN_PERCENT = 85;
export const FULL_PERCENT = 95;

/** How much of the size is used (0–100+, rounded), or null without both numbers. */
export const usedPercent = (usage: MailboxUsage | null): number | null =>
  usage && usage.usedMb !== null && usage.quotaMb ? Math.round((usage.usedMb / usage.quotaMb) * 100) : null;

export type UsageLevel = 'ok' | 'warning' | 'full';

/** The warning level: "full" from FULL_PERCENT, "warning" from WARN_PERCENT; null when the share is unknown. */
export function usageLevel(usage: MailboxUsage | null): UsageLevel | null {
  const percent = usedPercent(usage);
  if (percent === null) return null;
  return percent >= FULL_PERCENT ? 'full' : percent >= WARN_PERCENT ? 'warning' : 'ok';
}

/** "740 MB", "4.6 GB". */
export function formatMb(mb: number): string {
  if (mb < 1024) return `${Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb < 10 ? Math.round(gb * 10) / 10 : Math.round(gb)} GB`;
}

/** The size choice that matches a quota (to preselect it), or null. */
export function sizeOfQuota(usage: MailboxUsage | null): MailboxSize | null {
  if (!usage) return null;
  if (usage.unlimited) return 'unlimited';
  if (!usage.quotaMb) return null;
  const gb = String(Math.round((usage.quotaMb / 1024) * 10) / 10);
  return (MAILBOX_SIZES as readonly string[]).includes(gb) ? (gb as MailboxSize) : null;
}

const UNITS: Record<string, number> = { b: 1 / 1048576, kb: 1 / 1024, kib: 1 / 1024, mb: 1, mib: 1, gb: 1024, gib: 1024, tb: 1048576 };

/**
 * A size in MB from what dhosting wrote: "4.5 GB", "740MB", a number. The documentation has no example of the answer,
 * so a bare number is read by its key ("…_bytes", "…_mb", "…_gb") and else by its size: above a million bytes, above
 * 200 MB, else GB (the unit of Quota when it is set).
 */
export function readSize(value: unknown, key = ''): number | null {
  if (typeof value === 'string') {
    const match = value.trim().replace(',', '.').match(/^(-?\d+(?:\.\d+)?)\s*([a-z]*)$/i);
    if (!match) return null;
    const unit = match[2].toLowerCase();
    if (unit) return unit in UNITS ? Number(match[1]) * UNITS[unit] : null;
    return readSize(Number(match[1]), key);
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  const k = key.toLowerCase();
  if (/byte/.test(k)) return value / 1048576;
  if (/kb$/.test(k)) return value / 1024;
  if (/mb$/.test(k)) return value;
  if (/gb$/.test(k)) return value * 1024;
  if (value > 1_000_000) return value / 1048576;
  if (value > 200) return value;
  return value * 1024;
}

/** An object or a list written as text inside the answer ('{"quota":5}'), else the value itself. */
function unwrap(value: unknown): unknown {
  if (typeof value !== 'string' || !/^\s*[[{]/.test(value)) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/** Every key and value of an answer, also in nested objects and lists ("Data": [{…}]), keys in lower case. */
function flatten(raw: unknown, into: [string, unknown][] = [], key = ''): [string, unknown][] {
  const value = unwrap(raw);
  if (Array.isArray(value)) value.forEach((inner) => flatten(inner, into, key));
  else if (value && typeof value === 'object') for (const [inner, v] of Object.entries(value)) flatten(v, into, inner.toLowerCase());
  else if (key) into.push([key, value]);
  return into;
}

/**
 * The shape of an answer for the log: the path of every field and the kind of its value, never the value. Of sizes
 * the unit and the number of digits stay ("9.9 GB"), because that is what has to be read; other texts are "text".
 */
export function answerShape(text: string): string {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return 'not JSON';
  }
  const seen = new Set<string>();
  const kind = (value: unknown): string => {
    if (typeof value === 'number') return `number ${String(value).replace(/\d/g, '9')}`;
    if (typeof value !== 'string') return value === null ? 'null' : typeof value;
    return /^[\d.,\s/%-]*\d[\d.,\s/%-]*([kmgt]?i?b)?(\s*\/\s*[\d.,]+\s*([kmgt]?i?b)?)?$/i.test(value) ? `"${value.replace(/\d/g, '9')}"` : value ? 'text' : 'empty';
  };
  // A name can only be a field name: an address or a number as a key would be data.
  const name = (key: string) => (/^[a-z_][a-z_ -]{0,39}$/i.test(key) ? key : '*');
  const walk = (raw: unknown, path: string) => {
    const value = unwrap(raw);
    if (Array.isArray(value)) {
      if (!value.length) seen.add(`${path}[] empty`);
      value.forEach((inner) => walk(inner, `${path}[]`));
    } else if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) walk(inner, path ? `${path}.${name(key)}` : name(key));
    else seen.add(`${path}: ${kind(value)}`);
  };
  walk(data, '');
  return [...seen].join('; ').slice(0, 1000);
}

/**
 * The usage from /email/getMailboxInformation. dhosting answers (seen on 2.01.2027, not in its documentation)
 * Data.quota.wielkosc_skrzynki_mb (used, a text) and limit_skrzynki_mb (the quota), both also as …_format. The names
 * are matched loosely in case they change; -1 or "unlimited" as the quota = no own limit. Null when nothing about the size is there.
 */
export function parseMailboxInfo(text: string): MailboxUsage | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const fields = flatten(data);
  const find = (test: (key: string) => boolean) => fields.find(([key, value]) => test(key) && value !== null && value !== '');
  const statusField = find((k) => k === 'email_status');
  const status = typeof statusField?.[1] === 'string' ? statusField[1] : null;
  const percentField = find((k) => /percent|procent/.test(k));
  const usedField = find((k) => /used|usage|uzyt|zajet|wielkosc|current_size|^size$|mailbox_size/.test(k) && !/percent|procent/.test(k));
  const quotaField = find((k) => /quota|limit/.test(k) && !/used|usage|percent|procent|unlimited/.test(k));
  const unlimitedFlag = find((k) => /unlimited/.test(k));
  const quotaRaw = quotaField?.[1];
  const unlimited = unlimitedFlag?.[1] === true || unlimitedFlag?.[1] === 1 || unlimitedFlag?.[1] === 'true' || quotaRaw === -1 || quotaRaw === '-1' || (typeof quotaRaw === 'string' && /unlimit|bez limitu|nielimit/i.test(quotaRaw));
  let quotaMb = !unlimited && quotaField ? readSize(quotaRaw, quotaField[0]) : null;
  let usedMb = usedField ? readSize(usedField[1], usedField[0]) : null;
  // Both in one text: "4.6 GB / 5 GB", "740 / 5120 MB" (the unit of the quota counts for both).
  const both = fields.map(([, value]) => (typeof value === 'string' ? value.trim().match(/^(\d+(?:[.,]\d+)?)\s*([a-z]*)\s*\/\s*(\d+(?:[.,]\d+)?)\s*([a-z]+)$/i) : null)).find(Boolean);
  if (both && (usedMb === null || quotaMb === null)) {
    quotaMb = readSize(`${both[3]} ${both[4]}`);
    usedMb = readSize(`${both[1]} ${both[2] || both[4]}`);
  }
  // Two bare numbers without a unit in their names: the used size is in the unit of the quota.
  const bare = (field: [string, unknown] | undefined) => typeof field?.[1] === 'number' && !/byte|kb$|mb$|gb$/.test(field[0]);
  if (bare(usedField) && bare(quotaField) && quotaMb !== null && Number(quotaRaw) > 0) usedMb = Number(usedField![1]) * (quotaMb / Number(quotaRaw));
  // Only a share and the used size: the quota follows from them.
  if (quotaMb === null && !unlimited && usedMb !== null && percentField && Number(percentField[1]) > 0) quotaMb = (usedMb * 100) / Number(percentField[1]);
  if (usedMb === null && quotaMb === null && !unlimited) return status ? { usedMb: null, quotaMb: null, unlimited: false, status } : null;
  return { usedMb, quotaMb, unlimited, status };
}

// --- Who changes the size (14.12.2026, owner's decision) ---

/** Administration changes the size up to this many GB; above it (and unlimited) an administrator gives a second consent. */
export const ADMINISTRATION_MAX_GB = 10;

/** The size needs an administrator's consent when Administration asks for it. */
export const needsAdminConsent = (size: MailboxSize) => size === 'unlimited' || Number(size) > ADMINISTRATION_MAX_GB;

/**
 * Who may change mailbox sizes: administrators any size; Administration (department "Administration" with "Edit user
 * profiles", so they can open User management → Edit) up to ADMINISTRATION_MAX_GB, a bigger size as a request.
 */
export function sizeChanger(person: { role: string; apps: readonly string[]; department: string | null }): 'admin' | 'administration' | null {
  if (person.role === 'admin') return 'admin';
  if (person.department === 'Administration' && person.apps.includes('edit-users')) return 'administration';
  return null;
}

/** A bigger size waiting for an administrator. */
export interface SizeRequest {
  size: MailboxSize;
  requestedBy: string;
  at: string;
}

/** The answer of /api/people?resource=company-mailbox. */
export interface CompanyMailboxAnswer {
  /** false outside production, without the API account or for an address outside the company domains. */
  available: boolean;
  email: string;
  usage: MailboxUsage | null;
  /** The viewer may change the size: any (admins), up to ADMINISTRATION_MAX_GB at once (Administration). */
  canChange: boolean;
  /** The biggest size the viewer sets at once; bigger ones become a request. null = any. */
  maxSize: MailboxSize | null;
  /** A bigger size waiting for an administrator's consent, and whether the viewer gives it. */
  pending: SizeRequest | null;
  canDecide: boolean;
}

export const sizeLabel = (size: MailboxSize) => (size === 'unlimited' ? 'Unlimited (within the plan)' : `${size} GB`);
