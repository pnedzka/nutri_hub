import { AlertTriangle, Coins, Eye, Handshake, Inbox, Phone, Target } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { dayOf } from '../../../shared/dashboard.ts';
import { myCommissionNote, type MyCommission } from '../../../shared/commissions.ts';
import { formatMoney, formatNumber } from '../../../shared/format.ts';
import { quarterStart, shiftQuarter, type MyResults, type ResultDetails } from '../../../shared/myResults.ts';
import { eur, inquiryStage, monthLabel, pct, quarterLabel } from '../../../shared/salesApi.ts';
import { Button } from '../../components/Button';
import { Card, CardBody } from '../../components/Card';
import { PeriodSwitch } from '../../components/MonthSwitch';
import { PageHeader } from '../../components/PageHeader';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { useAuth } from '../../lib/auth';
import { HOME } from '../../lib/breadcrumbs';
import { MeetingList } from '../home/MeetingList';
import { useMeetingDialogs } from '../home/useMeetingDialogs';
import { useApi } from '../leave/useApi';
import { CallsList, MeetingMonths } from '../sales/ActivityCard';
import { BarChart, GoalLegend, Legend, ShareBar } from '../sales/charts';
import { REFERENCE, SERIES_1, axisEur } from '../sales/chartScale';
import { hours, share, shortDate } from '../sales/format';
import { AlertList, InquiryKpis, SectionCard } from '../sales/parts';
import { CallsTile, MeetingsTile, QuarterMargin, Tile } from './parts';

// "My results" (/results, Paweł 30.12.2026): a trader's own page. The server sends only the signed-in person's numbers
// and never colleagues' names. People with Sales performance open a trader's page as the trader sees it: ?trader=<id>.

/** Margins and inquiries are in the database from this quarter on. */
const FIRST_QUARTER = '2026-10-01';
const contracts = (n: number) => `${n} contract${n === 1 ? '' : 's'}`;

function Trend({ details, field }: { details: ResultDetails; field: 'margin' | 'sales' }) {
  const margin = field === 'margin';
  const points = details.monthly.map((m) => {
    const value = Number((margin ? m.marginEur : m.eur) ?? 0);
    const reference = margin ? m.breakEvenEur : m.teamAvgEur;
    return {
      label: monthLabel(m.month),
      value,
      reference: reference == null ? null : Number(reference),
      tooltip: (
        <>
          <p className="font-medium">{monthLabel(m.month, true)}</p>
          <p>{eur(value)}{!margin && ` (${contracts(m.contracts)})`}</p>
          {reference != null && <p className="text-gray-500">{margin ? 'Break-even' : 'Trade average'}: {eur(reference)}</p>}
        </>
      ),
    };
  });
  return <BarChart points={points} format={axisEur} ariaLabel={margin ? 'My result by month against the monthly break-even, EUR' : 'My sales by month against the average of Trade, EUR'} />;
}

function Inquiries({ data }: { data: NonNullable<ResultDetails['inquiries']> }) {
  return (
    <SectionCard title="Customer inquiries" icon={<Inbox size={18} className="text-gray-400" aria-hidden="true" />} note="Inquiries that came in this quarter">
      {!data.own ? (
        <EmptyState>No customer inquiries in this quarter.</EmptyState>
      ) : (
        <div className="space-y-4">
          <InquiryKpis stats={data.own} />
          {data.team && (
            <p className="text-xs text-gray-500">
              All of Trade: {share(data.team.replied, data.team.inquiries)} replied, first reply after {hours(data.team.medianReplyH)}, offer after {hours(data.team.medianOfferH)} (medians).
            </p>
          )}
          <div>
            <h3 className="mb-2 text-sm font-semibold text-gray-900">Waiting for your reply</h3>
            {data.waiting.length ? (
              <ul className="divide-y divide-gray-50 text-sm">
                {data.waiting.map((w, i) => (
                  <li key={i} className="flex items-baseline justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className="block truncate text-gray-900">{w.customer}</span>
                      <span className="block truncate text-xs text-gray-500">{w.product || 'Product not named'} · {inquiryStage(w.stage)} · from {shortDate(w.openedAt)}</span>
                    </span>
                    <span className="shrink-0 tabular-nums text-gray-700">{formatNumber(Math.round(Number(w.daysSinceLast)))} d</span>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState>Nothing is waiting for a reply.</EmptyState>
            )}
          </div>
        </div>
      )}
    </SectionCard>
  );
}

/** The person's own commission from Q1 2027 (Paweł 30.12.2026): an estimate until administration closes the quarter. */
function Commission({ data }: { data: MyCommission }) {
  const a = data.amounts;
  const eurOf = (cents: number) => eur(cents / 100);
  const over = a.result - a.breakEven;
  return (
    <SectionCard title={data.status === 'approved' ? 'Commission' : 'Commission, estimate'} icon={<Coins size={18} className="text-amber-600" aria-hidden="true" />} note="Before tax and contributions">
      <p className="text-2xl font-semibold tabular-nums text-gray-900">
        {formatMoney(a.pln / 100, 'PLN')} <span className="text-sm font-normal text-gray-500">{formatMoney(a.eur / 100, 'EUR')}</span>
      </p>
      <p className="mt-1 text-sm text-gray-600">
        {over > 0
          ? `Result ${eurOf(a.result)} − break-even ${eurOf(a.breakEven)} = ${eurOf(over)}, at ${formatNumber(a.ratePct)}% (target ${eurOf(a.target)} ${a.result >= a.target ? 'reached' : 'not reached yet'}).`
          : `${eurOf(-over)} to your break-even of ${eurOf(a.breakEven)}. Commission is counted from the margin above it.`}
      </p>
      <p className={`mt-2 text-sm ${data.status === 'approved' ? 'text-green-800' : 'text-gray-500'}`}>{myCommissionNote(data.status)}</p>
    </SectionCard>
  );
}

function Body({ data, reload }: { data: MyResults; reload: () => void }) {
  const user = useAuth((s) => s.user)!;
  const { add, open, mark, busy, dialogs } = useMeetingDialogs({ day: dayOf(new Date()), reload });
  const { details: d, result: r, goals } = data;
  const list = data.meetings.list;
  const transactions = r?.margin?.transactions ?? null;
  const active = d?.customers.length ?? null;
  return (
    <>
      <SectionCard title="Result of the quarter" icon={<Target size={18} className="text-[#CC1F1F]" aria-hidden="true" />} note={<GoalLegend />}>
        <QuarterMargin data={data} />
      </SectionCard>

      {data.commission && <Commission data={data.commission} />}

      <Card>
        <CardBody className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <CallsTile data={data} />
        <MeetingsTile data={data} />
        <Tile label="Active clients" value={active ?? '–'} met={goals.activeCustomersQ == null || active == null ? null : active >= goals.activeCustomersQ} goal={goals.activeCustomersQ == null ? 'with a contract this quarter' : `threshold ${goals.activeCustomersQ} a quarter`} />
        <Tile label="Transactions" value={transactions ?? '–'} met={goals.transactionsQ == null || transactions == null ? null : transactions >= goals.transactionsQ} goal={goals.transactionsQ == null ? 'invoiced this quarter' : `threshold ${goals.transactionsQ} a quarter`} />
        <Tile label="Place in Trade" value={r?.place ? `${r.place} of ${r.placeOf}` : '–'} goal="by the share of break-even" />
        </CardBody>
      </Card>

      {d && d.alerts.length > 0 && (
        <SectionCard title="Needs your attention" icon={<AlertTriangle size={18} className="text-[#CC1F1F]" aria-hidden="true" />}>
          <AlertList alerts={d.alerts} linkTraders={false} />
        </SectionCard>
      )}

      <SectionCard
        title="Meetings with clients"
        icon={<Handshake size={18} className="text-violet-700" aria-hidden="true" />}
        note={
          !data.preview && (
            <Button size="sm" className="min-h-11 sm:min-h-9" onClick={add}>
              <Handshake size={14} /> Add client meeting
            </Button>
          )
        }
      >
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="min-w-0">
            {list.length ? (
              <MeetingList meetings={list} me={user} busy={busy} onOpen={data.preview ? undefined : open} onMark={data.preview ? undefined : (m, held) => void mark(m, held)} />
            ) : (
              <EmptyState>No meetings yet. Add the ones you have planned; after each, mark that it took place.</EmptyState>
            )}
          </div>
          <div className="min-w-0">
            <h3 className="mb-2 text-sm font-semibold text-gray-900">That took place, by month</h3>
            <MeetingMonths meetings={list} goals={goals} period={data.quarter} />
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Calls" icon={<Phone size={18} className="text-gray-400" aria-hidden="true" />} note="Days of leave do not count">
        <CallsList calls={data.calls} goals={goals} />
      </SectionCard>

      {d && (
        <>
          <SectionCard title="Result by month" note={<Legend items={[{ label: 'My result', color: SERIES_1 }, { label: 'Break-even', color: REFERENCE, dashed: true }]} />}>
            <Trend details={d} field="margin" />
          </SectionCard>
          <SectionCard title="Sales by month" note={<Legend items={[{ label: 'My contracts', color: SERIES_1 }, { label: 'Trade average', color: REFERENCE, dashed: true }]} />}>
            <Trend details={d} field="sales" />
          </SectionCard>
          {d.inquiries && <Inquiries data={d.inquiries} />}
          <SectionCard title="Clients" note={`${contracts(d.contracts)} this quarter, ${eur(d.contractsEur)}`}>
            {d.customers.length ? (
              <ul className="space-y-2.5">
                {d.customers.map((c) => (
                  <li key={`${c.customerId}-${c.name}`} className="text-sm">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate text-gray-900">{c.name ?? 'Unknown client'} {c.country && <span className="text-xs text-gray-500">{c.country}</span>}</span>
                      <span className="shrink-0 tabular-nums text-gray-600">{pct(c.sharePct, 1)}</span>
                    </div>
                    <ShareBar value={Number(c.sharePct)} label={`${c.name}: ${pct(c.sharePct, 1)} of my sales`} />
                    <p className="mt-0.5 text-xs text-gray-500">{eur(c.eur)} · {contracts(c.contracts)} · last {shortDate(c.lastAt)}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState>No sales contracts in this quarter.</EmptyState>
            )}
          </SectionCard>
        </>
      )}
      {dialogs}
    </>
  );
}

export function ResultsPage() {
  const [params, setParams] = useSearchParams();
  const current = quarterStart(dayOf(new Date()));
  const asked = params.get('quarter');
  const quarter = asked && /^\d{4}-(01|04|07|10)-01$/.test(asked) && asked >= FIRST_QUARTER && asked <= current ? asked : current;
  const trader = params.get('trader');
  const query = new URLSearchParams({ resource: 'dashboard', widget: 'results', view: 'page', quarter, ...(trader ? { trader } : {}) });
  const { data, error, reload } = useApi<MyResults>(`/api/people?${query}`);
  const go = (q: string) => setParams({ ...(trader ? { trader } : {}), ...(q === current ? {} : { quarter: q }) });
  return (
    <div className="space-y-6">
      <PageHeader title={data?.preview ? `Results of ${data.name}` : 'My results'} icon={Target} trail={data?.preview ? [HOME, { to: '/sales', label: 'Sales performance' }, { to: `/sales/${trader}`, label: data.name }] : [HOME]} facts>
        {data?.inRanking ? (data.position ?? 'Position not set') : undefined}
      </PageHeader>
      <PeriodSwitch label={quarterLabel(quarter)} unit="quarter" align="left" heading first={quarter <= FIRST_QUARTER} last={quarter >= current} onPrevious={() => go(shiftQuarter(quarter, -1))} onNext={() => go(shiftQuarter(quarter, 1))} onToday={quarter === current ? undefined : () => go(current)} />
      {data?.preview && (
        <p className="flex items-start gap-2 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900">
          <Eye size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> This is what the trader sees. Nothing can be changed here.
        </p>
      )}
      {error ? <ErrorNote>{error}</ErrorNote> : !data ? <Loading /> : !data.inRanking ? <EmptyState card>You are not in the sales ranking, so there are no results to show.</EmptyState> : <Body data={data} reload={reload} />}
      <p className="text-xs text-gray-500">Only you, the board and people with Sales performance see these numbers.</p>
    </div>
  );
}
