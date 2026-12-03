import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { Copy, EyeOff, History, KeyRound, Pencil, Plus, ScanFace, Trash2 } from 'lucide-react';
import {
  CODE_PATTERN,
  LABEL_MAX,
  MAX_CODES_PER_OFFICE,
  REVEAL_SECONDS,
  shortWhen,
  type DoorCode,
  type DoorCodeEvent,
  type DoorCodeHolder,
  type DoorCodesState,
  type OfficeDoors,
} from '../../../shared/doorCodes';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Input } from '../../components/Input';
import { Pill } from '../../components/Pill';
import { api } from '../../lib/api';
import { useToast } from '../../lib/toast';
import { Widget, WidgetState } from './Widget';

// Office door codes (3.12.2026, owner's request; README "Kody do drzwi"): the PINs of the electric locks of the
// offices. Shared codes are for everyone; a personal code is one employee's own and only they see it. The codes come
// from the server only after Face ID / Touch ID / fingerprint (a passkey, set up once per device) and hide again after
// REVEAL_SECONDS. Administrators and people with "Manage door codes" enter them here (never seeing anyone's personal
// code); administrators also see who looked at them (Activity).

const URL_BASE = '/api/people?resource=door-codes';

/** The browser's own messages are technical; a cancelled or timed-out prompt gets a plain one. */
function passkeyProblem(error: unknown): string {
  const name = (error as Error)?.name;
  if (name === 'NotAllowedError' || name === 'AbortError') return 'Cancelled, or this device has no Face ID / fingerprint set up for the Intranet yet. New device? Use “Set up this device”.';
  if (name === 'InvalidStateError') return 'This device is already set up.';
  return (error as Error)?.message || 'Something went wrong.';
}

export function DoorCodesWidget() {
  const toast = useToast();
  const [state, setState] = useState<DoorCodesState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<OfficeDoors[] | null>(null);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [activity, setActivity] = useState(false);
  const supported = browserSupportsWebAuthn();

  const load = useCallback(() => {
    api<DoorCodesState>(URL_BASE)
      .then((data) => {
        setState(data);
        setError(null);
      })
      .catch((err: Error) => setError(err.message));
  }, []);
  useEffect(load, [load]);

  // The codes hide by themselves; leaving the page (another tab, the phone locked) hides them at once.
  useEffect(() => {
    if (!revealed) return;
    const timer = window.setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    const end = window.setTimeout(() => setRevealed(null), REVEAL_SECONDS * 1000);
    const hide = () => document.visibilityState === 'hidden' && setRevealed(null);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(end);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [revealed]);

  const reveal = async () => {
    const options = await api<Parameters<typeof startAuthentication>[0]['optionsJSON']>(`${URL_BASE}&action=reveal-options`, { method: 'POST', body: {} });
    const response = await startAuthentication({ optionsJSON: options });
    const { offices } = await api<{ offices: OfficeDoors[] }>(`${URL_BASE}&action=reveal`, { method: 'POST', body: { response } });
    setRevealed(offices);
    setLeft(REVEAL_SECONDS);
  };

  const setUp = async () => {
    const options = await api<Parameters<typeof startRegistration>[0]['optionsJSON']>(`${URL_BASE}&action=register-options`, { method: 'POST', body: {} });
    const response = await startRegistration({ optionsJSON: options });
    await api(`${URL_BASE}&action=register`, { method: 'POST', body: { response } });
    setState((s) => (s ? { ...s, hasPasskey: true } : s));
  };

  const run = async (steps: 'show' | 'setup') => {
    setBusy(true);
    try {
      if (steps === 'setup') {
        await setUp();
        toast.success('Face ID / fingerprint set up', 'Next time one look or touch shows the codes.');
      }
      await reveal();
    } catch (err) {
      toast.error(steps === 'setup' ? 'Could not set up this device' : 'Could not show the codes', passkeyProblem(err));
    } finally {
      setBusy(false);
    }
  };

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      toast.success('Code copied');
    } catch {
      toast.error('Could not copy the code');
    }
  };

  if (error) {
    return (
      <Widget id="door-codes" title="Office door codes" icon={KeyRound}>
        <WidgetState kind="error">{error}</WidgetState>
      </Widget>
    );
  }
  if (!state) return null;
  const withCodes = (state.offices ?? []).filter((o) => o.codes.length > 0);
  // Nothing to show yet: only those who can add codes see the widget.
  if (!withCodes.length && !state.canManage) return null;
  const shown = revealed ?? withCodes;

  return (
    <Widget
      id="door-codes"
      title="Office door codes"
      icon={KeyRound}
      collapsed
      action={
        state.canManage || state.isAdmin ? (
          <div className="flex items-center gap-1">
            {state.isAdmin && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setActivity(true)} className="pointer-coarse:min-h-11">
                <History size={14} /> Activity
              </Button>
            )}
            {state.canManage && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)} className="pointer-coarse:min-h-11">
                <Pencil size={14} /> Edit
              </Button>
            )}
          </div>
        ) : undefined
      }
    >
      {!withCodes.length ? (
        <WidgetState kind="empty">No door codes for you yet. Enter codes with Edit.</WidgetState>
      ) : (
        <div className="space-y-4">
          <ul className="grid gap-3 sm:grid-cols-2">
            {shown.filter((o) => o.codes.length).map((office) => (
              <li key={office.officeId} className="rounded-lg border border-gray-100 px-4 py-3">
                <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-900">
                  {office.office}
                  {office.mine && <Pill tone="brand">Your office</Pill>}
                </p>
                <ul className="space-y-1.5">
                  {office.codes.map((door) => (
                    <li key={door.id} className="flex min-h-9 items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-2 text-sm text-gray-600">
                        {door.label}
                        {door.personal && <Pill tone="gray">Yours</Pill>}
                      </span>
                      {door.code ? (
                        <span className="flex items-center gap-1">
                          <span className="font-mono text-xl font-semibold tracking-[0.2em] text-gray-900" aria-label={`Code ${door.code.split('').join(' ')}`}>
                            {door.code}
                          </span>
                          <button
                            type="button"
                            onClick={() => void copy(door.code!)}
                            className="rounded-lg p-1.5 pointer-coarse:p-3 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                            aria-label={`Copy the code of ${office.office}, ${door.label}`}
                            title="Copy"
                          >
                            <Copy size={14} />
                          </button>
                        </span>
                      ) : (
                        <span className="font-mono text-xl tracking-[0.2em] text-gray-300" aria-label="Hidden">
                          ••••
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                {office.updatedAt && <p className="mt-2 text-xs text-gray-400">Changed {shortWhen(office.updatedAt)}</p>}
              </li>
            ))}
          </ul>
          {revealed ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-gray-500" aria-live="polite">Hides in {left} s. Don't share the codes outside the company.</p>
              <Button type="button" size="sm" variant="secondary" onClick={() => setRevealed(null)} className="pointer-coarse:min-h-11">
                <EyeOff size={14} /> Hide
              </Button>
            </div>
          ) : !supported ? (
            <p className="text-sm text-gray-600">This browser cannot confirm it's you with Face ID or a fingerprint. Open the Intranet on your phone.</p>
          ) : state.hasPasskey ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button type="button" onClick={() => void run('show')} isLoading={busy} className="min-h-11">
                <ScanFace size={16} /> Show codes
              </Button>
              <button type="button" onClick={() => void run('setup')} disabled={busy} className="min-h-11 text-sm text-gray-500 underline-offset-2 hover:text-gray-800 hover:underline">
                Set up this device
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <Button type="button" onClick={() => void run('setup')} isLoading={busy} className="min-h-11">
                <ScanFace size={16} /> Set up Face ID / fingerprint
              </Button>
              <p className="text-xs text-gray-500">
                Once per device. Then one look or touch shows the codes. Your face and fingerprint never leave your phone; without them, the phone asks for its screen lock code.
              </p>
            </div>
          )}
        </div>
      )}
      {editing && (
        <EditDoorCodes
          offices={state.offices}
          revealed={revealed}
          onClose={() => setEditing(false)}
          onSaved={(next) => {
            setState(next);
            setRevealed(null);
            setEditing(false);
          }}
        />
      )}
      {activity && <DoorCodesActivity onClose={() => setActivity(false)} />}
    </Widget>
  );
}

type Row = { key: string; id: string | null; label: string; code: string };
let rowKey = 0;
const rowsOf = (codes: readonly Pick<DoorCode, 'id' | 'label'>[], revealed: OfficeDoors | undefined): Row[] =>
  codes.map((c) => ({ key: `r${rowKey++}`, id: c.id, label: c.label, code: revealed?.codes.find((r) => r.id === c.id)?.code ?? '' }));

const SHARED = '';

/**
 * "Edit door codes": the doors of one office with their codes, shared by everyone or one person's own. An empty code
 * of a saved door keeps it, so whoever edits never needs to see someone's personal code.
 */
function EditDoorCodes({ offices, revealed, onClose, onSaved }: {
  offices: OfficeDoors[];
  revealed: OfficeDoors[] | null;
  onClose: () => void;
  onSaved: (state: DoorCodesState) => void;
}) {
  const toast = useToast();
  const [holders, setHolders] = useState<DoorCodeHolder[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [owner, setOwner] = useState(SHARED);
  const [officeId, setOfficeId] = useState(offices[0]?.officeId ?? '');
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);

  /** The saved doors of this owner in this office (labels and ids only). */
  const savedOf = useCallback(
    (who: string, office: string, list: DoorCodeHolder[] | null) =>
      who === SHARED
        ? (offices.find((o) => o.officeId === office)?.codes ?? []).filter((c) => !c.personal)
        : (list?.find((h) => h.id === who)?.codes ?? []).filter((c) => c.officeId === office),
    [offices],
  );
  const pick = (who: string, office: string, list = holders) => {
    setOwner(who);
    setOfficeId(office);
    setRows(rowsOf(savedOf(who, office, list), revealed?.find((o) => o.officeId === office)));
  };

  useEffect(() => {
    api<{ holders: DoorCodeHolder[] }>(`${URL_BASE}&action=holders`)
      .then((data) => {
        setHolders(data.holders);
        setRows(rowsOf(savedOf(SHARED, offices[0]?.officeId ?? '', data.holders), revealed?.find((o) => o.officeId === offices[0]?.officeId)));
      })
      .catch((err: Error) => setLoadError(err.message));
    // Once, when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const change = (key: string, patch: Partial<Row>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const office = offices.find((o) => o.officeId === officeId);
  const holder = holders?.find((h) => h.id === owner);
  const ready = holders !== null;

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!ready) return;
    setBusy(true);
    try {
      const next = await api<DoorCodesState>(URL_BASE, {
        method: 'PUT',
        body: { officeId, userId: owner || null, codes: rows.map(({ id, label, code }) => ({ id, label, code })) },
      });
      toast.success(
        holder ? `${holder.name}: door codes of ${office?.office ?? 'the office'} saved` : `Door codes of ${office?.office ?? 'the office'} saved`,
        holder ? 'They got a notification (without the code).' : 'Everyone got a notification (without the codes).',
      );
      onSaved(next);
    } catch (err) {
      toast.error('Could not save the door codes', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!offices.length) {
    return (
      <Dialog title="Edit door codes" onClose={onClose} footer={<Button type="button" variant="secondary" onClick={onClose}>Close</Button>}>
        Add the offices first (User management → Offices).
      </Dialog>
    );
  }
  const summary = (h: DoorCodeHolder) => {
    const count = h.codes.length;
    const codes = count === 0 ? 'no code' : count === 1 ? '1 code' : `${count} codes`;
    return h.deactivated ? `${h.name} (deactivated, ${codes}: remove from the lock)` : `${h.name} (${codes})`;
  };
  return (
    <Dialog
      title="Edit door codes"
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="button" onClick={() => void save()} isLoading={busy} disabled={!ready}>Save</Button>
        </>
      }
    >
      <form onSubmit={save} className="space-y-4">
        <div>
          <label htmlFor="door-owner" className="mb-1 block text-sm font-medium text-gray-700">Whose codes</label>
          <select
            id="door-owner"
            value={owner}
            disabled={!ready}
            onChange={(e) => pick(e.target.value, officeId)}
            className="min-h-11 sm:min-h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-base sm:text-sm text-gray-900 focus:border-[#CC1F1F] focus:outline-none"
          >
            <option value={SHARED}>Shared: everyone sees them</option>
            {(holders ?? []).map((h) => (
              <option key={h.id} value={h.id}>{summary(h)}</option>
            ))}
          </select>
          {loadError && <p className="mt-1 text-sm text-red-600">{loadError}</p>}
        </div>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Office">
          {offices.map((o) => (
            <button
              key={o.officeId}
              type="button"
              role="radio"
              aria-checked={o.officeId === officeId}
              onClick={() => pick(owner, o.officeId)}
              className={`min-h-11 sm:min-h-9 rounded-lg border px-3 text-sm font-medium ${o.officeId === officeId ? 'border-[#CC1F1F] bg-[#CC1F1F]/5 text-[#CC1F1F]' : 'border-gray-200 text-gray-700 hover:bg-gray-50'}`}
            >
              {o.office}
            </button>
          ))}
        </div>
        {!rows.length && <p className="text-sm text-gray-500">{holder ? `${holder.name} has no code for ${office?.office ?? 'this office'} yet.` : `No shared codes for ${office?.office ?? 'this office'}.`}</p>}
        <ul className="space-y-3">
          {rows.map((row, i) => (
            <li key={row.key} className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Input id={`door-label-${i}`} label="Door" maxLength={LABEL_MAX} placeholder="e.g. Downstairs door" value={row.label} onChange={(e) => change(row.key, { label: e.target.value })} />
              </div>
              <div className="w-28 shrink-0">
                <Input
                  id={`door-code-${i}`}
                  label="Code"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={16}
                  placeholder={row.id ? 'Unchanged' : '1234'}
                  value={row.code}
                  onChange={(e) => change(row.key, { code: e.target.value.toUpperCase() })}
                  aria-invalid={row.code !== '' && !CODE_PATTERN.test(row.code.replace(/\s+/g, ''))}
                />
              </div>
              <button
                type="button"
                onClick={() => setRows((list) => list.filter((r) => r.key !== row.key))}
                className="mb-1 rounded-lg p-2 pointer-coarse:p-3 text-gray-400 hover:bg-red-50 hover:text-red-600"
                aria-label={`Remove ${row.label || 'this door'}`}
                title="Remove"
              >
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
        {ready && rows.length < MAX_CODES_PER_OFFICE && (
          <Button type="button" size="sm" variant="secondary" onClick={() => setRows((list) => [...list, { key: `r${rowKey++}`, id: null, label: '', code: '' }])}>
            <Plus size={14} /> Add door
          </Button>
        )}
        <p className="text-xs text-gray-500">
          {holder
            ? 'Only this person sees their code, after Face ID / fingerprint. You will not see it again: leave a code empty to keep it. After saving, they get a notification without the code.'
            : 'Leave a code empty to keep it. After saving, everyone gets a notification that the codes changed, without the codes themselves.'}
        </p>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/** Who looked at the codes and who changed them (administrators). */
function DoorCodesActivity({ onClose }: { onClose: () => void }) {
  const [events, setEvents] = useState<DoorCodeEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ events: DoorCodeEvent[] }>(`${URL_BASE}&action=activity`)
      .then((data) => setEvents(data.events))
      .catch((err: Error) => setError(err.message));
  }, []);
  return (
    <Dialog title="Door codes: activity" onClose={onClose} footer={<Button type="button" variant="secondary" onClick={onClose}>Close</Button>}>
      {error ? (
        <WidgetState kind="error">{error}</WidgetState>
      ) : !events ? (
        <WidgetState kind="loading" />
      ) : !events.length ? (
        <WidgetState kind="empty">Nobody has looked at the codes yet.</WidgetState>
      ) : (
        <ul className="max-h-[50vh] divide-y divide-gray-100 overflow-y-auto">
          {events.map((e, i) => (
            <li key={i} className="flex justify-between gap-3 py-2">
              <span className="text-gray-900">
                {e.person}{' '}
                <span className="text-gray-500">
                  {e.action === 'changed' ? `changed ${e.office ?? 'an office'}${e.holder ? ` (${e.holder}'s code)` : ''}` : 'viewed the codes'}
                </span>
              </span>
              <span className="shrink-0 text-xs text-gray-500">{shortWhen(e.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
