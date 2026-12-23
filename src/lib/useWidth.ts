import { useLayoutEffect, useRef, useState } from 'react';

/**
 * The chart's width in CSS pixels, so the drawing uses the real width and the 11 px labels stay 11 px on a phone
 * (a fixed viewBox scaled down to a phone made them unreadable).
 */
export function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(Math.round(el.clientWidth), 260));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}
