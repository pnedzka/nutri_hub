// A Microsoft 365 account created together with a new Intranet account (User management → Add user, owner's decision of
// 24.12.2026). Pure rules shared by the page, the server (api/_lib/microsoft365.ts) and their tests.

/** A licence of the company in Microsoft 365, as the wizard offers it. */
export interface MicrosoftLicense {
  /** subscribedSku.skuId */
  id: string;
  name: string;
  total: number;
  free: number;
}

/** What Graph says about one subscription (GET /subscribedSkus), only the fields used here. */
export interface GraphSku {
  skuId?: string;
  skuPartNumber?: string;
  capabilityStatus?: string;
  appliesTo?: string;
  consumedUnits?: number;
  prepaidUnits?: { enabled?: number };
}

/** Graph gives only part numbers; the usual ones by the name on the invoice, any other as it is. */
const SKU_NAMES: Record<string, string> = {
  O365_BUSINESS_ESSENTIALS: 'Microsoft 365 Business Basic',
  O365_BUSINESS_PREMIUM: 'Microsoft 365 Business Standard',
  'Microsoft_365_Business_Standard_EEA_(no_Teams)': 'Microsoft 365 Business Standard (no Teams)',
  'Office_365_w/o_Teams_Bundle_Business_Standard': 'Microsoft 365 Business Standard (no Teams)',
  SPB: 'Microsoft 365 Business Premium',
  O365_BUSINESS: 'Microsoft 365 Apps for business',
  OFFICESUBSCRIPTION: 'Microsoft 365 Apps for enterprise',
  STANDARDPACK: 'Office 365 E1',
  ENTERPRISEPACK: 'Office 365 E3',
  SPE_E3: 'Microsoft 365 E3',
  SPE_E5: 'Microsoft 365 E5',
};

export const skuName = (partNumber: string) => SKU_NAMES[partNumber] ?? partNumber.replace(/_/g, ' ');

/** Free sign-up products come with thousands of seats (e.g. FLOW_FREE); they are not something to choose here. */
const FREE_PRODUCT_SEATS = 10_000;

/** The licences a person can get: active, for people, bought by the company; those with a free seat first. */
export function toLicenses(skus: readonly GraphSku[]): MicrosoftLicense[] {
  return skus
    .filter((s) => s.skuId && s.skuPartNumber && s.capabilityStatus === 'Enabled' && (s.appliesTo ?? 'User') === 'User')
    .map((s) => {
      const total = s.prepaidUnits?.enabled ?? 0;
      return { id: s.skuId!, name: skuName(s.skuPartNumber!), total, free: Math.max(0, total - (s.consumedUnits ?? 0)) };
    })
    .filter((l) => l.total > 0 && l.total < FREE_PRODUCT_SEATS)
    .sort((a, b) => Number(b.free > 0) - Number(a.free > 0) || a.name.localeCompare(b.name));
}

/**
 * The Microsoft login of a person: the first part of the company address in the domain Microsoft knows. The company's
 * own domain is not added in Microsoft 365, so logins end with ….onmicrosoft.com. Without a domain: the address itself.
 */
export const microsoftLogin = (email: string, accountDomain: string | null) => {
  const address = email.trim().toLowerCase();
  return accountDomain ? `${address.split('@')[0]}@${accountDomain}` : address;
};

/** The licence chosen at first: one with a free seat, otherwise the one the company has most of (to be bought). */
export const defaultLicense = (licenses: readonly MicrosoftLicense[]): MicrosoftLicense | null =>
  licenses.find((l) => l.free > 0) ?? [...licenses].sort((a, b) => b.total - a.total)[0] ?? null;

const plan = (name: string) => name.replace(/ \(no Teams\)$/, '');

/**
 * The free seat for someone who waits for a licence (owner's request of 25.12.2026): the one chosen for them, or the
 * same plan with or without Teams, because the company changes from one to the other on renewal.
 */
export const seatFor = (wanted: { skuId: string; name: string }, licenses: readonly MicrosoftLicense[]): MicrosoftLicense | null =>
  licenses.find((l) => l.id === wanted.skuId && l.free > 0) ?? licenses.find((l) => plan(l.name) === plan(wanted.name) && l.free > 0) ?? null;

/** What happened with the Microsoft 365 account of a new person. The password is shown once and never saved. */
export type MicrosoftResult =
  | { status: 'created'; login: string; password: string; license: string | null; /** The licence they wait for: an administrator has to buy it. */ waiting?: string | null; warning: string | null }
  | { status: 'exists'; login: string }
  | { status: 'failed'; message: string };

/** GET /api/admin/users?resource=new-user-microsoft */
export interface MicrosoftLicensesAnswer {
  licenses: MicrosoftLicense[];
}
