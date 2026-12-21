// One e-mail signature per account (owner's decision of 21.12.2026): made from the profile when the account is
// created (Add user → Signature, with a preview and corrections), kept with the account (profiles.email_signature)
// and used wherever the Intranet sends e-mails as that person (Recruitment: e-mails to candidates).
//
// Only the choices are stored: the template, the colour, what is shown and the fields corrected by hand. Everything
// else comes from the profile each time, so a new phone number or office reaches the signature without anyone
// touching it. The look is the signature generator's (shared/emailSignature.ts).

import {
  ACCENT_PRESETS,
  buildSignatureHtml,
  buildSignatureText,
  COMPANY_SOCIAL,
  DEFAULT_DISCLAIMER,
  DEFAULT_WEBSITE,
  defaultLogoUrl,
  toHttpUrl,
  type SignatureData,
  type SignatureTemplate,
} from './emailSignature.js';

/** Fields of the signature that can be corrected by hand (otherwise they come from the profile). */
export const TEXT_FIELDS = ['fullName', 'position', 'department', 'phone', 'mobile', 'address', 'linkedin'] as const;
export type TextField = (typeof TEXT_FIELDS)[number];

export const TEXT_LABELS: Record<TextField, string> = {
  fullName: 'Name',
  position: 'Job title',
  department: 'Department',
  phone: 'Phone',
  mobile: 'Mobile',
  address: 'Address',
  linkedin: 'LinkedIn',
};

/** What can be switched on and off. */
export const SWITCHES = ['showPhoto', 'showIcons', 'showCerts', 'showLogo', 'showDisclaimer', 'showEco'] as const;
export type SwitchField = (typeof SWITCHES)[number];

export const SWITCH_LABELS: Record<SwitchField, string> = {
  showPhoto: 'Profile photo',
  showIcons: 'Contact icons',
  showCerts: 'Certificates (ISO 9001, Organic)',
  showLogo: 'Logo',
  showDisclaimer: 'Confidentiality note',
  showEco: 'Eco note',
};

/** The stored choices: everything optional; an empty object is the signature straight from the profile. */
export type SignatureChoices = Partial<Pick<SignatureData, TextField | 'template' | 'accent' | Exclude<SwitchField, 'showPhoto'>>> & {
  showPhoto?: boolean;
};

/** The profile behind a signature. */
export interface SignaturePerson {
  name: string | null;
  email: string;
  jobTitle: string | null;
  department: string | null;
  phone: string | null;
  mobile: string | null;
  linkedin: string | null;
  /** The office address in English (for signatures). */
  officeAddress: string | null;
  /** A public copy of the profile photo (bucket signature-photos), or null. */
  photoUrl: string | null;
}

export class SignatureError extends Error {}

const TEMPLATES: readonly SignatureTemplate[] = ['modern', 'minimal', 'banner'];
const MAX_TEXT = 200;
const HEX = /^#[0-9a-f]{6}$/i;

/** Checks the choices sent by the browser; unknown keys are dropped, wrong values refused. */
export function cleanSignatureChoices(input: unknown): SignatureChoices {
  if (input === null || input === undefined) return {};
  if (typeof input !== 'object' || Array.isArray(input)) throw new SignatureError('The signature could not be read. Try again.');
  const given = input as Record<string, unknown>;
  const out: SignatureChoices = {};
  for (const key of TEXT_FIELDS) {
    const value = given[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') throw new SignatureError(`${TEXT_LABELS[key]} in the signature is invalid.`);
    if (value.length > MAX_TEXT) throw new SignatureError(`${TEXT_LABELS[key]} in the signature can have at most ${MAX_TEXT} characters.`);
    out[key] = value.trim();
  }
  if (given.template !== undefined) {
    if (!TEMPLATES.includes(given.template as SignatureTemplate)) throw new SignatureError('Choose one of the signature layouts.');
    out.template = given.template as SignatureTemplate;
  }
  if (given.accent !== undefined) {
    if (typeof given.accent !== 'string' || !HEX.test(given.accent)) throw new SignatureError('The signature colour is invalid.');
    out.accent = given.accent.toUpperCase();
  }
  for (const key of SWITCHES) {
    if (given[key] === undefined) continue;
    if (typeof given[key] !== 'boolean') throw new SignatureError(`${SWITCH_LABELS[key]} must be on or off.`);
    out[key] = given[key] as boolean;
  }
  return out;
}

/** The generator's starting point (its defaults()), without the person. */
export function signatureDefaults(): SignatureData {
  return {
    fullName: '',
    position: '',
    department: '',
    phone: '',
    mobile: '',
    email: '',
    website: DEFAULT_WEBSITE,
    linkedin: COMPANY_SOCIAL.linkedin,
    instagram: COMPANY_SOCIAL.instagram,
    facebook: COMPANY_SOCIAL.facebook,
    address: '',
    photoUrl: '',
    template: 'modern',
    accent: ACCENT_PRESETS[0].value,
    showLogo: true,
    showDisclaimer: true,
    disclaimer: DEFAULT_DISCLAIMER,
    showEco: false,
    showIcons: true,
    showCerts: true,
    logoUrl: defaultLogoUrl(),
  };
}

/** The signature fields the profile gives (only those filled in), as the generator reads them. */
export function profileSignatureFields(person: SignaturePerson): Partial<SignatureData> {
  const fields: Partial<SignatureData> = {
    fullName: person.name ?? '',
    position: person.jobTitle ?? '',
    department: person.department ?? '',
    phone: person.phone ?? '',
    mobile: person.mobile ?? '',
    email: person.email.toLowerCase(),
    linkedin: person.linkedin ?? '',
    address: person.officeAddress ?? '',
    photoUrl: person.photoUrl ?? '',
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => String(value).trim())) as Partial<SignatureData>;
}

/** The whole signature of a person: the defaults, then the profile, then the choices made by hand. */
export function signatureData(person: SignaturePerson, choices: SignatureChoices = {}): SignatureData {
  const { showPhoto, ...rest } = choices;
  // An emptied field stays empty on purpose (e.g. no desk phone in the signature).
  const data: SignatureData = { ...signatureDefaults(), ...profileSignatureFields(person), ...rest };
  if (showPhoto === false) data.photoUrl = '';
  if (data.linkedin) data.linkedin = toHttpUrl(data.linkedin);
  return data;
}

export interface BuiltSignature {
  html: string;
  text: string;
}

/** The signature ready for an e-mail: HTML below the message and the plain-text part. */
export function buildSignature(person: SignaturePerson, choices: SignatureChoices = {}): BuiltSignature {
  const data = signatureData(person, choices);
  return { html: buildSignatureHtml(data), text: buildSignatureText(data) };
}

/** The value a corrected field would have without the correction (shown as the field's placeholder). */
export function profileValue(person: SignaturePerson, field: TextField): string {
  return String(profileSignatureFields(person)[field] ?? (field === 'linkedin' ? COMPANY_SOCIAL.linkedin : ''));
}

/** Choices without the fields that only repeat the profile, so later profile changes still reach the signature. */
export function choicesToKeep(person: SignaturePerson, choices: SignatureChoices): SignatureChoices {
  const out: SignatureChoices = { ...choices };
  for (const key of TEXT_FIELDS) if (out[key] !== undefined && out[key] === profileValue(person, key)) delete out[key];
  return out;
}
