import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { CYCLES, CYCLE_LABELS, toolLabel, type Tool, type ToolInvoicesBoard } from '../../../shared/toolInvoices.ts';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Dialog } from '../../components/Dialog';
import { Select, Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { Pill } from '../../components/Pill';
import { ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';
import { API } from './files';

function ToolDialog({ tool, onClose, onSaved }: { tool: Tool | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    name: tool?.name ?? '',
    account: tool?.account ?? '',
    cycle: tool?.cycle ?? 'monthly',
    words: tool?.words.join(', ') ?? '',
    mailTo: tool?.mailTo ?? '',
    linkPrefix: tool?.linkPrefix ?? '',
    billingUrl: tool?.billingUrl ?? '',
    note: tool?.note ?? '',
    active: tool?.active ?? true,
  });
  const isAdmin = useAuth((s) => s.user?.role === 'admin');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api(API, { method: 'POST', body: { action: 'saveTool', ...(tool ? { id: tool.id } : {}), tool: { ...form, words: form.words.split(',') } } });
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <Dialog
      title={tool ? `Edit ${toolLabel(tool)}` : 'Add a tool'}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="tool-form" isLoading={saving}>Save</Button>
        </>
      }
    >
      <form id="tool-form" onSubmit={submit} className="space-y-4">
        <Input id="tool-name" label="Name" required value={form.name} onChange={set('name')} />
        <Input id="tool-account" label="Account (optional)" placeholder="Whose account, if there are more" value={form.account} onChange={set('account')} />
        <Select id="tool-cycle" label="Invoice comes" value={form.cycle} onChange={set('cycle')}>
          {CYCLES.map((c) => <option key={c} value={c}>{CYCLE_LABELS[c]}</option>)}
        </Select>
        <Input id="tool-url" label="Billing page (optional)" type="url" placeholder="https://" value={form.billingUrl} onChange={set('billingUrl')} />
        <Textarea id="tool-note" label="Note (optional)" rows={2} hint="E.g. where to find the invoice after signing in. No passwords." value={form.note} onChange={set('note')} />
        {isAdmin ? <fieldset className="space-y-4 border-t border-gray-100 pt-4">
          <legend className="sr-only">Finding invoices in e-mails</legend>
          <Textarea id="tool-words" label="Words that recognise the e-mail" rows={2} hint="Separated by commas. Looked for in the sender, the subject, the file name and the issuer." value={form.words} onChange={set('words')} />
          <Input id="tool-mailto" label="Only mail to (optional)" type="email" placeholder="When a tool has two accounts" value={form.mailTo} onChange={set('mailTo')} />
          <Input id="tool-link" label="Beginning of the invoice link (optional)" type="url" placeholder="For e-mails with a link, no PDF" value={form.linkPrefix} onChange={set('linkPrefix')} />
        </fieldset> : <p className="text-sm text-gray-500">An administrator sets how the tool's e-mails are recognised. Until then, upload its invoices by hand.</p>}
        <label className="flex min-h-11 items-center gap-2 text-gray-900">
          <input type="checkbox" className="h-4 w-4 accent-[#CC1F1F]" checked={form.active} onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))} />
          We still use this tool
        </label>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </form>
    </Dialog>
  );
}

/** The register of tools: how often each sends an invoice and how its e-mails are recognised. */
export function ToolsTab({ month }: { month: string }) {
  const { data, error, reload } = useApi<ToolInvoicesBoard>(`${API}&month=${month}`);
  const [edited, setEdited] = useState<Tool | 'new' | null>(null);
  const toast = useToast();
  if (error && !data) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Loading />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-64 text-sm text-gray-600">Invoices of these tools are picked up from the connected mailboxes. A changed tool is looked for in older e-mails too.</p>
        <Button onClick={() => setEdited('new')}><Plus size={16} />Add a tool</Button>
      </div>
      <Card className="divide-y divide-gray-100">
        {data.tools.map((t) => (
          <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
            <div className="min-w-0 flex-1 basis-56">
              <p className={`flex flex-wrap items-center gap-2 font-medium ${t.active ? 'text-gray-900' : 'text-gray-500'}`}>
                {toolLabel(t)}
                <Pill tone={t.cycle === 'monthly' ? 'blue' : 'muted'}>{CYCLE_LABELS[t.cycle]}</Pill>
                {!t.active && <Pill tone="muted">Not used any more</Pill>}
              </p>
              <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">
                {t.words.length ? `Recognised by: ${t.words.join(', ')}${t.mailTo ? ` (mail to ${t.mailTo})` : ''}` : 'Not looked for in e-mails, upload by hand.'}
              </p>
              {t.note && <p className="text-xs text-gray-500">{t.note}</p>}
            </div>
            <Button variant="secondary" size="sm" aria-label={`Edit ${toolLabel(t)}`} onClick={() => setEdited(t)}>Edit</Button>
          </div>
        ))}
      </Card>
      {edited && (
        <ToolDialog
          tool={edited === 'new' ? null : edited}
          onClose={() => setEdited(null)}
          onSaved={() => {
            setEdited(null);
            toast.success('Tool saved');
            reload();
          }}
        />
      )}
    </div>
  );
}
