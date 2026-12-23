import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollRow } from './ScrollRow';

/** One part of a long page; SectionNav lists it under its label. It stays out of the list while it shows nothing. */
export function PageSection({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <section id={`part-${id}`} data-section={label} className="scroll-mt-36 space-y-6 empty:hidden lg:scroll-mt-24">
      {children}
    </section>
  );
}

/**
 * A long page of cards (My profile, User management → Edit) with a list of its parts that stays in view: at the side
 * on a computer, a row under the top bar on smaller screens (review of the views, 23.12.2026, K4 and K6).
 */
export function SectionNav({ label, children }: { label: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [parts, setParts] = useState<{ id: string; label: string }[]>([]);
  const [current, setCurrent] = useState('');

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const sections = () => [...el.querySelectorAll<HTMLElement>('[data-section]')].filter((s) => s.offsetHeight > 0);
    const read = () => {
      const list = sections().map((s) => ({ id: s.id, label: s.dataset.section ?? '' }));
      setParts((old) => (JSON.stringify(old) === JSON.stringify(list) ? old : list));
      mark();
    };
    // The part under the top bar; at the end of the page the last one, which may be too short to get there.
    const mark = () => {
      const all = sections();
      const end = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      const at = end && window.scrollY > 0 ? all[all.length - 1] : (all.filter((s) => s.getBoundingClientRect().top <= 160).pop() ?? all[0]);
      setCurrent(at?.id ?? '');
    };
    const resize = new ResizeObserver(read);
    resize.observe(el);
    window.addEventListener('scroll', mark, { passive: true });
    read();
    return () => {
      resize.disconnect();
      window.removeEventListener('scroll', mark);
    };
  }, []);

  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  return (
    <div className="lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-8">
      {parts.length > 1 ? (
        <nav aria-label={label} className="sticky top-16 z-20 -mx-4 mb-4 border-b border-gray-200 bg-[#F5F5F5] sm:mx-0 lg:top-24 lg:mb-0 lg:self-start lg:border-0">
          <ScrollRow watch={current}>
            <div className="flex gap-1 px-4 sm:px-0 lg:flex-col">
              {parts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-current={current === p.id ? 'true' : undefined}
                  onClick={() => go(p.id)}
                  className={`inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-left text-sm font-medium lg:min-h-9 lg:border-b-0 lg:border-l-2 pointer-coarse:min-h-11 ${
                    current === p.id ? 'border-[#CC1F1F] text-gray-900' : 'border-transparent text-gray-500 hover:text-gray-800'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </ScrollRow>
        </nav>
      ) : (
        <div className="hidden lg:block" />
      )}
      <div ref={box} className="min-w-0 space-y-6">{children}</div>
    </div>
  );
}
