import { useState } from 'react';
import { ChevronRight, FileSignature } from 'lucide-react';
import { Link } from 'react-router-dom';
import { monthListLink } from '../../../shared/contractsApi';
import { monthLabel, monthOf, type ContractsSummary, type ContractTotals } from '../../../shared/dashboard';
import { formatChange, formatEur } from './format';
import { useWidget } from './useWidget';
import { MonthSwitch } from '../../components/MonthSwitch';
import { Widget, WidgetState } from './Widget';

/** One side of the widget; a click opens that month's contracts of this type in the Contracts module. */
function Side({ label, to, now, before, previousMonth }: { label: string; to: string; now: ContractTotals; before: ContractTotals; previousMonth: string }) {
  return (
    <Link
      to={to}
      className="group block rounded-lg bg-[#F5F5F5] px-4 py-3 transition-colors hover:bg-gray-200/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
    >
      <p className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-gray-500">
        {label}
        <ChevronRight size={14} className="text-gray-400 group-hover:text-[#CC1F1F]" aria-hidden="true" />
      </p>
      <p className="mt-1 text-2xl font-bold text-gray-900">
        {now.count}
        <span className="ml-1 text-sm font-medium text-gray-500">{now.count === 1 ? 'contract' : 'contracts'}</span>
      </p>
      <p className="text-sm font-semibold text-gray-700">{formatEur(now.eur)}</p>
      <p className="mt-1 text-xs text-gray-500" title={`${before.count} contracts, ${formatEur(before.eur)} in ${monthLabel(previousMonth)}`}>
        {formatChange(now.count, before.count)} vs {monthLabel(previousMonth).split(' ')[0]}
      </p>
    </Link>
  );
}

/** Contracts of the month and their value in EUR, sales and purchases (administrators, Board, Administration). */
export function ContractsWidget({ className }: { className?: string }) {
  const current = monthOf(new Date());
  const [month, setMonth] = useState(current);
  const { data, error, loading } = useWidget<ContractsSummary>('contracts', month);
  return (
    <Widget id="contracts" title="Contracts" icon={FileSignature} className={className} action={<MonthSwitch month={month} max={current} onChange={setMonth} short />}>
      {loading ? (
        <WidgetState kind="loading" />
      ) : error || !data ? (
        <WidgetState kind="error">{error ?? 'No data.'}</WidgetState>
      ) : (
        <>
          <div className="@container"><div className="grid gap-3 @md:grid-cols-2">
            <Side label="Sales" to={monthListLink(data.month, 'S')} now={data.sales} before={data.previous.sales} previousMonth={data.previous.month} />
            <Side label="Purchases" to={monthListLink(data.month, 'P')} now={data.purchases} before={data.previous.purchases} previousMonth={data.previous.month} />
          </div></div>
          <p className="mt-3 text-xs text-gray-500">
            {data.pending > 0 ? (
              <>
                <Link to="/contracts" className="font-medium link">{data.pending} waiting for approval.</Link>{' '}
              </>
            ) : null}
            Contracts made in the chosen month, without cancelled ones (from 1 December 2026 only those made in the Intranet; earlier ones also from the old intranet); values in EUR at the rate of the contract's day.
            {data.withoutEur > 0 && ` ${data.withoutEur} without an EUR rate left out of the sums.`}
          </p>
        </>
      )}
    </Widget>
  );
}
