import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { CalendarItem, CalendarLabel } from '../../../shared/dashboard';
import { EventPeekCard } from './EventPeekCard';

/** How long the pointer rests on an event before its card shows (so that moving across the calendar shows nothing). */
const DELAY_MS = 300;
const GAP = 6;
const MARGIN = 8;
const PEEK_ID = 'calendar-event-peek';

/**
 * Only a mouse or a trackpad hovers. On a phone or a tablet a tap opens the event's details at once (1.12.2026), so the
 * card is not shown there: it would flash before the window.
 */
const canHover = () => typeof window !== 'undefined' && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;

/** Below the event, or above it when there is no room below; always inside the window. */
function place(anchor: DOMRect, card: { width: number; height: number }) {
  const below = anchor.bottom + GAP;
  const top = below + card.height + MARGIN <= window.innerHeight || anchor.top - GAP - card.height < MARGIN ? below : anchor.top - GAP - card.height;
  const left = Math.min(Math.max(anchor.left, MARGIN), window.innerWidth - card.width - MARGIN);
  return { top: Math.max(top, MARGIN), left: Math.max(left, MARGIN) };
}

/**
 * A card with the event's details when the mouse rests on it (or the keyboard reaches it) in the calendar widget and
 * the Calendar module (10.12.2026, owner's request). A click still opens the full details with Edit, Delete and the
 * answer to an invitation; on touch screens the tap does that alone. Private Google events have no title or
 * description, so the card cannot show them either.
 */
export function useEventPeek(labelOf: (item: CalendarItem) => CalendarLabel | undefined): {
  /** Props for the button of an event. */
  bind: (item: CalendarItem) => {
    onMouseEnter: (e: MouseEvent<HTMLElement>) => void;
    onMouseLeave: () => void;
    onFocus: (e: FocusEvent<HTMLElement>) => void;
    onBlur: () => void;
    'aria-describedby'?: string;
  };
  hide: () => void;
  peek: ReactNode;
} {
  const [shown, setShown] = useState<{ item: CalendarItem; anchor: HTMLElement } | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const card = useRef<HTMLDivElement>(null);

  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setShown(null);
    setPos(null);
  }, []);

  useLayoutEffect(() => {
    if (!shown || !card.current) return;
    setPos(place(shown.anchor.getBoundingClientRect(), card.current.getBoundingClientRect()));
  }, [shown]);

  // A scroll or Escape takes the card away; so does leaving the page.
  useEffect(() => {
    if (!shown) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && hide();
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
      window.removeEventListener('keydown', key);
    };
  }, [shown, hide]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const bind = (item: CalendarItem) => ({
    onMouseEnter: (e: MouseEvent<HTMLElement>) => {
      if (!canHover()) return;
      const anchor = e.currentTarget;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setShown({ item, anchor }), DELAY_MS);
    },
    onMouseLeave: hide,
    // The keyboard (Tab) shows it at once; a click's focus does not (the click opens the details).
    onFocus: (e: FocusEvent<HTMLElement>) => {
      if (e.currentTarget.matches(':focus-visible')) setShown({ item, anchor: e.currentTarget });
    },
    onBlur: hide,
    ...(shown?.item.id === item.id ? { 'aria-describedby': PEEK_ID } : {}),
  });

  const peek = shown
    ? createPortal(
        <div
          ref={card}
          id={PEEK_ID}
          role="tooltip"
          className="pointer-events-none fixed z-40 w-72 max-w-[calc(100vw-16px)] rounded-xl border border-gray-100 bg-white p-3 text-left text-sm shadow-lg"
          style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: 'hidden' }}
        >
          <EventPeekCard item={shown.item} label={labelOf(shown.item)} />
        </div>,
        document.body,
      )
    : null;

  return { bind, hide, peek };
}
