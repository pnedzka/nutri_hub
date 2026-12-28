import { describe, expect, it } from 'vitest';
import { blockingProblems, doorCodesToSave, firstStepWithProblems, makesMicrosoft, stepOfServerError, stepProblems, templateForDepartment, wizardSteps, type NewUserForm } from './newUserWizard';

const form = (patch: Partial<NewUserForm> = {}): NewUserForm => ({
  email: 'anna@example.com', emailConfirm: 'anna@example.com', fullName: 'Anna Nowak', department: '', jobTitle: '', officeId: '', mobile: '', managerId: '', startDate: '', buddyId: '', ictLevel: '',
  role: 'user', apps: [], mailbox: true, mailboxDescription: '', mailboxSize: '5', sms: false, phone: '', knowledgeBase: true, microsoft: true, microsoftLicense: '', hubspot: true, leaveDays: '26', leaveFirstDays: '', onboarding: '', invite: true, password: '', doorCodes: {}, signature: {},
  ...patch,
});
const ctx = { mailboxDomains: ['example.com'], microsoftDomains: ['example.com'], doorCodes: true };

describe('wizardSteps', () => {
  it('lists every step for an administrator in production', () => {
    expect(wizardSteps(form(), ctx).map((s) => s.id)).toEqual(['person', 'team', 'signature', 'access', 'mailbox', 'microsoft', 'doors', 'signin', 'summary']);
  });

  it('leaves out the mailbox where none can be made and door codes for who may not enter them', () => {
    expect(wizardSteps(form(), { mailboxDomains: [], microsoftDomains: [], doorCodes: false }).map((s) => s.id)).toEqual(['person', 'team', 'signature', 'access', 'signin', 'summary']);
  });

  it('passes over Microsoft 365 for an address outside the company domains, and comes back there after its errors', () => {
    expect(wizardSteps(form({ email: 'anna@gmail.com' }), ctx).find((s) => s.id === 'microsoft')?.skipped).toBe(true);
    expect(wizardSteps(form(), ctx).find((s) => s.id === 'microsoft')?.skipped).toBe(false);
    expect(makesMicrosoft(form({ email: 'anna@gmail.com' }), ctx)).toBe(false);
    expect(makesMicrosoft(form({ microsoft: false }), ctx)).toBe(false);
    expect(stepOfServerError('A Microsoft 365 account needs an address in example.com.')).toBe('microsoft');
  });

  it('passes over the mailbox for an address outside the company domains', () => {
    expect(wizardSteps(form({ email: 'anna@gmail.com' }), ctx).find((s) => s.id === 'mailbox')?.skipped).toBe(true);
    expect(wizardSteps(form(), ctx).find((s) => s.id === 'mailbox')?.skipped).toBe(false);
  });
});

describe('stepProblems', () => {
  it('needs an address and a name', () => {
    expect(stepProblems('person', form({ email: 'anna', emailConfirm: 'anna', fullName: ' ' }), ctx)).toEqual({ email: expect.any(String), fullName: expect.any(String) });
    expect(stepProblems('person', form(), ctx)).toEqual({});
    expect(stepProblems('person', form({ emailConfirm: 'ana@example.com' }), ctx).emailConfirm).toMatch(/differ/);
    expect(stepProblems('person', form({ emailConfirm: ' Anna@Example.com ' }), ctx)).toEqual({});
  });

  it('checks the mobile like My profile and the text-message number like dhosting', () => {
    expect(stepProblems('team', form({ mobile: 'abc' }), ctx).mobile).toMatch(/digits/);
    expect(stepProblems('mailbox', form({ sms: true, phone: '123' }), ctx).phone).toMatch(/mobile number/);
    expect(stepProblems('mailbox', form({ sms: true }), ctx).phone).toMatch(/mobile number/);
    // Without the text message a leftover number does not matter: the password is handed over in person.
    expect(stepProblems('mailbox', form({ sms: false, phone: '123' }), ctx)).toEqual({});
    expect(stepProblems('mailbox', form({ sms: true, phone: '600 100 200' }), ctx)).toEqual({});
    expect(stepProblems('mailbox', form({ sms: true, phone: '123', mailbox: false }), ctx)).toEqual({});
  });

  it('takes an optional start date that is a real day', () => {
    expect(stepProblems('team', form({ startDate: '2027-01-04' }), ctx)).toEqual({});
    expect(stepProblems('team', form(), ctx)).toEqual({});
    for (const startDate of ['2027-02-31', '0027-01-04', '4.01.2027']) expect(stepProblems('team', form({ startDate }), ctx).startDate).toMatch(/Start date/);
  });

  it('wants a start password only without the invitation', () => {
    expect(stepProblems('signin', form({ invite: false, password: 'short' }), ctx).password).toMatch(/10 characters/);
    expect(stepProblems('signin', form({ invite: true }), ctx)).toEqual({});
  });

  it('checks door codes with a code and leaves out empty rows', () => {
    expect(stepProblems('doors', form({ doorCodes: { o1: [{ label: 'Downstairs', code: '' }] } }), ctx)).toEqual({});
    expect(stepProblems('doors', form({ doorCodes: { o1: [{ label: 'Downstairs', code: '1' }] } }), ctx)['doors:o1']).toMatch(/2–16 digits/);
    expect(doorCodesToSave({ o1: [{ label: 'Downstairs', code: '1234' }, { label: 'Upstairs', code: '' }], o2: [] })).toEqual([{ officeId: 'o1', codes: [{ id: null, label: 'Downstairs', code: '1234' }] }]);
  });

  it('finds the first step to fix', () => {
    const steps = wizardSteps(form(), ctx);
    expect(firstStepWithProblems(steps, form({ invite: false, mobile: 'x' }), ctx)).toBe('team');
    expect(firstStepWithProblems(steps, form(), ctx)).toBeNull();
  });
});

describe('templateForDepartment', () => {
  it('matches Trade, Administration and Logistics, other departments get Basic', () => {
    expect(templateForDepartment('trade')?.id).toBe('trade');
    expect(templateForDepartment('Administration')?.id).toBe('administration');
    expect(templateForDepartment('Finances')?.id).toBe('basic');
    expect(templateForDepartment(' ')).toBeUndefined();
  });
});

describe('stepOfServerError', () => {
  it('goes back to the step a message is about', () => {
    expect(stepOfServerError('A user with this address already exists.')).toBe('person');
    expect(stepOfServerError('The mail plan has no room for another mailbox (dhosting limit).')).toBe('mailbox');
    expect(stepOfServerError('The manager must have an active account.')).toBe('team');
    expect(stepOfServerError('The buddy must have an active account.')).toBe('team');
    expect(stepOfServerError('Start date: choose a day from the calendar.')).toBe('team');
    expect(stepOfServerError('You can only give apps you have yourself (not: Purchase).')).toBe('access');
    expect(stepOfServerError('Days of leave: a number from 0 to 60, in half days.')).toBe('access');
    expect(stepOfServerError('Something else.')).toBe('summary');
  });
});

describe('the signature step', () => {
  it('checks the choices and takes the server messages about the signature', () => {
    expect(stepProblems('signature', form({ signature: { template: 'modern' } }), ctx)).toEqual({});
    expect(stepProblems('signature', form({ signature: { accent: 'red' } }), ctx).signature).toBeTruthy();
    expect(stepOfServerError('Job title in the signature is invalid.')).toBe('signature');
  });
});

describe('days of leave (Paweł, 28.12.2026)', () => {
  it('are asked only for whoever gets Leave; an empty first year is its share', () => {
    const of = (patch: Partial<NewUserForm>) => Object.keys(stepProblems('access', form(patch), ctx));
    expect(of({ apps: ['news'], leaveDays: 'x' })).toEqual([]);
    expect(of({ apps: ['leave'] })).toEqual([]);
    expect(of({ apps: ['leave'], leaveDays: '', leaveFirstDays: '61' })).toEqual(['leaveDays', 'leaveFirstDays']);
    expect(Object.keys(blockingProblems('access', form({ apps: ['leave'], leaveDays: '' }), ctx))).toEqual([]);
  });
});

describe('what stops "Next"', () => {
  it('lets an empty number and an empty start password wait, not a wrong one, and never the person', () => {
    const waiting = form({ sms: true, invite: false });
    expect(blockingProblems('mailbox', waiting, ctx)).toEqual({});
    expect(blockingProblems('signin', waiting, ctx)).toEqual({});
    expect(firstStepWithProblems(wizardSteps(waiting, ctx), waiting, ctx)).toBe('mailbox');
    expect(blockingProblems('mailbox', form({ sms: true, phone: '12' }), ctx).phone).toBeTruthy();
    expect(blockingProblems('signin', form({ invite: false, password: 'short' }), ctx).password).toBeTruthy();
    expect(blockingProblems('team', form({ mobile: 'abc' }), ctx).mobile).toBeTruthy();
    expect(blockingProblems('person', form({ fullName: '' }), ctx).fullName).toBeTruthy();
  });
});
