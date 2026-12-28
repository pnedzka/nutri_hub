import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronDown, Download } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { canEditProfiles, canUse } from '../../../shared/access.ts';
import { formatDayPl } from '../../../shared/format.ts';
import {
  ACCESSORIES_MAX, isOverdue, LAPTOP_NAMES_PL, REMARKS_MAX, STAGE_NAMES, STAGE_SHORT, STAGES, startStage, TYPE_NAMES_PL,
  type Equipment, type Helper, type OnboardingDetail, type OnboardingItem, type Stage,
} from '../../../shared/onboarding.ts';
import { ActionsMenu } from '../../components/ActionsMenu';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Select, Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { Pill } from '../../components/Pill';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { Stepper } from '../../components/Stepper';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { usePageHead } from '../../lib/breadcrumbs';
import { askConfirm } from '../../lib/confirm';
import { useStepParam } from '../../lib/stepParam';
import { useToast } from '../../lib/toast';
import { NewUserWizard } from '../NewUserPage';
import { ONBOARDING_API, post, problemOf, today, useDeleteOnboarding } from './common';
import { downloadHandoverCard } from './handoverPdf';
import { OnboardingDialog } from './OnboardingDialog';
import { ProgressBar } from './PeopleTab';

type Answer = { onboarding: OnboardingDetail; helpers: Helper[] };
/** Sends a change and shows the list as it is afterwards; false when it was refused. */
type Change = (body: Record<string, unknown>, problem: string) => Promise<boolean>;

const deviceName = (e: Equipment) => [e.model, e.code].filter(Boolean).join(' · ');

/** One task with its instructions, which are open until it is done or not needed (`folded`: until asked for). */
function Task({ item, change, folded }: { item: OnboardingItem; change: Change; folded: boolean }) {
  const [chosen, setOpen] = useState<boolean | null>(null);
  const open = chosen ?? (item.status === 'open' && !folded);
  const [busy, setBusy] = useState(false);
  const set = async (status: OnboardingItem['status']) => {
    setBusy(true);
    setOpen(null);
    await change({ action: 'item', task: { id: item.id }, status }, 'Zadanie nie zostało zapisane');
    setBusy(false);
  };
  const late = isOverdue(item, today());
  const settled = item.status !== 'open';
  return (
    <li aria-label={item.title} className="flex flex-wrap items-start gap-1 py-2">
      <label className="flex min-w-0 flex-1 basis-44 cursor-pointer items-start gap-3 py-1 pointer-coarse:min-h-11">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[#CC1F1F]" checked={item.status === 'done'} disabled={busy} onChange={(e) => void set(e.target.checked ? 'done' : 'open')} aria-label={item.title} />
        <span className="min-w-0">
          <span className={`block text-sm [overflow-wrap:anywhere] ${settled ? 'text-gray-500' : 'font-medium text-gray-900'} ${item.status === 'skipped' ? 'line-through' : ''}`}>{item.title}</span>
          <span className={`block text-xs ${late ? 'font-medium text-red-600' : 'text-gray-500'}`}>
            {settled
              ? `${item.status === 'done' ? 'Zrobione' : 'Niepotrzebne'}${item.doneAt ? `, ${formatDayPl(item.doneAt)}` : ''}, ${item.doneBy ?? 'Intranet'}`
              : [item.dueOn ? `${late ? 'Po terminie, było na' : 'Termin:'} ${formatDayPl(item.dueOn)}` : 'Bez terminu', item.assigneeName].filter(Boolean).join(' · ')}
          </span>
        </span>
      </label>
      {item.instructions && (
        <button type="button" aria-expanded={open} aria-label={`Jak to zrobić: ${item.title}`} onClick={() => setOpen(!open)}
          className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-medium text-gray-600 hover:bg-gray-100 pointer-coarse:min-h-11">
          Jak to zrobić<ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      )}
      <ActionsMenu label={`Działania: ${item.title}`} actions={item.status === 'skipped' ? [{ label: 'Jednak potrzebne', onSelect: () => void set('open') }] : [{ label: 'Niepotrzebne dla tej osoby', onSelect: () => void set('skipped') }]} />
      {open && item.instructions && <p className="w-full basis-full whitespace-pre-line rounded-lg bg-gray-50 px-4 py-3 text-sm text-gray-700 [overflow-wrap:anywhere]">{item.instructions}</p>}
    </li>
  );
}

function EquipmentCard({ data, change }: { data: OnboardingDetail; change: Change }) {
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);
  // A device someone else has just taken is no longer in the list.
  const device = data.free.find((e) => e.id === chosen);
  const reserve = async () => {
    setBusy(true);
    if (await change({ action: 'reserve', equipmentId: device!.id }, 'Nie zarezerwowano')) setChosen('');
    setBusy(false);
  };
  const lacks = (type: 'phone' | 'laptop') => data.laptop !== 'none' && ![...data.equipment, ...data.free].some((e) => e.type === type);
  const lacking = [lacks('phone') && 'telefonu', lacks('laptop') && 'laptopa'].filter(Boolean).join(' ani ');
  return (
    <Card className="space-y-4 p-5">
      <h2 className="font-semibold text-gray-900">Sprzęt dla tej osoby</h2>
      {data.equipment.length ? (
        <ul className="divide-y divide-gray-100">
          {data.equipment.map((e) => (
            <li key={e.id} aria-label={deviceName(e)} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-900 [overflow-wrap:anywhere]">{e.model}</p>
                <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">{[TYPE_NAMES_PL[e.type], e.code, e.serial && `nr seryjny ${e.serial}`].filter(Boolean).join(' · ')}</p>
              </div>
              {e.status === 'assigned' ? <Pill tone="green">Wydany</Pill> : (
                <Button variant="secondary" size="sm" aria-label={`Zwolnij: ${deviceName(e)}`} onClick={() => void change({ action: 'release', equipmentId: e.id }, 'Nie zwolniono')}>Zwolnij</Button>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-gray-500">Nic jeszcze nie odłożono.</p>}
      {lacking && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">W bazie nie ma wolnego {lacking}. Odbierz od kogoś albo kup i dodaj w module <Link to="/equipment" className="link">Equipment</Link>.</p>}
      {data.free.length > 0 && (
        <div className="space-y-2">
          <Select id="reserve-device" label="Odłóż sprzęt" value={device ? chosen : ''} onChange={(e) => setChosen(e.target.value)}>
            <option value="">Wybierz wolny sprzęt</option>
            {data.free.map((e) => <option key={e.id} value={e.id}>{TYPE_NAMES_PL[e.type]}: {deviceName(e)}</option>)}
          </Select>
          {device?.notes && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 [overflow-wrap:anywhere]">Uwaga w bazie: {device.notes}</p>}
          <Button variant="secondary" className="w-full" disabled={!device} isLoading={busy} onClick={() => void reserve()}>Zarezerwuj</Button>
        </div>
      )}
    </Card>
  );
}

function HandoverCardBox({ data, change }: { data: OnboardingDetail; change: Change }) {
  const [accessories, setAccessories] = useState(data.accessories);
  const [remarks, setRemarks] = useState(data.remarks);
  const [busy, setBusy] = useState<'pdf' | 'over' | null>(null);
  const toast = useToast();
  const reserved = data.equipment.some((e) => e.status === 'reserved');
  // What was last sent, not what came back: a quick correction must not count as "nothing changed".
  const sent = useRef({ accessories: data.accessories, remarks: data.remarks });
  const save = async () => {
    const card = { accessories: accessories.trim(), remarks: remarks.trim() };
    const before = sent.current;
    if (card.accessories === before.accessories && card.remarks === before.remarks) return true;
    sent.current = card;
    const saved = await change({ action: 'card', card }, 'Karta nie została zapisana');
    if (!saved && sent.current === card) sent.current = before;
    return saved;
  };
  const download = async () => {
    setBusy('pdf');
    try {
      if (await save()) await downloadHandoverCard({ person: data.fullName, jobTitle: data.jobTitle, date: data.handedOverOn, items: data.equipment, accessories: accessories.trim(), remarks: remarks.trim() });
    } catch (e) {
      toast.error('Karta nie powstała', problemOf(e));
    }
    setBusy(null);
  };
  const handOver = async () => {
    if (!(await askConfirm(`Wydać sprzęt: ${data.fullName}?\n\nOd dziś będzie przypisany do tej osoby.`, { confirmLabel: 'Sprzęt wydany', cancelLabel: 'Anuluj' }))) return;
    setBusy('over');
    if ((await save()) && (await change({ action: 'handover' }, 'Nie zapisano wydania'))) toast.success('Sprzęt wydany');
    setBusy(null);
  };

  return (
    <Card className="space-y-4 p-5">
      <div>
        <h2 className="font-semibold text-gray-900">Karta przekazania</h2>
        <p className="text-sm text-gray-500">{data.handedOverOn ? `Wydano ${formatDayPl(data.handedOverOn)}.` : 'Zawiera cały sprzęt odłożony dla tej osoby. Wydrukuj ją, podpisują obie strony.'}</p>
      </div>
      <Input id="card-accessories" label="Rzeczy spoza bazy sprzętu" maxLength={ACCESSORIES_MAX} placeholder="Kabel, etui, torba" value={accessories} onChange={(e) => setAccessories(e.target.value)} onBlur={() => void save()} />
      <Textarea id="card-remarks" label="Uwagi" rows={3} maxLength={REMARKS_MAX} placeholder="Stan, uszkodzenia" value={remarks} onChange={(e) => setRemarks(e.target.value)} onBlur={() => void save()} />
      <div className="flex flex-col gap-2">
        <Button variant="secondary" disabled={!data.equipment.length} isLoading={busy === 'pdf'} onClick={() => void download()}>{busy !== 'pdf' && <Download size={16} />}Pobierz kartę (PDF)</Button>
        {reserved && <Button disabled={!data.userId} isLoading={busy === 'over'} onClick={() => void handOver()}>Oznacz jako wydany</Button>}
        {reserved && !data.userId && <p className="text-xs text-gray-500">Najpierw załóż konto.</p>}
      </div>
    </Card>
  );
}

/**
 * One new person's onboarding as a wizard (Paweł 27.12.2026: one way from the equipment to the handover, with the
 * account as a step of it). A step is done when its tasks are; any step can be opened, because the work takes days and
 * several people. Everything ticked is saved at once, so it can be left and taken up again: it opens where work waits.
 */
export function OnboardingDetailPage() {
  const { id } = useParams();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const me = useAuth((s) => s.user);
  const toast = useToast();
  const navigate = useNavigate();
  const [stepId, openStep] = useStepParam('step');
  // Where it opened: ticking the last task of a step must not turn the page by itself.
  const [first, setFirst] = useState<{ list: string; stage: Stage } | null>(null);
  // The account wizard stays (hidden) on other steps: what was typed, and the passwords shown only once, are not lost.
  const [account, setAccount] = useState<{ list: string; made: boolean } | null>(null);

  useEffect(() => {
    let left = false;
    api<Answer>(`${ONBOARDING_API}&view=one&id=${id}`)
      .then((a) => { if (!left) { setAnswer(a); setError(''); } })
      .catch((e: Error) => { if (!left) setError(problemOf(e)); });
    return () => { left = true; };
  }, [id]);

  const data = answer?.onboarding.id === id ? answer?.onboarding : undefined;
  usePageHead(data?.fullName, data && [data.jobTitle, data.department, data.startDate ? `start ${formatDayPl(data.startDate)}` : 'bez daty startu', LAPTOP_NAMES_PL[data.laptop]].filter(Boolean).join(' · '));

  const change: Change = async (body, problem) => {
    try {
      setAnswer(await post<Answer>({ id, ...body }));
      return true;
    } catch (e) {
      toast.error(problem, problemOf(e));
      return false;
    }
  };
  // After Add user: what it ticked, and the account.
  const refresh = () => api<Answer>(`${ONBOARDING_API}&view=one&id=${id}`).then(setAnswer).catch((e: Error) => toast.error('Lista się nie odświeżyła', problemOf(e)));
  const deleteOnboarding = useDeleteOnboarding();
  const remove = async () => {
    if (data && (await deleteOnboarding(data))) navigate('/onboarding');
  };

  // Set while rendering (React's way to keep something from the first data), so the first paint is already right.
  if (data && first?.list !== data.id) setFirst({ list: data.id, stage: startStage(data.items, data.leadId === me?.id ? null : (me?.id ?? null)) });

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data || !answer || !first) return <Loading label="Wczytywanie…" />;
  if (!data.items.length) return <EmptyState card>To wdrożenie nie ma zadań. Dodaj je w zakładce Lista zadań i rozpocznij wdrożenie od nowa.</EmptyState>;
  const createsUsers = Boolean(me && canUse(me, 'create-users'));
  const stages = STAGES.map((stage) => ({ stage, items: data.items.filter((i) => i.stage === stage) })).filter((s) => s.items.length);
  const asked = stages.findIndex((s) => s.stage === stepId);
  const current = Math.max(0, asked >= 0 ? asked : stages.findIndex((s) => s.stage === first.stage));
  const { stage, items } = stages[current];
  const left = (list: OnboardingItem[]) => list.filter((i) => i.status === 'open').length;
  const go = (index: number) => {
    openStep(stages[index].stage);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const made = account?.list === data.id && account.made;
  const offersAccount = createsUsers && (!data.userId || made);
  if (stage === 'account' && offersAccount && account?.list !== data.id) setAccount({ list: data.id, made: false });
  const filling = stage === 'account' && offersAccount && !made;
  // Gone together with the form, so the answer after saving does not slide under the header.
  const phoneOpen = stage === 'account' && !data.userId && !made && left(data.items.filter((i) => i.stage === 'phone')) > 0;
  const last = current === stages.length - 1;
  const open = left(items);
  // Reserving and the handover card; nothing to hand over to someone without company equipment.
  const side = (stage === 'equipment' || stage === 'handover') && (data.laptop !== 'none' || data.equipment.length > 0);

  return (
    <div className="space-y-6">
      <Stepper
        label="Kroki wdrożenia"
        current={current}
        reached={current}
        onSelect={go}
        steps={stages.map((s) => ({ id: s.stage, label: STAGE_SHORT[s.stage], title: STAGE_NAMES[s.stage], done: !left(s.items), hint: `${s.items.length - left(s.items)} z ${s.items.length}` }))}
      />

      {phoneOpen && <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">Telefon nie jest jeszcze gotowy. Hasło do poczty przychodzi na niego SMS-em, więc najpierw dokończ krok „{STAGE_NAMES.phone}”.</p>}
      {account?.list === data.id && offersAccount && (
        <div hidden={stage !== 'account'}>
          <NewUserWizard key={data.id} list={data} onBack={current > 0 ? () => go(current - 1) : undefined} onCreated={() => {
            setAccount({ list: data.id, made: true });
            void refresh();
          }} />
        </div>
      )}

      <div className={`grid items-start gap-6 ${side ? 'lg:grid-cols-3' : ''}`}>
        <Card className="min-w-0 p-5 lg:col-span-2">
          <h2 className="flex items-baseline justify-between gap-3 font-semibold text-gray-900">
            <span>{stage === 'account' && offersAccount ? 'Te zadania zaznacza Intranet' : STAGE_NAMES[stage]}</span>
            <span className="text-xs font-normal text-gray-500">{items.length - open} z {items.length}</span>
          </h2>
          {stage === 'account' && !data.userId && !createsUsers && <p className="mt-1 text-sm text-gray-500">Konto zakłada tutaj administrator albo osoba z uprawnieniem do zakładania kont.</p>}
          <ul className="mt-2 divide-y divide-gray-100">
            {items.map((item) => <Task key={item.id} item={item} change={change} folded={filling && item.auto !== null} />)}
          </ul>
        </Card>
        {side && stage === 'equipment' && <EquipmentCard data={data} change={change} />}
        {side && stage === 'handover' && <HandoverCardBox data={data} change={change} />}
      </div>

      {/* While the account is being filled in, its own Back and Next lead. */}
      {!filling && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {open > 0 && <p className="mr-auto text-sm text-gray-500">Zostało do zrobienia: {open}. Możesz przejść dalej i tu wrócić.</p>}
          <div className="ml-auto flex gap-2">
            {current > 0 && <Button variant="secondary" aria-label="Wstecz" onClick={() => go(current - 1)}><ArrowLeft size={16} /> <span className="hidden sm:inline">Wstecz</span></Button>}
            {last
              ? <Button variant={data.closedAt ? undefined : 'secondary'} onClick={() => navigate('/onboarding')}>{data.closedAt ? 'Zakończ' : 'Zamknij, dokończę później'}</Button>
              : <Button variant={open ? 'secondary' : undefined} onClick={() => go(current + 1)}><span>Dalej<span className="hidden sm:inline">: {STAGE_NAMES[stages[current + 1].stage]}</span></span> <ArrowRight size={16} /></Button>}
          </div>
        </div>
      )}

      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-0 flex-1 basis-40">
            <Select id="onboarding-lead" label="Prowadzi" value={data.leadId ?? ''} onChange={(e) => void change({ action: 'lead', userId: e.target.value }, 'Nie zmieniono')}>
              {!answer.helpers.some((h) => h.id === data.leadId) && <option value={data.leadId ?? ''} disabled>{data.leadName ?? 'Nikt (administratorzy)'}</option>}
              {answer.helpers.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </Select>
          </div>
          <div className="flex min-h-11 items-center gap-2">
            {data.closedAt ? <Pill tone="green">Zakończone</Pill> : data.overdue > 0 ? <Pill tone="red">Po terminie: {data.overdue}</Pill> : null}
            {data.userId && me && canEditProfiles(me) && <Link to={`/users/${data.userId}`} className="link text-sm">Konto</Link>}
            <ActionsMenu label="Działania na tym wdrożeniu" actions={[{ label: 'Zmień dane', onSelect: () => setEditing(true) }, { label: 'Usuń', danger: true, onSelect: () => void remove() }]} />
          </div>
        </div>
        <ProgressBar done={data.done} total={data.total} />
      </Card>
      {editing && (
        <OnboardingDialog start={data} withAccount={Boolean(data.userId)} onClose={() => setEditing(false)} onSave={async (onboarding) => {
          setAnswer(await post<Answer>({ action: 'edit', id, onboarding }));
          setEditing(false);
        }} />
      )}
    </div>
  );
}
