import { useCallback, useEffect, useMemo, useState } from 'react';
import { FileText, Pencil, Plus, Save, Send, Trash2 } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { formatUnit } from '../../../shared/format.ts';
import { useExtraCrumbs, usePageHead } from '../../lib/breadcrumbs';
import { anyOf, countryName, type Contract, type ShippingInfo } from '../../../shared/contractsApi.ts';
import {
  PACKAGE_NAMES,
  PACKAGE_TYPES,
  PACKING_STATUS_LABELS,
  TRANSPORT_MODES,
  TRANSPORT_NAMES,
  blocksSaving,
  cleanPackingList,
  emptyLine,
  fmt,
  intraEu,
  packingIncoterms,
  lineNetKg,
  newPackingList,
  packagesText,
  packingTotals,
  shipmentProgress,
  suggestedGrossKg,
  suggestedPalletKg,
  type Address,
  type PackageType,
  type PackingAction,
  type PackingLine,
  type PackingList,
  type PackingListData,
  type PackingListsView,
  type PackingProblem,
  type PackingStatus,
  type TransportMode,
} from '../../../shared/packingList.ts';
import { Button } from '../../components/Button';
import { Select, Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { Pill, type PillTone } from '../../components/Pill';
import { ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { useToast } from '../../lib/toast';
import { CONTRACTS_API, dateTime, shortDate } from './common';
import { CountrySelect, NumberInput } from './fields';
import { downloadPackingListPdf } from './packingListPdf';
import { Section } from './ui';

const TONES: Record<PackingStatus, PillTone> = { draft: 'amber', signature: 'blue', issued: 'green', cancelled: 'muted' };

export function PackingStatusPill({ status }: { status: PackingStatus }) {
  return <Pill tone={TONES[status]}>{PACKING_STATUS_LABELS[status]}</Pill>;
}

const loadView = (contractId: string) => api<PackingListsView>(`${CONTRACTS_API}&view=packingLists&id=${encodeURIComponent(contractId)}`);
const plPath = (contractId: string, plId: string) => `/contracts/${encodeURIComponent(contractId)}/packing-lists/${encodeURIComponent(plId)}`;

/** What was ordered and what the packing lists ship, per contract line. */
function Progress({ contract, lists, current }: { contract: Contract; lists: Pick<PackingList, 'status' | 'data'>[]; current?: Pick<PackingListData, 'lines'> }) {
  const rows = shipmentProgress(contract, lists, current);
  return (
    <div className="-mx-4 sm:mx-0 overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead className="text-left text-xs uppercase tracking-wider text-gray-500">
          <tr>
            <th className="px-4 sm:px-0 py-2 font-semibold">Product</th>
            <th className="px-3 py-2 font-semibold text-right">Ordered</th>
            <th className="px-3 py-2 font-semibold text-right">{current ? 'Other packing lists' : 'In packing lists'}</th>
            {current && <th className="px-3 py-2 font-semibold text-right">This one</th>}
            <th className="px-4 sm:px-0 py-2 font-semibold text-right">Left</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map((r) => {
            const left = r.ordered - r.shippedBefore - r.shippedNow;
            return (
              <tr key={r.contractLine}>
                <td className="px-4 sm:px-0 py-2 text-gray-900">{r.name}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">{fmt(r.ordered)} {formatUnit(r.unit)}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">{fmt(r.shippedBefore)} {formatUnit(r.unit)}</td>
                {current && <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">{fmt(r.shippedNow)} {formatUnit(r.unit)}</td>}
                <td className={`px-4 sm:px-0 py-2 text-right whitespace-nowrap tabular-nums ${left < -1e-9 ? 'text-amber-700' : 'text-gray-900'}`}>
                  {left < -1e-9 ? `+${fmt(-left)}` : fmt(left)} {formatUnit(r.unit)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Contract page → Shipments: the packing lists of a sales contract and what is left to ship. */
export function Shipments({ contract }: { contract: Contract }) {
  const [view, setView] = useState<PackingListsView | null>(null);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    loadView(contract.id)
      .then(setView)
      .catch((e: Error) => setError(e.message));
  }, [contract.id, contract.status]);

  if (contract.type !== 'S' || contract.status === 'cancelled') return null;
  const accepted = !['admin_review', 'returned'].includes(contract.status);

  return (
    <Section
      title="Shipments"
      aside={
        view?.canCreate && (
          <Button className="min-h-11 sm:min-h-0 inline-flex items-center gap-1.5" onClick={() => navigate(plPath(contract.id, 'new'))}>
            <Plus size={16} /> New packing list
          </Button>
        )
      }
    >
      {error && <ErrorNote>{error}</ErrorNote>}
      {!error && !view && <Loading />}
      {view && (
        <div className="space-y-4">
          {!accepted && <p className="text-sm text-gray-500">Packing lists can be prepared once administration accepts the contract.</p>}
          {view.lists.length > 0 ? (
            <ul className="divide-y divide-gray-100 rounded-lg border border-gray-100">
              {view.lists.map((pl) => {
                const t = packingTotals(pl.data);
                return (
                  <li key={pl.id}>
                    <Link to={plPath(contract.id, pl.id)} className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 min-h-11 hover:bg-gray-50">
                      <span className="text-sm">
                        <span className="font-medium text-gray-900">{pl.id}</span>
                        <span className="text-gray-500"> · {shortDate(pl.data.shipmentDate)} · {fmt(t.packages, 0)} packages · {fmt(t.grossKg, 2)} kg gross</span>
                      </span>
                      <PackingStatusPill status={pl.status} />
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            accepted && <p className="text-sm text-gray-500">No packing lists yet. Prepare one for each shipment; a contract may ship in parts.</p>
          )}
          {view.lists.some((l) => l.status !== 'cancelled') && <Progress contract={contract} lists={view.lists} />}
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// One packing list: the form (new, draft, or "Correct") and the steps

/** JSON keeps empty numbers as null; the form wants NaN. */
const n = (v: unknown) => (typeof v === 'number' ? v : NaN);
function restore(data: PackingListData): PackingListData {
  return {
    ...data,
    pallets: { count: n(data.pallets?.count), lengthCm: n(data.pallets?.lengthCm), widthCm: n(data.pallets?.widthCm), heightCm: n(data.pallets?.heightCm), weightKg: n(data.pallets?.weightKg) },
    lines: data.lines.map((l) => ({ ...l, packages: n(l.packages), netPerPackageKg: n(l.netPerPackageKg), piecesPerPackage: n(l.piecesPerPackage), grossKg: n(l.grossKg) })),
  };
}

const today = () => new Date().toISOString().slice(0, 10);

function AddressFields({ prefix, value, onChange, errors, withName = true }: {
  prefix: string;
  value: Address;
  onChange: (patch: Partial<Address>) => void;
  errors: Record<string, string>;
  withName?: boolean;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {withName && <Input id={`${prefix}-name`} label="Name" value={value.name} error={errors[`${prefix}.name`]} onChange={(e) => onChange({ name: e.target.value })} className="text-base sm:text-sm" />}
      <Input id={`${prefix}-street`} label="Street" value={value.street} error={errors[`${prefix}.street`]} onChange={(e) => onChange({ street: e.target.value })} className="text-base sm:text-sm" />
      <div className="grid grid-cols-2 gap-3">
        <Input id={`${prefix}-postal-code`} label="Postal code" value={value.postalCode} onChange={(e) => onChange({ postalCode: e.target.value })} className="text-base sm:text-sm" />
        <Input id={`${prefix}-city`} label="City" value={value.city} error={errors[`${prefix}.city`]} onChange={(e) => onChange({ city: e.target.value })} className="text-base sm:text-sm" />
      </div>
      <CountrySelect id={`${prefix}-country`} label="Country" value={value.country} error={errors[`${prefix}.country`]} onChange={(country) => onChange({ country })} />
    </div>
  );
}

function LineFields({ line, index, contract, errors, onChange, onRemove }: {
  line: PackingLine;
  index: number;
  contract: Contract;
  errors: Record<string, string>;
  onChange: (patch: Partial<PackingLine>) => void;
  onRemove?: () => void;
}) {
  const err = (f: string) => errors[`lines.${index}.${f}`];
  const product = contract.data.products[line.contractLine];
  const suggested = suggestedGrossKg(line);
  const id = (f: string) => `line-${index}-${f}`;
  return (
    <div className="rounded-lg border border-gray-100 p-3 sm:p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1">
          <Select id={id('product')} label={`Product ${index + 1}`} value={String(line.contractLine)} className="text-base sm:text-sm"
            onChange={(e) => {
              const next = emptyLine(contract, Number(e.target.value));
              onChange({ contractLine: next.contractLine, name: next.name, cnCode: next.cnCode });
            }}>
            {contract.data.products.map((p, i) => (
              <option key={i} value={i}>
                {p.name} ({fmt(p.quantity)} {formatUnit(p.unit)})
              </option>
            ))}
          </Select>
        </div>
        {onRemove && (
          <button type="button" aria-label={`Remove product ${index + 1}`} onClick={onRemove} className="mt-6 min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg text-gray-400 hover:text-red-700 hover:bg-red-50">
            <Trash2 size={16} />
          </button>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr_1fr]">
        <Input id={id('name')} label="Description of goods" value={line.name} error={err('name')} onChange={(e) => onChange({ name: e.target.value })} className="text-base sm:text-sm" />
        <Input id={id('cn')} label="CN code (8 digits)" inputMode="numeric" value={line.cnCode} error={err('cnCode')} onChange={(e) => onChange({ cnCode: e.target.value })} className="text-base sm:text-sm" />
        <CountrySelect id={id('origin')} label="Country of origin" value={line.origin} error={err('origin')} onChange={(origin) => onChange({ origin })} />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Input id={id('batch')} label="Batch (lot)" value={line.batch} error={err('batch')} onChange={(e) => onChange({ batch: e.target.value })} className="text-base sm:text-sm" />
        <Input id={id('production')} label="Production date (optional)" type="date" value={line.productionDate} error={err('productionDate')} onChange={(e) => onChange({ productionDate: e.target.value })} className="text-base sm:text-sm" />
        <Input id={id('bbd')} label="Best before (optional)" type="date" value={line.bestBefore} error={err('bestBefore')} onChange={(e) => onChange({ bestBefore: e.target.value })} className="text-base sm:text-sm" />
      </div>
      <div className="grid gap-4 grid-cols-2 sm:grid-cols-4">
        <Select id={id('package')} label="Package" value={line.packageType} className="text-base sm:text-sm" onChange={(e) => onChange({ packageType: e.target.value as PackageType })}>
          {PACKAGE_TYPES.map((t) => <option key={t} value={t}>{PACKAGE_NAMES[t].one}</option>)}
        </Select>
        <NumberInput id={id('packages')} label="Packages" inputMode="numeric" value={line.packages} error={err('packages')} onValue={(v) => onChange({ packages: v })} className="text-base sm:text-sm" />
        <NumberInput id={id('net')} label="Net per package (kg)" inputMode="decimal" value={line.netPerPackageKg} error={err('netPerPackageKg')} onValue={(v) => onChange({ netPerPackageKg: v })} className="text-base sm:text-sm" />
        {product?.unit === 'PCS' && (
          <NumberInput id={id('pieces')} label="Pieces per package" inputMode="numeric" value={line.piecesPerPackage} error={err('piecesPerPackage')} onValue={(v) => onChange({ piecesPerPackage: v })} className="text-base sm:text-sm" />
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-[1fr_2fr] sm:items-end">
        <NumberInput id={id('gross')} label="Gross weight (kg)" inputMode="decimal" value={line.grossKg} error={err('grossKg')} onValue={(v) => onChange({ grossKg: v })} className="text-base sm:text-sm" />
        <div className="text-xs text-gray-500 space-y-1 pb-1">
          <p>Net {fmt(lineNetKg(line), 2)} kg. Type the gross weight as on the CMR (goods with their packages, without pallets).</p>
          {suggested > 0 && suggested !== line.grossKg && (
            <button type="button" className="link min-h-11 sm:min-h-0" onClick={() => onChange({ grossKg: suggested })}>
              Use {fmt(suggested, 2)} kg (net + usual tare of {PACKAGE_NAMES[line.packageType].many})
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ProblemList({ problems }: { problems: PackingProblem[] }) {
  if (!problems.length) return null;
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <p className="font-semibold">Before it can be issued:</p>
      <ul className="mt-1 list-disc pl-5 space-y-0.5">
        {problems.map((p) => <li key={p.field + p.message}>{p.message}</li>)}
      </ul>
    </div>
  );
}

const STEP_TOAST: Record<string, string> = { plSubmit: 'Sent for signature', plSign: 'Signed and issued', plReturn: 'Returned to the trader', plCancel: 'Packing list cancelled' };

export function PackingListPage() {
  const { id: contractId = '', plId = 'new' } = useParams();
  const isNew = plId === 'new';
  const navigate = useNavigate();
  const toast = useToast();
  const [contract, setContract] = useState<Contract | null>(null);
  const [view, setView] = useState<PackingListsView | null>(null);
  const [form, setForm] = useState<PackingListData | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<'return' | 'cancel' | null>(null);
  const [comment, setComment] = useState('');
  useExtraCrumbs([{ to: `/contracts/${encodeURIComponent(contractId)}`, label: contract ? `${contract.companyName} · ${contract.id}` : contractId }]);

  const load = useCallback(
    () =>
      Promise.all([api<{ contract: Contract; shipping?: ShippingInfo | null }>(`${CONTRACTS_API}&view=one&id=${encodeURIComponent(contractId)}`), loadView(contractId)])
        .then(([{ contract: c, shipping }, v]) => {
          const pl = v.lists.find((l) => l.id === plId);
          if (isNew && !v.canCreate) throw new Error('You cannot prepare a packing list for this contract now.');
          if (!isNew && !pl) throw new Error(`Packing list ${plId} does not exist.`);
          setContract(c);
          setView(v);
          setForm(pl ? restore(pl.data) : newPackingList(c, v.defaults, v.lists, today(), shipping?.customerPickup === true));
          setEditing(isNew || (pl?.status === 'draft' && (v.can[pl.id] ?? []).includes('edit')));
          setError('');
        })
        .catch((e: Error) => setError(e.message)),
    [contractId, plId, isNew],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const list = view?.lists.find((l) => l.id === plId) ?? null;
  usePageHead(
    list ? `Packing list ${list.id}` : view ? 'New packing list' : undefined,
    contract
      ? [
          `Contract ${contract.id} · ${contract.companyName}`,
          list && `prepared by ${list.preparedBy.name}, ${dateTime(list.updatedAt)}`,
          list?.signedBy && `signed by ${list.signedBy.name}, ${dateTime(list.signedBy.at)}`,
        ].filter(Boolean).join(' · ')
      : undefined,
  );
  const others = useMemo(() => (view?.lists ?? []).filter((l) => l.id !== plId), [view, plId]);
  const checked = useMemo(() => (form && contract ? cleanPackingList(form, contract, others) : null), [form, contract, others]);
  const errors = useMemo(() => (showErrors && checked ? Object.fromEntries(checked.problems.map((p) => [p.field, p.message])) : {}), [checked, showErrors]);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!contract || !view || !form || !checked) return <Loading />;

  const can: PackingAction[] = list ? view.can[list.id] ?? [] : ['edit'];
  const set = <K extends keyof PackingListData>(key: K, value: PackingListData[K]) => setForm({ ...form, [key]: value });
  const setLine = (i: number, patch: Partial<PackingLine>) => set('lines', form.lines.map((l, j) => (i === j ? { ...l, ...patch } : l)));
  const totals = packingTotals(form);
  const { delivery, party } = contract.data;
  const inco = packingIncoterms(form, delivery);

  const save = async (): Promise<PackingList | null> => {
    setShowErrors(true);
    if (blocksSaving(checked.problems).length) {
      toast.error('The packing list was not saved', blocksSaving(checked.problems)[0].message);
      return null;
    }
    const { packingList } = await api<{ packingList: PackingList }>(CONTRACTS_API, {
      method: 'POST',
      body: { action: 'plSave', contractId: contract.id, id: list?.id, packingList: form },
    });
    return packingList;
  };

  const wrap = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toast.error('Something went wrong', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const saveDraft = () =>
    wrap('save', async () => {
      const saved = await save();
      if (!saved) return;
      toast.success('Draft saved', saved.id);
      if (isNew) navigate(plPath(contract.id, saved.id), { replace: true });
      else await load();
    });

  const step = (action: 'plSubmit' | 'plSign' | 'plReturn' | 'plCancel', id: string, extra: Record<string, unknown> = {}) =>
    api<{ packingList: PackingList }>(CONTRACTS_API, { method: 'POST', body: { action, id, ...extra } });

  const submit = () =>
    wrap('submit', async () => {
      setShowErrors(true);
      if (checked.problems.length) {
        toast.error('Complete the packing list first', checked.problems[0].message);
        return;
      }
      const saved = editing ? await save() : list;
      if (!saved) return;
      await step('plSubmit', saved.id);
      toast.success(STEP_TOAST.plSubmit, 'The signers got an e-mail.');
      if (isNew) navigate(plPath(contract.id, saved.id), { replace: true });
      else await load();
    });

  const act = (action: 'plSign' | 'plReturn' | 'plCancel', extra: Record<string, unknown> = {}) =>
    wrap(action, async () => {
      if (!list) return;
      await step(action, list.id, extra);
      toast.success(STEP_TOAST[action]);
      setMode(null);
      setComment('');
      await load();
    });

  const pdf = () =>
    wrap('pdf', async () => {
      const fresh = list ? (await loadView(contract.id)).signatures[list.id] ?? null : null;
      const shown: PackingList = list
        ? { ...list, data: editing ? checked.packingList : list.data }
        : { id: 'PL (draft)', contractId: contract.id, status: 'draft', data: checked.packingList, version: 1, preparedBy: { email: '', name: '', at: '' }, signedBy: null, returnComment: null, createdAt: '', updatedAt: '' };
      await downloadPackingListPdf(contract, shown, fresh);
    });

  const ro = !editing;
  const issuedOrSigning = list && list.status !== 'draft';

  return (
    <div className="space-y-5">
      {list && <PackingStatusPill status={list.status} />}

      {list?.status === 'draft' && list.returnComment && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <span className="font-semibold">Returned for corrections:</span> {list.returnComment}
        </p>
      )}

      {list && list.status !== 'cancelled' && !view.viewOnly && (
        <Section title="Your step">
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {can.includes('sign') && (
                <Button className="min-h-11" isLoading={busy === 'plSign'} onClick={() => act('plSign')}>
                  Sign and issue
                </Button>
              )}
              {can.includes('submit') && !editing && (
                <Button className="min-h-11 inline-flex items-center gap-1.5" isLoading={busy === 'submit'} onClick={submit}>
                  <Send size={16} /> Send for signature
                </Button>
              )}
              {can.includes('edit') && !editing && (
                <Button variant="secondary" className="min-h-11 inline-flex items-center gap-1.5" onClick={() => setEditing(true)}>
                  <Pencil size={16} /> Correct
                </Button>
              )}
              <Button variant="secondary" className="min-h-11 inline-flex items-center gap-1.5" isLoading={busy === 'pdf'} onClick={pdf}>
                <FileText size={16} /> {list.status === 'issued' ? 'Download PDF' : 'Preview PDF (draft)'}
              </Button>
              {can.includes('return') && (
                <Button variant="secondary" className="min-h-11" onClick={() => setMode(mode === 'return' ? null : 'return')}>
                  Return for corrections
                </Button>
              )}
              {can.includes('cancel') && (
                <Button variant="danger" className="min-h-11" onClick={() => setMode(mode === 'cancel' ? null : 'cancel')}>
                  Cancel the packing list
                </Button>
              )}
            </div>
            {list.status === 'signature' && can.includes('sign') && (
              <p className="text-sm text-gray-700">Check the goods, weights and transport. Your signature from Settings goes into the PDF and the trader gets an e-mail.</p>
            )}
            {list.status === 'signature' && !can.includes('sign') && <p className="text-sm text-gray-700">Waiting for a signature: {anyOf(view?.signers ?? [], 'a person who signs packing lists')}.</p>}
            {editing && issuedOrSigning && (
              <p className="text-sm text-amber-800">Saving a correction takes the packing list back to a draft: it has to be sent and signed again.</p>
            )}
            {mode && (
              <div className="space-y-3">
                <Textarea id="pl-comment" label={mode === 'return' ? 'What should be corrected?' : 'Why is it cancelled?'} rows={3} value={comment}
                  onChange={(e) => setComment(e.target.value)} className="text-base sm:text-sm" />
                <div className="flex justify-end">
                  <Button variant={mode === 'cancel' ? 'danger' : 'primary'} className="min-h-11" disabled={!comment.trim()} isLoading={busy === (mode === 'return' ? 'plReturn' : 'plCancel')}
                    onClick={() => act(mode === 'return' ? 'plReturn' : 'plCancel', { comment: comment.trim() })}>
                    {mode === 'return' ? 'Return to the trader' : 'Cancel the packing list'}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </Section>
      )}

      {/* As in a contract: what is missing shows after the first attempt to save or send, and on a saved draft (W13, 23.12.2026). */}
      {editing && (showErrors || !isNew) && <ProblemList problems={checked.problems} />}

      <fieldset disabled={ro} className="space-y-5 min-w-0">
        <Section title="Shipment">
          <div className="grid gap-4 sm:grid-cols-4">
            <Input id="pl-date" label="Shipment date" type="date" value={form.shipmentDate} error={errors.shipmentDate} onChange={(e) => set('shipmentDate', e.target.value)} className="text-base sm:text-sm" />
            <Input id="pl-invoice" label="Invoice no. (optional)" value={form.invoiceNo} onChange={(e) => set('invoiceNo', e.target.value)} className="text-base sm:text-sm" />
            <Input id="pl-proforma" label="Proforma no. (optional)" value={form.proformaNo} onChange={(e) => set('proformaNo', e.target.value)} className="text-base sm:text-sm" />
            <Input id="pl-order" label="Buyer's order no. (optional)" value={form.customerOrderNo} onChange={(e) => set('customerOrderNo', e.target.value)} className="text-base sm:text-sm" />
          </div>
          <label className="mt-4 flex items-start gap-2 text-sm text-gray-800">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#CC1F1F]" checked={form.pickup === true} onChange={(e) => set('pickup', e.target.checked)} />
            <span>
              <span className="font-medium">Customer pickup</span>
              <span className="block text-xs text-gray-500">The buyer collects the goods from our warehouse: Incoterms EXW at the place of loading, no delivery address, carrier optional.</span>
            </span>
          </label>
          <p className="mt-3 text-xs text-gray-500">
            Incoterms 2020: {inco.term} {inco.place}{form.pickup ? ' (collected by the buyer)' : ''}. Exporter: Nutri Partners Sp. z o.o., Prof. Ludwika Chmaja 6, Rzeszów (VAT ID and EORI on the PDF).
          </p>
        </Section>

        <Section title="Place of loading">
          <AddressFields prefix="loading" value={form.loading} errors={errors} onChange={(patch) => set('loading', { ...form.loading, ...patch })} />
          <p className="mt-2 text-xs text-gray-500">Where the truck picks up the goods: the supplier's or the forwarder's warehouse.</p>
        </Section>

        <Section title="Consignee">
          <div className="space-y-4">
            <p className="text-xs text-gray-500">
              Buyer: {party.companyName}, {party.city}, {countryName(party.country)}.{' '}
              {form.pickup ? 'Customer pickup: the address is optional, the buyer collects from the place of loading.' : 'The consignee is who receives the goods, from the delivery address of the contract.'}
            </p>
            <AddressFields prefix="consignee" value={form.consignee} errors={errors} onChange={(patch) => set('consignee', { ...form.consignee, ...patch })} />
            <Input id="consignee-contact" label="Contact at delivery (optional)" value={form.consignee.contact} onChange={(e) => set('consignee', { ...form.consignee, contact: e.target.value })} className="text-base sm:text-sm" />
            {intraEu(form) && <p className="text-xs text-gray-500">Intra-EU supply: keep the CMR signed by the consignee, it proves the 0% VAT.</p>}
          </div>
        </Section>

        <Section title="Transport">
          <div className="grid gap-4 sm:grid-cols-3">
            <Select id="transport-mode" label="Mode" value={form.transport.mode} className="text-base sm:text-sm" onChange={(e) => set('transport', { ...form.transport, mode: e.target.value as TransportMode })}>
              {TRANSPORT_MODES.map((m) => <option key={m} value={m}>{TRANSPORT_NAMES[m]}</option>)}
            </Select>
            <Input id="transport-carrier" label={form.pickup ? "Buyer's carrier (optional)" : 'Carrier'} value={form.transport.carrier} error={errors['transport.carrier']} onChange={(e) => set('transport', { ...form.transport, carrier: e.target.value })} className="text-base sm:text-sm" />
            <Input id="transport-document" label={form.transport.mode === 'air' ? 'Air waybill' : form.transport.mode === 'sea' ? 'Bill of lading' : form.transport.mode === 'courier' ? 'Tracking no.' : 'CMR / document no.'}
              value={form.transport.documentNo} onChange={(e) => set('transport', { ...form.transport, documentNo: e.target.value })} className="text-base sm:text-sm" />
            {form.transport.mode === 'road' && (
              <>
                <Input id="transport-plate" label={form.pickup ? 'Truck plate (optional)' : 'Truck plate'} value={form.transport.vehiclePlate} error={errors['transport.vehiclePlate']} onChange={(e) => set('transport', { ...form.transport, vehiclePlate: e.target.value })} className="text-base sm:text-sm" />
                <Input id="transport-trailer" label="Trailer plate (optional)" value={form.transport.trailerPlate} onChange={(e) => set('transport', { ...form.transport, trailerPlate: e.target.value })} className="text-base sm:text-sm" />
                <Input id="transport-driver" label="Driver (optional)" value={form.transport.driver} onChange={(e) => set('transport', { ...form.transport, driver: e.target.value })} className="text-base sm:text-sm" />
              </>
            )}
            <Input id="transport-monitoring" label="SENT / e-Transport UIT (optional)" value={form.transport.monitoringNo} onChange={(e) => set('transport', { ...form.transport, monitoringNo: e.target.value })} className="text-base sm:text-sm" />
          </div>
        </Section>

        <Section title="Goods">
          <div className="space-y-4">
            {form.lines.map((line, i) => (
              <LineFields key={i} line={line} index={i} contract={contract} errors={errors} onChange={(patch) => setLine(i, patch)}
                onRemove={form.lines.length > 1 ? () => set('lines', form.lines.filter((_, j) => j !== i)) : undefined} />
            ))}
            {errors.lines && <p className="text-xs text-red-600">{errors.lines}</p>}
            {showErrors && checked.problems.filter((p) => p.field.startsWith('lines.product')).map((p) => <p key={p.field} className="text-xs text-red-600">{p.message}</p>)}
            {!ro && (
              <Button type="button" variant="secondary" className="min-h-11 sm:min-h-0 inline-flex items-center gap-1.5" onClick={() => set('lines', [...form.lines, emptyLine(contract, 0)])}>
                <Plus size={16} /> Add a product or batch
              </Button>
            )}
            <Progress contract={contract} lists={others} current={form} />
          </div>
        </Section>

        <Section title="Pallets and marks">
          <div className="space-y-4">
            <div className="grid gap-4 grid-cols-2 sm:grid-cols-5">
              <NumberInput id="pallets-count" label="Pallets" inputMode="numeric" value={form.pallets.count} error={errors['pallets.count']}
                onValue={(v) => set('pallets', { ...form.pallets, count: v, weightKg: Number.isFinite(form.pallets.weightKg) ? form.pallets.weightKg : suggestedPalletKg(v) || NaN })} className="text-base sm:text-sm" />
              <NumberInput id="pallets-length" label="Length (cm)" inputMode="numeric" value={form.pallets.lengthCm} onValue={(v) => set('pallets', { ...form.pallets, lengthCm: v })} className="text-base sm:text-sm" />
              <NumberInput id="pallets-width" label="Width (cm)" inputMode="numeric" value={form.pallets.widthCm} onValue={(v) => set('pallets', { ...form.pallets, widthCm: v })} className="text-base sm:text-sm" />
              <NumberInput id="pallets-height" label="Height (cm)" inputMode="numeric" value={form.pallets.heightCm} error={errors['pallets.heightCm']} onValue={(v) => set('pallets', { ...form.pallets, heightCm: v })} className="text-base sm:text-sm" />
              <NumberInput id="pallets-weight" label="Pallets weight (kg)" inputMode="decimal" value={form.pallets.weightKg} error={errors['pallets.weightKg']} onValue={(v) => set('pallets', { ...form.pallets, weightKg: v })} className="text-base sm:text-sm" />
            </div>
            <p className="text-xs text-gray-500">Size of one loaded pallet; the weight is of the empty pallets (a EUR pallet weighs about 25 kg). Leave Pallets empty for loose packages.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Textarea id="pl-marks" label="Shipping marks (optional)" rows={2} value={form.marks} onChange={(e) => set('marks', e.target.value)} placeholder="What is printed on the packages" className="text-base sm:text-sm" />
              <Textarea id="pl-notes" label="Notes (optional)" rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} className="text-base sm:text-sm" />
            </div>
          </div>
        </Section>
      </fieldset>

      <Section title="Totals">
        <dl className="grid gap-x-6 gap-y-2 grid-cols-2 sm:grid-cols-4 text-sm">
          <div><dt className="text-gray-500">Packages</dt><dd className="text-gray-900">{form.lines.map((l) => packagesText(Number.isFinite(l.packages) ? l.packages : 0, l.packageType)).join(' + ')}</dd></div>
          <div><dt className="text-gray-500">Net weight</dt><dd className="text-gray-900 tabular-nums">{fmt(totals.netKg, 2)} kg</dd></div>
          <div><dt className="text-gray-500">Gross weight</dt><dd className="font-semibold text-gray-900 tabular-nums">{fmt(totals.grossKg, 2)} kg</dd></div>
          <div><dt className="text-gray-500">Volume</dt><dd className="text-gray-900 tabular-nums">{totals.volumeM3 !== null ? `${fmt(totals.volumeM3, 2)} m³` : '–'}</dd></div>
        </dl>
      </Section>

      {editing && (
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3 safe-bottom">
          <Button type="button" variant="secondary" className="min-h-11"
            onClick={() => (isNew ? navigate(`/contracts/${encodeURIComponent(contract.id)}`) : list?.status === 'draft' ? navigate(`/contracts/${encodeURIComponent(contract.id)}`) : (setEditing(false), setForm(restore(list!.data)), setShowErrors(false)))}>
            Cancel
          </Button>
          {isNew && (
            <Button type="button" variant="secondary" className="min-h-11 inline-flex items-center justify-center gap-1.5" isLoading={busy === 'pdf'} onClick={pdf}>
              <FileText size={16} /> Preview PDF
            </Button>
          )}
          <Button type="button" variant="secondary" className="min-h-11 inline-flex items-center justify-center gap-1.5" isLoading={busy === 'save'} onClick={saveDraft}>
            <Save size={16} /> Save draft
          </Button>
          <Button type="button" className="min-h-11 inline-flex items-center justify-center gap-1.5" isLoading={busy === 'submit'} onClick={submit}>
            <Send size={16} /> Send for signature
          </Button>
        </div>
      )}
    </div>
  );
}
