import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { HomeWidgetId } from '../../../shared/homeLayout';

// Dragging the tiles of /customize with a mouse, a finger or a pen. The tiles make room while the pointer moves, a
// label follows it, and near the top or bottom of the screen the page scrolls by itself. Places are read from offset*
// (where a tile belongs), not from the screen, so a tile still sliding to its place is not taken for another one.

const EDGE = 90;

interface Drag {
  id: HomeWidgetId;
  x: number;
  y: number;
}

export function useTileDrag(onMove: (id: HomeWidgetId, target: HomeWidgetId, after: boolean) => void, onDrop: () => void) {
  const tiles = useRef(new Map<HomeWidgetId, HTMLElement>());
  const [drag, setDrag] = useState<Drag | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const callbacks = useRef({ onMove, onDrop });
  useEffect(() => {
    callbacks.current = { onMove, onDrop };
  });

  const register = useCallback((id: HomeWidgetId) => (element: HTMLElement | null) => {
    if (element) tiles.current.set(id, element);
    else tiles.current.delete(id);
  }, []);

  const dragged = drag?.id ?? null;
  useEffect(() => {
    if (!dragged) return;
    // The tile just swapped with: it must be left before it counts again, or two tiles would swap back and forth.
    let last: HomeWidgetId | null = null;
    let frame = 0;
    const step = () => {
      frame = requestAnimationFrame(step);
      const { x, y } = pointer.current;
      if (y < EDGE) window.scrollBy(0, -10);
      else if (y > window.innerHeight - EDGE) window.scrollBy(0, 10);
      const mine = tiles.current.get(dragged);
      const board = mine?.offsetParent?.getBoundingClientRect();
      if (!mine || !board) return;
      const px = x - board.left;
      const py = y - board.top;
      const over = [...tiles.current].find(([, el]) => px >= el.offsetLeft && px <= el.offsetLeft + el.offsetWidth && py >= el.offsetTop && py <= el.offsetTop + el.offsetHeight);
      if (!over || over[0] === dragged) {
        last = null;
        return;
      }
      const [target, el] = over;
      if (target === last) return;
      const beside = el.offsetLeft >= mine.offsetLeft + mine.offsetWidth || el.offsetLeft + el.offsetWidth <= mine.offsetLeft;
      const lower = py > el.offsetTop + el.offsetHeight / 2;
      // In the same column the tile moves once the pointer is past the middle of the other one.
      if (!beside && lower !== el.offsetTop > mine.offsetTop) return;
      last = target;
      callbacks.current.onMove(dragged, target, beside ? lower : el.offsetTop > mine.offsetTop);
    };
    const move = (e: PointerEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY };
      setDrag({ id: dragged, x: e.clientX, y: e.clientY });
    };
    const end = () => {
      setDrag(null);
      callbacks.current.onDrop();
    };
    frame = requestAnimationFrame(step);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, [dragged]);

  const start = (id: HomeWidgetId) => (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    pointer.current = { x: e.clientX, y: e.clientY };
    setDrag({ id, x: e.clientX, y: e.clientY });
  };
  return { drag, start, register, tiles };
}

/** Tiles slide to their new places instead of jumping (not with "reduce motion"). `order` changes when they move. */
export function useSlide(tiles: React.RefObject<Map<HomeWidgetId, HTMLElement>>, order: string) {
  const places = useRef(new Map<HomeWidgetId, { left: number; top: number }>());
  useLayoutEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const now = new Map([...tiles.current].map(([id, el]) => [id, { left: el.offsetLeft, top: el.offsetTop }]));
    for (const [id, place] of now) {
      const old = places.current.get(id);
      if (still || !old || (old.left === place.left && old.top === place.top)) continue;
      tiles.current.get(id)!.animate([{ transform: `translate(${old.left - place.left}px, ${old.top - place.top}px)` }, { transform: 'none' }], { duration: 180, easing: 'ease-out' });
    }
    places.current = now;
  }, [tiles, order]);
}
