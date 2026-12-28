import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Plus, Search, SlidersHorizontal } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { formatDayTime } from '../../../shared/format.ts';
import {
  cleanEquipment, EQUIPMENT_CHECK_NAMES, EQUIPMENT_CHECKS, EQUIPMENT_EVENT_NAMES, EQUIPMENT_GROUPING_NAMES, EQUIPMENT_GROUPINGS, EQUIPMENT_SORT_NAMES, EQUIPMENT_SORTS,
  EQUIPMENT_STATUS_NAMES, EQUIPMENT_STATUSES, EQUIPMENT_TYPES, filterEquipment, groupEquipment, manualStatuses, NOBODY, seesOnboarding, sortEquipment, TYPE_NAMES,
  type Equipment, type EquipmentEvent, type EquipmentFilter, type EquipmentStatus, type EquipmentType,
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
import { useAuth } from '../../lib/auth';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';
import { ONBOARDING_API, post } from '../onboarding/common';
import { downloadHandoverCard } from '../onboarding/handoverPdf';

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

const oneOf = <T extends string>(list: readonly T[], value: string | null): T | null => (list as readonly (string | null)[]).includes(value) ? (value as T) : null;

/**
 * The register of company equipment (from Paweł's list of 28.12.2026): what we have, what is free, who has what. The
 * filters and groups live in the address, so a view can be sent as a link and "back" keeps it.
 */
export function EquipmentList() {
  const { data, error, reload } = useApi<{ equipment: Equipment[] }>(`${ONBOARDING_API}&view=equipment`);
  const { people, load } = usePeople();
  useEffect(() => void load(), [load]);
  const user = useAuth((s) => s.user);
  // With "Equipment" alone a new person's list does not open.
  const opensLists = Boolean(user && seesOnboarding(user));
  const [params, setParams] = useSearchParams();
  // Typed text stays here: the address follows a moment later and would lose quick letters.
  const [query, setQuery] = useState(() => params.get('q') ?? '');
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  const toast = useToast();
  const set = (patch: Record<string, string | null>) => {
    // Nothing found stays hidden in a closed group.
    setClosed(new Set());
    setParams((now) => {
      const next = new URLSearchParams(now);
      for (const [key, value] of Object.entries(patch)) if (value) next.set(key, value); else next.delete(key);
      return next;
    }, { replace: true });
  };
  const filter: EquipmentFilter = {
    query, status: oneOf([...EQUIPMENT_STATUSES, 'left'], params.get('status')), type: oneOf(EQUIPMENT_TYPES, params.get('type')),
    person: params.get('person'), check: oneOf(EQUIPMENT_CHECKS, params.get('check')),
  };
  const grouping = oneOf(EQUIPMENT_GROUPINGS, params.get('group')) ?? 'type';
  const sort = oneOf(EQUIPMENT_SORTS, params.get('sort')) ?? 'code';
  const all = useMemo(() => data?.equipment ?? [], [data]);
  const shown = filterEquipment(all, filter);
  const groups = groupEquipment(sortEquipment(shown, sort), grouping);
  // The statuses count what the other filters leave, so a number is what a click shows.
  const rest = filterEquipment(all, { ...filter, status: null });
  const left = rest.filter((e) => e.holderLeft).length;
  const holders = groupEquipment(all, 'person');
  const chosen = [filter.type, filter.person, filter.check].filter(Boolean).length;
  const filtered = chosen > 0 || filter.status !== null || query.trim() !== '';
  const clear = () => { setQuery(''); set({ q: null, status: null, type: null, person: null, check: null }); };
  const allClosed = groups.length > 0 && groups.every((g) => closed.has(g.key));
  const toggle = (key: string) => setClosed((now) => { const next = new Set(now); if (!next.delete(key)) next.add(key); return next; });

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
    ...(opensLists && e.status === 'reserved' && e.onboardingId ? [{ label: 'Open the onboarding', to: `/onboarding/${e.onboardingId}` }] : []),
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
        <div className="min-w-0 flex-1 basis-60"><Input id="equipment-search" type="search" aria-label="Search equipment" placeholder="Model, code, person…" leftIcon={<Search size={16} />} value={query} onChange={(e) => { setQuery(e.target.value); set({ q: e.target.value.trim() || null }); }} /></div>
        <Button onClick={() => setOpen({ type: 'edit', device: null })}><Plus size={16} />Add a device</Button>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading />}
      {data && all.length > 0 && (
        <>
          <Button variant="secondary" className="sm:hidden" aria-expanded={more} onClick={() => setMore(!more)}><SlidersHorizontal size={16} />Filters and groups{chosen > 0 && ` (${chosen})`}</Button>
          <div className={`grid-cols-2 gap-3 sm:grid lg:grid-cols-5 ${more ? 'grid' : 'hidden'}`}>
            <Select id="filter-type" label="Type" value={filter.type ?? ''} onChange={(e) => set({ type: e.target.value })}>
              <option value="">All types</option>
              {EQUIPMENT_TYPES.filter((t) => t === filter.type || all.some((e) => e.type === t)).map((t) => <option key={t} value={t}>{TYPE_NAMES[t]}</option>)}
            </Select>
            <Select id="filter-person" label="Person" value={filter.person ?? ''} onChange={(e) => set({ person: e.target.value })}>
              <option value="">Everyone</option>
              {holders.map((h) => <option key={h.key} value={h.key}>{h.title} ({h.items.length})</option>)}
              {filter.person && !holders.some((h) => h.key === filter.person) && <option value={filter.person}>{filter.person === NOBODY ? 'Nobody' : 'Someone without equipment'}</option>}
            </Select>
            <Select id="filter-check" label="To check" value={filter.check ?? ''} onChange={(e) => set({ check: e.target.value })}>
              <option value="">Any details</option>
              {EQUIPMENT_CHECKS.map((c) => <option key={c} value={c}>{EQUIPMENT_CHECK_NAMES[c]}</option>)}
            </Select>
            <Select id="group-by" label="Group by" value={grouping} onChange={(e) => set({ group: e.target.value === 'type' ? null : e.target.value })}>
              {EQUIPMENT_GROUPINGS.map((g) => <option key={g} value={g}>{EQUIPMENT_GROUPING_NAMES[g]}</option>)}
            </Select>
            <Select id="sort-by" label="Sort by" value={sort} onChange={(e) => set({ sort: e.target.value === 'code' ? null : e.target.value })}>
              {EQUIPMENT_SORTS.map((o) => <option key={o} value={o}>{EQUIPMENT_SORT_NAMES[o]}</option>)}
            </Select>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Status">
            <button type="button" className={chipClass(!filter.status)} aria-pressed={!filter.status} onClick={() => set({ status: null })}>All ({rest.length})</button>
            {EQUIPMENT_STATUSES.filter((s) => s === filter.status || all.some((e) => e.status === s)).map((s) => (
              <button key={s} type="button" className={chipClass(filter.status === s)} aria-pressed={filter.status === s} onClick={() => set({ status: s })}>{EQUIPMENT_STATUS_NAMES[s]} ({rest.filter((e) => e.status === s).length})</button>
            ))}
            {(left > 0 || filter.status === 'left') && <button type="button" className={chipClass(filter.status === 'left')} aria-pressed={filter.status === 'left'} onClick={() => set({ status: 'left' })}>To take back ({left})</button>}
          </div>
          <div className="flex min-h-6 flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-500">
            <p role="status">{filtered ? `${shown.length} of ${all.length} devices` : `${all.length} devices`}</p>
            {filtered && <button type="button" className="link pointer-coarse:min-h-11" onClick={clear}>Clear filters</button>}
            {grouping !== 'none' && groups.length > 1 && <button type="button" className="link pointer-coarse:min-h-11" onClick={() => setClosed(allClosed ? new Set() : new Set(groups.map((g) => g.key)))}>{allClosed ? 'Open all groups' : 'Close all groups'}</button>}
          </div>
        </>
      )}
      {data && !shown.length && <EmptyState card>{all.length ? 'Nothing matches.' : 'No equipment yet. Add the first device.'}</EmptyState>}
      {groups.map((g) => (
        <section key={g.key} aria-label={g.title || 'Devices'}>
          <Card>
            {g.title && (
              <h2>
                <button type="button" aria-expanded={!closed.has(g.key)} onClick={() => toggle(g.key)} className="flex min-h-11 w-full items-center gap-2 px-5 py-2.5 text-left text-sm font-semibold text-gray-900 hover:bg-gray-50">
                  <ChevronDown size={16} className={`shrink-0 text-gray-400 transition-transform ${closed.has(g.key) ? '-rotate-90' : ''}`} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{g.title}</span>
                  <span className="font-normal text-gray-500">({g.items.length})</span>
                </button>
              </h2>
            )}
            {!closed.has(g.key) && (
              <ul className={`divide-y divide-gray-100 ${g.title ? 'border-t border-gray-100' : ''}`}>
                {g.items.map((e) => (
                  <li key={e.id} aria-label={nameOf(e)} className="flex items-center gap-3 px-5 py-3">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
                      <div className="min-w-0 flex-1 basis-36">
                        <p className="text-sm font-medium text-gray-900 [overflow-wrap:anywhere]">{e.model}</p>
                        <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">{[grouping === 'type' ? null : TYPE_NAMES[e.type], e.code, e.serial && `S/N ${e.serial}`, e.notes].filter(Boolean).join(' · ')}</p>
                      </div>
                      <div className="flex min-w-0 max-w-full flex-row flex-wrap items-center gap-1.5 min-[400px]:max-w-[45%] min-[400px]:flex-col min-[400px]:items-end min-[400px]:gap-1 min-[400px]:text-right">
                        <Pill tone={TONE[e.status]}>{EQUIPMENT_STATUS_NAMES[e.status]}</Pill>
                        {e.holderName && (opensLists && e.onboardingId && e.status === 'reserved'
                          ? <Link to={`/onboarding/${e.onboardingId}`} className="link text-xs pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">{e.holderName}</Link>
                          : <span className="text-xs text-gray-600 [overflow-wrap:anywhere]">{e.holderName}</span>)}
                        {e.holderLeft && <Pill tone="amber" title="This person has no active account.">Take back</Pill>}
                      </div>
                    </div>
                    <ActionsMenu label={`Actions for ${nameOf(e)}`} actions={actions(e)} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>
      ))}
      {open?.type === 'edit' && <EditDialog device={open.device} onClose={() => setOpen(null)} onSaved={saved} />}
      {open?.type === 'assign' && <AssignDialog device={open.device} onClose={() => setOpen(null)} onSaved={saved} />}
      {open?.type === 'history' && <HistoryDialog device={open.device} onClose={() => setOpen(null)} />}
    </div>
  );
}
