import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Plus, Trash2, UserPlus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { INVITE_HOURS, inviteExpires } from '../../shared/accountLink.ts';
import { DEFAULT_MAILBOX_SIZE, MAILBOX_SIZES, inCompanyDomain, type MailboxSize } from '../../shared/companyMailbox.ts';
import { canManageDoorCodes, CODE_PATTERN, LABEL_MAX, MAX_CODES_PER_OFFICE, type DoorCodeHolder } from '../../shared/doorCodes.ts';
import { APP_NAMES, DEFAULT_APPS, grantableApps, type AppId } from '../../shared/access.ts';
import { applyTemplate, matchingTemplate } from '../../shared/accessGroups.ts';
import {
  doorCodesToSave,
  blockingProblems,
  firstStepWithProblems,
  makesMailbox,
  makesMicrosoft,
  STEP_TITLES,
  stepOfServerError,
  stepProblems,
  templateForDepartment,
  wizardSteps,
  type NewUserForm,
  type StepId,
} from '../../shared/newUserWizard.ts';
import { defaultLicense, microsoftLogin, type MicrosoftLicense, type MicrosoftLicensesAnswer, type MicrosoftResult } from '../../shared/microsoft365.ts';
import { AppPicker } from '../components/AppPicker';
import { Button } from '../components/Button';
import { Card, CardBody } from '../components/Card';
import { DOOR_CODES_URL } from '../components/DoorCodesForm';
import { Select } from '../components/Field';
import { Input } from '../components/Input';
import { IctLevelSelect } from '../components/IctLevelSelect';
import { formatDay } from '../../shared/format.ts';
import { START_DATE_PROBLEM } from '../../shared/profile.ts';
import { BuddySelect, ManagerSelect } from '../components/ManagerSelect';
import { PageHeader } from '../components/PageHeader';
import { HOME } from '../lib/breadcrumbs';
import { Stepper } from '../components/Stepper';
import { SignatureEditor } from '../components/SignatureEditor';
import { isLaptop, LAPTOP_NAMES, LAPTOPS, type OnboardingDetail } from '../../shared/onboarding.ts';
import { TEXT_FIELDS, type SignatureChoices, type SignaturePerson } from '../../shared/signatureProfile.ts';
import { available } from '../apps';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useStepParam } from '../lib/stepParam';
import { randomPassword } from '../lib/password';
import { usePeople } from '../lib/people';
import { useToast } from '../lib/toast';
import { askConfirm } from '../lib/confirm';

type MailboxAnswer = { status: 'created'; password: string; sms: boolean } | { status: 'exists' } | null;
type KnowledgeBaseAnswer = { status: 'connected' } | { status: 'failed'; message: string } | { status: 'unavailable' } | null;
type HubSpotAnswer = 'requested' | 'exists' | 'failed' | null;
interface Created {
  id: string | null;
  email: string;
  password: string | null;
  mailbox: MailboxAnswer;
  knowledgeBase: KnowledgeBaseAnswer;
  microsoft: MicrosoftResult | null;
  hubspot: HubSpotAnswer;
  /** The person's onboarding list, 'failed' when it was not made or linked. */
  onboarding: string | null;
  /** Steps saved after the account that did not work out, with what to do. */
  later: string[];
}

/** A choice shown as a card with a title and a line of explanation (a radio button). */
function Choice({ name, checked, onSelect, title, children }: { name: string; checked: boolean; onSelect: () => void; title: string; children: ReactNode }) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 min-h-11 transition-colors ${
        checked ? 'border-[#CC1F1F] bg-[#CC1F1F]/5' : 'border-gray-200 hover:bg-gray-50'
      }`}
    >
      <input type="radio" name={name} className="mt-0.5 h-4 w-4 shrink-0 accent-[#CC1F1F]" checked={checked} onChange={onSelect} />
      <span>
        <span className="block text-sm font-medium text-gray-900">{title}</span>
        <span className="block text-xs text-gray-500">{children}</span>
      </span>
    </label>
  );
}

function Check({ checked, onChange, title, children }: { checked: boolean; onChange: (on: boolean) => void; title: string; children: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 min-h-11">
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[#CC1F1F]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="block text-sm font-medium text-gray-900">{title}</span>
        <span className="block text-xs text-gray-500">{children}</span>
      </span>
    </label>
  );
}

/** One line of the summary: what a step holds, with "Edit" to go back to it. */
function SummaryRow({ number, title, problems, onEdit, children }: { number: number; title: string; problems: string[]; onEdit: () => void; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3 rounded-lg border border-gray-100 px-4 py-3">
      <span
        className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${problems.length ? 'border-2 border-[#CC1F1F] text-[#CC1F1F]' : 'bg-[#CC1F1F] text-white'}`}
        aria-hidden
      >
        {problems.length ? '!' : number}
      </span>
      <div className="min-w-0 flex-1 text-sm text-gray-700">
        <h3 className="font-semibold text-gray-900">{title}</h3>
        <div className="mt-0.5 break-words">{children}</div>
        {problems.map((p) => (
          <p key={p} className="mt-1 text-red-600">
            {p}
          </p>
        ))}
      </div>
      <button type="button" onClick={onEdit} className="shrink-0 rounded-lg px-2 py-1 min-h-11 sm:min-h-0 text-xs font-semibold text-gray-700 hover:bg-gray-100" aria-label={`Edit ${title}`}>
        Edit
      </button>
    </li>
  );
}

/** The doors most people have in each office (from their personal codes): suggested rows for a new person. */
/** One line about the chosen signature (indicator and summary). */
function signatureHint(choices: SignatureChoices): string {
  const layout = { modern: 'Modern', minimal: 'Minimal', banner: 'Banner' }[choices.template ?? 'modern'];
  const corrected = TEXT_FIELDS.filter((f) => choices[f] !== undefined).length;
  return `${layout} layout${corrected ? `, ${corrected} ${corrected === 1 ? 'field' : 'fields'} corrected` : ', from the profile'}`;
}

function usualDoors(holders: DoorCodeHolder[]): Record<string, string[]> {
  const counts = new Map<string, Map<string, number>>();
  for (const h of holders) {
    if (h.deactivated) continue;
    for (const c of h.codes) {
      const office = counts.get(c.officeId) ?? new Map<string, number>();
      office.set(c.label, (office.get(c.label) ?? 0) + 1);
      counts.set(c.officeId, office);
    }
  }
  return Object.fromEntries([...counts].map(([officeId, labels]) => [officeId, [...labels].sort((a, b) => b[1] - a[1]).slice(0, MAX_CODES_PER_OFFICE).map(([label]) => label)]));
}

/** User management → Add user. */
export function NewUserPage() {
  const isAdmin = useAuth((s) => s.user)?.role === 'admin';
  return (
    <div className="space-y-6">
      <PageHeader title="Add user" icon={UserPlus} trail={isAdmin ? [HOME, { to: '/users', label: 'User management' }] : [HOME]}>
        {isAdmin
          ? 'Step by step. You can go back to any finished step; nothing is saved until the last one.'
          : 'Step by step. The new colleague gets only apps you have yourself; nothing is saved until the last step.'}
      </PageHeader>
      <NewUserWizard />
    </div>
  );
}

/**
 * User management → Add user, as a wizard (owner's decision of 13.12.2026): Person, Team and role, Access, Company
 * mailbox, Door codes, Sign-in and a summary; nothing is saved before "Create". The indicator on top shows where one
 * is; steps already visited can be opened again without losing anything, and a field left empty can wait until the end
 * (only the person comes first). People with "Create user accounts" go through the same wizard, but always make a user (not an
 * administrator) with apps they have themselves (newAccountProblem on the server).
 *
 * It is also the step "Accounts" of an onboarding (Paweł 27.12.2026: one wizard for the whole way): `list` fills the
 * form and gets the account, `onBack` leaves its first step, `onCreated` runs once the account is there.
 */
export function NewUserWizard({ list, onBack, onCreated }: { list?: OnboardingDetail; onBack?: () => void; onCreated?: () => void }) {
  const me = useAuth((s) => s.user);
  const toast = useToast();
  const isAdmin = me?.role === 'admin';
  const grantable = useMemo(() => (me ? grantableApps(me) : []), [me]);
  const { people, offices, load: loadPeople } = usePeople();
  const suggested = templateForDepartment(list?.department ?? '');
  const defaultApps = DEFAULT_APPS.filter((id) => grantable.includes(id)) as AppId[];
  const givesPhone = Boolean(list && list.laptop !== 'none');
  const emptyForm = (): NewUserForm => ({
    email: '',
    emailConfirm: '',
    fullName: list?.fullName ?? '',
    department: list?.department ?? '',
    jobTitle: list?.jobTitle ?? '',
    officeId: '',
    mobile: '',
    managerId: '',
    startDate: list?.startDate ?? '',
    buddyId: '',
    ictLevel: '',
    role: 'user',
    apps: suggested ? applyTemplate(suggested, defaultApps, grantable.filter((id) => available(id))) : defaultApps,
    mailbox: true,
    mailboxDescription: '',
    mailboxSize: DEFAULT_MAILBOX_SIZE as MailboxSize,
    // In an onboarding the company phone is already working (its step comes first), so the password goes to it.
    sms: givesPhone,
    phone: '',
    knowledgeBase: true,
    microsoft: true,
    microsoftLicense: '',
    hubspot: true,
    onboarding: available('onboarding') ? 'mac' : '',
    invite: true,
    password: randomPassword(),
    doorCodes: {},
    signature: {},
  });
  const [form, setForm] = useState<NewUserForm>(emptyForm);
  const [now] = useState(() => new Date());
  const set = (patch: Partial<NewUserForm>) => setForm((f) => ({ ...f, ...patch }));
  const [mailboxDomains, setMailboxDomains] = useState<string[]>([]);
  const [microsoftDomains, setMicrosoftDomains] = useState<string[]>([]);
  const [accountDomain, setAccountDomain] = useState<string | null>(null);
  // null: still loading; the message when Microsoft did not answer.
  const [licenses, setLicenses] = useState<MicrosoftLicense[] | null>(null);
  const [licensesError, setLicensesError] = useState('');
  const [knowledgeBaseOn, setKnowledgeBaseOn] = useState(false);
  const [doors, setDoors] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [problemSteps, setProblemSteps] = useState<StepId[]>([]);
  const [reached, setReached] = useState(0);
  const [discarding, setDiscarding] = useState(false);
  // The apps follow the department's template until they are changed by hand.
  const [appsTouched, setAppsTouched] = useState(false);
  const setsDoorCodes = !!me && canManageDoorCodes(me);
  // The position in the sales team (Sales performance): administrators, where the module is on.
  const setsLevel = isAdmin && available('sales');
  const ctx = useMemo(() => ({ mailboxDomains, microsoftDomains, doorCodes: setsDoorCodes }), [mailboxDomains, microsoftDomains, setsDoorCodes]);
  const steps = wizardSteps(form, ctx);

  // The step lives in the address; inside an onboarding ?step= is its own step.
  const [stepId, openStep] = useStepParam(list ? 'add' : 'step');
  const asked = steps.findIndex((s) => s.id === stepId);
  const current = asked >= 0 && asked <= reached ? asked : 0;
  const step = steps[current];
  // What still has to be filled in or corrected, by step ("Next" lets it wait, see below).
  const gaps = (s: { id: StepId; skipped: boolean }) => (s.skipped ? [] : Object.values(stepProblems(s.id, form, ctx)));
  const go = (index: number) => {
    // A step opened again says what is missing in it; a new one does not start with errors.
    setProblems(index <= reached ? stepProblems(steps[index].id, form, ctx) : {});
    setReached((r) => Math.max(r, index));
    openStep(index ? steps[index].id : null);
    if (list) top.current?.scrollIntoView({ behavior: 'smooth' });
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const goTo = (id: StepId) => go(Math.max(0, steps.findIndex((s) => s.id === id)));

  useEffect(() => {
    void loadPeople();
    void api<{ mailboxDomains: string[]; knowledgeBase: boolean; microsoftDomains?: string[]; microsoftAccountDomain?: string | null }>('/api/admin/users?resource=new-user')
      .then((o) => {
        setMailboxDomains(o.mailboxDomains ?? []);
        setKnowledgeBaseOn(Boolean(o.knowledgeBase));
        setMicrosoftDomains(o.microsoftDomains ?? []);
        setAccountDomain(o.microsoftAccountDomain ?? null);
      })
      .catch(() => setMailboxDomains([]));
  }, [loadPeople]);

  // The licences come apart from the rest (Microsoft may take a few seconds), again for each new person: a seat may
  // have just been used. A licence with a free seat is chosen, or one to be bought; without any answer no account is offered.
  const filling = !created;
  useEffect(() => {
    if (!microsoftDomains.length || !filling) return;
    void api<MicrosoftLicensesAnswer>('/api/admin/users?resource=new-user-microsoft')
      .then(({ licenses: list }) => {
        setLicenses(list);
        setForm((f) => ({ ...f, microsoftLicense: defaultLicense(list)?.id ?? '' }));
      })
      .catch((e: Error) => {
        setLicensesError(e.message);
        setForm((f) => ({ ...f, microsoft: false }));
      });
  }, [microsoftDomains, filling]);

  useEffect(() => {
    if (!setsDoorCodes) return;
    void api<{ holders: DoorCodeHolder[] }>(`${DOOR_CODES_URL}&action=holders`)
      .then(({ holders }) => setDoors(usualDoors(holders)))
      .catch(() => setDoors({}));
  }, [setsDoorCodes]);

  // Leaving with something typed asks first (closing the tab or reloading).
  // So does closing it while passwords shown only once are on the page.
  const secrets = Boolean(created && (created.password || created.mailbox?.status === 'created' || created.microsoft?.status === 'created'));
  const dirty = created ? secrets : Boolean(form.email || (!list && form.fullName));
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const body = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  // The answer after saving starts with who was invited; the passwords come below it.
  useEffect(() => {
    if (created) top.current?.scrollIntoView({ block: 'start' });
  }, [created]);

  // Focus the step's first field when it opens (or its first field with a problem).
  useEffect(() => {
    const first = body.current?.querySelector<HTMLElement>('[aria-invalid="true"], input:not([type=radio]):not([type=checkbox]), select');
    first?.focus({ preventScroll: true });
  }, [current, problems]);

  const department = (value: string) => {
    const template = templateForDepartment(value);
    const patch: Partial<NewUserForm> = { department: value };
    if (template && !appsTouched) patch.apps = applyTemplate(template, form.apps, grantable.filter((id) => available(id)));
    set(patch);
  };

  // A date typed only in part has an empty value, so only the field itself knows about it.
  const unfinishedDate = (): Record<string, string> => (body.current?.querySelector<HTMLInputElement>('#new-start-date')?.validity.badInput ? { startDate: START_DATE_PROBLEM } : {});

  const next = () => {
    // The licences are still on their way (the step says so): without them the account would get none.
    if (step.id === 'microsoft' && form.microsoft && !licenses) return;
    // A field left empty can wait: the step gets a "!", the summary names it and nothing is created until it is filled in
    // (owner's request of 27.12.2026). The person and anything typed wrong stop here.
    const found = { ...blockingProblems(step.id, form, ctx), ...unfinishedDate() };
    setProblems(found);
    if (Object.keys(found).length) return;
    setProblemSteps((list) => list.filter((id) => id !== step.id));
    let i = current + 1;
    while (steps[i]?.skipped) i++;
    go(i);
  };
  const back = () => {
    let i = current - 1;
    while (i > 0 && steps[i]?.skipped) i--;
    go(Math.max(0, i));
  };

  const microsoftAddress = microsoftLogin(form.email, accountDomain);
  const license = licenses?.find((l) => l.id === form.microsoftLicense) ?? null;
  const licenseName = license && (license.free ? license.name : `${license.name}, to be bought`);

  const submit = async () => {
    const wrong = firstStepWithProblems(steps, form, ctx);
    if (wrong) {
      goTo(wrong);
      return;
    }
    // The last word before anything is made (owner's request of 14.12.2026): what happens, in one window.
    const mailbox = makesMailbox(form, ctx);
    const email = form.email.trim().toLowerCase();
    const microsoft = makesMicrosoft(form, ctx);
    const doorCount = doorCodesToSave(form.doorCodes).reduce((n, o) => n + o.codes.length, 0);
    const what = [
      form.invite ? `An invitation goes to ${email}.` : `The account ${email} gets the start password you set.`,
      form.role === 'admin' ? 'The person becomes an administrator (every app).' : `Apps: ${form.apps.length ? form.apps.map((id) => APP_NAMES[id]).join(', ') : 'none'}.`,
      mailbox && `The mailbox ${email} is created on dhosting (${form.mailboxSize === 'unlimited' ? 'unlimited' : `${form.mailboxSize} GB`})${knowledgeBaseOn && form.knowledgeBase ? ' and connected to the knowledge base' : ''}.`,
      mailbox && (form.sms ? `Its password goes by text message to ${form.phone.trim()}: make sure that phone is set up and receives messages.` : 'Its password is shown once after saving: you give it to the person yourself.'),
      microsoft && `The Microsoft 365 account ${microsoftAddress} is created (${licenseName ?? 'no licence'}).${license && !license.free ? ' The administrators are asked to buy the licence.' : ''}`,
      form.hubspot && 'The people who create HubSpot accounts are asked to make one.',
      doorCount && `${doorCount} door ${doorCount === 1 ? 'code is' : 'codes are'} saved.`,
    ].filter(Boolean);
    const lasting = [form.invite && 'the invitation', mailbox && 'the mailbox', microsoft && 'the Microsoft 365 account'].filter((s): s is string => Boolean(s));
    const joined = lasting.length > 1 ? `${lasting.slice(0, -1).join(', ')} and ${lasting.at(-1)}` : (lasting[0] ?? '');
    const final = joined && `${joined[0].toUpperCase()}${joined.slice(1)} cannot be taken back.`;
    const ok = await askConfirm(`Create the account for ${form.fullName.trim()}?\n\n${[...what, final].filter(Boolean).join('\n')}`, {
      confirmLabel: form.invite ? 'Yes, send the invitation' : 'Yes, create the account',
      cancelLabel: 'Back to the summary',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const answer = await api<{ user?: { id?: string }; mailbox?: MailboxAnswer; knowledgeBase?: KnowledgeBaseAnswer; microsoft?: MicrosoftResult | null; hubspot?: HubSpotAnswer; onboarding?: string | null }>('/api/admin/users', {
        method: 'POST',
        body: {
          email: form.email.trim(),
          fullName: form.fullName.trim(),
          role: isAdmin ? form.role : 'user',
          apps: form.apps,
          invite: form.invite,
          password: form.invite ? undefined : form.password,
          managerId: form.managerId || null,
          startDate: form.startDate || null,
          buddyId: form.buddyId || null,
          profile: { department: form.department, jobTitle: form.jobTitle, mobile: form.mobile, officeId: form.officeId || null },
          mailbox: mailbox
            ? { phone: form.sms ? form.phone.trim() : undefined, description: form.mailboxDescription.trim() || undefined, size: form.mailboxSize, knowledgeBase: knowledgeBaseOn && form.knowledgeBase }
            : undefined,
          microsoft: microsoft ? { license: form.microsoftLicense } : undefined,
          hubspot: form.hubspot,
          onboardingId: list?.id,
          laptop: !list && isLaptop(form.onboarding) ? form.onboarding : undefined,
          signature: form.signature,
        },
      });
      const id = answer?.user?.id ?? null;
      const later: string[] = [];
      // The position lives in the sales reports (central database), saved right after the account exists.
      if (setsLevel && form.ictLevel && id) {
        await api('/api/admin/users?resource=sales', { method: 'POST', body: { section: 'level', data: { userId: id, level: form.ictLevel } } }).catch((e: Error) =>
          later.push(`The position was not saved (${e.message}). Set it under Edit.`),
        );
      }
      if (setsDoorCodes && id) {
        for (const { officeId, codes } of doorCodesToSave(form.doorCodes)) {
          await api(DOOR_CODES_URL, { method: 'PUT', body: { officeId, userId: id, codes } }).catch((e: Error) =>
            later.push(`The door codes of ${offices.find((o) => o.id === officeId)?.name ?? 'an office'} were not saved (${e.message}). Enter them under Edit.`),
          );
        }
      }
      toast.success(form.invite ? 'Invitation sent' : 'Account created');
      setCreated({ id, email: form.email.trim().toLowerCase(), password: form.invite ? null : form.password, mailbox: answer?.mailbox ?? null, knowledgeBase: answer?.knowledgeBase ?? null, microsoft: answer?.microsoft ?? null, hubspot: answer?.hubspot ?? null, onboarding: answer?.onboarding ?? null, later });
      setForm(emptyForm());
      setReached(0);
      setAppsTouched(false);
      openStep(null);
      onCreated?.();
    } catch (err) {
      const message = (err as Error).message;
      const at = stepOfServerError(message);
      toast.error('Could not create the account', message);
      if (at !== 'summary' && steps.some((s) => s.id === at)) {
        setProblemSteps([at]);
        goTo(at);
      }
    } finally {
      setBusy(false);
    }
  };

  const backLink = isAdmin ? { to: '/users', label: 'Users' } : HOME;
  // Someone who starts later opens the invitation on the first day.
  const usualEnd = inviteExpires(null, now);
  const end = inviteExpires(form.startDate || null, now);
  const linkUntil = end > usualEnd ? formatDay(new Date(end.getTime() - 24 * 3600_000).toISOString()) : null;
  const officeName = (id: string) => offices.find((o) => o.id === id)?.name ?? '';
  const colleagueName = (id: string) => people?.find((p) => p.id === id)?.name ?? people?.find((p) => p.id === id)?.email ?? '';
  const template = matchingTemplate(form.apps, grantable.filter((id) => available(id)));
  const departments = [...new Set([...(people ?? []).map((p) => p.department).filter((d): d is string => !!d), 'Trade', 'Administration', 'Logistics'])].sort();
  const offersMailbox = inCompanyDomain(form.email, mailboxDomains);
  const doorsToSave = doorCodesToSave(form.doorCodes);

  // The signature as it will be, from what the wizard knows so far (no photo yet: the person adds it in My profile).
  const signaturePerson: SignaturePerson = {
    name: form.fullName.trim() || null,
    email: form.email.trim().toLowerCase(),
    jobTitle: form.jobTitle.trim() || null,
    department: form.department.trim() || null,
    phone: null,
    mobile: form.mobile.trim() || null,
    linkedin: null,
    officeAddress: offices.find((o) => o.id === form.officeId)?.address || officeName(form.officeId) || null,
    photoUrl: null,
  };

  const hints: Partial<Record<StepId, string>> = {
    person: form.fullName.trim() || form.email,
    team: [form.department, form.managerId && `Manager: ${colleagueName(form.managerId)}`].filter(Boolean).join(' · ') || (form.role === 'admin' ? 'Administrator' : 'User'),
    signature: signatureHint(form.signature),
    access: form.role === 'admin' ? 'Every app' : template ? `${template.label} template` : `${form.apps.length} apps`,
    mailbox: makesMailbox(form, ctx) ? `${form.mailboxSize === 'unlimited' ? 'Unlimited' : `${form.mailboxSize} GB`}` : 'No mailbox',
    microsoft: makesMicrosoft(form, ctx) ? (licenseName ?? 'No licence') : 'No account',
    doors: doorsToSave.length ? doorsToSave.map((o) => officeName(o.officeId)).join(', ') : 'Later',
    signin: form.invite ? 'Invitation' : 'Start password',
  };

  const indicator = steps.map((s, i) => ({ ...s, title: STEP_TITLES[s.id], hint: hints[s.id], problem: problemSteps.includes(s.id) || (i <= reached && gaps(s).length > 0) }));

  return (
    <div ref={top} className="scroll-mt-20 space-y-6">
      {created ? (
        <Card>
          <CardBody className="space-y-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 size={22} className="mt-0.5 shrink-0 text-green-600" />
              <div className="min-w-0 text-sm text-gray-700">
                {created.password ? (
                  <>
                    <p className="font-semibold text-gray-900">Account created. Pass on the sign-in details:</p>
                    <p className="mt-2 font-mono break-all">{created.email}</p>
                    <p className="font-mono break-all">{created.password}</p>
                  </>
                ) : (
                  <>
                    <p className="font-semibold text-gray-900">
                      Invitation sent to <span className="break-all">{created.email}</span>
                    </p>
                    <p className="mt-1">
                      The link in the e-mail works only once.{' '}
                      {isAdmin ? 'If it expires, send it again from the account list ("⋯" → Resend invitation).' : 'If it expires, an administrator can send it again.'}
                    </p>
                  </>
                )}
                {created.mailbox?.status === 'created' && (
                  <div className="mt-3 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2">
                    <p className="font-semibold text-gray-900">Company mailbox created</p>
                    <p className="mt-1">Password to the e-mail (shown only now{created.mailbox.sms ? ', also sent by text message' : ''}):</p>
                    <p className="font-mono break-all" data-testid="mailbox-password">{created.mailbox.password}</p>
                    {!created.mailbox.sms && <p className="mt-1 text-amber-700">Give it to the person yourself: no text message was sent.{created.password ? '' : ' Without it they cannot open the invitation.'}</p>}
                  </div>
                )}
                {created.mailbox?.status === 'exists' && <p className="mt-3">The company mailbox already existed, so it was left as it is.</p>}
                {created.knowledgeBase?.status === 'connected' && <p className="mt-3">The mailbox is connected to the knowledge base.</p>}
                {created.knowledgeBase?.status === 'failed' && (
                  <p className="mt-3 text-amber-700">The mailbox was not connected to the knowledge base: {created.knowledgeBase.message} Connect it under Edit.</p>
                )}
                {created.microsoft?.status === 'created' && (
                  <div className="mt-3 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2">
                    <p className="font-semibold text-gray-900">Microsoft 365 account created{created.microsoft.license ? ` (${created.microsoft.license})` : created.microsoft.waiting ? ', waiting for a licence' : ', without a licence'}</p>
                    <p className="mt-1">Sign-in at office.com:</p>
                    <p className="font-mono break-all" data-testid="microsoft-login">{created.microsoft.login}</p>
                    <p className="mt-1">Start password (shown only now; changed at the first sign-in):</p>
                    <p className="font-mono break-all" data-testid="microsoft-password">{created.microsoft.password}</p>
                    {created.microsoft.waiting && <p className="mt-1 text-amber-700">The administrators were asked to buy {created.microsoft.waiting}. The Intranet assigns it after the purchase, checking every hour from 9:00 to 17:00; until then Word and Excel do not work fully.</p>}
                    {created.microsoft.warning && <p className="mt-1 text-amber-700">{created.microsoft.warning}</p>}
                  </div>
                )}
                {created.microsoft?.status === 'exists' && <p className="mt-3">The Microsoft 365 account {created.microsoft.login} already existed, so it was left as it is.</p>}
                {created.microsoft?.status === 'failed' && (
                  <p className="mt-3 text-amber-700">Microsoft 365 account not created: {created.microsoft.message} Check it in the Microsoft admin center.</p>
                )}
                {created.hubspot === 'requested' && <p className="mt-3">The people who create HubSpot accounts were asked to make one.</p>}
                {created.hubspot === 'exists' && <p className="mt-3">The person already has a HubSpot account.</p>}
                {created.hubspot === 'failed' && <p className="mt-3 text-amber-700">Nobody was asked to create the HubSpot account. Tell an administrator.</p>}
                {created.onboarding === 'failed' && <p className="mt-3 text-amber-700">The onboarding list was not made or linked. Open Onboarding and check it.</p>}
                {!list && created.onboarding && created.onboarding !== 'failed' && <p className="mt-3">What is left to prepare: <Link to={`/onboarding/${created.onboarding}`} className="link">open the onboarding list</Link>.</p>}
                {created.later.map((line) => (
                  <p key={line} className="mt-3 text-amber-700">
                    {line}
                  </p>
                ))}
              </div>
            </div>
            {!list && <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => {
                  setLicenses(null);
                  setLicensesError('');
                  setCreated(null);
                }}
              >
                <UserPlus size={16} /> Add another user
              </Button>
              {created.id && (isAdmin || (me && me.apps.includes('edit-users'))) && (
                <Link to={`/users/${created.id}`} className="inline-flex items-center min-h-11 sm:min-h-0 px-4 py-2 rounded-lg text-sm font-medium border border-gray-200 text-gray-700 hover:bg-gray-50">
                  Open their account
                </Link>
              )}
              <Link to={backLink.to} className="inline-flex items-center min-h-11 sm:min-h-0 px-4 py-2 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-100">
                Back to {backLink.label.toLowerCase()}
              </Link>
            </div>}
          </CardBody>
        </Card>
      ) : (
        <>
          <Stepper compact={Boolean(list)} label={list ? 'Account steps' : undefined} steps={indicator} current={current} reached={reached} onSelect={(i) => {
              const found = i > current ? unfinishedDate() : {};
              setProblems(found);
              if (!Object.keys(found).length) go(i);
            }}
          />

          <Card>
            <form
              className="p-5 sm:p-6"
              aria-label={STEP_TITLES[step.id]}
              onSubmit={(e) => {
                e.preventDefault();
                if (step.id === 'summary') void submit();
                else next();
              }}
              noValidate
            >
              <div key={step.id} ref={body} className="animate-[wizard-in_200ms_ease-out] motion-reduce:animate-none space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-gray-900">{STEP_TITLES[step.id]}</h2>
                  <p className="mt-0.5 text-sm text-gray-500">
                    {
                      {
                        person: 'Who is joining. The e-mail is the address they sign in with; type it twice to be sure it is right.',
                        team: 'Where the person works. The department suggests the access later on.',
                        signature: 'How their e-mails end. Check it and correct anything that should read differently.',
                        access: form.role === 'admin' ? 'Administrators use every app.' : 'What the person may use. Templates tick a typical set by department.',
                        mailbox: offersMailbox ? 'Their mailbox on dhosting, made before the account.' : 'Only addresses in the company domains get a mailbox on dhosting.',
                        microsoft: 'Their account for Word, Excel and Teams, made together with this one.',
                        doors: 'Their own PINs to the office doors. Only they see them, after Face ID / fingerprint. You can also add them later under Edit.',
                        signin: 'How the person gets their password.',
                        summary: 'Nothing is saved yet. Edit takes you back to a step; your answers stay.',
                      }[step.id]
                    }
                  </p>
                </div>

                {step.id === 'person' && available('onboarding') && !list && (
                  <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-600">
                    The person gets a company phone? Set it up first: start in <Link to="/onboarding" className="link">Onboarding</Link>, then create the account from there.
                  </p>
                )}
                {step.id === 'person' && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Input label="E-mail" type="email" autoComplete="off" value={form.email} error={problems.email} aria-invalid={!!problems.email} onChange={(e) => set({ email: e.target.value })} />
                    {/* Typed twice to catch typos (owner's request of 14.12.2026); pasting is off so it is really typed again. */}
                    <Input
                      id="email-confirm"
                      label="Repeat e-mail"
                      type="email"
                      autoComplete="off"
                      value={form.emailConfirm}
                      error={problems.emailConfirm}
                      aria-invalid={!!problems.emailConfirm}
                      onPaste={(e) => e.preventDefault()}
                      onDrop={(e) => e.preventDefault()}
                      onChange={(e) => set({ emailConfirm: e.target.value })}
                    />
                    <Input label="Full name" autoComplete="off" value={form.fullName} error={problems.fullName} aria-invalid={!!problems.fullName} onChange={(e) => set({ fullName: e.target.value })} />
                  </div>
                )}

                {step.id === 'team' && (
                  <>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="min-w-0">
                        <Input label="Department" list="new-user-departments" autoComplete="off" value={form.department} error={problems.department} aria-invalid={!!problems.department} onChange={(e) => department(e.target.value)} />
                        <datalist id="new-user-departments">
                          {departments.map((d) => (
                            <option key={d} value={d} />
                          ))}
                        </datalist>
                      </div>
                      <ManagerSelect id="new-manager" value={form.managerId} onChange={(managerId) => set({ managerId })} people={(people ?? []).map((p) => ({ id: p.id, email: p.email, full_name: p.name }))} />
                      <Input label="Job title" autoComplete="off" value={form.jobTitle} error={problems.jobTitle} aria-invalid={!!problems.jobTitle} onChange={(e) => set({ jobTitle: e.target.value })} />
                      {setsLevel && <IctLevelSelect id="new-ict-level" value={form.ictLevel} onChange={(ictLevel) => set({ ictLevel })} />}
                      <Select id="new-office" label="Office" value={form.officeId} onChange={(e) => set({ officeId: e.target.value })}>
                        <option value="">No office</option>
                        {offices.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name}
                          </option>
                        ))}
                      </Select>
                      <Input label="Mobile" type="tel" autoComplete="off" placeholder="+48 600 100 200" value={form.mobile} error={problems.mobile} aria-invalid={!!problems.mobile} onChange={(e) => set({ mobile: e.target.value, ...(givesPhone && form.phone === form.mobile ? { phone: e.target.value } : {}) })} />
                      <Input id="new-start-date" label="Start date" type="date" value={form.startDate} error={problems.startDate} aria-invalid={!!problems.startDate} onChange={(e) => set({ startDate: e.target.value })} />
                      <BuddySelect id="new-buddy" value={form.buddyId} onChange={(buddyId) => set({ buddyId })} people={(people ?? []).map((p) => ({ id: p.id, email: p.email, full_name: p.name }))} />
                      {available('onboarding') && !list && (
                        <Select id="new-onboarding" label="Onboarding list" value={form.onboarding} onChange={(e) => set({ onboarding: e.target.value as NewUserForm['onboarding'] })} hint="Tasks to prepare the equipment and accounts.">
                          {LAPTOPS.map((l) => <option key={l} value={l}>{LAPTOP_NAMES[l]}</option>)}
                          <option value="">No list</option>
                        </Select>
                      )}
                    </div>
                    {isAdmin && (
                      <fieldset>
                        <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-gray-500">Role</legend>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Choice name="role" checked={form.role === 'user'} onSelect={() => set({ role: 'user' })} title="User">
                            Uses the apps chosen in the next step.
                          </Choice>
                          <Choice name="role" checked={form.role === 'admin'} onSelect={() => set({ role: 'admin' })} title="Administrator">
                            Manages users and can use every app.
                          </Choice>
                        </div>
                      </fieldset>
                    )}
                  </>
                )}

                {step.id === 'signature' && (
                  <>
                    <p className="text-sm text-gray-600">
                      Made from the details in the previous steps. The Intranet adds it below the e-mails it sends as {form.fullName.trim() || 'this person'}; the person can change it later in My profile.
                    </p>
                    {problems.signature && <p className="text-sm text-red-600">{problems.signature}</p>}
                    <SignatureEditor person={signaturePerson} choices={form.signature} onChange={(signature) => set({ signature })} />
                  </>
                )}

                {step.id === 'access' && (
                  <>
                    {template && form.department && !appsTouched && form.role !== 'admin' && (
                      <p className="rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">Ticked from the department: the {template.label} template. Change anything you need.</p>
                    )}
                    <AppPicker
                      value={form.apps}
                      onChange={(apps) => {
                        setAppsTouched(true);
                        set({ apps });
                      }}
                      admin={form.role === 'admin'}
                      options={grantable}
                    />
                    <div className="border-t border-gray-100 pt-4">
                      <Check checked={form.hubspot} onChange={(hubspot) => set({ hubspot })} title="Needs a HubSpot account">
                        Administrators and people with “Create HubSpot accounts” get a to-do and an e-mail to make it in HubSpot and set the permissions. Untick it for people who do not work in HubSpot.
                      </Check>
                    </div>
                  </>
                )}

                {step.id === 'mailbox' &&
                  (offersMailbox ? (
                    <div className="space-y-4">
                      <Check checked={form.mailbox} onChange={(mailbox) => set({ mailbox })} title="Create the mailbox on dhosting">
                        With a generated password shown once after saving. If it already exists, it is left as it is.
                      </Check>
                      {form.mailbox && (
                        <>
                          <div className="grid gap-4 sm:grid-cols-2">
                            <Input
                              label="Mailbox description"
                              autoComplete="off"
                              maxLength={100}
                              placeholder={`${form.fullName.trim() || 'Name'}${form.department ? `, ${form.department}` : ''}`}
                              value={form.mailboxDescription}
                              error={problems.mailboxDescription}
                              onChange={(e) => set({ mailboxDescription: e.target.value })}
                            />
                            <Select id="mailbox-size" label="Mailbox size" value={form.mailboxSize} onChange={(e) => set({ mailboxSize: e.target.value as MailboxSize })}>
                              {MAILBOX_SIZES.map((size) => (
                                <option key={size} value={size}>
                                  {size === 'unlimited' ? 'Unlimited' : `${size} GB`}
                                </option>
                              ))}
                            </Select>
                          </div>
                          <Check checked={form.sms} onChange={(sms) => set({ sms })} title="Send the mailbox password by text message">
                            {form.sms
                              ? 'Set up the phone first: the message goes out as soon as you save, and it is lost if the phone cannot receive it yet.'
                              : 'Not ticked: you will have to give the person the mailbox password yourself. It is shown only once, after saving.'}
                          </Check>
                          {form.sms && (
                            <div className="grid gap-4 sm:grid-cols-2">
                              <div className="space-y-2">
                                <Input
                                  label="Mobile for the password"
                                  type="tel"
                                  autoComplete="off"
                                  placeholder="+48 600 100 200"
                                  value={form.phone}
                                  error={problems.phone}
                                  aria-invalid={!!problems.phone}
                                  onChange={(e) => set({ phone: e.target.value })}
                                />
                                {form.mobile && !form.phone && (
                                  <button type="button" className="text-xs font-semibold link" onClick={() => set({ phone: form.mobile })}>
                                    Use their mobile ({form.mobile})
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                          {knowledgeBaseOn && (
                            <Check checked={form.knowledgeBase} onChange={(knowledgeBase) => set({ knowledgeBase })} title="Connect to the knowledge base">
                              The new mailbox goes to the knowledge base right away, with its new password (as Edit → Mailbox in the knowledge base). Untick it for mailboxes that stay out.
                            </Check>
                          )}
                        </>
                      )}
                    </div>
                  ) : (
                    <p className="text-sm text-gray-600">{form.email || 'This address'} is not a company address, so there is no mailbox to make. Go on to the next step.</p>
                  ))}

                {step.id === 'microsoft' &&
                  (licensesError ? (
                    <p className="text-sm text-amber-700">{licensesError} You can go on without the Microsoft 365 account.</p>
                  ) : !licenses ? (
                    <p className="text-sm text-gray-600">Checking the licences in Microsoft 365…</p>
                  ) : (
                    <div className="space-y-4">
                      <Check checked={form.microsoft} onChange={(microsoft) => set({ microsoft })} title="Create the Microsoft 365 account">
                        With a start password shown once after saving; the person changes it at the first sign-in. If the account already exists, it is left as it is.
                      </Check>
                      {form.microsoft && (
                        <>
                          <Select id="microsoft-license" label="Licence" value={form.microsoftLicense} onChange={(e) => set({ microsoftLicense: e.target.value })}>
                            {licenses.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.name} ({l.free ? `${l.free} of ${l.total} free` : 'none free, to be bought'})
                              </option>
                            ))}
                            <option value="">No licence</option>
                          </Select>
                          {license && !license.free && <p className="text-xs text-amber-700">No free licence now. The account is created anyway, the administrators are asked to buy one, and the Intranet assigns it after the purchase, checking every hour from 9:00 to 17:00.</p>}
                          <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">They sign in to Microsoft as {microsoftAddress}. Company e-mail stays on dhosting.</p>
                        </>
                      )}
                    </div>
                  ))}

                {step.id === 'doors' && (
                  <div className="space-y-5">
                    {!offices.length && <p className="text-sm text-gray-600">Add the offices first (User management → Offices).</p>}
                    {offices.map((office) => {
                      const rows = form.doorCodes[office.id] ?? (doors[office.id] ?? []).map((label) => ({ label, code: '' }));
                      const setRows = (list: { label: string; code: string }[]) => set({ doorCodes: { ...form.doorCodes, [office.id]: list } });
                      return (
                        <fieldset key={office.id} className="space-y-3">
                          <legend className="text-sm font-semibold text-gray-900">{office.name}</legend>
                          {problems[`doors:${office.id}`] && <p className="text-xs text-red-600">{problems[`doors:${office.id}`]}</p>}
                          {!rows.length && <p className="text-sm text-gray-500">No doors yet.</p>}
                          <ul className="space-y-3">
                            {rows.map((row, i) => (
                              <li key={i} className="flex items-end gap-2">
                                <div className="min-w-0 flex-1">
                                  <Input id={`new-door-${office.id}-${i}`} label="Door" maxLength={LABEL_MAX} placeholder="e.g. Downstairs door" value={row.label} onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, label: e.target.value } : r)))} />
                                </div>
                                <div className="w-28 shrink-0">
                                  <Input
                                    id={`new-code-${office.id}-${i}`}
                                    label="Code"
                                    inputMode="numeric"
                                    autoComplete="off"
                                    maxLength={16}
                                    placeholder="Later"
                                    value={row.code}
                                    aria-invalid={row.code !== '' && !CODE_PATTERN.test(row.code.replace(/\s+/g, ''))}
                                    onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, code: e.target.value.toUpperCase() } : r)))}
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setRows(rows.filter((_, j) => j !== i))}
                                  className="mb-1 rounded-lg p-2 pointer-coarse:p-3 text-gray-400 hover:bg-red-50 hover:text-red-600"
                                  aria-label={`Remove ${row.label || 'this door'}`}
                                >
                                  <Trash2 size={15} />
                                </button>
                              </li>
                            ))}
                          </ul>
                          {rows.length < MAX_CODES_PER_OFFICE && (
                            <Button type="button" variant="secondary" onClick={() => setRows([...rows, { label: '', code: '' }])}>
                              <Plus size={14} /> Add door
                            </Button>
                          )}
                        </fieldset>
                      );
                    })}
                    <p className="text-xs text-gray-500">Doors without a code are skipped. After saving, the person gets a notification without the code; you will not see it again.</p>
                  </div>
                )}

                {step.id === 'signin' && (
                  <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Choice name="signin" checked={form.invite} onSelect={() => set({ invite: true })} title="Send an e-mail invitation">
                        Recommended. Sent as soon as you save. The person sets their own password with the link, which works {linkUntil ? `until ${linkUntil}, so it waits for the first day` : `for ${INVITE_HOURS} hours`}.
                      </Choice>
                      <Choice name="signin" checked={!form.invite} onSelect={() => set({ invite: false })} title="Set a start password">
                        You pass the password on yourself.
                      </Choice>
                    </div>
                    {!form.invite && <Input label="Start password" minLength={10} value={form.password} error={problems.password} aria-invalid={!!problems.password} onChange={(e) => set({ password: e.target.value })} />}
                  </div>
                )}

                {step.id === 'summary' && (
                  <ol className="space-y-2">
                    {steps
                      .filter((s) => s.id !== 'summary')
                      .map((s, i) => (
                        <SummaryRow key={s.id} number={i + 1} title={STEP_TITLES[s.id]} problems={gaps(s)} onEdit={() => goTo(s.id)}>
                          {s.id === 'person' && (
                            <>
                              {form.fullName} · {form.email.trim().toLowerCase()}
                            </>
                          )}
                          {s.id === 'team' && (
                            <>
                              {[form.department, form.jobTitle, form.ictLevel].filter(Boolean).join(' · ') || 'No department'}
                              <br />
                              {[`Manager: ${form.managerId ? colleagueName(form.managerId) : 'none'}`, form.officeId && `Office: ${officeName(form.officeId)}`, form.mobile, `Role: ${form.role === 'admin' ? 'Administrator' : 'User'}`]
                                .filter(Boolean)
                                .join(' · ')}
                              {!list && form.onboarding && (
                                <>
                                  <br />
                                  Onboarding list: {LAPTOP_NAMES[form.onboarding]}
                                </>
                              )}
                              {(form.startDate || form.buddyId) && (
                                <>
                                  <br />
                                  {[form.startDate && `Starts: ${formatDay(form.startDate)}`, form.buddyId && `Buddy: ${colleagueName(form.buddyId)}`].filter(Boolean).join(' · ')}
                                </>
                              )}
                            </>
                          )}
                          {s.id === 'signature' && signatureHint(form.signature)}
                          {s.id === 'access' &&
                            (form.role === 'admin' ? (
                              'Every app (administrator)'
                            ) : form.apps.length ? (
                              <span className="flex flex-wrap gap-1">
                                {template && <span className="mr-1 font-medium">{template.label} template:</span>}
                                {form.apps.map((id) => (
                                  <span key={id} className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700">
                                    {APP_NAMES[id]}
                                  </span>
                                ))}
                              </span>
                            ) : (
                              'No apps'
                            ))}
                          {s.id === 'access' && <span className="mt-1 block">{form.hubspot ? 'HubSpot account: requested after saving' : 'No HubSpot account'}</span>}
                          {s.id === 'mailbox' &&
                            (makesMailbox(form, ctx) ? (
                              <>
                                Create {form.email.trim().toLowerCase()} · {form.mailboxSize === 'unlimited' ? 'unlimited' : `${form.mailboxSize} GB`}
                                {form.mailboxDescription.trim() && ` · "${form.mailboxDescription.trim()}"`}
                                <br />
                                {form.sms ? `Password by text message${form.phone.trim() && ` to ${form.phone.trim()}`}` : 'Password shown after saving, you pass it on yourself'}
                                {knowledgeBaseOn && ` · ${form.knowledgeBase ? 'connected to the knowledge base' : 'not in the knowledge base'}`}
                              </>
                            ) : (
                              'No mailbox'
                            ))}
                          {s.id === 'microsoft' && (makesMicrosoft(form, ctx) ? `Create ${microsoftAddress} · ${licenseName ?? 'no licence'}` : 'No Microsoft 365 account')}
                          {s.id === 'doors' && (doorsToSave.length ? doorsToSave.map((o) => `${officeName(o.officeId)}: ${o.codes.map((c) => c.label).join(', ')}`).join(' · ') : 'None now (can be added under Edit)')}
                          {s.id === 'signin' && (form.invite ? 'E-mail invitation (the person sets the password)' : 'Start password you pass on yourself')}
                        </SummaryRow>
                      ))}
                  </ol>
                )}
              </div>

              <div className="sticky bottom-0 -mx-5 sm:-mx-6 mt-6 flex items-center justify-between gap-2 border-t border-gray-100 bg-white px-5 sm:px-6 pt-4 pb-[calc(0.25rem+env(safe-area-inset-bottom))]">
                {list ? <span /> : discarding ? (
                  <span className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
                    Discard this new user?
                    <Link to={backLink.to} className="rounded-lg px-3 py-2 min-h-11 sm:min-h-0 inline-flex items-center font-medium text-gray-700 hover:bg-gray-100">
                      Discard
                    </Link>
                    <button type="button" className="rounded-lg px-3 py-2 min-h-11 sm:min-h-0 font-medium text-gray-700 hover:bg-gray-100" onClick={() => setDiscarding(false)}>
                      Keep editing
                    </button>
                  </span>
                ) : dirty ? (
                  <button type="button" className="rounded-lg px-3 py-2 min-h-11 sm:min-h-0 text-sm font-medium text-gray-600 hover:bg-gray-100" onClick={() => setDiscarding(true)}>
                    Cancel
                  </button>
                ) : (
                  <Link to={backLink.to} className="rounded-lg px-3 py-2 min-h-11 sm:min-h-0 inline-flex items-center text-sm font-medium text-gray-600 hover:bg-gray-100">
                    Cancel
                  </Link>
                )}
                <div className="flex gap-2">
                  {(current > 0 || onBack) && (
                    <Button type="button" variant="secondary" onClick={current > 0 ? back : onBack} aria-label="Back">
                      <ArrowLeft size={16} /> <span className="hidden sm:inline">Back</span>
                    </Button>
                  )}
                  <Button type="submit" isLoading={busy}>
                    {step.id === 'summary' ? (
                      form.invite ? 'Send invitation' : 'Create account'
                    ) : (
                      <>
                        {/* One element, so the button's gap does not open before the colon. */}
                        <span>Next<span className="hidden sm:inline">: {STEP_TITLES[steps.slice(current + 1).find((s) => !s.skipped)?.id ?? 'summary']}</span></span> <ArrowRight size={16} />
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </form>
          </Card>
        </>
      )}
    </div>
  );
}
