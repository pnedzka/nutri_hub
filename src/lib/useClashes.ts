import { useEffect, useState } from 'react';
import type { ConflictCheck } from '../../shared/calendarConflicts';

/**
 * Asks for the clashes again (after a short pause) whenever `key` changes; null = not enough to ask yet. `checking` is
 * true from the change until the answer, so a form does not save on an old answer.
 */
export function useClashes(key: string | null, ask: () => Promise<ConflictCheck>): { check: ConflictCheck | null; checking: boolean } {
  const [state, setState] = useState<{ key: string | null; check: ConflictCheck | null }>({ key: null, check: null });
  useEffect(() => {
    if (key === null) return;
    let live = true;
    const timer = setTimeout(() => {
      ask()
        .then((check) => live && setState({ key, check }))
        // Not checked: the form says so and still saves (the server refuses what must not be saved).
        .catch(() => live && setState({ key, check: null }));
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (key === null) return { check: null, checking: false };
  // The last answer stays on screen while the next one is on its way.
  return { check: state.check, checking: state.key !== key };
}
