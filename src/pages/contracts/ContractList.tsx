import { useEffect, useState } from 'react';
import { FilePen, Loader2, Search, Trash2, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { money, searchSnippet, type ContractList as List, type DraftSummary, type ListScope, type SearchMatch } from '../../../shared/contractsApi.ts';
import { isMonth, monthLabel } from '../../../shared/dashboard.ts';
import { Input } from '../../components/Input';
import { api } from '../../lib/api';
import { useToast } from '../../lib/toast';
import { CONTRACTS_API, dateTime, shortDate } from './common';
import { StatusPill } from './ui';
import { EmptyState } from '../../components/States';

const EMPTY: Record<ListScope, string> = {
  mine: 'You have no contracts yet. Generate the first one with “New contract”.',
  todo: 'Nothing is waiting for you.',
  all: 'No contracts yet.',
  shipping: 'No accepted sales contracts to ship.',
};

/** Saved drafts (My contracts): not numbered and not sent yet. */
function Drafts() {
  const toast = useToast();
  const [drafts, setDrafts] = useState<DraftSummary[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    api<{ drafts: DraftSummary[] }>(`${CONTRACTS_API}&view=drafts`, { signal: controller.signal })
      .then((r) => setDrafts(r.drafts))
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  async function remove(d: DraftSummary) {
    try {
      await api(CONTRACTS_API, { method: 'POST', body: { action: 'deleteDraft', id: d.id } });
      setDrafts((list) => list.filter((x) => x.id !== d.id));
      toast.success('Draft deleted');
    } catch (error) {
      toast.error('The draft was not deleted', (error as Error).message);
    }
  }

  if (!drafts.length) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Drafts</h2>
      <ul className="bg-white rounded-xl shadow-sm border border-gray-100 divide-y divide-gray-100">
        {drafts.map((d) => (
          <li key={d.id} className="flex items-center gap-2 pr-2">
            <Link to={`/contracts/new?draft=${d.id}`} className="flex min-w-0 flex-1 items-center gap-3 px-4 sm:px-6 py-3 hover:bg-gray-50">
              <FilePen size={16} className="shrink-0 text-gray-400" />
              <div className="min-w-0">
                <p className="font-medium text-gray-900 truncate">{d.companyName || 'No company yet'}</p>
                <p className="text-xs text-gray-500">{d.type === 'S' ? 'Sales' : 'Purchase'} · saved {dateTime(d.updatedAt)}</p>
              </div>
            </Link>
            <button type="button" aria-label="Delete draft" onClick={() => remove(d)} className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50">
              <Trash2 size={16} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * One month (and type) from the home page's Contracts widget: the same contracts it counts. Contracts of that month
 * from the old intranet are in the Archive tab.
 */
function MonthFilter({ month, type, intranet }: { month: string; type: 'S' | 'P' | null; intranet: number }) {
  const [, setParams] = useSearchParams();
  const year = month.slice(0, 4);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-gray-100 bg-white px-4 py-3 text-sm shadow-sm">
      <span className="font-medium text-gray-900">
        {monthLabel(month)}
        {type ? ` · ${type === 'S' ? 'Sales' : 'Purchases'}` : ''}
      </span>
      <span className="text-gray-500">made in this month, without cancelled ones</span>
      <button
        type="button"
        onClick={() => setParams({}, { replace: true })}
        className="ml-auto inline-flex min-h-11 sm:min-h-0 items-center gap-1 rounded-lg px-2 py-1 text-gray-600 hover:bg-gray-100"
      >
        <X size={14} aria-hidden="true" />
        Show all
      </button>
      {intranet > 0 && (
        <p className="w-full text-xs text-gray-500">
          {intranet} more {intranet === 1 ? 'contract' : 'contracts'} of this month from the old intranet:{' '}
          <Link to={`/contracts/archive?year=${year}${type ? `&type=${type}` : ''}`} className="font-medium link">
            Archive (old intranet)
          </Link>
        </p>
      )}
    </div>
  );
}

/** Where a searched word was found when the row does not show it, e.g. "Product: Whey protein 80" with the word marked. */
export function Match({ match, q }: { match: SearchMatch; q: string }) {
  return (
    <p className="mt-0.5 text-xs text-gray-600 break-words" data-testid="search-match">
      <span className="font-medium text-gray-700">{match.label}:</span>{' '}
      {searchSnippet(match.value, q).map((part, i) =>
        part.hit ? (
          <mark key={i} className="rounded-sm bg-yellow-100 px-0.5 text-gray-900">{part.text}</mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </p>
  );
}

export function ContractList({ scope }: { scope: ListScope }) {
  const [params] = useSearchParams();
  const month = isMonth(params.get('month')) ? (params.get('month') as string) : null;
  const type = month && (params.get('type') === 'S' || params.get('type') === 'P') ? (params.get('type') as 'S' | 'P') : null;
  const filter = month ? `&month=${month}${type ? `&type=${type}` : ''}` : '';
  const [q, setQ] = useState('');
  const [list, setList] = useState<List | null>(null);
  // The query the shown list was found with (the highlight follows the results, not the typing).
  const [shownQ, setShownQ] = useState('');
  const [error, setError] = useState('');
  const searching = !error && q.trim() !== shownQ;

  useEffect(() => {
    const controller = new AbortController();
    const query = q.trim();
    const timer = setTimeout(() => {
      api<List>(`${CONTRACTS_API}&view=list&scope=${scope}&q=${encodeURIComponent(query)}${filter}`, { signal: controller.signal })
        .then((l) => {
          setList(l);
          setShownQ(query);
          setError('');
        })
        .catch((e: Error) => e.name !== 'AbortError' && setError(e.message));
    }, query ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [scope, q, filter]);

  return (
    <div className="space-y-4">
      {scope === 'mine' && !month && <Drafts />}
      {month && <MonthFilter month={month} type={type} intranet={list?.intranet ?? 0} />}
      <Input
        aria-label="Search contracts"
        placeholder="Search everything: number, company, product, CN code, enova, notes, people…"
        leftIcon={searching ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        className="text-base sm:text-sm"
      />
      {error && <p className="text-sm text-red-600">{error}</p>}
      {list && shownQ && list.items.length > 0 && (
        <p className="text-xs text-gray-500" aria-live="polite">
          {list.total === 1 ? '1 contract matches' : `${list.total} contracts match`} “{shownQ}”
        </p>
      )}
      {list && !list.items.length && <EmptyState card>{shownQ ? `No contracts match “${shownQ}”. Every word must appear somewhere in the contract.` : month ? `No contracts made in the Intranet in ${monthLabel(month)}.` : EMPTY[scope]}</EmptyState>}
      {list && list.items.length > 0 && (
        <ul className="bg-white rounded-xl shadow-sm border border-gray-100 divide-y divide-gray-100">
          {list.items.map((c) => (
            <li key={c.id}>
              <Link to={`/contracts/${encodeURIComponent(c.id)}`} className="flex flex-wrap sm:flex-nowrap items-center gap-x-4 gap-y-1 px-4 sm:px-6 py-3 hover:bg-gray-50">
                {/* Phones: the company and number take the whole first line, the amount and status go below (23.12.2026). */}
                <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
                  <p className="font-medium text-gray-900 sm:truncate [overflow-wrap:anywhere]">{c.companyName}</p>
                  <p className="text-xs text-gray-500">
                    {c.id} · {c.type === 'S' ? 'Sales' : 'Purchase'} · {c.ownerName} · {shortDate(c.submissionDate)}
                  </p>
                  {c.match && shownQ && <Match match={c.match} q={shownQ} />}
                </div>
                {/* The amount and the status in columns of a fixed width, so they line up (K1, 23.12.2026). */}
                <div className="flex-1 sm:w-36 sm:flex-none sm:text-right">
                  <p className="text-sm font-medium text-gray-900 whitespace-nowrap">{money(c.amountNet, c.currency)}</p>
                  {c.boardRequired && <p className="text-xs text-gray-500">Board signs</p>}
                </div>
                <span className="sm:w-44 sm:shrink-0"><StatusPill status={c.status} /></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {list && list.total > list.items.length && <p className="text-center text-xs text-gray-500">Showing the latest {list.items.length} of {list.total}. Search to find older ones.</p>}
    </div>
  );
}
