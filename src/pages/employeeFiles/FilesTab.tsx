import { useState } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { completeness, filterPeople, FILTER_NAMES, FILTERS, type FileFilter, type FilePerson } from '../../../shared/employeeFiles.ts';
import { Card } from '../../components/Card';
import { Input } from '../../components/Input';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { chipClass } from '../../lib/chip';
import { useApi } from '../leave/useApi';
import { FILES_API } from './common';
import { ProblemPills } from './StatusPill';

/** Everyone with what their file lacks. The filter and search live in the address, so "back" keeps them. */
export function FilesTab() {
  const { data, error } = useApi<{ people: FilePerson[] }>(FILES_API);
  const [params, setParams] = useSearchParams();
  // Typed text stays here: the address follows a moment later and would lose quick letters.
  const [query, setQuery] = useState(() => params.get('q') ?? '');
  const filter = FILTERS.find((f) => f === params.get('show')) ?? 'all';
  const set = (key: string, value: string | null) => setParams((now) => {
    const next = new URLSearchParams(now);
    if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: true });
  const people = data?.people ?? [];
  const shown = filterPeople(people, filter, query);
  const count = (f: FileFilter) => filterPeople(people, f, query).length;

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Loading />;
  return (
    <div className="space-y-4">
      <Input id="files-search" type="search" aria-label="Search people" placeholder="Name, position, department…" leftIcon={<Search size={16} />} value={query} onChange={(e) => { setQuery(e.target.value); set('q', e.target.value.trim() || null); }} />
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show">
        {FILTERS.filter((f) => f !== 'left' || f === filter || people.some((p) => p.left)).map((f) => (
          <button key={f} type="button" className={chipClass(filter === f)} aria-pressed={filter === f} onClick={() => set('show', f === 'all' ? null : f)}>{FILTER_NAMES[f]} ({count(f)})</button>
        ))}
        <Link to="/team/files/requirements" className="link inline-flex items-center text-sm pointer-coarse:min-h-11 sm:ml-auto">Required documents</Link>
      </div>
      {!shown.length ? <EmptyState card>Nobody here.</EmptyState> : (
        <Card>
          <ul className="divide-y divide-gray-100">
            {shown.map((p) => {
              const { done, total } = completeness(p);
              return (
                <li key={p.id} aria-label={p.name}>
                  <Link to={`/team/files/${p.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#CC1F1F] sm:px-5">
                    <div className="min-w-0 flex-1 sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] sm:items-center sm:gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-gray-900 [overflow-wrap:anywhere]">{p.name}</p>
                        <p className="text-xs text-gray-500">{[p.jobTitle, p.department].filter(Boolean).join(' · ')}</p>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5 sm:mt-0"><ProblemPills person={p} /></div>
                      {!p.left && total > 0 && <p className="mt-1.5 whitespace-nowrap text-xs text-gray-500 sm:mt-0 sm:text-right">{done} of {total} valid</p>}
                    </div>
                    <ChevronRight size={16} className="shrink-0 text-gray-400" aria-hidden="true" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
