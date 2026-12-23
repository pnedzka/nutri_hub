import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLocation } from 'react-router-dom';

/**
 * A row that scrolls sideways on narrow screens (module tabs, filter chips).
 * An arrow over a soft fade shows that there is more on that side; a tap on it scrolls there. The
 * active item (aria-current="page" or aria-pressed="true") is scrolled into view.
 */
export function ScrollRow({ className = '', children, watch }: { className?: string; children: ReactNode; watch?: unknown }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const { pathname } = useLocation();

  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    const update = () => {
      const left = row.scrollLeft > 1;
      const right = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
      setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
    };
    update();
    row.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(row);
    return () => {
      row.removeEventListener('scroll', update);
      observer?.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    const row = ref.current;
    const active = row?.querySelector<HTMLElement>('[aria-current="page"], [aria-pressed="true"]');
    if (!row || !active || row.scrollWidth <= row.clientWidth) return;
    const start = active.offsetLeft - row.offsetLeft;
    const end = start + active.offsetWidth;
    if (start < row.scrollLeft || end > row.scrollLeft + row.clientWidth) {
      row.scrollLeft = Math.max(0, start - (row.clientWidth - active.offsetWidth) / 2);
    }
  }, [pathname, watch]);

  return (
    <div className="relative">
      <div ref={ref} className={`overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`}>
        {children}
      </div>
      {/* For fingers and the mouse only: the keyboard and screen readers go through the items themselves. */}
      {(['left', 'right'] as const).map((side) => (
        <div
          key={side}
          aria-hidden
          data-testid={side === 'right' ? 'scroll-more' : 'scroll-back'}
          onClick={() => ref.current?.scrollBy({ left: (side === 'right' ? 0.7 : -0.7) * ref.current.clientWidth, behavior: 'smooth' })}
          className={`absolute inset-y-0 flex w-12 cursor-pointer items-center from-[#F5F5F5] from-50% to-transparent transition-opacity ${
            side === 'right' ? 'right-0 justify-end bg-gradient-to-l pr-1' : 'left-0 justify-start bg-gradient-to-r pl-1'
          } ${edges[side] ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        >
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 shadow-sm">
            {side === 'right' ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
          </span>
        </div>
      ))}
    </div>
  );
}
