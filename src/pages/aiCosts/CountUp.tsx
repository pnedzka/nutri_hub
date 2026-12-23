import { useEffect, useRef, useState } from 'react';
import { animate, useReducedMotion } from 'motion/react';

/** A number that runs to its value: from zero when it appears, from the old value when it changes. */
export function CountUp({ value, format }: { value: number; format: (value: number) => string }) {
  const still = useReducedMotion();
  const from = useRef(0);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (still) return;
    const run = animate(from.current, value, {
      duration: 1.1,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => {
        from.current = v;
        setShown(v);
      },
      onComplete: () => setShown(value),
    });
    return () => run.stop();
  }, [value, still]);
  // Screen readers get the real number at once.
  return (
    <>
      <span aria-hidden="true">{format(still ? value : shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </>
  );
}
