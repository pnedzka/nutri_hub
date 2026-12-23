import { useMemo, useState } from 'react';
import { Search, UserPlus, X } from 'lucide-react';
import { GUESTS_MAX, type CalendarPerson } from '../../../shared/dashboard';
import { Input } from '../../components/Input';

const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').toLowerCase();

/**
 * "Invite people" in Add/Edit event (9.12.2026): people of the Intranet who see the company calendar. The chosen ones
 * are chips (× removes); typing a name lists the matches.
 */
export function GuestPicker({ people, value, onChange }: { people: CalendarPerson[]; value: string[]; onChange: (ids: string[]) => void }) {
  const [query, setQuery] = useState('');
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const matches = useMemo(() => {
    const q = fold(query.trim());
    if (!q) return [];
    return people.filter((p) => !value.includes(p.id) && fold(p.name).includes(q)).slice(0, 8);
  }, [people, query, value]);
  const add = (id: string) => {
    onChange([...value, id]);
    setQuery('');
  };

  return (
    <fieldset>
      <legend className="mb-1.5 text-xs font-semibold text-gray-500 uppercase tracking-wider">Invite people (optional)</legend>
      {value.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Invited">
          {value.map((id) => {
            const name = byId.get(id)?.name ?? 'Former user';
            return (
              <li key={id} className="inline-flex min-h-8 items-center gap-1 rounded-full bg-gray-100 pl-3 pr-1 text-sm text-gray-800">
                {name}
                <button
                  type="button"
                  aria-label={`Remove ${name}`}
                  onClick={() => onChange(value.filter((v) => v !== id))}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-gray-500 hover:bg-gray-200 pointer-coarse:h-11 pointer-coarse:w-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
                >
                  <X size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {value.length < GUESTS_MAX && (
        <Input
          id="event-guests"
          aria-label="Find a person to invite"
          placeholder="Type a name"
          autoComplete="off"
          leftIcon={<Search size={16} />}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (matches[0]) add(matches[0].id);
            }
          }}
        />
      )}
      {matches.length > 0 && (
        <ul className="mt-1 overflow-hidden rounded-lg border border-gray-100 bg-white" aria-label="Matching people">
          {matches.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => add(p.id)} className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm text-gray-800 hover:bg-gray-50 focus-visible:bg-gray-50 focus-visible:outline-none">
                <UserPlus size={14} className="text-gray-400" /> {p.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {query.trim() && !matches.length && <p className="mt-1 text-xs text-gray-500">No one else with this name sees the company calendar.</p>}
      <p className="mt-1 text-xs text-gray-500">They get a notification and an e-mail, see the event in their calendar and answer Going or Not going.</p>
    </fieldset>
  );
}
