import { useEffect, useMemo, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatDayTime } from '../../../shared/format.ts';
import {
  cleanEquipment, EQUIPMENT_EVENT_NAMES, EQUIPMENT_STATUS_NAMES, EQUIPMENT_STATUSES, EQUIPMENT_TYPES, manualStatuses, matchesEquipment, TYPE_NAMES,
  type Equipment, type EquipmentEvent, type EquipmentStatus, type EquipmentType,
} from '../../../shared/onboarding.ts';
import { ActionsMenu, type MenuAction } from '../../components/ActionsMenu';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Dialog } from '../../components/Dialog';
import { Select, Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { Pill, type PillTone } from '../../components/Pill';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { chipClass } from '../../lib/chip';
import { askConfirm } from '../../lib/confirm';
import { usePeople } from '../../lib/people';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';
import { ONBOARDING_API, post } from './common';
import { downloadHandoverCard } from './handoverPdf';

const TONE: Record<EquipmentStatus, PillTone> = { available: 'green', reserved: 'blue', assigned: 'gray', repair: 'amber', retired: 'muted' };
const nameOf = (e: Equipment) => [e.model, e.code].filter(Boolean).join(' · ');
type Open = { type: 'edit'; device: Equipment | null } | { type: 'assign'; device: Equipment } | { type: 'history'; device: Equipment };

function EditDialog({ device, onClose, onSaved }: { device: Equipment | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ type: device?.type ?? ('laptop' as EquipmentType), model: device?.model ?? '', code: device?.code ?? '', serial: device?.serial ?? '', notes: device?.notes ?? '' });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await post({ action: 'equipmentSave', equipment: cleanEquipment(form), ...(device ? { equipmentId: device.id } : {}) });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog title={device ? 'Edit device' : 'Add a device'} onClose={onClose} footer={
      <>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="device-form" isLoading={busy}>Save</Button>
      </>
    }>
      <form id="device-form" noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {error && <p role="alert" className="text-red-600">{error}</p>}
        <Select id="device-type" label="Type" value={form.type} onChange={(e) => set({ type: e.target.value as EquipmentType })}>
          {EQUIPMENT_TYPES.map((t) => <option key={t} value={t}>{TYPE_NAMES[t]}</option>)}
        </Select>
        <Input id="device-model" label="Model" autoComplete="off" value={form.model} onChange={(e) => set({ model: e.target.value })} />
        <Input id="device-code" label="Sticker code" autoComplete="off" value={form.code} onChange={(e) => set({ code: e.target.value })} />
        <Input id="device-serial" label="Serial number" autoComplete="off" value={form.serial} onChange={(e) => set({ serial: e.target.value })} />
        <Textarea id="device-notes" label="Notes" rows={2} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
      </form>
    </Dialog>
  );
}

function AssignDialog({ device, onClose, onSaved }: { device: Equipment; onClose: () => void; onSaved: () => void }) {
  const { people, load } = usePeople();
  useEffect(() => void load(), [load]);
  const [userId, setUserId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await post({ action: 'equipmentAssign', equipmentId: device.id, userId });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog title={`${device.holderName ? 'Change the person' : 'Hand over'}: ${nameOf(device)}`} onClose={onClose} footer={
      <>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button disabled={!userId} isLoading={busy} onClick={() => void save()}>{device.holderName ? 'Save' : 'Hand over'}</Button>
      </>
    }>
      <div className="space-y-4">
        {error && <p role="alert" className="text-red-600">{error}</p>}
        <p>{device.holderName ? `Now with ${device.holderName}. The history keeps both people.` : 'For someone who already works here. For a new person, reserve it on their onboarding list.'}</p>
        <Select id="assign-person" label="Person" value={userId} onChange={(e) => setUserId(e.target.value)}>
          <option value="">Choose a person</option>
          {[...(people ?? [])].map((p) => ({ id: p.id, name: p.name || p.email })).filter((p) => p.id !== device.holderId).sort((a, b) => a.name.localeCompare(b.name, 'pl')).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </div>
    </Dialog>
  );
}

function HistoryDialog({ device, onClose }: { device: Equipment; onClose: () => void }) {
  const { data, error } = useApi<{ events: EquipmentEvent[] }>(`${ONBOARDING_API}&view=equipment-history&id=${device.id}`);
  return (
    <Dialog title={`History: ${nameOf(device)}`} onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading compact />}
      <ul className="space-y-3">
        {data?.events.map((e) => (
          <li key={e.id}>
            <p className="text-gray-900">{[EQUIPMENT_EVENT_NAMES[e.action] ?? e.action, e.person].filter(Boolean).join(' ')}</p>
            <p className="text-xs text-gray-500">{[formatDayTime(e.createdAt), e.actor].filter(Boolean).join(' · ')}</p>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/** The register of company equipment (from Paweł's list of 28.12.2026): what we have, what is free, who has what. */
export function EquipmentTab() {
  const { data, error, reload } = useApi<{ equipment: Equipment[] }>(`${ONBOARDING_API}&view=equipment`);
  const { people, load } = usePeople();
  useEffect(() => void load(), [load]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<EquipmentStatus | 'left' | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const toast = useToast();
  const all = useMemo(() => data?.equipment ?? [], [data]);
  const inStatus = (e: Equipment, wanted: typeof status) => (wanted === 'left' ? e.holderLeft : wanted === null || e.status === wanted);
  const shown = all.filter((e) => inStatus(e, status) && matchesEquipment(e, query));
  const left = all.filter((e) => e.holderLeft).length;

  const run = async (body: Record<string, unknown>, done: string) => {
    try {
      await post(body);
      toast.success(done);
    } catch (e) {
      toast.error('Not saved', (e as Error).message);
    }
    reload();
  };
  const takeBack = async (e: Equipment) => {
    if (await askConfirm(`${nameOf(e)} came back from ${e.holderName}?\n\nIt becomes available for someone else. Check first that the person signed out of their Apple account on it.`, { confirmLabel: 'Returned' })) {
      await run({ action: 'equipmentReturn', equipmentId: e.id }, 'Device returned');
    }
  };
  const card = async (e: Equipment) => {
    const jobTitle = people?.find((p) => p.id === e.holderId)?.jobTitle ?? null;
    // One card for everything the person has.
    const items = all.filter((x) => x.status === 'assigned' && (e.holderId ? x.holderId === e.holderId : x.holderName === e.holderName));
    await downloadHandoverCard({ person: e.holderName!, jobTitle, date: null, items, accessories: '', remarks: '' }).catch((x: Error) => toast.error('The card was not made', x.message));
  };
  const actions = (e: Equipment): MenuAction[] => [
    ...(e.status === 'available' ? [{ label: 'Hand over', onSelect: () => setOpen({ type: 'assign', device: e }) }] : []),
    ...(e.status === 'assigned' ? [{ label: 'Change the person', onSelect: () => setOpen({ type: 'assign', device: e }) }, { label: 'Returned', onSelect: () => void takeBack(e) }, { label: 'Handover card (PDF)', onSelect: () => void card(e) }] : []),
    ...(e.status === 'reserved' && e.onboardingId ? [{ label: 'Open the onboarding', to: `/onboarding/${e.onboardingId}` }] : []),
    { label: 'Edit', onSelect: () => setOpen({ type: 'edit', device: e }) },
    { label: 'History', onSelect: () => setOpen({ type: 'history', device: e }) },
    ...manualStatuses(e.status).map((s) => ({
      label: { available: 'Available again', repair: 'Send to repair', retired: 'Retire' }[s as 'available' | 'repair' | 'retired'],
      onSelect: () => void run({ action: 'equipmentStatus', equipmentId: e.id, status: s }, `Now: ${EQUIPMENT_STATUS_NAMES[s].toLowerCase()}`),
    })),
  ];
  const saved = () => { setOpen(null); toast.success('Saved'); reload(); };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-60"><Input id="equipment-search" type="search" aria-label="Search equipment" placeholder="Model, code, person…" leftIcon={<Search size={16} />} value={query} onChange={(e) => setQuery(e.target.value)} /></div>
        <Button onClick={() => setOpen({ type: 'edit', device: null })}><Plus size={16} />Add a device</Button>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading />}
      {data && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Status">
          <button type="button" className={chipClass(status === null)} aria-pressed={status === null} onClick={() => setStatus(null)}>All ({all.length})</button>
          {EQUIPMENT_STATUSES.filter((s) => all.some((e) => e.status === s)).map((s) => (
            <button key={s} type="button" className={chipClass(status === s)} aria-pressed={status === s} onClick={() => setStatus(s)}>{EQUIPMENT_STATUS_NAMES[s]} ({all.filter((e) => e.status === s).length})</button>
          ))}
          {left > 0 && <button type="button" className={chipClass(status === 'left')} aria-pressed={status === 'left'} onClick={() => setStatus('left')}>To take back ({left})</button>}
        </div>
      )}
      {data && !shown.length && <EmptyState card>{all.length ? 'Nothing matches.' : 'No equipment yet. Add the first device.'}</EmptyState>}
      {shown.length > 0 && (
        <Card>
          <ul className="divide-y divide-gray-100">
            {shown.map((e) => (
              <li key={e.id} aria-label={nameOf(e)} className="flex items-center gap-3 px-5 py-3">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1 basis-36">
                    <p className="text-sm font-medium text-gray-900 [overflow-wrap:anywhere]">{e.model}</p>
                    <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">{[TYPE_NAMES[e.type], e.code, e.serial && `S/N ${e.serial}`, e.notes].filter(Boolean).join(' · ')}</p>
                  </div>
                  <div className="flex min-w-0 max-w-full flex-row flex-wrap items-center gap-1.5 min-[400px]:max-w-[45%] min-[400px]:flex-col min-[400px]:items-end min-[400px]:gap-1 min-[400px]:text-right">
                    <Pill tone={TONE[e.status]}>{EQUIPMENT_STATUS_NAMES[e.status]}</Pill>
                    {e.holderName && (e.onboardingId && e.status === 'reserved'
                      ? <Link to={`/onboarding/${e.onboardingId}`} className="link text-xs pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{e.holderName}</Link>
                      : <span className="text-xs text-gray-600 [overflow-wrap:anywhere]">{e.holderName}</span>)}
                    {e.holderLeft && <Pill tone="amber" title="This person has no active account.">Take back</Pill>}
                  </div>
                </div>
                <ActionsMenu label={`Actions for ${nameOf(e)}`} actions={actions(e)} />
              </li>
            ))}
          </ul>
        </Card>
      )}
      {open?.type === 'edit' && <EditDialog device={open.device} onClose={() => setOpen(null)} onSaved={saved} />}
      {open?.type === 'assign' && <AssignDialog device={open.device} onClose={() => setOpen(null)} onSaved={saved} />}
      {open?.type === 'history' && <HistoryDialog device={open.device} onClose={() => setOpen(null)} />}
    </div>
  );
}
