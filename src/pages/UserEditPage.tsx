import { useCallback, useEffect, useRef, useState } from 'react';
import { BadgeCheck, CalendarCheck, History, KeyRound, ShieldCheck, UserRound, Users } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { PageSection, SectionNav } from '../components/SectionNav';
import { EVENT_LABELS, START_DATE_PROBLEM, type ProfileEvent, type TeamMember } from '../../shared/profile.ts';
import { APP_NAMES, isAppId, type AppId } from '../../shared/access.ts';
import { AddToContacts } from '../components/AddToContacts';
import { AppPicker } from '../components/AppPicker';
import { accessChanges } from '../../shared/accessGroups.ts';
import { Button } from '../components/Button';
import { Card, CardBody, CardHeader } from '../components/Card';
import { DOOR_CODES_URL, DoorCodesForm } from '../components/DoorCodesForm';
import { CompanyMailboxCard } from '../components/CompanyMailboxCard';
import { EmployeeFileCard } from '../components/EmployeeFileCard';
import { EquipmentCard } from '../components/EquipmentCard';
import { MailboxCard } from '../components/MailboxCard';
import { SignatureCard } from '../components/SignatureCard';
import { canManageDoorCodes, type DoorCodeHolder, type DoorCodesState } from '../../shared/doorCodes.ts';
import { Input } from '../components/Input';
import { BuddySelect, ManagerSelect } from '../components/ManagerSelect';
import { available } from '../apps';
import { levelOfTitle } from '../../shared/jobTitles.ts';
import type { TraderLevel } from '../../shared/salesApi.ts';
import { ProfileForm } from '../components/ProfileForm';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { formatDay } from '../../shared/format.ts';
import { useAuth } from '../lib/auth';
import { usePeople } from '../lib/people';
import { useToast } from '../lib/toast';
import { askConfirm } from '../lib/confirm';
import { Empty, ErrorNote, Loading } from './leave/ui';
import type { UserRow } from './UsersPage';
import { Pill } from '../components/Pill';
import { PageHeader } from '../components/PageHeader';
import { HOME } from '../lib/breadcrumbs';

const appList = (value: unknown) =>
  Array.isArray(value) && value.length ? value.map((id) => (isAppId(id) ? APP_NAMES[id] : String(id))).join(', ') : 'none';

/** What changed, in a few words: the fields, the new role or the apps. */
function eventDetails(event: ProfileEvent): string | null {
  const d = event.details;
  if (event.action === 'profile' && Array.isArray(d.fields)) return d.fields.join(', ');
  if (event.action === 'role') return `${d.from} → ${d.to}`;
  if (event.action === 'apps') return appList(d.to);
  if (event.action === 'created') return d.role === 'admin' ? 'administrator' : `apps: ${appList(d.apps)}`;
  if (event.action === 'link') return d.kind === 'invite' ? 'invitation' : 'password reset';
  if (event.action === 'start_date') return typeof d.to === 'string' ? formatDay(d.to) : 'none';
  if (event.action === 'manager' || event.action === 'buddy') return typeof d.to === 'string' ? d.to : 'none';
  if (event.action === 'ict_level') return typeof d.to === 'string' ? d.to : 'none';
  if (event.action === 'mailbox-size' || event.action === 'mailbox-size-request' || event.action === 'mailbox-size-rejected') return d.size === 'unlimited' ? 'unlimited' : typeof d.size === 'string' ? `${d.size} GB` : null;
  if (event.action === 'microsoft') return d.status === 'exists' ? 'already existed' : d.status === 'failed' ? 'not created' : typeof d.license === 'string' ? `created, ${d.license}` : typeof d.waiting === 'string' ? `created, waiting for a licence: ${d.waiting}` : 'created without a licence';
  if (event.action === 'microsoft-license') return typeof d.license === 'string' ? `${d.license} assigned` : null;
  if (event.action === 'hubspot') return d.status === 'exists' ? 'already existed' : d.status === 'ready' ? 'created in HubSpot' : 'requested';
  if (event.action === 'mailbox') return d.status === 'exists' ? 'already existed' : d.sms ? 'created, password sent by text message' : 'created';
  return null;
}

/** What saving the apps would change: "+ Prepare packing lists", "− Leave". */
function ChangeList({ before, after }: { before: AppId[]; after: AppId[] }) {
  const { added, removed } = accessChanges(before, after);
  return (
    <ul className="flex flex-wrap gap-1.5 text-xs" aria-label="Changes to save">
      {added.map((name) => (
        <li key={`+${name}`} className="rounded-full bg-green-50 px-2 py-0.5 font-medium text-green-800">+ {name}</li>
      ))}
      {removed.map((name) => (
        <li key={`-${name}`} className="rounded-full bg-red-50 px-2 py-0.5 font-medium text-red-800 line-through decoration-red-300">− {name}</li>
      ))}
    </ul>
  );
}

/** The apps the person may use (profiles.apps); administrators may use every app, so the list is then fixed. */
function AccessCard({ user, onSaved }: { user: UserRow; onSaved: (apps: AppId[]) => void }) {
  const toast = useToast();
  const [apps, setApps] = useState<AppId[]>(user.apps);
  const [saving, setSaving] = useState(false);
  const admin = user.role === 'admin';
  const changed = apps.join() !== user.apps.join();
  const save = async () => {
    setSaving(true);
    try {
      await api('/api/admin/users', { method: 'PATCH', body: { id: user.id, apps } });
      toast.success('Apps changed');
      onSaved(apps);
    } catch (e) {
      toast.error('Could not save the apps', (e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card>
      <CardHeader className="flex items-center gap-2">
        <KeyRound size={16} className="text-[#CC1F1F]" />
        <h2 className="text-sm font-semibold text-gray-900">Apps and access</h2>
      </CardHeader>
      <CardBody className="space-y-4">
        <AppPicker value={apps} onChange={setApps} admin={admin} disabled={saving} />
        {!admin && (
          // Stays at the bottom of the screen while the list scrolls, with what saving would change.
          <div className="sticky bottom-0 -mx-6 -mb-4 rounded-b-xl border-t border-gray-100 bg-white/95 px-6 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur space-y-2" aria-live="polite">
            {changed && <ChangeList before={user.apps} after={apps} />}
            <div className="flex flex-wrap justify-end gap-2">
              {changed && (
                <Button variant="ghost" onClick={() => setApps(user.apps)} disabled={saving}>
                  Cancel
                </Button>
              )}
              <Button onClick={() => void save()} isLoading={saving} disabled={!changed}>
                Save apps
              </Button>
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/** Two-step verification: status and, for a lost phone, a reset by an administrator (shared/mfa.ts). */
function TwoStepAdminCard({ user, onReset }: { user: UserRow; onReset: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const reset = async () => {
    const who = user.full_name || user.email;
    const ok = await askConfirm(`Reset two-step verification for ${who}?`, {
      confirmLabel: 'Reset',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api('/api/admin/users', { method: 'PATCH', body: { id: user.id, resetMfa: true } });
      toast.success('Two-step verification reset', user.role === 'admin' ? 'They set it up again at their next sign-in.' : undefined);
      onReset();
    } catch (e) {
      toast.error('Could not reset two-step verification', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader className="flex items-center gap-2">
        <ShieldCheck size={16} className="text-[#CC1F1F]" />
        <h2 className="text-sm font-semibold text-gray-900">Two-step verification</h2>
        <span className="ml-auto">
          <Pill tone={user.mfa ? 'green' : 'muted'}>{user.mfa ? 'On' : 'Off'}</Pill>
        </span>
      </CardHeader>
      <CardBody className="space-y-3">
        <p className="text-sm text-gray-600">
          {user.mfa
            ? 'Sign-in needs a code from an authenticator app. Reset it when the person has lost their phone.'
            : user.role === 'admin'
              ? 'Administrators set it up at their next sign-in.'
              : 'Off. The person can turn it on in My profile.'}
        </p>
        {user.mfa && (
          <Button variant="secondary" isLoading={busy} onClick={() => void reset()}>
            Reset two-step verification
          </Button>
        )}
      </CardBody>
    </Card>
  );
}

/** The first day at work and the buddy, saved together. */
function StartCard({ user, people, onSaved }: { user: UserRow; people: UserRow[]; onSaved: (start: Pick<UserRow, 'start_date' | 'buddy_id'>) => void }) {
  const toast = useToast();
  const [startDate, setStartDate] = useState(user.start_date ?? '');
  const [buddyId, setBuddyId] = useState(user.buddy_id ?? '');
  const [dateError, setDateError] = useState<string>();
  const dateField = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const dateChanged = startDate !== (user.start_date ?? '');
  const buddyChanged = buddyId !== (user.buddy_id ?? '');
  const changed = dateChanged || buddyChanged;
  const save = async () => {
    // A date typed only in part has an empty value: without this it would be saved as "no date".
    const unfinished = dateField.current?.validity.badInput;
    setDateError(unfinished ? START_DATE_PROBLEM : undefined);
    if (unfinished) return;
    setSaving(true);
    try {
      // Only what changed: a buddy whose account was deactivated since does not stop a change of the date.
      const body = { id: user.id, ...(dateChanged && { startDate: startDate || null }), ...(buddyChanged && { buddyId: buddyId || null }) };
      await api('/api/admin/users', { method: 'PATCH', body });
      toast.success('Start date and buddy saved');
      onSaved({ start_date: startDate || null, buddy_id: buddyId || null });
    } catch (e) {
      toast.error('Could not save the start date and buddy', (e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card>
      <CardHeader className="flex items-center gap-2">
        <CalendarCheck size={16} className="text-[#CC1F1F]" />
        <h2 className="text-sm font-semibold text-gray-900">Start date and buddy</h2>
      </CardHeader>
      <CardBody className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            ref={dateField}
            id="start-date"
            label="Start date"
            type="date"
            value={startDate}
            error={dateError}
            aria-invalid={!!dateError}
            onChange={(e) => {
              setStartDate(e.target.value);
              setDateError(undefined);
            }}
            disabled={saving}
          />
          <BuddySelect id="buddy" value={buddyId} onChange={setBuddyId} people={people} personId={user.id} disabled={saving} />
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {changed && (
            <Button
              variant="ghost"
              onClick={() => {
                setStartDate(user.start_date ?? '');
                setBuddyId(user.buddy_id ?? '');
                setDateError(undefined);
              }}
              disabled={saving}
            >
              Cancel
            </Button>
          )}
          <Button onClick={() => void save()} isLoading={saving} disabled={!changed}>
            Save start date and buddy
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

/** The person's manager (approves their leave), saved on its own like the apps. */
function ManagerCard({ user, people, onSaved }: { user: UserRow; people: UserRow[]; onSaved: (managerId: string | null) => void }) {
  const toast = useToast();
  const [managerId, setManagerId] = useState(user.manager_id ?? '');
  const [saving, setSaving] = useState(false);
  const changed = managerId !== (user.manager_id ?? '');
  const save = async () => {
    setSaving(true);
    try {
      await api('/api/admin/users', { method: 'PATCH', body: { id: user.id, managerId: managerId || null } });
      toast.success('Manager changed');
      onSaved(managerId || null);
    } catch (e) {
      toast.error('Could not save the manager', (e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card>
      <CardHeader className="flex items-center gap-2">
        <Users size={16} className="text-[#CC1F1F]" />
        <h2 className="text-sm font-semibold text-gray-900">Manager</h2>
      </CardHeader>
      <CardBody className="space-y-4">
        <ManagerSelect id="manager" value={managerId} onChange={setManagerId} people={people} personId={user.id} disabled={saving} />
        <div className="flex flex-wrap justify-end gap-2">
          {changed && (
            <Button variant="ghost" onClick={() => setManagerId(user.manager_id ?? '')} disabled={saving}>
              Cancel
            </Button>
          )}
          <Button onClick={() => void save()} isLoading={saving} disabled={!changed}>
            Save manager
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

/**
 * The position a person is counted by in Sales performance. It follows the job title (Paweł, 30.12.2026) and is only
 * shown here; when the two differ (e.g. set before the list of titles), a button makes it follow the title.
 */
function PositionCard({ user, onSaved }: { user: UserRow; onSaved: () => void }) {
  const toast = useToast();
  const [current, setCurrent] = useState<{ level: string | null; since: string | null } | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void api<{ levels: TraderLevel[] }>('/api/admin/users?resource=sales&view=levels')
      .then(({ levels }) => {
        const found = levels.find((l) => l.email === user.email.toLowerCase());
        setCurrent({ level: found?.ict_level ?? null, since: found?.ict_level ? found.level_since : null });
        setError(null);
      })
      .catch((e: Error) => setError(e.message));
  }, [user.email]);

  const wanted = levelOfTitle(user.profile.jobTitle);
  const follow = async () => {
    setSaving(true);
    try {
      const { level } = await api<{ level: string | null }>('/api/admin/users?resource=sales', { method: 'POST', body: { section: 'level', data: { userId: user.id } } });
      setCurrent({ level, since: level ? new Date().toISOString().slice(0, 10) : null });
      toast.success('Position changed');
      onSaved();
    } catch (e) {
      toast.error('Could not save the position', (e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <section aria-labelledby="position-card">
      <Card>
        <CardHeader className="flex items-center gap-2">
          <BadgeCheck size={16} className="text-[#CC1F1F]" />
          <h2 id="position-card" className="text-sm font-semibold text-gray-900">Position in Sales performance</h2>
        </CardHeader>
        <CardBody className="space-y-3">
          {error ? (
            <ErrorNote>{error}</ErrorNote>
          ) : !current ? (
            <Loading />
          ) : (
            <>
              <p className="text-sm text-gray-900">
                {current.level ? `${current.level}${current.since ? `, since ${formatDay(current.since)}` : ''}` : 'Not counted in the sales team'}
              </p>
              {current.level === wanted ? (
                <p className="text-xs text-gray-500">Follows the job title in Contact details.</p>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  <p>The job title says {wanted ?? 'no sales position'}. Targets and commission still use {current.level ?? 'none'}.</p>
                  <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => void follow()} isLoading={saving}>
                    Use the job title
                  </Button>
                </div>
              )}
            </>
          )}
        </CardBody>
      </Card>
    </section>
  );
}

/**
 * The person's own door PINs (owner's decision of 3.12.2026: every employee has their own, entered by administrators
 * or "Manage door codes"; set here, as the owner suggested). Only labels come back: the codes are never shown here.
 */
function DoorCodesCard({ user }: { user: UserRow }) {
  const [offices, setOffices] = useState<{ officeId: string; office: string }[] | null>(null);
  const [holder, setHolder] = useState<DoorCodeHolder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const name = user.full_name || user.email;

  useEffect(() => {
    Promise.all([api<DoorCodesState>(DOOR_CODES_URL), api<{ holders: DoorCodeHolder[] }>(`${DOOR_CODES_URL}&action=holders`)])
      .then(([state, { holders }]) => {
        setOffices(state.offices.map((o) => ({ officeId: o.officeId, office: o.office })));
        setHolder(holders.find((h) => h.id === user.id) ?? { id: user.id, name, deactivated: user.status === 'deactivated', codes: [] });
        setError(null);
      })
      .catch((e: Error) => setError(e.message));
  }, [user.id, user.status, name, version]);

  return (
    <section aria-labelledby="door-codes-card">
      <Card>
        <CardHeader className="flex items-center gap-2">
          <KeyRound size={16} className="text-[#CC1F1F]" />
          <h2 id="door-codes-card" className="text-sm font-semibold text-gray-900">Door codes</h2>
        </CardHeader>
        <CardBody className="space-y-4">
          {error ? (
            <ErrorNote>{error}</ErrorNote>
          ) : !offices || !holder ? (
            <Loading />
          ) : (
            <>
              <p className="text-sm text-gray-600">
                {user.status === 'deactivated'
                  ? holder.codes.length
                    ? 'This account is deactivated: delete these codes from the lock, then remove them here.'
                    : 'This account is deactivated and has no door codes.'
                  : `${name}'s own PINs. Only they see them, on the home page after Face ID / fingerprint.`}
                {holder.codes.length > 0 && ` Saved: ${offices.map((o) => `${o.office} ${holder.codes.filter((c) => c.officeId === o.officeId).length}`).join(', ')}.`}
              </p>
              <DoorCodesForm
                key={version}
                offices={offices}
                savedOf={(officeId) => holder.codes.filter((c) => c.officeId === officeId)}
                userId={user.id}
                holder={name}
                onSaved={() => setVersion((v) => v + 1)}
              />
            </>
          )}
        </CardBody>
      </Card>
    </section>
  );
}

/**
 * User management → Edit: an administrator (or someone with "Edit user profiles": without apps and the mailbox)
 * changes a person's contact details and photo, and sees the history.
 */
export function UserEditPage() {
  const { id } = useParams();
  const isAdmin = useAuth((s) => s.user?.role === 'admin');
  const managesDoors = useAuth((s) => (s.user ? canManageDoorCodes(s.user) : false));
  const toast = useToast();
  const { offices, load: loadPeople } = usePeople();
  const [user, setUser] = useState<UserRow | null | undefined>(undefined);
  const [people, setPeople] = useState<UserRow[]>([]);
  const [events, setEvents] = useState<ProfileEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    if (!id) return;
    try {
      setEvents((await api<{ events: ProfileEvent[] }>(`/api/admin/users?${new URLSearchParams({ history: id })}`)).events);
    } catch (e) {
      toast.error('Could not load the history', (e as Error).message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    void loadPeople();
    void api<{ users: UserRow[] }>('/api/admin/users')
      .then(({ users }) => {
        setPeople(users);
        setUser(users.find((u) => u.id === id) ?? null);
      })
      .catch((e: Error) => setError(e.message));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is set when the request resolves
    void loadHistory();
  }, [id, loadPeople, loadHistory]);

  const saved = (person: TeamMember) => {
    setUser((u) => (u ? { ...u, full_name: person.name, profile: person } : u));
    usePeople.getState().setPerson(person);
    void loadHistory();
  };

  return (
    <div className="space-y-6">
      <PageHeader title={user ? user.full_name || user.email : 'Edit account'} trail={[HOME, { to: '/users', label: 'User management' }]} facts actions={user && user.status !== 'deactivated' && <AddToContacts personId={user.id} />}>
        {user && (
          <>
            {user.email} · last sign-in {formatDateTime(user.last_sign_in_at)}
            {user.status === 'deactivated' && (
              <Pill className="ml-2">Deactivated</Pill>
            )}
          </>
        )}
      </PageHeader>
      {error && <ErrorNote>{error}</ErrorNote>}
      {user === undefined && !error && <Loading />}
      {user === null && <ErrorNote>This account no longer exists.</ErrorNote>}
      <SectionNav label="Parts of the account">
      <PageSection id="contact" label="Contact details">
      {user && (
        <Card>
          <CardHeader className="flex items-center gap-2">
            <UserRound size={16} className="text-[#CC1F1F]" />
            <h2 className="text-sm font-semibold text-gray-900">Contact details</h2>
          </CardHeader>
          <CardBody>
            <ProfileForm key={user.id} person={user.profile} offices={offices} onSaved={saved} asAdmin />
          </CardBody>
        </Card>
      )}
      </PageSection>
      <PageSection id="signature" label="E-mail signature">
      {user && user.status !== 'deactivated' && <SignatureCard key={`signature-${user.id}-${JSON.stringify(user.profile)}`} userId={user.id} />}
      </PageSection>
      <PageSection id="access" label="Apps and access">
      {user && isAdmin && (
        <AccessCard
          key={`access-${user.id}-${user.role}`}
          user={user}
          onSaved={(apps) => {
            setUser((u) => (u ? { ...u, apps } : u));
            void loadHistory();
          }}
        />
      )}
      </PageSection>
      <PageSection id="manager" label="Manager and position">
      {user && (
        <ManagerCard
          key={`manager-${user.id}`}
          user={user}
          people={people}
          onSaved={(managerId) => {
            setUser((u) => (u ? { ...u, manager_id: managerId } : u));
            void loadHistory();
          }}
        />
      )}
      {user && (
        <StartCard
          key={`start-${user.id}`}
          user={user}
          people={people}
          onSaved={(start) => {
            setUser((u) => (u ? { ...u, ...start } : u));
            void loadHistory();
          }}
        />
      )}
      {user && isAdmin && available('sales') && <PositionCard key={`position-${user.id}-${user.profile.jobTitle}`} user={user} onSaved={() => void loadHistory()} />}
      </PageSection>
      <PageSection id="security" label="Sign-in security">
      {user && isAdmin && user.status !== 'deactivated' && (
        <TwoStepAdminCard
          key={`mfa-${user.id}`}
          user={user}
          onReset={() => {
            setUser((u) => (u ? { ...u, mfa: false } : u));
            void loadHistory();
          }}
        />
      )}
      </PageSection>
      <PageSection id="doors" label="Door codes">
      {user && managesDoors && <DoorCodesCard key={`doors-${user.id}`} user={user} />}
      </PageSection>
      <PageSection id="file" label="Employee file">
      {user && <EmployeeFileCard key={`file-${user.id}`} userId={user.id} />}
      </PageSection>
      <PageSection id="equipment" label="Equipment">
      {user && <EquipmentCard key={`equipment-${user.id}`} userId={user.id} />}
      </PageSection>
      <PageSection id="mailbox" label="Mailbox">
      {user && user.status !== 'deactivated' && <CompanyMailboxCard key={`company-mailbox-${user.id}`} userId={user.id} owner={user.full_name || user.email} />}
      {user && isAdmin && user.status !== 'deactivated' && <MailboxCard key={`mailbox-${user.id}`} userId={user.id} owner={user.full_name || user.email} />}
      </PageSection>
      <PageSection id="history" label="History">
      {user && (
        <Card>
          <CardHeader className="flex items-center gap-2">
            <History size={16} className="text-[#CC1F1F]" />
            <h2 className="text-sm font-semibold text-gray-900">History</h2>
          </CardHeader>
          {events === null ? (
            <Loading />
          ) : events.length === 0 ? (
            <Empty>No changes recorded yet.</Empty>
          ) : (
            <ul className="divide-y divide-gray-100">
              {events.map((e) => {
                const details = eventDetails(e);
                return (
                  <li key={e.id} className="px-6 py-3 text-sm">
                    <p className="text-gray-900">
                      <span className="font-medium">{EVENT_LABELS[e.action] ?? e.action}</span>
                      {details && <span className="text-gray-600">: {details}</span>}
                    </p>
                    <p className="text-xs text-gray-500">
                      {formatDateTime(e.createdAt)}
                      {e.actor ? ` · ${e.actor}` : ''}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      )}
      </PageSection>
      </SectionNav>
    </div>
  );
}
