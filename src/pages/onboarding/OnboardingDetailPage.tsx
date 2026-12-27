import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Download, UserPlus } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { formatDay } from '../../../shared/format.ts';
import {
  ACCESSORIES, isOverdue, joinAccessories, LAPTOP_NAMES, REMARKS_MAX, splitAccessories, STAGE_NAMES, STAGES, TYPE_NAMES,
  type Equipment, type Helper, type OnboardingDetail, type OnboardingItem,
} from '../../../shared/onboarding.ts';
import { ActionsMenu } from '../../components/ActionsMenu';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Select, Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { Pill } from '../../components/Pill';
import { ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { usePageHead } from '../../lib/breadcrumbs';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { ONBOARDING_API, post, today } from './common';
import { downloadHandoverCard } from './handoverPdf';
import { OnboardingDialog } from './OnboardingDialog';
import { ProgressBar } from './PeopleTab';

type Answer = { onboarding: OnboardingDetail; helpers: Helper[] };
/** Sends a change and shows the list as it is afterwards; false when it was refused. */
type Change = (body: Record<string, unknown>, problem: string) => Promise<boolean>;

const deviceName = (e: Equipment) => [e.model, e.code].filter(Boolean).join(' · ');

function Task({ item, change, children }: { item: OnboardingItem; change: Change; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = async (status: OnboardingItem['status']) => {
    setBusy(true);
    await change({ action: 'item', task: { id: item.id }, status }, 'The task was not saved');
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
              ? `${item.status === 'done' ? 'Done' : 'Not needed'}${item.doneAt ? `, ${formatDay(item.doneAt)}` : ''}, ${item.doneBy ?? 'by the Intranet'}`
              : [item.dueOn ? `${late ? 'Late, due' : 'Due'} ${formatDay(item.dueOn)}` : 'No due date', item.assigneeName].filter(Boolean).join(' · ')}
          </span>
        </span>
      </label>
      {(item.instructions || children) && (
        <button type="button" aria-expanded={open} aria-label={`How to: ${item.title}`} onClick={() => setOpen((o) => !o)}
          className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-medium text-gray-600 hover:bg-gray-100 pointer-coarse:min-h-11">
          How to<ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      )}
      <ActionsMenu label={`Actions for ${item.title}`} actions={item.status === 'skipped' ? [{ label: 'Needed after all', onSelect: () => void set('open') }] : [{ label: 'Not needed for this person', onSelect: () => void set('skipped') }]} />
      {open && (
        <div className="w-full basis-full space-y-2 rounded-lg bg-gray-50 px-4 py-3 text-sm text-gray-700">
          {item.instructions && <p className="whitespace-pre-line [overflow-wrap:anywhere]">{item.instructions}</p>}
          {children}
        </div>
      )}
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
    if (await change({ action: 'reserve', equipmentId: device!.id }, 'Not reserved')) setChosen('');
    setBusy(false);
  };
  const lacks = (type: 'phone' | 'laptop') => data.laptop !== 'none' && ![...data.equipment, ...data.free].some((e) => e.type === type);
  const lacking = [lacks('phone') && 'phone', lacks('laptop') && 'laptop'].filter(Boolean).join(' or ');
  return (
    <Card className="space-y-4 p-5">
      <h2 className="font-semibold text-gray-900">Equipment</h2>
      {data.equipment.length ? (
        <ul className="divide-y divide-gray-100">
          {data.equipment.map((e) => (
            <li key={e.id} aria-label={deviceName(e)} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-900 [overflow-wrap:anywhere]">{e.model}</p>
                <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">{[TYPE_NAMES[e.type], e.code, e.serial && `S/N ${e.serial}`].filter(Boolean).join(' · ')}</p>
              </div>
              {e.status === 'assigned' ? <Pill tone="green">Handed over</Pill> : (
                <Button variant="secondary" size="sm" aria-label={`Release ${deviceName(e)}`} onClick={() => void change({ action: 'release', equipmentId: e.id }, 'Not released')}>Release</Button>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-gray-500">Nothing is set aside yet.</p>}
      {lacking && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">No free {lacking} in the register. Take one back or buy one and add it under <Link to="/onboarding/equipment" className="link">Equipment</Link>.</p>}
      {data.free.length > 0 && (
        <div className="space-y-2">
          <Select id="reserve-device" label="Set aside" value={device ? chosen : ''} onChange={(e) => setChosen(e.target.value)}>
            <option value="">Choose a free device</option>
            {data.free.map((e) => <option key={e.id} value={e.id}>{TYPE_NAMES[e.type]}: {deviceName(e)}</option>)}
          </Select>
          <Button variant="secondary" className="w-full" disabled={!device} isLoading={busy} onClick={() => void reserve()}>Reserve</Button>
        </div>
      )}
    </Card>
  );
}

function HandoverCardBox({ data, change }: { data: OnboardingDetail; change: Change }) {
  const [ticked, setTicked] = useState(() => splitAccessories(data.accessories).ticked);
  const [other, setOther] = useState(() => splitAccessories(data.accessories).other);
  const [remarks, setRemarks] = useState(data.remarks);
  const [busy, setBusy] = useState<'pdf' | 'over' | null>(null);
  const toast = useToast();
  const reserved = data.equipment.some((e) => e.status === 'reserved');
  // What was last sent, not what came back: unticking a box at once must not count as "nothing changed".
  const sent = useRef({ accessories: data.accessories, remarks: data.remarks });
  const save = async (list = joinAccessories(ticked, other)) => {
    const card = { accessories: list, remarks: remarks.trim() };
    const before = sent.current;
    if (card.accessories === before.accessories && card.remarks === before.remarks) return true;
    sent.current = card;
    const saved = await change({ action: 'card', card }, 'The card was not saved');
    if (!saved && sent.current === card) sent.current = before;
    return saved;
  };
  // Saved at once: Safari does not focus a ticked box, so there may be no blur.
  const tick = (pl: string, on: boolean) => {
    const next = on ? [...ticked, pl] : ticked.filter((t) => t !== pl);
    setTicked(next);
    void save(joinAccessories(next, other));
  };

  const download = async () => {
    setBusy('pdf');
    try {
      if (await save()) await downloadHandoverCard({ person: data.fullName, jobTitle: data.jobTitle, date: data.handedOverOn, items: data.equipment, accessories: joinAccessories(ticked, other), remarks: remarks.trim() });
    } catch (e) {
      toast.error('The card was not made', (e as Error).message);
    }
    setBusy(null);
  };
  const handOver = async () => {
    if (!(await askConfirm(`Hand over the equipment to ${data.fullName}?\n\nIt will be marked as in use by this person from today.`, { confirmLabel: 'Handed over' }))) return;
    setBusy('over');
    if ((await save()) && (await change({ action: 'handover' }, 'Not handed over'))) toast.success('Equipment handed over');
    setBusy(null);
  };

  return (
    <Card className="space-y-4 p-5">
      <div>
        <h2 className="font-semibold text-gray-900">Handover card</h2>
        <p className="text-sm text-gray-500">{data.handedOverOn ? `Handed over on ${formatDay(data.handedOverOn)}.` : 'Print it, and both sides sign. What is not ticked or filled in here can be added by hand.'}</p>
      </div>
      <fieldset>
        <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-gray-500">Accessories</legend>
        <div className="grid grid-cols-2 gap-x-3">
          {ACCESSORIES.map(({ name, pl }) => (
            <label key={pl} className="flex items-center gap-2 py-1 text-sm text-gray-700 pointer-coarse:min-h-11">
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0 accent-[#CC1F1F]"
                checked={ticked.includes(pl)}
                onChange={(e) => tick(pl, e.target.checked)}
              />
              {name}
            </label>
          ))}
        </div>
      </fieldset>
      <Input id="card-accessories" label="Other accessories" maxLength={300} placeholder="Bag, adapter" value={other} onChange={(e) => setOther(e.target.value)} onBlur={() => void save()} />
      <Textarea id="card-remarks" label="Remarks" rows={3} maxLength={REMARKS_MAX} placeholder="Condition, damage" value={remarks} onChange={(e) => setRemarks(e.target.value)} onBlur={() => void save()} />
      <div className="flex flex-col gap-2">
        <Button variant="secondary" disabled={!data.equipment.length} isLoading={busy === 'pdf'} onClick={() => void download()}>{busy !== 'pdf' && <Download size={16} />}Download card (PDF)</Button>
        {reserved && <Button disabled={!data.userId} isLoading={busy === 'over'} onClick={() => void handOver()}>Mark as handed over</Button>}
        {reserved && !data.userId && <p className="text-xs text-gray-500">Create the account first.</p>}
      </div>
    </Card>
  );
}

export function OnboardingDetailPage() {
  const { id } = useParams();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const me = useAuth((s) => s.user);
  const toast = useToast();
  const navigate = useNavigate();

  useEffect(() => {
    let left = false;
    api<Answer>(`${ONBOARDING_API}&view=one&id=${id}`)
      .then((a) => { if (!left) { setAnswer(a); setError(''); } })
      .catch((e: Error) => { if (!left) setError(e.message); });
    return () => { left = true; };
  }, [id]);

  const data = answer?.onboarding.id === id ? answer?.onboarding : undefined;
  usePageHead(data?.fullName, data && [data.jobTitle, data.department, data.startDate ? `starts ${formatDay(data.startDate)}` : 'no start date yet', LAPTOP_NAMES[data.laptop]].filter(Boolean).join(' · '));

  const change: Change = async (body, problem) => {
    try {
      setAnswer(await post<Answer>({ id, ...body }));
      return true;
    } catch (e) {
      toast.error(problem, (e as Error).message);
      return false;
    }
  };
  const remove = async () => {
    if (!data || !(await askConfirm(`Delete the onboarding of ${data.fullName}?\n\nThe list and its history disappear. Reserved equipment becomes free again; the account and handed over equipment stay.`))) return;
    try {
      await post({ action: 'remove', id });
      toast.success('Onboarding deleted');
      navigate('/onboarding');
    } catch (e) {
      toast.error('Not deleted', (e as Error).message);
    }
  };

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data || !answer) return <Loading />;
  const createsUsers = me?.role === 'admin' || me?.apps.includes('create-users');
  const stages = STAGES.map((stage) => ({ stage, items: data.items.filter((i) => i.stage === stage) })).filter((s) => s.items.length);
  const accountLink = !data.userId && (createsUsers
    ? <Link to={`/users/new?onboarding=${data.id}`} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#CC1F1F] px-4 text-sm font-medium text-white hover:bg-[#b01a1a] sm:min-h-9"><UserPlus size={16} />Create the account</Link>
    : <p className="text-xs text-gray-500">An administrator or someone who creates user accounts does this.</p>);

  return (
    <div className="space-y-6">
      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-0 flex-1 basis-56">
            <Select id="onboarding-lead" label="Led by" value={data.leadId ?? ''} onChange={(e) => void change({ action: 'lead', userId: e.target.value }, 'Not changed')}>
              {!answer.helpers.some((h) => h.id === data.leadId) && <option value={data.leadId ?? ''} disabled>{data.leadName ?? 'Nobody (administrators)'}</option>}
              {answer.helpers.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </Select>
          </div>
          <div className="flex min-h-11 items-center gap-2">
            {data.closedAt ? <Pill tone="green">Finished</Pill> : data.overdue > 0 ? <Pill tone="red">{data.overdue} late</Pill> : null}
            {data.userId && me?.role === 'admin' && <Link to={`/users/${data.userId}`} className="link text-sm">Account</Link>}
            <ActionsMenu label="Actions for this onboarding" actions={[{ label: 'Edit details', onSelect: () => setEditing(true) }, { label: 'Delete', danger: true, onSelect: () => void remove() }]} />
          </div>
        </div>
        <ProgressBar done={data.done} total={data.total} />
      </Card>

      {/* On a phone in the order of the work: equipment, tasks, handover card. */}
      <div className="grid items-start gap-6 lg:grid-cols-3 lg:grid-rows-[auto_1fr]">
        <div className="min-w-0 lg:col-start-3"><EquipmentCard data={data} change={change} /></div>
        <div className="min-w-0 space-y-6 lg:col-span-2 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          {stages.map(({ stage, items }, n) => (
            <Card key={stage} className="p-5">
              <h2 className="flex items-baseline justify-between gap-3 font-semibold text-gray-900">
                <span>{n + 1}. {STAGE_NAMES[stage]}</span>
                <span className="text-xs font-normal text-gray-500">{items.filter((i) => i.status !== 'open').length} of {items.length}</span>
              </h2>
              <ul className="mt-2 divide-y divide-gray-100">
                {items.map((item) => <Task key={item.id} item={item} change={change}>{item.auto === 'account' ? accountLink || undefined : undefined}</Task>)}
              </ul>
            </Card>
          ))}
        </div>
        <div className="min-w-0 lg:col-start-3"><HandoverCardBox data={data} change={change} /></div>
      </div>
      {editing && (
        <OnboardingDialog start={data} withAccount={Boolean(data.userId)} onClose={() => setEditing(false)} onSave={async (onboarding) => {
          setAnswer(await post<Answer>({ action: 'edit', id, onboarding }));
          setEditing(false);
        }} />
      )}
    </div>
  );
}
