import { useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, Lock, MessageCircleQuestion, Undo2 } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  checksOf,
  costLabel,
  costSplit,
  totals,
  type CheckCode,
  type CommissionAction,
  type CommissionEvent,
  type CommissionLine,
  type CommissionQuarter,
  type CommissionQuestion,
  type CommissionTrader,
  type CommissionTransaction,
  type QuarterStatus,
} from '../../../shared/commissions.ts';
import { formatDay, formatDayTime, formatMoney, formatNumber } from '../../../shared/format.ts';
import { quarterStart, shiftQuarter } from '../../../shared/myResults.ts';
import { pct, quarterLabel, todayInPoland } from '../../../shared/salesApi.ts';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { PeriodSwitch } from '../../components/MonthSwitch';
import { Pill, type PillTone } from '../../components/Pill';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useExtraCrumbs, usePageHead } from '../../lib/breadcrumbs';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';
import { TILES } from './format';
import { Kpi, PhoneRows, SectionCard } from './parts';

// Sales performance → Commissions (Paweł 30.12.2026, README "Prowizje kwartalne"): every trader's commission of a
// quarter. Administration closes the quarter in NutriFlow; an administrator looks through each trader's transactions,
// asks administration about them and approves; the last approval releases the quarter for payment.

const API = '/api/admin/users?resource=commissions';
const LIST = '/sales/commissions';

/** Cents → "17 002.00 EUR". */
const money = (cents: number, currency = 'EUR') => formatMoney(cents / 100, currency);

const STATUS: Record<QuarterStatus, { label: string; tone: PillTone }> = {
  estimate: { label: 'Estimate', tone: 'gray' },
  review: { label: 'Waiting for approval', tone: 'amber' },
  returned: { label: 'Returned for correction', tone: 'red' },
  approved: { label: 'Approved for payment', tone: 'green' },
};

const CHECKS: Record<CheckCode, (l: CommissionLine) => string> = {
  sum: (l) => `The transactions add up to ${money(l.counted ?? 0)}, not to the closed result ${money(l.amounts.result)}.`,
  changed: (l) => `NutriFlow has changed since the closing: the result would now be ${money(l.live ?? 0)}. Close the quarter again if this should count.`,
  'missing-costs': (l) => `${l.missingCosts} ${l.missingCosts === 1 ? 'sales invoice has' : 'sales invoices have'} no costs in NutriFlow, so ${l.missingCosts === 1 ? 'it is' : 'they are'} not in the result.`,
};

function useQuarterParam() {
  const [params, setParams] = useSearchParams();
  const asked = params.get('quarter');
  return { asked, go: (q: string) => setParams({ quarter: q }) };
}

const questionsText = (l: CommissionLine) => (l.waiting ? `${l.waiting} to answer` : l.questions ? `${l.questions} answered` : null);

function LineStatus({ line, status }: { line: CommissionLine; status: QuarterStatus }) {
  const questions = questionsText(line);
  const checks = checksOf(line).length;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {status !== 'estimate' && (line.approvedAt ? <Pill tone="green"><CheckCircle2 size={12} aria-hidden="true" /> Checked</Pill> : <Pill tone="amber">To check</Pill>)}
      {questions && <Pill tone={line.waiting ? 'red' : 'blue'}><MessageCircleQuestion size={12} aria-hidden="true" /> {questions}</Pill>}
      {checks > 0 && <Pill tone="amber" title={checksOf(line).map((c) => CHECKS[c](line)).join(' ')}><AlertTriangle size={12} aria-hidden="true" /> Look closer</Pill>}
    </span>
  );
}

/** What the state of the quarter means and what comes next. */
function QuarterNote({ q, admin }: { q: Omit<CommissionQuarter, 'lines'>; admin: boolean }) {
  const closed = q.closedAt ? `Closed in NutriFlow on ${formatDayTime(q.closedAt)}${q.closedBy ? ` by ${q.closedBy}` : ''}. ` : '';
  const text: Record<QuarterStatus, string> = {
    estimate: 'The quarter is open, so these are estimates. They change with every invoice and cost until administration closes the quarter in NutriFlow.',
    review: `${closed}${admin ? 'Open each person, look through the transactions and approve. When everyone is approved, the quarter is released for payment.' : 'An administrator is checking it. Answer their questions here.'}`,
    returned: `Returned for correction${q.decidedAt ? ` on ${formatDayTime(q.decidedAt)}` : ''}: “${q.note ?? ''}” The quarter opens in NutriFlow within about an hour. Correct it there and close it again.`,
    approved: `${closed}Approved${q.decidedAt ? ` on ${formatDayTime(q.decidedAt)}` : ''}. The amounts can be paid and do not change any more.`,
  };
  return (
    <div className="space-y-2">
      <p className="text-sm text-gray-600">{text[q.status]}</p>
      {q.error && <ErrorNote>NutriFlow did not accept the decision: {q.error}</ErrorNote>}
      {q.readOnly && <p className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900">This is the test version: only for viewing. Quarters of 2026 are shown by the rules of 2027 as a trial, not for payment.</p>}
    </div>
  );
}

/** Saves a step and loads the page again; the server's message when it refuses. */
function useAct(quarter: string, reload: () => void) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const act = async (action: CommissionAction, data: Record<string, unknown>, done: string): Promise<boolean> => {
    setBusy(true);
    try {
      const { warning } = await api<{ warning?: string }>(API, { method: 'POST', body: { quarter, action, ...data } });
      if (warning) toast.info(done, warning);
      else toast.success(done);
      return true;
    } catch (error) {
      toast.error('Not saved', (error as Error).message);
      return false;
    } finally {
      setBusy(false);
      reload();
    }
  };
  return { act, busy };
}

function TextDialog({ title, label, button, busy, onSend, onClose, children }: { title: string; label: string; button: string; busy: boolean; onSend: (text: string) => void; onClose: () => void; children?: ReactNode }) {
  const [text, setText] = useState('');
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button isLoading={busy} disabled={!text.trim()} onClick={() => onSend(text.trim())}>{button}</Button>
        </>
      }
    >
      <div className="space-y-3">
        {children}
        <Textarea id="commission-text" label={label} rows={4} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- The quarter

export function CommissionsPage() {
  const { asked, go } = useQuarterParam();
  const { data, error, reload } = useApi<CommissionQuarter>(`${API}${asked ? `&quarter=${encodeURIComponent(asked)}` : ''}`);
  const admin = useAuth((s) => s.user)?.role === 'admin';
  const [returning, setReturning] = useState(false);
  const { act, busy } = useAct(data?.quarter ?? '', reload);
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Loading />;
  const { quarter, lines, status } = data;
  const sum = totals(lines);
  const first = data.first ?? quarter;
  const now = quarterStart(todayInPoland());
  const current = now < first ? first : now;
  const link = (l: CommissionLine, className = 'link') => (
    <Link className={className} to={`${LIST}/${l.traderId}?quarter=${quarter}`}>{l.name}</Link>
  );
  const targetOf = (l: CommissionLine) => (l.amounts.target ? pct((l.amounts.result / l.amounts.target) * 100, 0) : '–');
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PeriodSwitch label={quarterLabel(quarter)} unit="quarter" align="left" heading first={quarter <= first} last={quarter >= current} onPrevious={() => go(shiftQuarter(quarter, -1))} onNext={() => go(shiftQuarter(quarter, 1))} onToday={quarter === current ? undefined : () => go(current)} />
        <Pill tone={STATUS[status].tone}>{status === 'approved' && <Lock size={12} aria-hidden="true" />}{STATUS[status].label}</Pill>
      </div>
      <QuarterNote q={data} admin={admin} />
      {!lines.length ? (
        <EmptyState card>No trader has a commission plan in this quarter.</EmptyState>
      ) : (
        <>
          <div className={`${TILES} lg:grid-cols-3`}>
            <Kpi label={status === 'approved' ? 'To be paid' : status === 'estimate' ? 'Commissions, estimate' : 'Commissions, not approved'} value={money(sum.pln, 'PLN')} sub="before tax and contributions" />
            <Kpi label="In euro" value={money(sum.eur)} sub={`rate ${formatNumber(lines[0].amounts.eurPln, 4)} PLN`} />
            <Kpi label="Checked" value={`${sum.approved} of ${lines.length}`} sub="people" />
          </div>
          <SectionCard
            title="Traders"
            note={
              admin && status === 'review' && !data.readOnly && (
                <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-9" onClick={() => setReturning(true)}>
                  <Undo2 size={14} aria-hidden="true" /> Return for correction
                </Button>
              )
            }
          >
            <PhoneRows
              rows={lines.map((l) => ({
                key: l.traderId,
                title: link(l, 'link inline-flex min-h-11 items-center'),
                aside: money(l.amounts.pln, 'PLN'),
                facts: [['Result', money(l.amounts.result)], ['Of target', targetOf(l)], ['Rate', `${formatNumber(l.amounts.ratePct)}%`]],
                below: <LineStatus line={l} status={status} />,
              }))}
            />
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-100 text-left text-xs text-gray-500 [&>th]:px-2 [&>th]:py-2 [&>th]:font-medium [&>th:first-child]:pl-0">
                    <th>Trader</th>
                    <th className="text-right" title="Net margin of sales plus the counted part of purchases (a Purchase Manager the other way round)">Result</th>
                    <th className="text-right">Of target</th>
                    <th className="text-right">Rate</th>
                    <th className="text-right">Commission, EUR</th>
                    <th className="text-right">Commission, PLN</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.traderId} className="border-b border-gray-50 align-top [&>td]:px-2 [&>td]:py-3 [&>td:first-child]:pl-0">
                      <td>
                        {link(l, 'link font-medium')}
                        <span className="block text-xs text-gray-500">{l.amounts.position}</span>
                      </td>
                      <td className="text-right tabular-nums">{money(l.amounts.result)}</td>
                      <td className="text-right tabular-nums">{targetOf(l)}</td>
                      <td className="text-right tabular-nums">{formatNumber(l.amounts.ratePct)}%</td>
                      <td className="text-right tabular-nums">{money(l.amounts.eur)}</td>
                      <td className="text-right font-medium tabular-nums">{money(l.amounts.pln, 'PLN')}</td>
                      <td><LineStatus line={l} status={status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </>
      )}
      <p className="text-xs text-gray-500">
        Commission = (result − break-even of the position) × the position's rate. No other company costs are taken off. The board has no commission plan here.
        {data.syncedAt && ` Data from NutriFlow as of ${formatDayTime(data.syncedAt)}.`}
      </p>
      {returning && (
        <TextDialog title={`Return ${quarterLabel(quarter)} for correction?`} label="What should be corrected" button="Return" busy={busy} onClose={() => setReturning(false)} onSend={(body) => void act('return', { body }, 'Returned for correction').then((ok) => ok && setReturning(false))}>
          <p>The quarter opens in NutriFlow again. After the correction, administration closes it once more. People whose amounts and transactions have not changed keep their approval.</p>
        </TextDialog>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- One trader

function Calculation({ line, transactions }: { line: CommissionLine; transactions: CommissionTransaction[] }) {
  const a = line.amounts;
  const purchaseManager = a.mainRole === 'purchase';
  const reached = a.result >= a.target;
  const rows: [string, string, boolean?][] = [
    purchaseManager ? ['Margin of purchases, in full', money(a.purchaseCounted)] : ['Net margin of sales, in full', money(a.salesCounted)],
    purchaseManager
      ? [`${formatNumber(a.weightPct)}% of the sales margin ${money(a.salesMargin)}`, money(a.salesCounted)]
      : [`${formatNumber(a.weightPct)}% of the margin of purchases for others ${money(a.purchaseMargin)}`, money(a.purchaseCounted)],
    ['Result', money(a.result), true],
    [`Break-even, ${a.position}`, `− ${money(a.breakEven)}`],
    ['Over break-even', money(Math.max(0, a.result - a.breakEven)), true],
    [`Rate, target ${money(a.target)} ${reached ? 'reached' : 'not reached'}`, `× ${formatNumber(a.ratePct)}%`],
    ['Commission', money(a.eur), true],
    [`At ${formatNumber(a.eurPln, 4)} PLN, before tax and contributions`, money(a.pln, 'PLN'), true],
  ];
  // Only what the trader sold or also bought: the margin of a purchase for a colleague is the colleague's sale.
  const own = transactions.filter((t) => (purchaseManager ? t.role !== 'sales' : t.role !== 'purchase'));
  const split = costSplit(own);
  const revenue = own.reduce((s, t) => s + t.revenue, 0);
  const margin = own.reduce((s, t) => s + t.margin, 0);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <SectionCard title="How the commission is counted">
        <dl className="divide-y divide-gray-50 text-sm">
          {rows.map(([label, value, strong]) => (
            <div key={label} className={`flex items-baseline justify-between gap-3 py-2 ${strong ? 'font-semibold text-gray-900' : 'text-gray-600'}`}>
              <dt className="min-w-0">{label}</dt>
              <dd className="shrink-0 tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </SectionCard>
      <SectionCard title={purchaseManager ? 'Transactions with their purchase' : 'Own sales'} note={`${own.length} ${own.length === 1 ? 'transaction' : 'transactions'}`}>
        <dl className="divide-y divide-gray-50 text-sm">
          {(
            [
              ['Sales, net', money(revenue)],
              ['Direct costs (goods)', `− ${money(split.direct)}`],
              ['Indirect costs (transport, customs…)', `− ${money(split.indirect)}`],
              ...(split.unlisted ? [['Costs without details yet', `− ${money(split.unlisted)}`]] : []),
              ['Net margin', money(margin), true],
            ] as [string, string, boolean?][]
          ).map(([label, value, strong]) => (
            <div key={label} className={`flex items-baseline justify-between gap-3 py-2 ${strong ? 'font-semibold text-gray-900' : 'text-gray-600'}`}>
              <dt className="min-w-0">{label}</dt>
              <dd className="shrink-0 tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {own.some((t) => t.share < 1) && <p className="mt-2 text-xs text-gray-500">Some transactions are shared with another trader, so this margin is higher than the counted one.</p>}
      </SectionCard>
    </div>
  );
}

const ROLES: Record<CommissionTransaction['role'], string> = { sales: 'Sale', purchase: 'Purchase for another trader', linked: 'Own purchase and sale' };

interface Asking {
  /** null = about the trader's quarter as a whole. */
  transaction: CommissionTransaction | null;
}

function QuestionBox({ question: q, admin, open, busy, act }: { question: CommissionQuestion; admin: boolean; open: boolean; busy: boolean; act: ReturnType<typeof useAct>['act'] }) {
  const [text, setText] = useState('');
  return (
    <div className={`rounded-lg border px-3 py-3 text-sm ${q.resolvedAt ? 'border-gray-100 bg-gray-50' : 'border-amber-200 bg-amber-50/50'}`}>
      <ul className="space-y-2">
        {[q, ...q.answers].map((m, i) => (
          <li key={m.id} className={i ? 'border-l-2 border-gray-200 pl-3' : ''}>
            <p className="text-xs text-gray-500">{m.author} · {formatDayTime(m.createdAt)}</p>
            <p className="whitespace-pre-wrap text-gray-900 [overflow-wrap:anywhere]">{m.body}</p>
          </li>
        ))}
      </ul>
      {q.resolvedAt ? (
        <p className="mt-2 text-xs text-green-800">Resolved by {q.resolvedBy} · {formatDayTime(q.resolvedAt)}</p>
      ) : (
        open && (
          <div className="mt-3 space-y-2">
            <Textarea id={`answer-${q.id}`} label={admin ? 'Ask further' : 'Your answer'} rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" className="min-h-11 sm:min-h-9" disabled={!text.trim() || busy} onClick={() => void act('answer', { id: q.id, body: text.trim() }, 'Sent').then((ok) => ok && setText(''))}>Send</Button>
              {admin && <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-9" disabled={busy} onClick={() => void act('resolve', { id: q.id }, 'Question resolved')}>Mark as resolved</Button>}
            </div>
          </div>
        )
      )}
    </div>
  );
}

function TransactionRow({ t, weightPct, questions, canAsk, onAsk, children }: { t: CommissionTransaction; weightPct: number; questions: CommissionQuestion[]; canAsk: boolean; onAsk: () => void; children: ReactNode }) {
  const waiting = questions.some((q) => !q.resolvedAt);
  const [open, setOpen] = useState(waiting);
  const split = costSplit([t]);
  const partly = Math.abs(t.counted) !== Math.abs(t.ownMargin);
  const cell = (label: string, value: string, strong = false) => (
    <span className={`min-w-0 tabular-nums md:text-right ${strong ? 'font-medium' : ''} ${strong && value.startsWith('-') ? 'text-red-700' : 'text-gray-900'}`}>
      <span className="block text-xs font-normal text-gray-500 md:hidden">{label}</span>
      {value}
    </span>
  );
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`grid w-full grid-cols-2 gap-x-3 gap-y-2 rounded-lg py-3 text-left text-sm hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F] ${GRID}`}>
        <span className="col-span-2 flex min-w-0 items-start gap-2 md:col-span-1">
          <ChevronDown size={16} aria-hidden="true" className={`mt-0.5 shrink-0 text-gray-400 transition-transform ${open ? '' : '-rotate-90'}`} />
          <span className="min-w-0">
            <span className="block font-medium text-gray-900 [overflow-wrap:anywhere]">{t.client}</span>
            <span className="block text-xs text-gray-500">{t.invoiceNumber} · {formatDay(t.issueDate)}</span>
            <span className="mt-1 flex flex-wrap gap-1 empty:hidden">
              {t.role === 'purchase' && <Pill tone="blue">{ROLES.purchase}</Pill>}
              {t.share < 1 && <Pill>Share {formatNumber(t.share * 100, 1)}%</Pill>}
              {t.cost === 0 && <Pill tone="amber">No costs</Pill>}
              {questions.length > 0 && <Pill tone={waiting ? 'red' : 'green'}>{waiting ? 'Open question' : 'Question resolved'}</Pill>}
            </span>
          </span>
        </span>
        {cell('Sales, net', money(t.revenue))}
        {cell('Direct costs', t.costs.length || !t.cost ? money(split.direct) : '–')}
        {cell('Indirect costs', t.costs.length || !t.cost ? money(split.indirect) : '–')}
        {cell('Net margin', money(t.margin), true)}
        {cell('Counted', money(t.counted), true)}
      </button>
      {open && (
        <div className="mb-3 space-y-3 rounded-lg border border-gray-100 bg-gray-50/60 px-3 py-3 text-sm md:ml-6">
          {t.costs.length ? (
            <ul className="divide-y divide-gray-100">
              {[...t.costs].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'direct' ? -1 : 1)).map((c, i) => (
                <li key={i} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block text-gray-900">{costLabel(c)} <span className="text-xs text-gray-500">{c.kind}</span></span>
                    <span className="block text-xs text-gray-500 [overflow-wrap:anywhere]">{[c.supplier_name, c.invoice_number, c.issue_date && formatDay(c.issue_date)].filter(Boolean).join(' · ') || 'No invoice given'}</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-gray-900">{money(c.amount_eur_cents)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-gray-600">{t.cost ? `Costs together: ${money(t.cost)}. NutriFlow has not sent their list yet.` : 'No costs are linked to this invoice in NutriFlow.'}</p>
          )}
          <p className="text-gray-600">
            {ROLES[t.role]}. {money(t.revenue)} − {money(t.cost)} = <span className="font-medium text-gray-900">{money(t.margin)}</span>
            {t.share < 1 && `, own share ${formatNumber(t.share * 100, 1)}% = ${money(t.ownMargin)}`}
            {partly && `, counted at ${formatNumber(weightPct)}% = ${money(t.counted)}`}.
          </p>
          {children}
          {canAsk && (
            <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-9" onClick={onAsk}>
              <MessageCircleQuestion size={14} aria-hidden="true" /> Ask about this transaction
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

const GRID = 'md:grid-cols-[minmax(0,2.2fr)_repeat(5,minmax(0,1fr))]';
const EVENTS: Record<CommissionEvent['action'], string> = { closed: 'Quarter closed in NutriFlow', approved: 'Approved', unapproved: 'Approval withdrawn', returned: 'Quarter returned for correction', 'quarter-approved': 'Quarter released for payment' };

export function CommissionTraderPage() {
  const id = useParams().traderId ?? '';
  const { asked } = useQuarterParam();
  const { data, error, reload } = useApi<CommissionTrader>(`${API}&trader=${encodeURIComponent(id)}${asked ? `&quarter=${encodeURIComponent(asked)}` : ''}`);
  useExtraCrumbs([{ to: `${LIST}${asked ? `?quarter=${asked}` : ''}`, label: 'Commissions' }]);
  usePageHead(data ? data.line.name : undefined, data ? `Commission for ${quarterLabel(data.quarter.quarter)} · ${data.line.amounts.position}` : undefined);
  if (error && !data) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Loading />;
  return <TraderBody data={data} reload={reload} />;
}

function TraderBody({ data, reload }: { data: CommissionTrader; reload: () => void }) {
  const { quarter: q, line, transactions, questions, events } = data;
  const admin = useAuth((s) => s.user)?.role === 'admin';
  const { act, busy } = useAct(q.quarter, reload);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [search, setSearch] = useState('');
  const reviewing = q.status === 'review' && !q.readOnly;
  const canAsk = admin && reviewing;
  const talk = q.status !== 'approved' && !q.readOnly;
  const checks = checksOf(line);
  const openQuestions = questions.filter((x) => !x.resolvedAt).length;
  const general = questions.filter((x) => !x.key || !transactions.some((t) => t.key === x.key));
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase();
    return words ? transactions.filter((t) => [t.client, t.invoiceNumber, ...t.costs.flatMap((c) => [c.supplier_name, c.invoice_number])].some((v) => v?.toLowerCase().includes(words))) : transactions;
  }, [transactions, search]);
  const approve = async () => {
    const ok = await askConfirm(`Approve the commission of ${line.name}?\n\n${money(line.amounts.eur)} = ${money(line.amounts.pln, 'PLN')} for ${quarterLabel(q.quarter)}. If this is the last person to check, the whole quarter is released for payment and cannot be changed any more.`, { confirmLabel: 'Approve' });
    if (ok) await act('approve', { traderId: line.traderId, closedAt: q.closedAt }, 'Commission approved');
  };
  const box = (x: CommissionQuestion) => <QuestionBox key={x.id} question={x} admin={admin} open={talk} busy={busy} act={(a, d, m) => act(a, { traderId: line.traderId, ...d }, m)} />;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={STATUS[q.status].tone}>{STATUS[q.status].label}</Pill>
          {line.approvedAt && <span className="text-sm text-green-800">Approved by {line.approvedBy} · {formatDayTime(line.approvedAt)}</span>}
        </div>
        {canAsk && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" className="min-h-11" onClick={() => setAsking({ transaction: null })}><MessageCircleQuestion size={16} aria-hidden="true" /> Ask administration</Button>
            {line.approvedAt ? (
              <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => void act('unapprove', { traderId: line.traderId }, 'Approval withdrawn')}>Withdraw the approval</Button>
            ) : (
              <Button className="min-h-11" disabled={busy || openQuestions > 0} onClick={() => void approve()}><CheckCircle2 size={16} aria-hidden="true" /> Approve</Button>
            )}
          </div>
        )}
      </div>
      <QuarterNote q={q} admin={admin} />
      {canAsk && openQuestions > 0 && <p className="text-sm text-gray-600">You can approve when every question is resolved ({openQuestions} open).</p>}
      {checks.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {checks.map((c) => <li key={c} className="flex gap-2"><AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> {CHECKS[c](line)}</li>)}
        </ul>
      )}
      <Calculation line={line} transactions={transactions} />
      {general.length > 0 && <SectionCard title="Questions about the quarter"><div className="space-y-3">{general.map(box)}</div></SectionCard>}
      <SectionCard title="Transactions" note={`${transactions.length} in ${quarterLabel(q.quarter)}, by the date of the sales invoice`}>
        {!transactions.length ? (
          <EmptyState>No transactions in this quarter.</EmptyState>
        ) : (
          <div className="space-y-2">
            <Input type="search" aria-label="Search transactions" placeholder="Client, supplier or invoice number" value={search} onChange={(e) => setSearch(e.target.value)} />
            <div className={`hidden gap-x-3 border-b border-gray-100 py-2 text-xs font-medium text-gray-500 md:grid ${GRID} [&>span:not(:first-child)]:text-right`} aria-hidden="true">
              <span>Client and invoice</span><span>Sales, net</span><span>Direct costs</span><span>Indirect costs</span><span>Net margin</span><span>Counted</span>
            </div>
            {shown.length ? (
              <ul className="divide-y divide-gray-50" aria-label="Transactions">
                {shown.map((t) => {
                  const own = questions.filter((x) => x.key === t.key);
                  return (
                    <TransactionRow key={`${t.key}-${t.role}`} t={t} weightPct={line.amounts.weightPct} questions={own} canAsk={canAsk} onAsk={() => setAsking({ transaction: t })}>
                      {own.map(box)}
                    </TransactionRow>
                  );
                })}
              </ul>
            ) : (
              <EmptyState>Nothing matches “{search}”.</EmptyState>
            )}
            <p className="border-t border-gray-100 pt-3 text-right text-sm text-gray-600">
              Counted together: <span className="font-semibold tabular-nums text-gray-900">{money(transactions.reduce((s, t) => s + t.counted, 0))}</span>
            </p>
          </div>
        )}
      </SectionCard>
      {events.length > 0 && (
        <SectionCard title="History">
          <ul className="space-y-2 text-sm text-gray-600">
            {events.map((e, i) => (
              <li key={i}>
                <span className="text-gray-900">{EVENTS[e.action] ?? e.action}</span>{e.actor && ` · ${e.actor}`} · {formatDayTime(e.at)}
                {e.note && <span className="block text-gray-500 [overflow-wrap:anywhere]">“{e.note}”</span>}
              </li>
            ))}
          </ul>
        </SectionCard>
      )}
      {asking && (
        <TextDialog
          title={asking.transaction ? `Ask about ${asking.transaction.invoiceNumber}` : `Ask about ${line.name}`}
          label="Your question"
          button="Send"
          busy={busy}
          onClose={() => setAsking(null)}
          onSend={(body) => void act('ask', { traderId: line.traderId, key: asking.transaction?.key ?? null, body }, 'Question sent to administration').then((ok) => ok && setAsking(null))}
        >
          <p>{asking.transaction ? `${asking.transaction.client}, net margin ${money(asking.transaction.margin)}. ` : ''}Administration gets it in the bell and by e-mail. The trader does not see it.</p>
        </TextDialog>
      )}
    </div>
  );
}
