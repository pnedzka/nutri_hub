import { useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { CODE_PATTERN, LABEL_MAX, MAX_CODES_PER_OFFICE, type DoorCodesState } from '../../shared/doorCodes';
import { api } from '../lib/api';
import { useToast } from '../lib/toast';
import { Button } from './Button';
import { Input } from './Input';

// The door codes of one owner (shared: null, or one person) in one office at a time: the shared codes in the home
// page's Office door codes → Edit, a person's own codes in User management → Edit → Door codes (owner's idea of
// 3.12.2026). A saved door with an empty code keeps it, so whoever edits never needs to see the old code.

export const DOOR_CODES_URL = '/api/people?resource=door-codes';

type Row = { key: string; id: string | null; label: string; code: string };
let rowKey = 0;
const toRows = (saved: readonly { id: string; label: string; code?: string }[]): Row[] =>
  saved.map((c) => ({ key: `r${rowKey++}`, id: c.id, label: c.label, code: c.code ?? '' }));

export function DoorCodesForm({ offices, savedOf, userId, holder, onSaved }: {
  offices: { officeId: string; office: string }[];
  /** The saved doors of this owner in an office (the code only when it is known, e.g. revealed). */
  savedOf: (officeId: string) => { id: string; label: string; code?: string }[];
  /** null: the shared codes. */
  userId: string | null;
  /** The person's name, for the messages. */
  holder?: string;
  onSaved: (state: DoorCodesState) => void;
}) {
  const toast = useToast();
  const [officeId, setOfficeId] = useState(offices[0]?.officeId ?? '');
  const [rows, setRows] = useState<Row[]>(() => toRows(savedOf(offices[0]?.officeId ?? '')));
  const [busy, setBusy] = useState(false);
  const office = offices.find((o) => o.officeId === officeId);
  const pick = (id: string) => {
    setOfficeId(id);
    setRows(toRows(savedOf(id)));
  };
  const change = (key: string, patch: Partial<Row>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    try {
      const next = await api<DoorCodesState>(DOOR_CODES_URL, { method: 'PUT', body: { officeId, userId, codes: rows.map(({ id, label, code }) => ({ id, label, code })) } });
      toast.success(
        holder ? `${holder}: door codes of ${office?.office ?? 'the office'} saved` : `Door codes of ${office?.office ?? 'the office'} saved`,
        holder ? 'They got a notification (without the code).' : 'Everyone got a notification (without the codes).',
      );
      onSaved(next);
    } catch (err) {
      toast.error('Could not save the door codes', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!offices.length) return <p className="text-sm text-gray-600">Add the offices first (User management → Offices).</p>;
  return (
    <form onSubmit={save} className="space-y-4">
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Office">
        {offices.map((o) => (
          <button
            key={o.officeId}
            type="button"
            role="radio"
            aria-checked={o.officeId === officeId}
            onClick={() => pick(o.officeId)}
            className={`min-h-11 sm:min-h-9 rounded-lg border px-3 text-sm font-medium ${o.officeId === officeId ? 'border-[#CC1F1F] bg-[#CC1F1F]/5 text-[#CC1F1F]' : 'border-gray-200 text-gray-700 hover:bg-gray-50'}`}
          >
            {o.office}
          </button>
        ))}
      </div>
      {!rows.length && (
        <p className="text-sm text-gray-500">{holder ? `${holder} has no code for ${office?.office ?? 'this office'} yet.` : `No shared codes for ${office?.office ?? 'this office'}.`}</p>
      )}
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
      <p className="text-xs text-gray-500">
        {holder
          ? 'Only this person sees their code, after Face ID / fingerprint. You will not see it again: leave a code empty to keep it. After saving, they get a notification without the code.'
          : 'Leave a code empty to keep it. After saving, everyone gets a notification that the codes changed, without the codes themselves. Personal codes are set in User management → Edit.'}
      </p>
      <div className="flex flex-wrap gap-2">
        {rows.length < MAX_CODES_PER_OFFICE && (
          <Button type="button" variant="secondary" onClick={() => setRows((list) => [...list, { key: `r${rowKey++}`, id: null, label: '', code: '' }])}>
            <Plus size={14} /> Add door
          </Button>
        )}
        <Button type="submit" isLoading={busy}>Save</Button>
      </div>
    </form>
  );
}
