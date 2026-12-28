import { createContext, useContext } from 'react';
import { formatDay, formatDayPl } from '../../shared/format.ts';
import { fillIn, toPolish, type PolishKey } from '../../shared/polish.ts';

/** On inside Onboarding, which is in Polish (Paweł 28.12.2026); the rest of the Intranet is in English. */
export const PolishContext = createContext(false);

/**
 * Texts of a screen used both in Onboarding and elsewhere. `tr` takes the English text (the compiler checks that it has a
 * Polish one, shared/polish.ts), `trAny` a text known only while running (a server's message, a name from a list).
 */
export function useLang() {
  const polish = useContext(PolishContext);
  const trAny = (text: string) => (polish ? toPolish(text) : text);
  return {
    polish,
    tr: (text: PolishKey, vars?: Record<string, string | number>) => fillIn(trAny(text), vars),
    trAny,
    day: (iso: string) => (polish ? formatDayPl(iso) : formatDay(iso)),
  };
}

export type Tr = ReturnType<typeof useLang>['tr'];
