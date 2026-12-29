import { useState } from 'react';
import { Plus } from 'lucide-react';
import { cleanDocumentType, REQUIREMENT_NAMES, REQUIREMENTS, type DocumentType, type Requirement } from '../../../shared/employeeFiles.ts';
import { ActionsMenu } from '../../components/ActionsMenu';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Dialog } from '../../components/Dialog';
import { Select } from '../../components/Field';
import { Input } from '../../components/Input';
import { ErrorNote, Loading } from '../../components/States';
import { useExtraCrumbs, usePageHead } from '../../lib/breadcrumbs';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';
import { FILES_API, FILES_CRUMB, post } from './common';

function TypeDialog({ type, onClose, onSaved }: { type: DocumentType | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ name: type?.name ?? '', required: type?.required ?? ('everyone' as Requirement), expires: type?.expires ?? false, remindDays: String(type?.remindDays ?? 30) });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setError('');
    setBusy(true);
    try {
      await post({ action: 'typeSave', type: cleanDocumentType(form), ...(type && { id: type.id }) });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog title={type ? 'Edit the kind of document' : 'Add a kind of document'} onClose={() => !busy && onClose()} footer={
      <>
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" form="type-form" isLoading={busy}>Save</Button>
      </>
    }>
      <form id="type-form" noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Input id="type-name" label="Name" autoComplete="off" maxLength={80} value={form.name} onChange={(e) => set({ name: e.target.value })} />
        <Select id="type-required" label="Required from" value={form.required} onChange={(e) => set({ required: e.target.value as Requirement })}>
          {REQUIREMENTS.map((r) => <option key={r} value={r}>{REQUIREMENT_NAMES[r]}</option>)}
        </Select>
        <Input id="type-days" label="Alert before the end (days)" type="number" min={1} max={365} value={form.remindDays} onChange={(e) => set({ remindDays: e.target.value })} />
        <label className="flex min-h-9 items-center gap-2 text-sm text-gray-700 pointer-coarse:min-h-11">
          <input type="checkbox" className="h-4 w-4 accent-[#CC1F1F]" checked={form.expires} onChange={(e) => set({ expires: e.target.checked })} />
          Usually has an end date
        </label>
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Dialog>
  );
}

/** What makes a file complete: the kinds of documents, who needs each and how early the alert comes. */
export function TypesTab() {
  useExtraCrumbs([FILES_CRUMB]);
  usePageHead('Required documents', 'What makes an employee file complete.');
  const { data, error, reload } = useApi<{ types: DocumentType[] }>(FILES_API);
  const [open, setOpen] = useState<{ type: DocumentType | null } | null>(null);
  const toast = useToast();
  const remove = async (type: DocumentType) => {
    if (!(await askConfirm(`Remove ${type.name}?\n\nNobody will be asked for it any more.`, { confirmLabel: 'Remove', danger: true }))) return;
    try {
      await post({ action: 'typeRemove', id: type.id });
      toast.success('Removed');
    } catch (e) {
      toast.error('Not removed', (e as Error).message);
    }
    reload();
  };
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Loading />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-72 text-sm text-gray-600">A required document that is not there counts as missing. If one person does not need it, mark that in their file.</p>
        <Button onClick={() => setOpen({ type: null })}><Plus size={16} />Add a kind</Button>
      </div>
      <Card>
        <ul className="divide-y divide-gray-100">
          {data.types.map((t) => (
            <li key={t.id} aria-label={t.name} className="flex items-center gap-3 px-4 py-3 sm:px-5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-900 [overflow-wrap:anywhere]">{t.name}</p>
                <p className="text-xs text-gray-500">Required from: {REQUIREMENT_NAMES[t.required].toLowerCase()} · alert {t.remindDays} days before the end</p>
              </div>
              <ActionsMenu label={`Actions for ${t.name}`} actions={[{ label: 'Edit', onSelect: () => setOpen({ type: t }) }, { label: 'Remove', danger: true, onSelect: () => void remove(t) }]} />
            </li>
          ))}
        </ul>
      </Card>
      {open && <TypeDialog type={open.type} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); toast.success('Saved'); reload(); }} />}
    </div>
  );
}
