import { useEffect, useRef } from 'react';

/**
 * Shakes the element once (`field-shake` in index.css; none with reduced motion) whenever `trigger` changes to a
 * truthy value: a field with a new error, a form after a failed attempt. A counter as the trigger shakes again on the
 * same error.
 */
export function useShake<T extends HTMLElement>(trigger: unknown) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!trigger || !el) return;
    el.classList.remove('field-shake');
    void el.offsetWidth; // restart the animation
    el.classList.add('field-shake');
    const done = () => el.classList.remove('field-shake');
    el.addEventListener('animationend', done, { once: true });
    return () => el.removeEventListener('animationend', done);
  }, [trigger]);
  return ref;
}
