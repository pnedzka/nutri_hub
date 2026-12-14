import { useEffect, useMemo, useState } from 'react';
import { Paperclip, Search, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { STATUSES, STATUS_LABELS, candidateName, matchesSearch, type CandidateKind, type CandidateListItem } from '../../../shared/recruitment.ts';
import { Select } from '../../components/Field';
import { Input } from '../../components/Input';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { shortDate } from '../contracts/common';
import { RECRUITMENT_API, useSetup } from './common';
import { Stars, StatusPill } from './ui';

const NO_POSITION = 'none';

/** Candidates (applications) or other e-mails to join@, newest first, with a search and filters. */
export function CandidateList({ kind }: { kind: CandidateKind }) {
  const { setup } = useSetup();
  const [items, setItems] = useState<CandidateListItem[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('active');
  const [position, setPosition] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api<{ items: CandidateListItem[] }>(`${RECRUITMENT_API}&view=list&kind=${kind}`, { signal: controller.signal })
      .then((r) => setItems(r.items))
      .catch((e: Error) => e.name !== 'AbortError' && setError(e.message));
    return () => controller.abort();
  }, [kind]);

  const shown = useMemo(
    () =>
      (items ?? []).filter(
        (c) =>
          matchesSearch(c, q) &&
          (kind === 'other' ||
            ((status === 'all' || (status === 'active' ? c.status !== 'hired' && c.status !== 'rejected' : c.status === status)) &&
              (!position || (position === NO_POSITION ? !c.positionId : c.positionId === position)))),
      ),
    [items, q, status, position, kind],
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
      <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
        <Input aria-label="Search candidates" placeholder="Search by name, e-mail, phone, position or summary" leftIcon={<Search size={16} />} value={q} onChange={(e) => setQ(e.target.value)} className="text-base sm:text-sm" />
        {kind === 'application' && (
          <>
            <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="text-base sm:text-sm">
              <option value="active">In progress</option>
              <option value="all">All statuses</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </Select>
            <Select aria-label="Position" value={position} onChange={(e) => setPosition(e.target.value)} className="text-base sm:text-sm">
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
      </div>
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
                    {c.source === 'manual' ? ' · added by hand' : ''}
                  </p>
                  {c.headline && <p className="mt-0.5 text-xs text-gray-600 line-clamp-2">{c.headline}</p>}
                  {c.summaryState === 'pending' && (
                    <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-gray-400">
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
