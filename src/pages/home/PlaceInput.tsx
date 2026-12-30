import { useEffect, useId, useRef, useState } from 'react';
import { MapPin } from 'lucide-react';
import { searchPlaces } from './places';

/** "Place": free text with address suggestions from the map (places.ts) as the person types. */
export function PlaceInput({ id, label, value, maxLength, required, onChange }: { id: string; label: string; value: string; maxLength: number; required?: boolean; onChange: (value: string) => void }) {
  const [options, setOptions] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = useRef(false);
  const listId = useId();

  useEffect(() => {
    if (!typed.current || value.trim().length < 3) {
      setOptions([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchPlaces(value, controller.signal).then(
        (found) => {
          setOptions(found);
          setActive(-1);
        },
        () => setOptions([]),
      );
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [value]);

  const choose = (place: string) => {
    typed.current = false;
    onChange(place.slice(0, maxLength));
    setOpen(false);
    setOptions([]);
  };
  const shown = open && options.length > 0;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-semibold text-gray-500 uppercase tracking-wider">{label}</label>
      <div className="relative">
        <MapPin size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input
          id={id}
          role="combobox"
          aria-expanded={shown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          maxLength={maxLength}
          required={required}
          placeholder="Address or place, e.g. a hotel or an office"
          value={value}
          onChange={(e) => {
            typed.current = true;
            setOpen(true);
            onChange(e.target.value);
          }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (!shown) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setActive((i) => (i + step + options.length) % options.length);
            } else if (e.key === 'Enter' && active >= 0) {
              e.preventDefault();
              choose(options[active]);
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              setOpen(false);
            }
          }}
          className="w-full min-h-11 rounded-lg border border-gray-200 bg-white py-2.5 pl-10 pr-3 text-sm text-gray-900 placeholder:text-gray-400 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-[#CC1F1F]"
        />
        {shown && (
          <ul id={listId} role="listbox" aria-label="Suggested places" className="absolute left-0 right-0 top-full z-20 mt-1 max-h-60 overflow-auto rounded-lg border border-gray-100 bg-white py-1 shadow-lg">
            {options.map((place, i) => (
              <li
                key={place}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(place);
                }}
                className={`flex min-h-11 cursor-pointer items-center gap-2 px-3 py-2 text-sm ${i === active ? 'bg-gray-50 text-[#CC1F1F]' : 'text-gray-800 hover:bg-gray-50'}`}
              >
                <MapPin size={14} className="shrink-0 text-gray-400" />
                <span className="min-w-0">{place}</span>
              </li>
            ))}
            <li role="presentation" className="px-3 pb-1 pt-1.5 text-xs text-gray-500">Suggestions: © OpenStreetMap contributors</li>
          </ul>
        )}
      </div>
    </div>
  );
}
