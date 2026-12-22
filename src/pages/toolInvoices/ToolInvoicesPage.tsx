import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileArchive, ReceiptText, Upload } from 'lucide-react';
import { Route, Routes, useSearchParams } from 'react-router-dom';
import { isMonth, KIND_LABELS, shiftMonth, toolLabel, toolState, totals, type Tool, type ToolInvoice, type ToolInvoicesBoard, type ToolState } from '../../../shared/toolInvoices.ts';
import { ActionsMenu } from '../../components/ActionsMenu';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ModuleTabs } from '../../components/ModuleTabs';
import { PageHeader } from '../../components/PageHeader';
import { Pill, type PillTone } from '../../components/Pill';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { useModuleTrail } from '../../lib/breadcrumbs';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';
import { API, downloadInvoice, downloadMonth } from './files';
import { InvoiceDialog, type InvoiceTask } from './InvoiceDialog';
import { ToolsTab } from './ToolsTab';

// Tool invoices (/tool-invoices, 22.12.2026): administration downloads the invoices of the company's online tools
// itself, month by month, instead of asking Paweł. API: api/_lib/toolInvoices.ts, rules: shared/toolInvoices.ts.

const STATE: Record<ToolState, { label: string; tone: PillTone }> = {
  ready: { label: 'Ready', tone: 'green' },
  'file-missing': { label: 'PDF missing', tone: 'amber' },
  waiting: { label: 'Not yet', tone: 'gray' },
  missing: { label: 'No invoice', tone: 'red' },
  'not-due': { label: 'Not expected', tone: 'muted' },
};
/** What needs attention first. */
const ORDER: ToolState[] = ['missing', 'file-missing', 'waiting', 'ready', 'not-due'];

const thisMonth = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' }).slice(0, 7);
const monthName = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const dayName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const money = (amount: number, currency: string) => new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(amount);

function Invoice({ invoice, tool, onTask, onRemoved }: { invoice: ToolInvoice; tool: Tool; onTask: (task: InvoiceTask) => void; onRemoved: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const name = `${KIND_LABELS[invoice.kind]}${invoice.number ? ` ${invoice.number}` : ''}`;
  const about = `${name}, ${toolLabel(tool)}`;

  const download = async () => {
    setBusy(true);
    try {
      await downloadInvoice(invoice, tool);
    } catch (e) {
      toast.error('Download failed', (e as Error).message);
    }
    setBusy(false);
  };
  const remove = async () => {
    if (!(await askConfirm(`Remove ${about}?\n\nIt disappears from the list for everyone and is not picked up from the e-mail again.`))) return;
    try {
      await api(API, { method: 'POST', body: { action: 'remove', id: invoice.id } });
      toast.success('Invoice removed');
      onRemoved();
    } catch (e) {
      toast.error('Not removed', (e as Error).message);
    }
  };

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-gray-900 [overflow-wrap:anywhere]">
          {name}
          {invoice.amount !== null && invoice.currency && <span className="ml-2 font-medium">{money(invoice.amount, invoice.currency)}</span>}
        </p>
        <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">
          {[invoice.issuedOn && dayName(invoice.issuedOn), invoice.mailbox ? `mail to ${invoice.mailbox}` : null, invoice.uploadedBy ? `uploaded by ${invoice.uploadedBy}` : null].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="flex items-center gap-1">
        {invoice.hasFile && (
          <Button variant="secondary" size="sm" isLoading={busy} aria-label={`Download ${about}`} onClick={() => void download()}>
            {!busy && <Download size={14} />}PDF
          </Button>
        )}
        {!invoice.hasFile && invoice.link?.startsWith('https://') && (
          <a href={invoice.link} target="_blank" rel="noreferrer" aria-label={`Open ${about}`}
            className="inline-flex min-h-8 pointer-coarse:min-h-11 items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
            <ExternalLink size={14} />Open
          </a>
        )}
        {!invoice.hasFile && (
          <Button variant="secondary" size="sm" aria-label={`Upload the PDF of ${about}`} onClick={() => onTask({ type: 'file', invoice })}>
            <Upload size={14} />Upload PDF
          </Button>
        )}
        <ActionsMenu label={`Actions for ${about}`} actions={[
          { label: 'Edit details', onSelect: () => onTask({ type: 'edit', invoice }) },
          { label: 'Remove from the list', danger: true, onSelect: () => void remove() },
        ]} />
      </div>
    </li>
  );
}

function Invoices({ month, setMonth }: { month: string; setMonth: (month: string) => void }) {
  const current = thisMonth();
  const { data: loaded, error, reload } = useApi<ToolInvoicesBoard>(`${API}&month=${month}`);
  // useApi keeps the previous month until the new one comes; it must not show under the new heading.
  const data = loaded?.month === month ? loaded : null;
  const [task, setTask] = useState<InvoiceTask | null>(null);
  const [zipping, setZipping] = useState(false);
  const toast = useToast();

  const invoices = useMemo(() => data?.invoices ?? [], [data]);
  const tools = useMemo(() => new Map(data?.tools.map((t) => [t.id, t]) ?? []), [data]);
  const rows = useMemo(
    () =>
      [...tools.values()]
        .map((tool) => {
          const own = invoices.filter((i) => i.toolId === tool.id);
          return { tool, own, state: toolState(tool, own, month, current) };
        })
        .filter((r) => r.tool.active || r.own.length)
        .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state)),
    [tools, invoices, month, current],
  );
  const files = invoices.filter((i) => i.hasFile);
  const monthly = rows.filter((r) => r.tool.cycle === 'monthly');
  const sums = totals(invoices);

  const zip = async () => {
    setZipping(true);
    try {
      await downloadMonth(month, files, tools);
    } catch (e) {
      toast.error('Download failed', (e as Error).message);
    }
    setZipping(false);
  };

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Previous month" disabled={!loaded || month <= (loaded.firstMonth ?? current)} onClick={() => setMonth(shiftMonth(month, -1))}
            className="grid h-11 w-11 place-items-center rounded-lg text-gray-600 hover:bg-gray-100 disabled:opacity-30">
            <ChevronLeft size={18} />
          </button>
          <h2 className="min-w-36 text-center font-semibold text-gray-900" aria-live="polite">{monthName(month)}</h2>
          <button type="button" aria-label="Next month" disabled={month >= current} onClick={() => setMonth(shiftMonth(month, 1))}
            className="grid h-11 w-11 place-items-center rounded-lg text-gray-600 hover:bg-gray-100 disabled:opacity-30">
            <ChevronRight size={18} />
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setTask({ type: 'add', toolId: null })} disabled={!data}><Upload size={16} />Upload</Button>
          <Button onClick={() => void zip()} isLoading={zipping} disabled={!files.length}>{!zipping && <FileArchive size={16} />}Download all ({files.length})</Button>
        </div>
        {data && (
          <p className="w-full text-sm text-gray-600">
            {monthly.filter((r) => r.own.length).length} of {monthly.length} monthly tools have an invoice
            {sums.length > 0 && `. Together: ${sums.map((s) => money(s.amount, s.currency)).join(' + ')}`}.
          </p>
        )}
      </Card>

      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading />}
      {data && !rows.length && <EmptyState card>No tools yet. Add them in the Tools tab.</EmptyState>}
      {data && rows.length > 0 && (
        <Card>
          <ul className="divide-y divide-gray-100">
            {rows.map(({ tool, own, state }) => (
              <li key={tool.id} aria-label={toolLabel(tool)} className="px-4 py-3 text-sm sm:grid sm:grid-cols-[14rem_minmax(0,1fr)] sm:gap-4">
                <div className="flex flex-wrap items-center gap-2 self-start py-1.5">
                  <h3 className="font-medium text-gray-900">{toolLabel(tool)}</h3>
                  <Pill tone={STATE[state].tone}>{STATE[state].label}</Pill>
                </div>
                {own.length > 0 ? (
                  <ul className="min-w-0">
                    {own.map((i) => <Invoice key={i.id} invoice={i} tool={tool} onTask={setTask} onRemoved={reload} />)}
                  </ul>
                ) : (
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                    <p className="min-w-0 flex-1 basis-48 text-gray-500">
                      {tool.note || (state === 'not-due' ? 'Not paid every month.' : 'Nothing came to the connected mailboxes.')}
                    </p>
                    {tool.billingUrl?.startsWith('https://') && (
                      <a href={tool.billingUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-8 pointer-coarse:min-h-11 items-center gap-1 text-[#CC1F1F] hover:underline">
                        Billing page<ExternalLink size={14} />
                      </a>
                    )}
                    <Button variant="secondary" size="sm" aria-label={`Upload an invoice of ${toolLabel(tool)}`} onClick={() => setTask({ type: 'add', toolId: tool.id })}>
                      <Upload size={14} />Upload
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {task && data && (
        <InvoiceDialog
          task={task}
          month={month}
          tools={data.tools.filter((t) => t.active || (task.type !== 'add' && t.id === task.invoice.toolId))}
          onClose={() => setTask(null)}
          onSaved={(message) => {
            setTask(null);
            toast.success(message);
            reload();
          }}
        />
      )}
    </div>
  );
}

export function ToolInvoicesPage() {
  const [params, setParams] = useSearchParams();
  const asked = params.get('month');
  const month = isMonth(asked) && asked <= thisMonth() ? asked : thisMonth();
  const tabs = [
    { to: '/tool-invoices', label: 'Invoices' },
    { to: '/tool-invoices/tools', label: 'Tools' },
  ];
  const { trail } = useModuleTrail({ to: '/tool-invoices', label: 'Tool invoices' }, tabs.map((t) => t.to));
  return (
    <div className="space-y-6">
      <PageHeader title="Tool invoices" icon={ReceiptText} trail={trail}>Invoices of the online tools we pay for, picked up from e-mails or uploaded.</PageHeader>
      <ModuleTabs label="Tool invoices" tabs={tabs} />
      <Routes>
        <Route index element={<Invoices month={month} setMonth={(m) => setParams({ month: m }, { replace: true })} />} />
        <Route path="tools" element={<ToolsTab month={month} />} />
      </Routes>
    </div>
  );
}
