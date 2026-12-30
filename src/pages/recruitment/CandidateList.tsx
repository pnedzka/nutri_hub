import { useEffect, useMemo, useState } from 'react';
import { Paperclip, Search, Sparkles, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CANDIDATE_SORTS,
  CANDIDATE_SORT_LABELS,
  STATUSES,
  STATUS_LABELS,
  candidateName,
  isCandidateSort,
  matchesSearch,
  sortCandidates,
  type CandidateKind,
  type CandidateListItem,
} from '../../../shared/recruitment.ts';
import { Select } from '../../components/Field';
import { Input } from '../../components/Input';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { shortDate } from '../contracts/common';
import { RECRUITMENT_API, useSetup } from './common';
import { Stars, StatusPill } from './ui';

const NO_POSITION = 'none';

/** Candidates (applications) or other e-mails to join@ with a live search, filters and a sort; all kept in the address, so going back keeps them. */
export function CandidateList({ kind }: { kind: CandidateKind }) {
  const { setup } = useSetup();
  const [items, setItems] = useState<CandidateListItem[] | null>(null);
  const [error, setError] = useState('');
  const [params, setParams] = useSearchParams();
  // The search is typed into its own state (every key counts) and copied to the address afterwards.
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const status = params.get('status') ?? 'active';
  const position = params.get('position') ?? '';
  const sortParam = params.get('sort');
  const sort = isCandidateSort(sortParam) ? sortParam : 'newest';
  const set = (key: string, value: string, fallback = '') =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value && value !== fallback) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );

  useEffect(() => {
    // Nothing to copy: writing the same address again could undo a filter chosen a moment ago.
    if ((params.get('q') ?? '') === q) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (q) next.set('q', q);
        else next.delete('q');
        return next;
      },
      { replace: true },
    );
  }, [q, params, setParams]);

  useEffect(() => {
    const controller = new AbortController();
    api<{ items: CandidateListItem[] }>(`${RECRUITMENT_API}&view=list&kind=${kind}`, { signal: controller.signal })
      .then((r) => setItems(r.items))
      .catch((e: Error) => e.name !== 'AbortError' && setError(e.message));
    return () => controller.abort();
  }, [kind]);

  const shown = useMemo(
    () =>
      sortCandidates(
        (items ?? []).filter(
        (c) =>
          matchesSearch(c, q) &&
          (kind === 'other' ||
            ((status === 'all' || (status === 'active' ? c.status !== 'hired' && c.status !== 'rejected' : c.status === status)) &&
              (!position || (position === NO_POSITION ? !c.positionId : c.positionId === position)))),
        ),
        sort,
      ),
    [items, q, status, position, kind, sort],
  );

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!items) return <Loading />;

  return (
    <div className="space-y-4">
      {kind === 'other' && (
        <p className="text-sm text-gray-500">
          E-mails to join@ that do not look like job applications (AI). They are deleted after {setup.settings.otherDays} days. If one is an application, open it and move it to Candidates.
        </p>
      )}
      <div className={`grid gap-3 ${kind === 'application' ? 'sm:grid-cols-2 lg:grid-cols-[1fr_auto_auto_auto]' : 'sm:grid-cols-[1fr_auto]'}`}>
        <div className="relative sm:col-span-2 lg:col-span-1">
          <Input
            enterKeyHint="search"
            aria-label="Search candidates"
            placeholder="Search by name, e-mail, phone, position or summary"
            leftIcon={<Search size={16} />}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="text-base sm:text-sm pr-9"
          />
          {q && (
            <button type="button" aria-label="Clear the search" onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:text-gray-700">
              <X size={16} />
            </button>
          )}
        </div>
        {kind === 'application' && (
          <>
            <Select aria-label="Status" value={status} onChange={(e) => set('status', e.target.value, 'active')} className="text-base sm:text-sm">
              <option value="active">In progress</option>
              <option value="all">All statuses</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </Select>
            <Select aria-label="Position" value={position} onChange={(e) => set('position', e.target.value)} className="text-base sm:text-sm">
              <option value="">All positions</option>
              <option value={NO_POSITION}>Spontaneous applications</option>
              {setup.positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                  {p.open ? '' : ' (closed)'}
                </option>
              ))}
            </Select>
          </>
        )}
        <Select aria-label="Sort" value={sort} onChange={(e) => set('sort', e.target.value, 'newest')} className="text-base sm:text-sm">
          {CANDIDATE_SORTS.filter((s) => kind === 'application' || (s !== 'rating' && s !== 'status')).map((s) => (
            <option key={s} value={s}>
              {CANDIDATE_SORT_LABELS[s]}
            </option>
          ))}
        </Select>
      </div>
      {items.length > 0 && (
        <p className="text-xs text-gray-500" aria-live="polite" data-testid="candidate-count">
          {shown.length === items.length ? `${items.length} ${items.length === 1 ? 'card' : 'cards'}` : `${shown.length} of ${items.length} cards`}
        </p>
      )}
      {!shown.length && <EmptyState card>{items.length ? 'No candidates match.' : kind === 'other' ? 'No other e-mails.' : 'No candidates yet. Applications from join@ appear here.'}</EmptyState>}
      {shown.length > 0 && (
        <ul className="bg-white rounded-xl shadow-sm border border-gray-100 divide-y divide-gray-100">
          {shown.map((c) => (
            <li key={c.id}>
              <Link to={`/recruitment/${c.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 sm:px-6 py-3 hover:bg-gray-50">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="flex items-center gap-2 font-medium text-gray-900">
                    <span className="truncate">{candidateName(c)}</span>
                    {c.applications > 1 && (
                      <span className="shrink-0 rounded bg-gray-100 px-1.5 text-xs font-medium text-gray-600" title={`${c.applications} applications`}>
                        ×{c.applications}
                      </span>
                    )}
                    <Stars value={c.rating} />
                  </p>
                  <p className="text-xs text-gray-500">
                    {c.positionTitle ?? (c.appliedFor ? `Applies for: ${c.appliedFor}` : 'Spontaneous application')} · {shortDate(c.receivedAt)}
                    {c.source === 'manual' ? ' · added by hand' : c.source === 'pracuj' ? ' · Pracuj.pl' : ''}
                  </p>
                  {c.headline && <p className="mt-0.5 text-xs text-gray-600 line-clamp-2">{c.headline}</p>}
                  {c.summaryState === 'pending' && (
                    <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-gray-500">
                      <Sparkles size={12} />
                      Summary in a moment
                    </p>
                  )}
                </div>
                <span className="inline-flex items-center gap-3 text-xs text-gray-500">
                  {c.fileCount > 0 && (
                    <span className="inline-flex items-center gap-1" title="Files">
                      <Paperclip size={14} />
                      {c.fileCount}
                    </span>
                  )}
                  {kind === 'application' && <StatusPill status={c.status} />}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
