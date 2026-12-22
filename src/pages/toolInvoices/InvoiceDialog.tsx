import { useState, type FormEvent } from 'react';
import { CURRENCIES, KINDS, KIND_LABELS, toolLabel, type Tool, type ToolInvoice } from '../../../shared/toolInvoices.ts';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Select } from '../../components/Field';
import { Input } from '../../components/Input';
import { api } from '../../lib/api';
import { API, readPdf } from './files';

/**
 * What the window is for: a new invoice (`tool` chosen on its row), the missing PDF of an invoice known from an
 * e-mail, or correcting one.
 */
export type InvoiceTask = { type: 'add'; toolId: number | null } | { type: 'file'; invoice: ToolInvoice } | { type: 'edit'; invoice: ToolInvoice };

export function InvoiceDialog({ task, tools, month, onClose, onSaved }: { task: InvoiceTask; tools: Tool[]; month: string; onClose: () => void; onSaved: (message: string) => void }) {
  const known = task.type === 'add' ? null : task.invoice;
  const [form, setForm] = useState({
    toolId: String(known?.toolId ?? (task.type === 'add' ? (task.toolId ?? '') : '')),
    kind: known?.kind ?? 'invoice',
    month: known?.month ?? month,
    issuedOn: known?.issuedOn ?? '',
    number: known?.number ?? '',
    amount: known?.amount != null ? String(known.amount) : '',
    currency: known?.currency ?? 'EUR',
  });
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (task.type !== 'edit' && !file) return setError('Choose a PDF file.');
    setSaving(true);
    setError(null);
    try {
      const invoice = { ...form, toolId: Number(form.toolId) };
      const upload = file && { action: 'upload', fileName: file.name, data: await readPdf(file) };
      const body = task.type === 'edit' ? { action: 'update', id: task.invoice.id, invoice } : task.type === 'file' ? { ...upload, id: task.invoice.id } : { ...upload, invoice };
      await api(API, { method: 'POST', body });
      onSaved(task.type === 'edit' ? 'Invoice saved' : 'Invoice uploaded');
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  const title = task.type === 'edit' ? 'Edit invoice' : task.type === 'file' ? 'Upload the PDF' : 'Upload an invoice';
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="tool-invoice-form" isLoading={saving}>{task.type === 'edit' ? 'Save' : 'Upload'}</Button>
        </>
      }
    >
      <form id="tool-invoice-form" onSubmit={submit} className="space-y-4">
        {task.type === 'file' && (
          <p>
            The e-mail with {task.invoice.fileName ?? 'this invoice'} is in {task.invoice.mailbox}
            {task.invoice.issuedOn && ` (${task.invoice.issuedOn})`}. Save the PDF from it and upload it here.
          </p>
        )}
        {task.type !== 'edit' && (
          <Input id="ti-file" label="PDF file" type="file" accept="application/pdf,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        )}
        {task.type !== 'file' && (
          <>
            <Select id="ti-tool" label="Tool" required value={form.toolId} onChange={set('toolId')}>
              <option value="">Choose…</option>
              {tools.map((t) => <option key={t.id} value={t.id}>{toolLabel(t)}</option>)}
            </Select>
            <div className="grid grid-cols-2 gap-3">
              <Select id="ti-kind" label="Document" value={form.kind} onChange={set('kind')}>
                {KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
              </Select>
              <Input id="ti-month" label="Month" type="month" required value={form.month} onChange={set('month')} />
              <Input id="ti-number" label="Number (optional)" value={form.number} onChange={set('number')} />
              <Input id="ti-date" label="Date (optional)" type="date" value={form.issuedOn} onChange={set('issuedOn')} />
              <Input id="ti-amount" label="Amount (optional)" inputMode="decimal" value={form.amount} onChange={set('amount')} />
              <Select id="ti-currency" label="Currency" value={form.currency} onChange={set('currency')}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </div>
          </>
        )}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </form>
    </Dialog>
  );
}
