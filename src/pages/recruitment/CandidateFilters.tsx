import { useMemo } from 'react';
import { STATUSES, STATUS_LABELS, type CandidateListItem, type CandidateSource, type Position } from '../../../shared/recruitment.ts';
import {
  AREAS,
  AREA_LABELS,
  DAYS,
  FLAGS,
  FLAG_LABELS,
  LEVELS,
  MAX_LANGUAGES,
  NO_POSITION,
  RATINGS,
  RATING_LABELS,
  SOURCES,
  YEARS,
  languageOptions,
  type Area,
  type CandidateFilters,
  type LanguageFilter,
  type Level,
} from '../../../shared/recruitmentFilters.ts';
import { Select } from '../../components/Field';
import { chipClass } from '../../lib/chip';
import { MarkSign } from './ui';

// The filters of the candidate list (rules: shared/recruitmentFilters.ts). The status, the position
// and the rating are always in view; the rest is in a panel that opens under them.

interface Props {
  filters: CandidateFilters;
  onChange: (filters: CandidateFilters) => void;
}

const TEXT = 'text-base sm:text-sm';

export function StatusSelect({ filters, onChange }: Props) {
  return (
    <Select aria-label="Status" value={filters.status} onChange={(e) => onChange({ ...filters, status: e.target.value as CandidateFilters['status'] })} className={TEXT}>
      <option value="active">In progress</option>
      <option value="all">All statuses</option>
      {STATUSES.map((s) => (
        <option key={s} value={s}>
          {STATUS_LABELS[s]}
        </option>
      ))}
    </Select>
  );
}

export function PositionSelect({ filters, onChange, positions }: Props & { positions: Position[] }) {
  return (
    <Select aria-label="Position" value={filters.position} onChange={(e) => onChange({ ...filters, position: e.target.value })} className={TEXT}>
      <option value="">All positions</option>
      <option value={NO_POSITION}>Spontaneous applications</option>
      {positions.map((p) => (
        <option key={p.id} value={p.id}>
          {p.title}
          {p.open ? '' : ' (closed)'}
        </option>
      ))}
    </Select>
  );
}

/** The signs of the rating as filters: several at once show the candidates with any of them. */
export function RatingFilters({ filters, onChange }: Props) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by rating">
      {RATINGS.map((r) => {
        const on = filters.ratings.includes(r);
        return (
          <button key={r} type="button" aria-pressed={on} onClick={() => onChange({ ...filters, ratings: RATINGS.filter((x) => (x === r ? !on : filters.ratings.includes(x))) })} className={chipClass(on)}>
            {r !== 'none' && <MarkSign mark={r} />}
            {RATING_LABELS[r]}
          </button>
        );
      })}
    </div>
  );
}

const levelOption = (l: Level) => (l === 'native' ? 'Native' : l === 'C2' ? 'C2 or native' : `${l} or higher`);
const yearsText = (n: number) => `${n} ${n === 1 ? 'year' : 'years'}`;

export function FilterPanel({ filters, onChange, items }: Props & { items: CandidateListItem[] }) {
  const languages = useMemo(() => languageOptions(items), [items]);
  const set = (change: Partial<CandidateFilters>) => onChange({ ...filters, ...change });
  const setLanguage = (index: number, value: LanguageFilter | null) => {
    const next = [...filters.languages];
    if (value) next[index] = value;
    else next.splice(index, 1);
    set({ languages: next });
  };
  // The chosen languages and one empty row for the next.
  const rows: (LanguageFilter | null)[] = filters.languages.length < MAX_LANGUAGES ? [...filters.languages, null] : filters.languages;

  return (
    <section id="candidate-filters" aria-label="Filters" className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="min-w-0 space-y-2 sm:col-span-2 lg:col-span-1 lg:row-span-2">
          {rows.map((row, i) => (
            <div key={i} className="grid grid-cols-2 items-end gap-2">
              <Select
                id={`filter-language-${i}`}
                label={i ? undefined : 'Language'}
                aria-label={i ? `Language ${i + 1}` : undefined}
                value={row?.name ?? ''}
                onChange={(e) => setLanguage(i, e.target.value ? { name: e.target.value, level: row?.level ?? null } : null)}
                className={TEXT}
              >
                <option value="">{i ? 'And also…' : 'Any'}</option>
                {row && !languages.some((l) => l.name === row.name) && <option value={row.name}>{row.name}</option>}
                {languages
                  .filter((l) => l.name === row?.name || !filters.languages.some((x) => x.name === l.name))
                  .map((l) => (
                    <option key={l.name} value={l.name}>
                      {l.name} ({l.count})
                    </option>
                  ))}
              </Select>
              {row && (
                <Select
                  id={`filter-level-${i}`}
                  label={i ? undefined : 'Level'}
                  aria-label={i ? `Level ${i + 1}` : undefined}
                  value={row.level ?? ''}
                  onChange={(e) => setLanguage(i, { ...row, level: (e.target.value || null) as Level | null })}
                  className={TEXT}
                >
                  <option value="">Any level</option>
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {levelOption(l)}
                    </option>
                  ))}
                </Select>
              )}
            </div>
          ))}
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-2">
          <Select id="filter-from" label="Experience from" value={filters.minYears ?? ''} onChange={(e) => set({ minYears: e.target.value ? Number(e.target.value) : null })} className={TEXT}>
            <option value="">Any</option>
            {YEARS.map((n) => (
              <option key={n} value={n} disabled={filters.maxYears !== null && n > filters.maxYears}>
                {yearsText(n)}
              </option>
            ))}
          </Select>
          <Select id="filter-to" label="Up to" value={filters.maxYears ?? ''} onChange={(e) => set({ maxYears: e.target.value ? Number(e.target.value) : null })} className={TEXT}>
            <option value="">Any</option>
            {YEARS.map((n) => (
              <option key={n} value={n} disabled={filters.minYears !== null && n < filters.minYears}>
                {yearsText(n)}
              </option>
            ))}
          </Select>
        </div>
        <Select id="filter-area" label="Place" value={filters.area ?? ''} onChange={(e) => set({ area: (e.target.value || null) as Area | null })} className={TEXT}>
          <option value="">Any</option>
          {AREAS.map((a) => (
            <option key={a} value={a}>
              {AREA_LABELS[a]}
            </option>
          ))}
        </Select>
        <div className="grid min-w-0 grid-cols-2 gap-2">
          <Select id="filter-source" label="Source" value={filters.source ?? ''} onChange={(e) => set({ source: (e.target.value || null) as CandidateSource | null })} className={TEXT}>
            <option value="">Any</option>
            {Object.entries(SOURCES).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Select>
          <Select id="filter-days" label="Applied" value={filters.days ?? ''} onChange={(e) => set({ days: e.target.value ? Number(e.target.value) : null })} className={TEXT}>
            <option value="">Any time</option>
            {DAYS.map((d) => (
              <option key={d} value={d}>
                Last {d} days
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {FLAGS.map((flag) => {
          const on = filters.flags.includes(flag);
          return (
            <button key={flag} type="button" aria-pressed={on} onClick={() => set({ flags: on ? filters.flags.filter((f) => f !== flag) : [...filters.flags, flag] })} className={chipClass(on)}>
              {FLAG_LABELS[flag]}
            </button>
          );
        })}
      </div>
      <p className="mt-3 text-xs text-gray-500">Languages, experience and place come from the AI summary of the CV. A candidate whose CV does not give them is left out when you filter by them.</p>
    </section>
  );
}
