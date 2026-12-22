import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileArchive, ReceiptText, Upload } from 'lucide-react';
import { Navigate, Route, Routes, useSearchParams } from 'react-router-dom';
import { isMonth, openingMonth, shiftMonth, toolLabel, toolState, totals, type Tool, type ToolInvoice, type ToolInvoicesBoard, type ToolState } from '../../../shared/toolInvoices.ts';
import { ActionsMenu } from '../../components/ActionsMenu';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ModuleTabs } from '../../components/ModuleTabs';
import { PageHeader } from '../../components/PageHeader';
import { Pill, type PillTone } from '../../components/Pill';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useModuleTrail } from '../../lib/breadcrumbs';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';
import { API, downloadInvoice, downloadZip, markDownloaded } from './files';
import { InvoiceDialog, type InvoiceTask } from './InvoiceDialog';
import { ToolsTab } from './ToolsTab';

// Tool invoices (/tool-invoices, 22.12.2026): administration downloads the invoices of the company's online tools
// itself, month by month, instead of asking Paweł. Administrators also see what is missing and correct the list. API: api/_lib/toolInvoices.ts, rules: shared/toolInvoices.ts.

const STATE: Record<ToolState, { label: string; tone: PillTone }> = {
  ready: { label: 'Ready', tone: 'green' },
  'file-missing': { label: 'PDF missing', tone: 'amber' },
  waiting: { label: 'Not yet', tone: 'gray' },
  missing: { label: 'No invoice', tone: 'red' },
  'not-due': { label: 'Not expected', tone: 'muted' },
};
/** What needs attention first. */
const ORDER: ToolState[] = ['missing', 'file-missing', 'waiting', 'ready', 'not-due'];

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });
const thisMonth = () => today().slice(0, 7);
const useIsAdmin = () => useAuth((s) => s.user?.role === 'admin');
const monthName = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const dayName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const money = (amount: number, currency: string) => new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(amount);

function Invoice({ invoice, tool, onTask, onChanged }: { invoice: ToolInvoice; tool: Tool; onTask: (task: InvoiceTask) => void; onChanged: () => void }) {
  const isAdmin = useIsAdmin();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const name = `Invoice${invoice.number ? ` ${invoice.number}` : ''}`;
  const about = `${name}, ${toolLabel(tool)}`;

  const taken = async () => {
    if (isAdmin) return;
    await markDownloaded([invoice]);
    onChanged();
  };
  const download = async () => {
    setBusy(true);
    try {
      await downloadInvoice(invoice, tool);
      await taken();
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
      onChanged();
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
          {invoice.hasFile && !invoice.downloadedAt && <Pill tone="blue" className="ml-2">New</Pill>}
          {!invoice.hasFile && !invoice.link && <Pill tone={STATE['file-missing'].tone} className="ml-2">{STATE['file-missing'].label}</Pill>}
        </p>
        <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">
          {[
            invoice.issuedOn && dayName(invoice.issuedOn),
            isAdmin && invoice.mailbox ? `mail to ${invoice.mailbox}` : null,
            isAdmin && invoice.uploadedBy ? `uploaded by ${invoice.uploadedBy}` : null,
            !invoice.hasFile && (invoice.link ? 'opens as a web page, print it to PDF there' : 'only the e-mail about it came'),
            invoice.downloadedAt && `downloaded ${dayName(invoice.downloadedAt.slice(0, 10))}${invoice.downloadedBy ? ` by ${invoice.downloadedBy.split('@')[0]}` : ''}`,
          ].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="flex items-center gap-1">
        {invoice.hasFile && (
          <Button variant="secondary" size="sm" isLoading={busy} aria-label={`Download ${about}`} onClick={() => void download()}>
            {!busy && <Download size={14} />}PDF
          </Button>
        )}
        {!invoice.hasFile && invoice.link?.startsWith('https://') && (
          <a href={invoice.link} target="_blank" rel="noreferrer" aria-label={`Open ${about}`} onClick={() => void taken()}
            className="inline-flex min-h-8 pointer-coarse:min-h-11 items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
            <ExternalLink size={14} />Open
          </a>
        )}
        {isAdmin && !invoice.hasFile && (
          <Button variant="secondary" size="sm" aria-label={`Upload the PDF of ${about}`} onClick={() => onTask({ type: 'file', invoice })}>
            <Upload size={14} />Upload PDF
          </Button>
        )}
        {isAdmin && <ActionsMenu label={`Actions for ${about}`} actions={[
          { label: 'Edit details', onSelect: () => onTask({ type: 'edit', invoice }) },
          { label: 'Remove from the list', danger: true, onSelect: () => void remove() },
        ]} />}
      </div>
    </li>
  );
}

function Invoices({ month, setMonth }: { month: string; setMonth: (month: string) => void }) {
  const isAdmin = useIsAdmin();
  const current = thisMonth();
  const { data: loaded, error, reload } = useApi<ToolInvoicesBoard>(`${API}&month=${month}`);
  // useApi keeps the previous month until the new one comes; it must not show under the new heading.
  const data = loaded?.month === month ? loaded : null;
  const [task, setTask] = useState<InvoiceTask | null>(null);
  const [zipping, setZipping] = useState<'month' | 'fresh' | null>(null);
  const toast = useToast();

  // The list shows at once; new invoices from the mailboxes join it when they are found.
  useEffect(() => {
    let left = false;
    void api<{ added: number }>(API, { method: 'POST', body: { action: 'sync' } })
      .then(({ added }) => { if (added > 0 && !left) reload(); })
      .catch(() => null);
    return () => { left = true; };
  }, [reload]);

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
  // Administration sees what there is to download; what is missing is for administrators to chase.
  const shown = isAdmin ? rows : rows.filter((r) => r.own.length);
  const awaited = isAdmin ? [] : rows.filter((r) => r.state === 'waiting' || r.state === 'missing');
  const files = invoices.filter((i) => i.hasFile);
  const fresh = data?.fresh ?? [];
  const monthly = rows.filter((r) => r.tool.cycle === 'monthly');
  const sums = totals(invoices);

  const zip = async (what: 'month' | 'fresh') => {
    const list = what === 'month' ? files : fresh;
    setZipping(what);
    try {
      await downloadZip(what === 'month' ? `Tool invoices ${month}` : `New tool invoices ${today()}`, list, tools);
      if (!isAdmin) {
        await markDownloaded(list);
        reload();
      }
    } catch (e) {
      toast.error('Download failed', (e as Error).message);
    }
    setZipping(null);
  };

  return (
    <div className="space-y-4">
      {!isAdmin && fresh.length > 0 && (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0 flex-1 basis-56">
            <h2 className="font-semibold text-gray-900">{fresh.length} new {fresh.length === 1 ? 'invoice' : 'invoices'}</h2>
            <p className="text-sm text-gray-600">
              Not downloaded by anyone yet, {fresh[0].month === fresh[fresh.length - 1].month ? monthName(fresh[0].month) : `${monthName(fresh[0].month)} to ${monthName(fresh[fresh.length - 1].month)}`}.
            </p>
          </div>
          <Button onClick={() => void zip('fresh')} isLoading={zipping === 'fresh'} disabled={zipping !== null}>{zipping !== 'fresh' && <FileArchive size={16} />}Download new ({fresh.length})</Button>
        </Card>
      )}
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
          {isAdmin && <Button variant="secondary" onClick={() => setTask({ type: 'add', toolId: null })} disabled={!data}><Upload size={16} />Upload</Button>}
          <Button variant={!isAdmin && fresh.length > 0 ? 'secondary' : 'primary'} onClick={() => void zip('month')} isLoading={zipping === 'month'} disabled={!files.length || zipping !== null}>{zipping !== 'month' && <FileArchive size={16} />}Download all ({files.length})</Button>
        </div>
        {data && (
          <p className="w-full text-sm text-gray-600">
            {isAdmin ? `${monthly.filter((r) => r.own.length).length} of ${monthly.length} monthly tools have an invoice` : `${invoices.length} ${invoices.length === 1 ? 'invoice' : 'invoices'}`}
            {sums.length > 0 && `. Together: ${sums.map((s) => money(s.amount, s.currency)).join(' + ')}`}.
          </p>
        )}
      </Card>

      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading />}
      {data && !shown.length && <EmptyState card>{isAdmin ? 'No tools yet. Add them in the Tools tab.' : 'No invoices this month yet.'}</EmptyState>}
      {data && shown.length > 0 && (
        <Card>
          <ul className="divide-y divide-gray-100">
            {shown.map(({ tool, own, state }) => (
              <li key={tool.id} aria-label={toolLabel(tool)} className="px-4 py-3 text-sm sm:grid sm:grid-cols-[14rem_minmax(0,1fr)] sm:gap-4">
                <div className="flex flex-wrap items-center gap-2 self-start py-1.5">
                  <h3 className="font-medium text-gray-900">{toolLabel(tool)}</h3>
                  {/* Which PDF is missing stands at the invoice itself: the others of the tool can be downloaded. */}
                  {isAdmin && state !== 'file-missing' && <Pill tone={STATE[state].tone}>{STATE[state].label}</Pill>}
                </div>
                {own.length > 0 ? (
                  <ul className="min-w-0">
                    {own.map((i) => <Invoice key={i.id} invoice={i} tool={tool} onTask={setTask} onChanged={reload} />)}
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
      {awaited.length > 0 && (
        <p className="text-sm text-gray-500">Not here yet: {awaited.map((r) => toolLabel(r.tool)).join(', ')}. They appear here on their own; there is nothing to do.</p>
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
  const month = isMonth(asked) && asked <= thisMonth() ? asked : openingMonth(today());
  const isAdmin = useIsAdmin();
  const tabs = [
    { to: '/tool-invoices', label: 'Invoices' },
    { to: '/tool-invoices/tools', label: 'Tools' },
  ];
  const { trail } = useModuleTrail({ to: '/tool-invoices', label: 'Tool invoices' }, tabs.map((t) => t.to));
  return (
    <div className="space-y-6">
      <PageHeader title="Tool invoices" icon={ReceiptText} trail={trail}>Invoices of the online tools we pay for, ready to download.</PageHeader>
      {isAdmin && <ModuleTabs label="Tool invoices" tabs={tabs} />}
      <Routes>
        <Route index element={<Invoices month={month} setMonth={(m) => setParams({ month: m }, { replace: true })} />} />
        <Route path="tools" element={isAdmin ? <ToolsTab month={month} /> : <Navigate to="/tool-invoices" replace />} />
      </Routes>
    </div>
  );
}
