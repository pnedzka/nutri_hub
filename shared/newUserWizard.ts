// User management → Add user as a step-by-step wizard (owner's decision of 13.12.2026; Claude Doc "Plan: Add user jako
// kreator krok po kroku"). Pure rules shared by the page and its tests: which steps there are, what each step checks
// before "Next", and the access template suggested by the department. The server checks everything again
// (api/admin/users.ts, newAccountProblem, profileChanges, createCompanyMailbox).

import { TEMPLATES, type AccessTemplate } from './accessGroups.js';
import { dhostingPhone, inCompanyDomain, type MailboxSize } from './companyMailbox.js';
import { cleanDoorCodes, DoorCodeError } from './doorCodes.js';
import { isLeaveDays, LEAVE_DAYS_PROBLEM } from './leave.js';
import { cleanStartDate, profileChanges, ProfileError } from './profile.js';
import type { AppId, Role } from './access.js';
import type { Laptop } from './onboarding.js';
import { cleanSignatureChoices, SignatureError, type SignatureChoices } from './signatureProfile.js';

export type StepId = 'person' | 'team' | 'signature' | 'access' | 'mailbox' | 'microsoft' | 'doors' | 'signin' | 'summary';

export const STEP_LABELS: Record<StepId, string> = {
  person: 'Person',
  team: 'Team',
  signature: 'Signature',
  access: 'Access',
  mailbox: 'Mailbox',
  microsoft: 'Microsoft 365',
  doors: 'Door codes',
  signin: 'Sign-in',
  summary: 'Summary',
};

/** Longer titles, above each step's form. */
export const STEP_TITLES: Record<StepId, string> = {
  person: 'Person',
  team: 'Team and role',
  signature: 'E-mail signature',
  access: 'Apps and access',
  mailbox: 'Company mailbox',
  microsoft: 'Microsoft 365',
  doors: 'Door codes',
  signin: 'Sign-in',
  summary: 'Check and create',
};

export interface DoorRow {
  label: string;
  code: string;
}

export interface NewUserForm {
  email: string;
  /** The address typed a second time, to catch typos (owner's request of 14.12.2026). */
  emailConfirm: string;
  fullName: string;
  department: string;
  jobTitle: string;
  officeId: string;
  mobile: string;
  managerId: string;
  /** First day at work, YYYY-MM-DD (optional). */
  startDate: string;
  /** The colleague who helps in the first weeks (optional). */
  buddyId: string;
  ictLevel: string;
  role: Role;
  apps: AppId[];
  /** Create the company mailbox on dhosting (only offered for a company address). */
  mailbox: boolean;
  mailboxDescription: string;
  mailboxSize: MailboxSize;
  /** Send the mailbox password by text message; otherwise it is handed over in person (owner's request of 26.12.2026). */
  sms: boolean;
  /** Mobile for that text message. */
  phone: string;
  /** Connect the new mailbox to the knowledge base (on by default, owner's decision of 13.12.2026). */
  knowledgeBase: boolean;
  /** Create a Microsoft 365 account (owner's decision of 24.12.2026). */
  microsoft: boolean;
  /** The licence to give (subscribedSku.skuId); '' = none. */
  microsoftLicense: string;
  /** The person needs a HubSpot account: who creates those gets a to-do (owner's decision of 26.12.2026). */
  hubspot: boolean;
  /** Days of annual leave a year and in the first year ('' = its share from the start date), for who gets Leave (Paweł, 28.12.2026). */
  leaveDays: string;
  leaveFirstDays: string;
  /** A new onboarding list with this equipment (shared/onboarding.ts); '' = none (owner's request of 27.12.2026). */
  onboarding: Laptop | '';
  invite: boolean;
  password: string;
  /**
   * The e-mail signature: layout, colour, switches and fields corrected by hand (owner's decision of 21.12.2026;
   * the rest comes from the profile, shared/signatureProfile.ts).
   */
  signature: SignatureChoices;
  /** Personal door PINs by office id; rows without a code are left out. */
  doorCodes: Record<string, DoorRow[]>;
}

export interface WizardContext {
  /** Domains where a company mailbox can be made (empty outside production: no Mailbox step). */
  mailboxDomains: readonly string[];
  /** Domains where a Microsoft 365 account can be made (empty outside production: no Microsoft 365 step). */
  microsoftDomains: readonly string[];
  /** The person adding may enter door codes (administrators and "Manage door codes"). */
  doorCodes: boolean;
}

export interface WizardStep {
  id: StepId;
  label: string;
  /** Shown on the indicator but passed over (a mailbox for an address outside the company domains). */
  skipped: boolean;
}

/** The steps for this form: Mailbox only where mailboxes can be made, Door codes only for who may enter them. */
export function wizardSteps(form: Pick<NewUserForm, 'email'>, ctx: WizardContext): WizardStep[] {
  const ids: StepId[] = ['person', 'team', 'signature', 'access'];
  if (ctx.mailboxDomains.length) ids.push('mailbox');
  if (ctx.microsoftDomains.length) ids.push('microsoft');
  if (ctx.doorCodes) ids.push('doors');
  ids.push('signin', 'summary');
  const skipped = (id: StepId) =>
    (id === 'mailbox' && !inCompanyDomain(form.email, ctx.mailboxDomains)) || (id === 'microsoft' && !inCompanyDomain(form.email, ctx.microsoftDomains));
  return ids.map((id) => ({ id, label: STEP_LABELS[id], skipped: skipped(id) }));
}

/** Whether the company mailbox is made with this account. */
export const makesMailbox = (form: Pick<NewUserForm, 'email' | 'mailbox'>, ctx: Pick<WizardContext, 'mailboxDomains'>) =>
  form.mailbox && inCompanyDomain(form.email, ctx.mailboxDomains);

/** Whether a Microsoft 365 account is made with this account. */
export const makesMicrosoft = (form: Pick<NewUserForm, 'email' | 'microsoft'>, ctx: Pick<WizardContext, 'microsoftDomains'>) =>
  form.microsoft && inCompanyDomain(form.email, ctx.microsoftDomains);

/** Whether the person gets Leave, so the days of leave are set with the account. */
export const getsLeave = (form: Pick<NewUserForm, 'role' | 'apps'>) => form.role === 'admin' || form.apps.includes('leave');

/** The template of a department (Trade, Administration, Logistics by name; any other department: Basic). */
export function templateForDepartment(department: string): AccessTemplate | undefined {
  const name = department.trim().toLowerCase();
  if (!name) return undefined;
  return TEMPLATES.find((t) => t.label.toLowerCase() === name) ?? TEMPLATES.find((t) => t.id === 'basic');
}

/** Door rows to save: those with a code, by office. */
export function doorCodesToSave(doorCodes: NewUserForm['doorCodes']): { officeId: string; codes: { id: null; label: string; code: string }[] }[] {
  return Object.entries(doorCodes)
    .map(([officeId, rows]) => ({ officeId, codes: rows.filter((r) => r.code.trim()).map((r) => ({ id: null, label: r.label, code: r.code })) }))
    .filter((o) => o.codes.length);
}

const MIN_PASSWORD = 10;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * What is wrong in one step, by field (empty: the step is fine). Fields: email, emailConfirm, fullName, jobTitle, department,
 * mobile, startDate, signature, leaveDays, leaveFirstDays, phone, mailboxDescription, password, and `doors:<officeId>` for the door codes of an office.
 */
export function stepProblems(step: StepId, form: NewUserForm, ctx: WizardContext): Record<string, string> {
  const problems: Record<string, string> = {};
  const profile = (field: string, check: () => void) => {
    try {
      check();
    } catch (error) {
      if (error instanceof ProfileError) problems[field] = error.message;
      else throw error;
    }
  };
  switch (step) {
    case 'person':
      if (!EMAIL.test(form.email.trim())) problems.email = 'Enter the e-mail address the person will sign in with.';
      else if (form.emailConfirm.trim().toLowerCase() !== form.email.trim().toLowerCase()) problems.emailConfirm = 'The two addresses differ. Type the address again.';
      if (!form.fullName.trim()) problems.fullName = 'Enter the first name and surname.';
      else profile('fullName', () => profileChanges({ name: form.fullName }));
      break;
    case 'team':
      profile('department', () => profileChanges({ department: form.department }));
      profile('jobTitle', () => profileChanges({ jobTitle: form.jobTitle }));
      profile('mobile', () => profileChanges({ mobile: form.mobile }));
      profile('startDate', () => cleanStartDate(form.startDate));
      break;
    case 'signature':
      try {
        cleanSignatureChoices(form.signature);
      } catch (error) {
        if (error instanceof SignatureError) problems.signature = error.message;
        else throw error;
      }
      break;
    case 'access':
      if (getsLeave(form)) {
        if (!form.leaveDays.trim() || !isLeaveDays(form.leaveDays)) problems.leaveDays = LEAVE_DAYS_PROBLEM;
        if (form.leaveFirstDays.trim() && !isLeaveDays(form.leaveFirstDays)) problems.leaveFirstDays = LEAVE_DAYS_PROBLEM;
      }
      break;
    case 'mailbox':
      if (makesMailbox(form, ctx)) {
        if (form.sms && !dhostingPhone(form.phone)) problems.phone = 'Enter a mobile number, e.g. +48 600 100 200.';
        if (form.mailboxDescription.length > 100) problems.mailboxDescription = 'The description can have at most 100 characters.';
      }
      break;
    case 'doors':
      for (const { officeId, codes } of doorCodesToSave(form.doorCodes)) {
        try {
          cleanDoorCodes(codes);
        } catch (error) {
          if (error instanceof DoorCodeError) problems[`doors:${officeId}`] = error.message;
          else throw error;
        }
      }
      break;
    case 'signin':
      if (!form.invite && form.password.length < MIN_PASSWORD) problems.password = `The password must be at least ${MIN_PASSWORD} characters long.`;
      break;
    default:
      break;
  }
  return problems;
}

/**
 * The problems that stop "Next": all of them in Person (the address decides which steps follow); elsewhere only what was
 * typed wrong. A field still empty (the number for the text message, the start password) can wait until the end.
 */
export function blockingProblems(step: StepId, form: NewUserForm, ctx: WizardContext): Record<string, string> {
  const problems = stepProblems(step, form, ctx);
  if (step === 'person') return problems;
  if (!form.phone.trim()) delete problems.phone;
  if (!form.password) delete problems.password;
  if (!form.leaveDays.trim()) delete problems.leaveDays;
  return problems;
}

/** The first step (in order) with a problem, or null when everything can be saved. */
export function firstStepWithProblems(steps: readonly WizardStep[], form: NewUserForm, ctx: WizardContext): StepId | null {
  for (const step of steps) if (!step.skipped && Object.keys(stepProblems(step.id, form, ctx)).length) return step.id;
  return null;
}

/** The step a message from the server belongs to, so the wizard can go back there. */
export function stepOfServerError(message: string): StepId {
  if (/microsoft/i.test(message)) return 'microsoft';
  if (/signature/i.test(message)) return 'signature';
  if (/address|e-mail|already exists/i.test(message) && !/mailbox|dhosting/i.test(message)) return 'person';
  if (/mailbox|dhosting|phone number|plan/i.test(message)) return 'mailbox';
  if (/days of leave|apps|administrator accounts/i.test(message)) return 'access';
  if (/manager|buddy|start date|office|job title|department|mobile/i.test(message)) return 'team';
  if (/password/i.test(message)) return 'signin';
  return 'summary';
}

/** Departments that work without HubSpot (Paweł, 29.12.2026): the form does not ask for an account there unless ticked. */
const NO_HUBSPOT = ['logistics'];
export const worksInHubSpot = (department: string): boolean => !NO_HUBSPOT.includes(department.trim().toLowerCase());
