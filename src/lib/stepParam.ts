import { useCallback, useEffect, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';

/**
 * The step of a wizard, kept in the address (?step=team), so the browser's Back goes back a step. Other parameters
 * stay, so a wizard inside another one keeps its own step under another name; `null` is the first step.
 */
export function useStepParam(name: string): [string | null, (step: string | null) => void] {
  const [params, setParams] = useSearchParams();
  // The router shows a new address a moment later (a React transition). Until then the step just opened comes from here,
  // so another quick "Next" counts from it instead of repeating the step before.
  const { key: address } = useLocation();
  const [opened, setOpened] = useState<{ from: string; step: string | null } | null>(null);
  // The browser's Back and Forward may return to the address it was opened from: there the address decides again.
  useEffect(() => {
    const forget = () => setOpened(null);
    window.addEventListener('popstate', forget);
    return () => window.removeEventListener('popstate', forget);
  }, []);
  const open = useCallback(
    (step: string | null) => {
      setOpened({ from: address, step });
      setParams((before) => {
        const after = new URLSearchParams(before);
        if (step) after.set(name, step);
        else after.delete(name);
        return after;
      });
    },
    [address, name, setParams],
  );
  return [opened?.from === address ? opened.step : params.get(name), open];
}
