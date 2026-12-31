import { useEffect, useMemo, useState } from 'react';
import { Paperclip, Search, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CANDIDATE_SORTS,
  CANDIDATE_SORT_LABELS,
  candidateName,
  isCandidateSort,
  matchesSearch,
  sortCandidates,
  type CandidateKind,
  type CandidateListItem,
  type CandidateSort,
} from '../../../shared/recruitment.ts';
import { NO_FILTERS, activeFilters, matchesFilters, readFilters, writeFilters } from '../../../shared/recruitmentFilters.ts';
import { Select } from '../../components/Field';
import { Input } from '../../components/Input';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { chipClass } from '../../lib/chip';
import { shortDate } from '../contracts/common';
import { FilterPanel, PositionSelect, RatingFilters, StatusSelect } from './CandidateFilters';
import { RECRUITMENT_API, useSetup, type ListState } from './common';
import { Mark, StatusPill } from './ui';

/** Candidates (applications) or other e-mails to join@ with a live search, filters and a sort; all kept in the address, so going back keeps them. */
export function CandidateList({ kind }: { kind: CandidateKind }) {
  const { setup } = useSetup();
  const [items, setItems] = useState<CandidateListItem[] | null>(null);
  const [error, setError] = useState('');
  const [params, setParams] = useSearchParams();
  // The choices live in their own state (every key and every quick second choice counts) and are copied to the address.
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [filters, setFilters] = useState(() => readFilters(params));
  const [sort, setSort] = useState<CandidateSort>(() => {
    const value = params.get('sort');
    return isCandidateSort(value) ? value : 'newest';
  });
  const [open, setOpen] = useState(false);
  const chips = activeFilters(filters);

  useEffect(() => {
    const next = writeFilters(params, filters);
    if (q) next.set('q', q);
    else next.delete('q');
    if (sort !== 'newest') next.set('sort', sort);
    else next.delete('sort');
    next.sort();
    const now = new URLSearchParams(params);
    now.sort();
    if (next.toString() !== now.toString()) setParams(next, { replace: true });
  }, [q, filters, sort, params, setParams]);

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
        (items ?? []).filter((c) => matchesSearch(c, q) && (kind === 'other' || matchesFilters(c, filters))),
        sort,
      ),
    [items, q, filters, kind, sort],
  );

  // For the arrows on a card: the same cards in the same order, and the way back to this very list.
  const state: ListState = { ids: shown.map((c) => c.id), search: params.toString() };

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!items) return <Loading />;

  return (
    <div className="space-y-4">
      {kind === 'other' && (
        <p className="text-sm text-gray-500">
          E-mails to join@ that do not look like job applications (AI). They are deleted after {setup.settings.otherDays} days. If one is an application, open it and move it to Candidates.
        </p>
      )}
      {/* By the room of the list, not of the window: the side menu takes some, and a position's name can be long. */}
      <div className="@container">
        <div className={`grid gap-3 ${kind === 'application' ? 'grid-cols-2 @2xl:grid-cols-[auto_minmax(0,1fr)_auto_auto]' : '@lg:grid-cols-[1fr_auto]'}`}>
          <div className={`relative min-w-0 ${kind === 'application' ? 'col-span-2 @2xl:col-span-4' : ''}`}>
            <Input
              enterKeyHint="search"
              aria-label="Search candidates"
              placeholder="Name, phone, town, skill…"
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
              <StatusSelect filters={filters} onChange={setFilters} />
              <PositionSelect filters={filters} onChange={setFilters} positions={setup.positions} />
            </>
          )}
          <Select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as CandidateSort)} className="text-base sm:text-sm">
            {CANDIDATE_SORTS.filter((s) => kind === 'application' || (s !== 'rating' && s !== 'status')).map((s) => (
              <option key={s} value={s}>
                {CANDIDATE_SORT_LABELS[s]}
              </option>
            ))}
          </Select>
          {kind === 'application' && (
            <button type="button" aria-expanded={open} aria-controls="candidate-filters" onClick={() => setOpen(!open)} className={`${chipClass(open || chips.length > 0)} justify-center rounded-lg! min-h-11!`}>
              <SlidersHorizontal size={16} />
              {chips.length ? `Filters (${chips.length})` : 'Filters'}
            </button>
          )}
        </div>
      </div>
      {kind === 'application' && <RatingFilters filters={filters} onChange={setFilters} />}
      {kind === 'application' && open && <FilterPanel filters={filters} onChange={setFilters} items={items} />}
      {kind === 'application' && chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filters in use">
          {chips.map((c) => (
            <button key={c.key} type="button" aria-label={`Remove the filter: ${c.label}`} onClick={() => setFilters(c.without)} className={chipClass(true)}>
              {c.label}
              <X size={14} />
            </button>
          ))}
          <button type="button" onClick={() => setFilters({ ...NO_FILTERS, status: filters.status, position: filters.position })} className="link min-h-9 px-1 text-sm pointer-coarse:min-h-11">
            Clear filters
          </button>
        </div>
      )}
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
              <Link to={`/recruitment/${c.id}`} state={state} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 sm:px-6 py-3 hover:bg-gray-50">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="flex items-center gap-2 font-medium text-gray-900">
                    <span className="truncate">{candidateName(c)}</span>
                    {c.applications > 1 && (
                      <span className="shrink-0 rounded bg-gray-100 px-1.5 text-xs font-medium text-gray-600" title={`${c.applications} applications`}>
                        ×{c.applications}
                      </span>
                    )}
                    <Mark value={c.rating} />
                  </p>
                  <p className="text-xs text-gray-500">
                    {c.positionTitle ?? (c.appliedFor ? `Applies for: ${c.appliedFor}` : 'Spontaneous application')} · {shortDate(c.receivedAt)}
                    {c.source === 'manual' ? ' · added by hand' : c.source === 'pracuj' ? ' · Pracuj.pl' : ''}
                  </p>
                  {(c.location || c.yearsExperience !== null || c.languages.length > 0) && (
                    <p className="text-xs text-gray-500">{[c.location, c.yearsExperience !== null && `${c.yearsExperience} ${c.yearsExperience === 1 ? 'year' : 'years'} of experience`, c.languages.join(', ')].filter(Boolean).join(' · ')}</p>
                  )}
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
