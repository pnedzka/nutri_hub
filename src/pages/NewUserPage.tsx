import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { CheckCircle2, Inbox, KeyRound, Mail, ShieldCheck, UserPlus, UserRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DEFAULT_MAILBOX_SIZE, inCompanyDomain, MAILBOX_SIZES, type MailboxSize } from '../../shared/companyMailbox.ts';
import { canManageDoorCodes } from '../../shared/doorCodes.ts';
import { canEditProfiles, DEFAULT_APPS, grantableApps, type AppId, type Role } from '../../shared/access.ts';
import { AppPicker } from '../components/AppPicker';
import { Button } from '../components/Button';
import { Card, CardBody, CardHeader } from '../components/Card';
import { Input } from '../components/Input';
import { IctLevelSelect } from '../components/IctLevelSelect';
import { ManagerSelect } from '../components/ManagerSelect';
import { available } from '../apps';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { randomPassword } from '../lib/password';
import { useToast } from '../lib/toast';
import type { UserRow } from './UsersPage';
import { PageHeader } from '../components/PageHeader';

type MailboxAnswer = { status: 'created'; password: string; sms: boolean } | { status: 'exists' } | null;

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

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex items-center gap-2">
        <span className="text-[#CC1F1F]">{icon}</span>
        <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
      </CardHeader>
      <CardBody>{children}</CardBody>
    </Card>
  );
}

/**
 * User management → Add user: the person, their role, their apps and how they sign in, in that order, with the
 * actions at the bottom. People with "Create user accounts" (not administrators) get the same page without the role
 * and the start password, and with only their own apps to give (newAccountProblem checks it again on the server).
 */
export function NewUserPage() {
  const me = useAuth((s) => s.user);
  const toast = useToast();
  const isAdmin = me?.role === 'admin';
  const grantable = me ? grantableApps(me) : [];
  const emptyForm = () => ({
    email: '',
    fullName: '',
    password: randomPassword(),
    role: 'user' as Role,
    apps: DEFAULT_APPS.filter((id) => grantable.includes(id)) as AppId[],
    invite: true,
    managerId: '',
    ictLevel: '',
    // A company mailbox on dhosting (administrators, production): on by default for a company address.
    mailbox: true,
    phone: '',
    mailboxDescription: '',
    mailboxSize: DEFAULT_MAILBOX_SIZE as MailboxSize,
  });
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ id: string | null; email: string; password: string | null; mailbox: MailboxAnswer } | null>(null);
  const [mailboxDomains, setMailboxDomains] = useState<string[]>([]);
  // Right after creating the account: their personal door PINs (User management → Edit → Door codes).
  const setsDoorCodes = !!me && canManageDoorCodes(me) && canEditProfiles(me);
  const [people, setPeople] = useState<UserRow[]>([]);
  // The position in the sales team (Sales performance): administrators, where the module is on.
  const setsLevel = isAdmin && available('sales');

  // The manager is chosen from the existing accounts (administrators only; others cannot list accounts).
  useEffect(() => {
    if (!isAdmin) return;
    void api<{ users: UserRow[]; mailboxDomains?: string[] }>('/api/admin/users')
      .then(({ users, mailboxDomains }) => {
        setPeople(users);
        setMailboxDomains(mailboxDomains ?? []);
      })
      .catch(() => setPeople([]));
  }, [isAdmin]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { ictLevel, mailbox, phone, mailboxDescription, mailboxSize, ...fields } = form;
      const body = {
        ...fields,
        password: form.invite ? undefined : form.password,
        managerId: isAdmin ? form.managerId || null : undefined,
        mailbox: offersMailbox && mailbox ? { phone: phone.trim() || undefined, description: mailboxDescription.trim() || undefined, size: mailboxSize } : undefined,
      };
      const answer = await api<{ user?: { id?: string }; mailbox?: MailboxAnswer }>('/api/admin/users', { method: 'POST', body });
      toast.success(form.invite ? 'Invitation sent' : 'Account created');
      // The position lives in the sales reports (central database), saved right after the account exists.
      if (setsLevel && ictLevel && answer?.user?.id) {
        try {
          await api('/api/admin/users?resource=sales', { method: 'POST', body: { section: 'level', data: { userId: answer.user.id, level: ictLevel } } });
        } catch (levelError) {
          toast.error('The account was created, but the position was not saved', `${(levelError as Error).message} Set it under Edit.`);
        }
      }
      setCreated({ id: answer?.user?.id ?? null, email: form.email.trim().toLowerCase(), password: form.invite ? null : form.password, mailbox: answer?.mailbox ?? null });
      setForm(emptyForm());
    } catch (err) {
      toast.error('Could not create the account', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const offersMailbox = isAdmin && inCompanyDomain(form.email, mailboxDomains);

  const back = isAdmin ? { to: '/users', label: 'Users' } : { to: '/', label: 'Home' };

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Add user" back={back}>
        {isAdmin
          ? 'The person gets an e-mail with a link to set their password, and then sees only the apps you choose. You can change everything later under Edit.'
          : 'Invite a new colleague: they get an e-mail with a link to set their password, and then see only the apps you choose (from the ones you have). Administrators change existing accounts.'}
      </PageHeader>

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
                  </div>
                )}
                {created.mailbox?.status === 'exists' && <p className="mt-3">The company mailbox already existed, so it was left as it is.</p>}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {setsDoorCodes && created.id && (
                <Link to={`/users/${created.id}`} className="inline-flex items-center gap-2 min-h-11 sm:min-h-0 px-4 py-2 rounded-lg text-sm font-medium bg-[#CC1F1F] text-white hover:bg-[#B01B1B]">
                  <KeyRound size={16} /> Set their door codes
                </Link>
              )}
              <Button variant={setsDoorCodes && created.id ? 'secondary' : 'primary'} onClick={() => setCreated(null)}>
                <UserPlus size={16} /> Add another user
              </Button>
              <Link to={back.to} className="inline-flex items-center min-h-11 sm:min-h-0 px-4 py-2 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-100">
                Back to {back.label.toLowerCase()}
              </Link>
            </div>
          </CardBody>
        </Card>
      ) : (
        <form onSubmit={submit} className="space-y-6">
          <Section icon={<UserRound size={16} />} title="Person">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="E-mail" type="email" required autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              <Input label="Full name" autoComplete="off" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
              {isAdmin && <ManagerSelect id="new-manager" value={form.managerId} onChange={(managerId) => setForm({ ...form, managerId })} people={people} />}
              {setsLevel && <IctLevelSelect id="new-ict-level" value={form.ictLevel} onChange={(ictLevel) => setForm({ ...form, ictLevel })} />}
            </div>
          </Section>

          {/* Only administrators may create administrators or set a start password (newAccountProblem). */}
          {isAdmin && (
            <Section icon={<ShieldCheck size={16} />} title="Role">
              <div className="grid gap-3 sm:grid-cols-2">
                <Choice name="role" checked={form.role === 'user'} onSelect={() => setForm({ ...form, role: 'user' })} title="User">
                  Uses the apps chosen below.
                </Choice>
                <Choice name="role" checked={form.role === 'admin'} onSelect={() => setForm({ ...form, role: 'admin' })} title="Administrator">
                  Manages users and can use every app.
                </Choice>
              </div>
            </Section>
          )}

          {offersMailbox && (
            <Section icon={<Inbox size={16} />} title="Company mailbox">
              <div className="space-y-3">
                <label className="flex cursor-pointer items-start gap-3 min-h-11">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[#CC1F1F]" checked={form.mailbox} onChange={(e) => setForm({ ...form, mailbox: e.target.checked })} />
                  <span>
                    <span className="block text-sm font-medium text-gray-900">Create the mailbox on dhosting</span>
                    <span className="block text-xs text-gray-500">
                      Made before the account, with a generated password shown once after saving. If it already exists, it is left as it is.
                    </span>
                  </span>
                </label>
                {form.mailbox && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Input
                      label="Mailbox description"
                      autoComplete="off"
                      maxLength={100}
                      placeholder={form.fullName.trim() || 'Full name'}
                      value={form.mailboxDescription}
                      onChange={(e) => setForm({ ...form, mailboxDescription: e.target.value })}
                    />
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="mailbox-size" className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                        Mailbox size
                      </label>
                      <select
                        id="mailbox-size"
                        className="w-full min-h-11 rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#CC1F1F]"
                        value={form.mailboxSize}
                        onChange={(e) => setForm({ ...form, mailboxSize: e.target.value as MailboxSize })}
                      >
                        {MAILBOX_SIZES.map((size) => (
                          <option key={size} value={size}>
                            {size === 'unlimited' ? 'Unlimited (within the plan)' : `${size} GB`}
                          </option>
                        ))}
                      </select>
                    </div>
                    <Input
                      label="Mobile for the password text message (optional)"
                      type="tel"
                      autoComplete="off"
                      placeholder="+48 600 100 200"
                      value={form.phone}
                      onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    />
                  </div>
                )}
              </div>
            </Section>
          )}

          <Section icon={<KeyRound size={16} />} title="Apps and access">
            <AppPicker value={form.apps} onChange={(apps) => setForm({ ...form, apps })} admin={form.role === 'admin'} options={grantable} />
          </Section>

          {isAdmin && (
            <Section icon={<Mail size={16} />} title="Sign-in">
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Choice name="signin" checked={form.invite} onSelect={() => setForm({ ...form, invite: true })} title="Send an e-mail invitation">
                    Recommended. The person sets their own password with the link.
                  </Choice>
                  <Choice name="signin" checked={!form.invite} onSelect={() => setForm({ ...form, invite: false })} title="Set a start password">
                    You pass the password on yourself.
                  </Choice>
                </div>
                {!form.invite && (
                  <Input label="Start password" required minLength={10} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
                )}
              </div>
            </Section>
          )}

          <div className="flex flex-col-reverse gap-2 border-t border-gray-200 pt-4 sm:flex-row sm:justify-end">
            <Link to={back.to} className="inline-flex items-center justify-center min-h-11 sm:min-h-0 px-4 py-2 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-100">
              Cancel
            </Link>
            <Button type="submit" isLoading={busy}>
              {form.invite ? 'Send invitation' : 'Create account'}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
