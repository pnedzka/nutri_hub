import { Fragment, useId, useState, type ComponentProps, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { formatDayTime } from '../../../shared/format.ts';
import { useExtraCrumbs, usePageHead } from '../../lib/breadcrumbs';
import { ArrowRight, CheckCircle2, Download, FileText, Pencil, Plus, RefreshCw, Trash2, Users } from 'lucide-react';
import {
  monthChoices,
  monthNameEn,
  monthNamePl,
  toTeamText,
  toTraderText,
  type ReportListItem,
  type SalesReport,
  type SalesReports,
  type TeamReportText,
  type TraderReportText,
} from '../../../shared/salesReports.ts';
import { Button } from '../../components/Button';
import { Card, CardBody, CardHeader } from '../../components/Card';
import { Select, Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { Pill } from '../../components/Pill';
import { ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';
import { ReportWriting, WRITTEN_MS, type Writing } from './ReportWriting';
import { rememberMs } from './writingProgress';
import { change, downloadReportPdf, downloadReportsZip, plEur, plHours, plNum, plPct } from './reportPdf';

// Sales performance → Reports (administrators; owner's decision of 4.12.2026): the monthly reports of every trader in
// the ranking and of the team. They are written on the 1st of the month for the month before (daily run) or with
// "Generate" here; the board reads them, corrects the text, approves them and downloads PDFs (one or all in a ZIP).
// Data and rules: shared/salesReports.ts, api/_lib/salesReports.ts, db/central/sales_monthly_reports.sql.
// The page is English like the Intranet; the reports are Polish like the PDFs that go to people.

const API = '/api/admin/users?resource=sales';
const when = (iso: string | null) => formatDayTime(iso, '–');
const today = () => new Date().toISOString().slice(0, 10);

function StatusPill({ status }: { status: 'draft' | 'approved' }) {
  return status === 'approved' ? <Pill tone="green">Approved</Pill> : <Pill tone="amber">Draft</Pill>;
}

const generate = async (month: string, employeeId: number | null) => {
  const start = Date.now();
  const saved = await api<SalesReport>(API, { method: 'POST', body: { section: 'report-generate', data: { month, employeeId } } });
  rememberMs(Date.now() - start);
  return saved;
};
/** The full bar stays for a moment before the report takes its place. */
const showWritten = () => new Promise((resolve) => setTimeout(resolve, WRITTEN_MS));

// ---- The list of a month ----

/** The rating looks like the whole report, so every written report has a visible way in (owner's note, 30.12.2026). */
function OpenReport({ id }: { id: number }) {
  return (
    <Link
      to={`/sales/reports/${id}`}
      className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F] focus-visible:ring-offset-2 pointer-coarse:min-h-11"
    >
      Open report <ArrowRight className="h-4 w-4" aria-hidden="true" />
    </Link>
  );
}

interface Row {
  key: string;
  employeeId: number | null;
  name: string;
  report: ReportListItem | null;
}

function rowsOf(data: SalesReports): Row[] {
  const byPerson = new Map(data.reports.filter((r) => r.scope === 'trader').map((r) => [r.employeeId, r]));
  const team = data.reports.find((r) => r.scope === 'team') ?? null;
  const traders = data.traders.map((t) => ({ key: `t${t.employeeId}`, employeeId: t.employeeId, name: t.fullName, report: byPerson.get(t.employeeId) ?? null }));
  // Someone who has left the ranking keeps their report of that month.
  const others = data.reports
    .filter((r) => r.scope === 'trader' && !data.traders.some((t) => t.employeeId === r.employeeId))
    .map((r) => ({ key: `t${r.employeeId}`, employeeId: r.employeeId, name: r.fullName ?? 'Trader', report: r }));
  return [{ key: 'team', employeeId: null, name: 'Team', report: team }, ...traders, ...others];
}

export function ReportsList() {
  const [params, setParams] = useSearchParams();
  const month = params.get('month');
  const { data, error, reload } = useApi<SalesReports>(`${API}&view=reports${month ? `&month=${month}` : ''}`);
  const toast = useToast();
  // People with "Sales performance" read the reports; writing, correcting and approving is for administrators.
  const admin = useAuth((s) => s.user?.role === 'admin');
  const [busy, setBusy] = useState<string | null>(null);
  const [writing, setWriting] = useState<Writing | null>(null);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Loading />;
  const current = data.month;
  const choices = [...new Set([...monthChoices(today()), ...data.months])].sort().reverse();
  const rows = rowsOf(data);
  const written = rows.filter((r) => r.report);

  const one = async (row: Row) => {
    if (row.report && !(await askConfirm(`Write the report of ${row.name} again?\n\nThe current text, with your corrections, is replaced and the report goes back to draft.`, { confirmLabel: 'Write again' }))) return;
    setBusy(row.key);
    const run: Writing = { name: row.name, team: row.employeeId == null, index: 0, total: 1 };
    setWriting(run);
    try {
      await generate(current, row.employeeId);
      setWriting({ ...run, done: true });
      await showWritten();
      toast.success(`Report written: ${row.name}`);
      reload();
    } catch (e) {
      toast.error('Could not write the report', (e as Error).message);
    } finally {
      setWriting(null);
      setBusy(null);
    }
  };

  const all = async () => {
    const text = written.length
      ? `Write all reports of ${monthNameEn(current)} again?\n\nThis takes a few minutes. Every report, with your corrections, is replaced and goes back to draft.`
      : `Write all reports of ${monthNameEn(current)}?\n\nThis takes a few minutes. Keep the page open.`;
    if (!(await askConfirm(text, { confirmLabel: written.length ? 'Write again' : 'Write' }))) return;
    setBusy('all');
    // Traders first, the team last: its report reads the traders' ratings.
    const order = [...rows.filter((r) => r.employeeId != null), rows[0]];
    let failed = 0;
    for (const [i, row] of order.entries()) {
      setWriting({ name: row.name, team: row.employeeId == null, index: i, total: order.length });
      try {
        await generate(current, row.employeeId);
      } catch (e) {
        failed++;
        toast.error(`Could not write: ${row.name}`, (e as Error).message);
      }
    }
    if (!failed) {
      setWriting({ name: 'Team', team: true, index: order.length - 1, total: order.length, done: true });
      await showWritten();
    }
    setWriting(null);
    setBusy(null);
    if (!failed) toast.success(`All reports of ${monthNameEn(current)} written`);
    reload();
  };

  const zip = async () => {
    setBusy('zip');
    try {
      const reports = await Promise.all(written.map((r) => api<SalesReport>(`${API}&view=report&id=${r.report!.id}`)));
      await downloadReportsZip(current, reports);
    } catch (e) {
      toast.error('Could not make the ZIP', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center gap-3">
        <FileText className="h-5 w-5 text-[#CC1F1F]" aria-hidden="true" />
        <h2 className="font-semibold text-gray-900">Monthly reports</h2>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Select aria-label="Month" value={current} onChange={(e) => setParams({ month: e.target.value })} disabled={!!busy}>
            {choices.map((m) => (
              <option key={m} value={m}>
                {monthNameEn(m)}
                {data.months.includes(m) ? '' : ' (no reports)'}
              </option>
            ))}
          </Select>
          {admin && (
            <Button onClick={all} isLoading={busy === 'all'} disabled={!!busy && busy !== 'all'}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {written.length ? 'Write all again' : 'Generate now'}
            </Button>
          )}
          {written.length > 0 && (
            <Button variant="secondary" onClick={zip} isLoading={busy === 'zip'} disabled={!!busy && busy !== 'zip'}>
              <Download className="h-4 w-4" aria-hidden="true" />
              All as ZIP
            </Button>
          )}
        </div>
      </CardHeader>
      <CardBody className="space-y-3">
        <p className="text-sm text-gray-600">
          Written by Claude from the month's contracts, e-mails and Apex proposals, automatically on the 1st for the month before. Read them, correct the text and
          approve them; the PDFs are in Polish.
        </p>
        {writing && busy === 'all' && <ReportWriting {...writing} />}
        {/* On a phone a report is a card: the name and the status, the rating under them. */}
        <ul className="divide-y divide-gray-100 md:hidden">
          {rows.map((row) => (
            <li key={row.key} className="space-y-1 py-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="min-w-0 font-medium text-gray-900">
                  {row.report ? (
                    <Link className="link inline-flex min-h-11 items-center gap-1" to={`/sales/reports/${row.report.id}`}>
                      {row.employeeId == null ? (
                        <>
                          <Users className="h-4 w-4" aria-hidden="true" /> Team
                        </>
                      ) : (
                        row.name
                      )}
                    </Link>
                  ) : (
                    row.name
                  )}
                </span>
                {row.report ? <StatusPill status={row.report.status} /> : <Pill tone="muted">Not written</Pill>}
              </div>
              {row.report?.rating && <p className="text-gray-700">{row.report.rating}</p>}
              {row.report && <p className="text-xs text-gray-500">{when(row.report.updatedAt)}</p>}
              <div className={`flex flex-wrap items-center gap-2 ${row.report ? 'justify-between pt-1' : 'justify-end'}`}>
                {row.report && <OpenReport id={row.report.id} />}
                {admin && (
                  <Button size="sm" variant={row.report ? 'ghost' : 'secondary'} onClick={() => one(row)} isLoading={busy === row.key} disabled={!!busy && busy !== row.key}>
                    {row.report ? 'Write again' : 'Generate'}
                  </Button>
                )}
              </div>
              {writing && busy === row.key && <ReportWriting {...writing} />}
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100 text-left text-xs font-semibold uppercase tracking-wider text-gray-500">
                <th className="py-2 pr-3">Report</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Rating</th>
                <th className="py-2 pr-3">Updated</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <Fragment key={row.key}>
                <tr className="border-b border-gray-50 align-top">
                  <td className="py-2 pr-3 font-medium text-gray-900">
                    {row.report ? (
                      <Link className="link" to={`/sales/reports/${row.report.id}`}>
                        {row.employeeId == null ? (
                          <span className="inline-flex items-center gap-1">
                            <Users className="h-4 w-4" aria-hidden="true" /> Team
                          </span>
                        ) : (
                          row.name
                        )}
                      </Link>
                    ) : (
                      row.name
                    )}
                  </td>
                  <td className="py-2 pr-3">{row.report ? <StatusPill status={row.report.status} /> : <Pill tone="muted">Not written</Pill>}</td>
                  <td className="max-w-md py-2 pr-3 text-gray-700">{row.report?.rating ?? '–'}</td>
                  <td className="whitespace-nowrap py-2 pr-3 text-gray-500">{row.report ? when(row.report.updatedAt) : '–'}</td>
                  <td className="py-2">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                    {row.report && <OpenReport id={row.report.id} />}
                    {admin && (
                      <Button size="sm" variant={row.report ? 'ghost' : 'secondary'} onClick={() => one(row)} isLoading={busy === row.key} disabled={!!busy && busy !== row.key}>
                        {row.report ? 'Write again' : 'Generate'}
                      </Button>
                    )}
                    </div>
                  </td>
                </tr>
                {writing && busy === row.key && (
                  <tr>
                    <td colSpan={5} className="py-3">
                      <ReportWriting {...writing} />
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </CardBody>
    </Card>
  );
}

// ---- One report ----

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold uppercase tracking-wide text-[#CC1F1F]">{title}</h3>
      {children}
    </section>
  );
}

function List({ items, ordered = false }: { items: string[]; ordered?: boolean }) {
  if (!items.length) return <p className="text-sm text-gray-500">Brak.</p>;
  const Tag = ordered ? 'ol' : 'ul';
  return (
    <Tag className={`space-y-1 pl-5 text-sm text-gray-800 ${ordered ? 'list-decimal' : 'list-disc'}`}>
      {items.map((t, i) => (
        <li key={i}>{t}</li>
      ))}
    </Tag>
  );
}

function Table({ head, rows, right = [] }: { head: string[]; rows: ReactNode[][]; right?: number[] }) {
  if (!rows.length) return <p className="text-sm text-gray-500">Brak danych.</p>;
  // On a phone a row is a card: the first column is its title (unless it is a number: then every column is a fact),
  // the other columns are numbers under their labels. A table of two columns stays a list of label and value.
  const titled = !right.includes(0);
  const facts = head.map((_, i) => i).filter((i) => !(titled && i === 0));
  return (
    <>
    <ul className="divide-y divide-gray-100 md:hidden">
      {rows.map((r, i) => (
        <li key={i} className="py-2 text-sm">
          {titled && <div className="font-medium text-gray-900">{r[0]}</div>}
          <dl className={`grid gap-x-3 gap-y-1.5 ${titled ? 'mt-1' : ''} ${facts.length > 2 ? 'grid-cols-3' : 'grid-cols-2'}`}>
            {facts.map((j) => (
              <div key={j} className="min-w-0">
                <dt className="text-xs text-gray-500">{head[j]}</dt>
                <dd className="break-words tabular-nums text-gray-800">{r[j]}</dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
    <div className="hidden overflow-x-auto md:block">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-gray-100 text-left text-xs uppercase tracking-wider text-gray-500">
            {head.map((h, i) => (
              <th key={i} className={`py-1.5 pr-3 font-semibold ${right.includes(i) ? 'text-right' : ''}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-gray-50 align-top">
              {r.map((c, j) => (
                <td key={j} className={`py-1.5 pr-3 text-gray-800 ${right.includes(j) ? 'whitespace-nowrap text-right' : ''}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}

function TraderView({ report }: { report: SalesReport & { scope: 'trader' } }) {
  const f = report.metrics;
  const t = report.report;
  const m = f.month;
  const e = f.email;
  const te = f.teamEmail;
  return (
    <div className="space-y-6">
      <p className="text-base font-semibold text-gray-900">{t.rating}</p>
      <Section title="Podsumowanie">
        <ul className="space-y-1 pl-5 text-sm text-gray-800 list-disc">
          <li><b>Kontrakty:</b> {t.summary.contracts}</li>
          <li><b>Klienci:</b> {t.summary.customers}</li>
          <li><b>Rynek:</b> {t.summary.market}</li>
          <li><b>Maile:</b> {t.summary.emails}</li>
          <li><b>Ryzyka:</b> {t.summary.risks}</li>
        </ul>
      </Section>
      <Section title="Kontrakty i wyniki">
        <Table
          head={['Kontrakty', 'Wartość', 'Klienci', 'Wolumen', 'Poprzedni miesiąc', 'Zmiana', 'Cel']}
          rows={[[plNum(m?.contracts), plEur(m?.eur), plNum(m?.customers), `${plNum(m?.kg)} kg`, plEur(f.previousMonth?.eur), change(m?.eur, f.previousMonth?.eur), plEur(m?.targetEur)]]}
          right={[0, 1, 2, 3, 4, 5, 6]}
        />
        <Table
          head={['Klient', 'Kraj', 'Kontrakty', 'Wolumen', 'Wartość', 'Udział']}
          rows={f.customers.slice(0, 10).map((c) => [
            <>
              {c.name ?? '–'} {!c.owned && <Pill tone="muted" title="Not assigned to this trader">other</Pill>}
            </>,
            c.country ?? '–',
            plNum(c.contracts),
            `${plNum(c.kg)} kg`,
            plEur(c.eur),
            plPct(c.sharePct),
          ])}
          right={[2, 3, 4, 5]}
        />
        {t.contractNotes.length > 0 && (
          <>
            <p className="text-sm font-medium text-gray-900">Do sprawdzenia</p>
            <List items={t.contractNotes} />
          </>
        )}
      </Section>
      <Section title="Maile">
        {f.trader?.mailboxes ? (
          <Table
            head={['', 'Handlowiec', 'Średnia zespołu']}
            rows={[
              ['Wysłane', plNum(e?.sent), plNum(te?.sent)],
              ['Adresy zewnętrzne', plNum(e?.ext_addresses), plNum(te?.extAddresses)],
              ['Wątki z odpowiedzią klienta', plPct(e?.replied_pct), plPct(te?.repliedPct)],
              ['Odpowiada na maile klientów', plPct(e?.answered_pct), plPct(te?.answeredPct)],
              ['Mediana czasu odpowiedzi', plHours(e?.median_reply_h), plHours(te?.medianReplyH)],
              ['Odpowiedź w 24 h', plPct(e?.within24h_pct), plPct(te?.within24hPct)],
            ]}
            right={[1, 2]}
          />
        ) : (
          <p className="text-sm text-gray-500">The mailbox is not connected to the knowledge base.</p>
        )}
        <p className="text-sm text-gray-800">{t.emailNotes}</p>
        <p className="text-sm font-medium text-gray-900">Propozycje Apex</p>
        <p className="text-sm text-gray-800">{t.apexNotes}</p>
      </Section>
      <Section title="Pipeline">
        <Table head={['Klient', 'Kraj', 'Temat', 'Etap']} rows={t.pipeline.map((r) => [r.client, r.country, r.topic, r.stage])} />
        {t.lost.length > 0 && (
          <>
            <p className="text-sm font-medium text-gray-900">Stracone lub zamarłe</p>
            <Table head={['Klient', 'Temat', 'Powód']} rows={t.lost.map((r) => [r.client, r.topic, r.reason])} />
          </>
        )}
      </Section>
      <Section title="Ryzyka i obserwacje">
        <List items={t.risks} />
      </Section>
      <Section title="Rekomendacje">
        <List items={t.recommendations} ordered />
      </Section>
    </div>
  );
}

function TeamView({ report }: { report: SalesReport & { scope: 'team' } }) {
  const f = report.metrics;
  const t = report.report;
  return (
    <div className="space-y-6">
      <p className="text-base font-semibold text-gray-900">{t.rating}</p>
      <p className="text-sm text-gray-800">{t.intro}</p>
      <Table
        head={['Kontrakty', 'Wartość', 'Klienci', 'Poprzedni miesiąc', 'Zmiana', 'Cel']}
        rows={[[plNum(f.team?.contracts), plEur(f.team?.eur), plNum(f.team?.customers), plEur(f.team?.previousEur), change(f.team?.eur, f.team?.previousEur), plEur(f.team?.targetEur)]]}
        right={[0, 1, 2, 3, 4, 5]}
      />
      <Section title="Handlowcy">
        <Table
          head={['Handlowiec', 'Kontrakty', 'Wartość', 'Zmiana', 'Odpowiedź w 24 h', 'Ocena']}
          rows={f.traders.map((r) => [r.fullName, plNum(r.contracts), plEur(r.eur), change(r.eur, r.previousEur), plPct(r.email?.within24h_pct), r.rating ?? '–'])}
          right={[1, 2, 3, 4]}
        />
      </Section>
      <Section title="Wnioski przekrojowe">
        <List items={t.conclusions} ordered />
      </Section>
      <Section title="Największe szanse">
        <Table head={['Klient', 'Handlowiec', 'Temat', 'Szac. wartość', 'Etap']} rows={t.opportunities.map((r) => [r.client, r.trader, r.topic, r.value, r.stage])} />
      </Section>
      <Section title="Najwięksi klienci miesiąca">
        <Table
          head={['Klient', 'Kraj', 'Kontrakty', 'Wartość', 'Handlowcy']}
          rows={f.customers.slice(0, 10).map((c) => [c.name ?? '–', c.country ?? '–', plNum(c.contracts), plEur(c.eur), c.traders ?? '–'])}
          right={[2, 3]}
        />
      </Section>
      <Section title="Ryzyka">
        <List items={t.risks} />
      </Section>
      <Section title="Rekomendacje dla zarządu">
        <List items={t.recommendations} ordered />
      </Section>
    </div>
  );
}

// ---- Corrections ----

/** A text area whose label points at it. */
function Area(props: ComponentProps<typeof Textarea>) {
  return <Textarea id={useId()} {...props} />;
}

const toLines = (items: string[]) => items.join('\n');
const fromLines = (value: string) => value.split('\n').map((s) => s.trim()).filter(Boolean);

function LinesField({ label, value, onChange }: { label: string; value: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState(toLines(value));
  return <Area label={label} hint="One point per line." rows={Math.max(3, value.length + 1)} value={draft} onChange={(e) => (setDraft(e.target.value), onChange(fromLines(e.target.value)))} />;
}

function RowsField<K extends string>({ label, keys, labels, value, onChange }: { label: string; keys: readonly K[]; labels: Record<K, string>; value: Record<K, string>[]; onChange: (v: Record<K, string>[]) => void }) {
  const empty = Object.fromEntries(keys.map((k) => [k, ''])) as Record<K, string>;
  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-semibold text-gray-500 uppercase tracking-wider">{label}</legend>
      {value.map((row, i) => (
        <div key={i} className="flex flex-wrap items-end gap-2 rounded-lg border border-gray-100 p-2">
          {keys.map((k) => (
            <div key={k} className="min-w-[8rem] flex-1">
              <Input id={`${label}-${i}-${k}`.toLowerCase().replace(/\s+/g, '-')} label={labels[k]} value={row[k]} onChange={(e) => onChange(value.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)))} />
            </div>
          ))}
          <Button type="button" variant="ghost" size="sm" aria-label={`Remove row ${i + 1} of ${label}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      ))}
      <Button type="button" variant="secondary" size="sm" onClick={() => onChange([...value, empty])}>
        <Plus className="h-4 w-4" aria-hidden="true" /> Add a row
      </Button>
    </fieldset>
  );
}

function TraderEditor({ value, onChange }: { value: TraderReportText; onChange: (v: TraderReportText) => void }) {
  const set = <K extends keyof TraderReportText>(k: K, v: TraderReportText[K]) => onChange({ ...value, [k]: v });
  const sum = (k: keyof TraderReportText['summary'], v: string) => onChange({ ...value, summary: { ...value.summary, [k]: v } });
  return (
    <div className="space-y-4">
      <Input label="Rating (one line)" value={value.rating} onChange={(e) => set('rating', e.target.value)} />
      <Area label="Summary: contracts" rows={2} value={value.summary.contracts} onChange={(e) => sum('contracts', e.target.value)} />
      <Area label="Summary: customers" rows={2} value={value.summary.customers} onChange={(e) => sum('customers', e.target.value)} />
      <Area label="Summary: market" rows={2} value={value.summary.market} onChange={(e) => sum('market', e.target.value)} />
      <Area label="Summary: e-mails" rows={2} value={value.summary.emails} onChange={(e) => sum('emails', e.target.value)} />
      <Area label="Summary: risks" rows={2} value={value.summary.risks} onChange={(e) => sum('risks', e.target.value)} />
      <LinesField label="Contracts to check" value={value.contractNotes} onChange={(v) => set('contractNotes', v)} />
      <Area label="E-mails" rows={3} value={value.emailNotes} onChange={(e) => set('emailNotes', e.target.value)} />
      <Area label="Apex proposals" rows={2} value={value.apexNotes} onChange={(e) => set('apexNotes', e.target.value)} />
      <RowsField label="Pipeline" keys={['client', 'country', 'topic', 'stage'] as const} labels={{ client: 'Client', country: 'Country', topic: 'Topic', stage: 'Stage' }} value={value.pipeline} onChange={(v) => set('pipeline', v)} />
      <RowsField label="Lost or stalled" keys={['client', 'topic', 'reason'] as const} labels={{ client: 'Client', topic: 'Topic', reason: 'Reason' }} value={value.lost} onChange={(v) => set('lost', v)} />
      <LinesField label="Risks" value={value.risks} onChange={(v) => set('risks', v)} />
      <LinesField label="Recommendations" value={value.recommendations} onChange={(v) => set('recommendations', v)} />
    </div>
  );
}

function TeamEditor({ value, onChange }: { value: TeamReportText; onChange: (v: TeamReportText) => void }) {
  const set = <K extends keyof TeamReportText>(k: K, v: TeamReportText[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="space-y-4">
      <Input label="Rating (one line)" value={value.rating} onChange={(e) => set('rating', e.target.value)} />
      <Area label="Introduction" rows={4} value={value.intro} onChange={(e) => set('intro', e.target.value)} />
      <LinesField label="Conclusions" value={value.conclusions} onChange={(v) => set('conclusions', v)} />
      <RowsField
        label="Largest opportunities"
        keys={['client', 'trader', 'topic', 'value', 'stage'] as const}
        labels={{ client: 'Client', trader: 'Trader', topic: 'Topic', value: 'Estimated value', stage: 'Stage' }}
        value={value.opportunities}
        onChange={(v) => set('opportunities', v)}
      />
      <LinesField label="Risks" value={value.risks} onChange={(v) => set('risks', v)} />
      <LinesField label="Recommendations" value={value.recommendations} onChange={(v) => set('recommendations', v)} />
    </div>
  );
}

export function ReportView() {
  const { reportId } = useParams();
  const navigate = useNavigate();
  const { data, error, reload } = useApi<SalesReport>(`${API}&view=report&id=${encodeURIComponent(reportId ?? '')}`);
  const toast = useToast();
  const admin = useAuth((s) => s.user?.role === 'admin');
  const [draft, setDraft] = useState<SalesReport['report'] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [shown, setShown] = useState<SalesReport | null>(null);
  const [rewritten, setRewritten] = useState(false);
  const month = data?.month;
  useExtraCrumbs(month ? [{ to: `/sales/reports?month=${month}`, label: `Reports of ${monthNameEn(month)}` }] : [{ to: '/sales/reports', label: 'Reports' }]);
  usePageHead(data ? `${data.scope === 'team' ? 'Team' : (data.fullName ?? 'Trader')} · ${monthNameEn(data.month)}` : undefined, data ? 'Monthly report, written in Polish by Claude.' : undefined);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Loading />;
  const report = shown && shown.id === data.id ? shown : data;

  const run = async (key: string, fn: () => Promise<SalesReport>, done: string) => {
    setBusy(key);
    try {
      const saved = await fn();
      setShown(saved);
      setDraft(null);
      toast.success(done);
      reload();
    } catch (e) {
      toast.error('Could not save', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const save = () => {
    const text = report.scope === 'team' ? toTeamText(draft) : toTraderText(draft);
    if (!text) return toast.error('Could not save', 'The rating (one line on the month) cannot be empty.');
    return run('save', () => api<SalesReport>(API, { method: 'POST', body: { section: 'report-edit', data: { id: report.id, report: text } } }), 'Corrections saved');
  };
  const approve = (approved: boolean) =>
    run(approved ? 'approve' : 'reopen', () => api<SalesReport>(API, { method: 'POST', body: { section: 'report-approve', data: { id: report.id, approved } } }), approved ? 'Report approved' : 'Report reopened');
  const again = async () => {
    if (!(await askConfirm('Write this report again?\n\nThe current text, with your corrections, is replaced and the report goes back to draft.', { confirmLabel: 'Write again' }))) return;
    setBusy('again');
    setRewritten(false);
    try {
      const saved = await generate(report.month, report.scope === 'team' ? null : report.employeeId);
      setRewritten(true);
      await showWritten();
      toast.success('Report written again');
      if (saved.id !== report.id) navigate(`/sales/reports/${saved.id}`);
      setShown(saved);
      reload();
    } catch (e) {
      toast.error('Could not write the report', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const pdf = async () => {
    setBusy('pdf');
    try {
      await downloadReportPdf(report);
    } catch (e) {
      toast.error('Could not make the PDF', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const title = report.scope === 'team' ? 'Team' : (report.fullName ?? 'Trader');
  const editing = draft != null;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-wrap items-center gap-3">
          <div className="min-w-0">
            <h2 className="font-semibold text-gray-900">
              {title} · {monthNamePl(report.month)}
            </h2>
            <p className="text-xs text-gray-500">
              Written {when(report.generatedAt)}
              {report.updatedBy && report.updatedAt !== report.generatedAt ? ` · changed ${when(report.updatedAt)} by ${report.updatedBy}` : ''}
              {report.metrics.period && !report.metrics.period.complete ? ' · the month was still running' : ''}
            </p>
          </div>
          <StatusPill status={report.status} />
          <div className="ml-auto flex flex-wrap gap-2">
            {editing ? (
              <>
                <Button variant="ghost" onClick={() => setDraft(null)} disabled={busy === 'save'}>
                  Cancel
                </Button>
                <Button onClick={save} isLoading={busy === 'save'}>
                  Save corrections
                </Button>
              </>
            ) : (
              <>
                {!admin ? null : report.status === 'draft' ? (
                  <>
                    <Button onClick={() => approve(true)} isLoading={busy === 'approve'} disabled={!!busy}>
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Approve
                    </Button>
                    <Button variant="secondary" onClick={() => setDraft(structuredClone(report.report))} disabled={!!busy}>
                      <Pencil className="h-4 w-4" aria-hidden="true" /> Correct
                    </Button>
                  </>
                ) : (
                  <Button variant="secondary" onClick={() => approve(false)} isLoading={busy === 'reopen'} disabled={!!busy}>
                    Reopen
                  </Button>
                )}
                <Button variant="secondary" onClick={pdf} isLoading={busy === 'pdf'} disabled={!!busy}>
                  <Download className="h-4 w-4" aria-hidden="true" /> PDF
                </Button>
                {admin && (
                  <Button variant="ghost" onClick={again} isLoading={busy === 'again'} disabled={!!busy}>
                    <RefreshCw className="h-4 w-4" aria-hidden="true" /> Write again
                  </Button>
                )}
              </>
            )}
          </div>
        </CardHeader>
        <CardBody>
          {busy === 'again' ? (
            <ReportWriting name={title} team={report.scope === 'team'} index={0} total={1} done={rewritten} />
          ) : editing ? (
            report.scope === 'team' ? (
              <TeamEditor value={draft as TeamReportText} onChange={setDraft} />
            ) : (
              <TraderEditor value={draft as TraderReportText} onChange={setDraft} />
            )
          ) : report.scope === 'team' ? (
            <TeamView report={report} />
          ) : (
            <TraderView report={report} />
          )}
        </CardBody>
      </Card>
      <p className="text-xs text-gray-500">
        Written by Claude from the facts of the month (contracts, the trader's mailbox, Apex); the numbers in the tables come straight from the database. Values are
        contract values, not margins.
      </p>
    </div>
  );
}
