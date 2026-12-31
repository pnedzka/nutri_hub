import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { RECRUITMENT_API, sortCandidates, type CandidateListItem } from '../../../shared/recruitment.ts';
import { api } from '../../lib/api';
import { CandidateDetail } from './CandidateDetail';
import type { ListState } from './common';

const ARROW =
  'inline-flex min-h-11 items-center gap-1 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:hover:bg-white sm:min-h-9 pointer-coarse:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]';

/** A text is being written or a window is open: the card must not change under the person. */
const occupied = () => Boolean(document.querySelector('[role="dialog"]')) || [...document.querySelectorAll('textarea')].some((t) => t.value.trim());

/**
 * A candidate's card under a bar that stays in view: the rating and arrows to the previous and the next one (30.12.2026, Paweł's request). The order is the list
 * as it was when the card was opened (its search, filters and sort, kept in the browser's history), so a card does not
 * drop out of it when its status changes. A card opened from a link walks through all candidates, the newest first.
 */
export function CandidatePage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  // The card puts its rating into the bar; the bar itself stays while the next card loads.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const state = useLocation().state as ListState | null;
  const [all, setAll] = useState<string[]>([]);
  const fromList = Array.isArray(state?.ids);
  useEffect(() => {
    if (fromList) return;
    const controller = new AbortController();
    api<{ items: CandidateListItem[] }>(`${RECRUITMENT_API}&view=list&kind=application`, { signal: controller.signal })
      .then((r) => setAll(sortCandidates(r.items, 'newest').map((c) => c.id)))
      .catch(() => undefined); // The card works without the arrows.
    return () => controller.abort();
  }, [fromList]);

  const ids = fromList ? state!.ids : all;
  const at = ids.indexOf(id);
  const previous = at > 0 ? ids[at - 1] : undefined;
  const next = at >= 0 ? ids[at + 1] : undefined;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const to = e.key === 'ArrowLeft' ? previous : e.key === 'ArrowRight' ? next : undefined;
      if (!to || (e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (occupied()) return;
      navigate(`/recruitment/${to}`, { replace: true, state });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previous, next, state, navigate]);

  // Replacing the address: Back returns to the list, not through every card seen.
  const go = (to: string | undefined) => to && navigate(`/recruitment/${to}`, { replace: true, state });
  const shown = useRef(id);
  useEffect(() => {
    shown.current = id;
  }, [id]);
  // A rating opens the next candidate (31.12.2026, Paweł's request), unless the person has moved on or is writing.
  const rated = () => {
    if (!next || shown.current !== id || occupied()) return false;
    go(next);
    return true;
  };
  return (
    <div className="space-y-4">
      {/* Under the header of the Intranet, which stays in view too. */}
      <div className="sticky top-[calc(4.5rem+env(safe-area-inset-top))] z-20 flex min-h-15 items-center justify-between gap-2 rounded-xl border border-gray-100 bg-white px-2 py-2 shadow-sm sm:px-4">
      <div ref={setSlot} className="min-w-0" />
      {at >= 0 && ids.length > 1 && (
        <nav aria-label="Candidates in the list" className="flex items-center gap-1 sm:gap-2">
          <button type="button" className={ARROW} disabled={!previous} onClick={() => go(previous)} aria-label="Previous candidate" title="Previous candidate (←)">
            <ChevronLeft size={16} />
            <span className="hidden sm:inline">Previous</span>
          </button>
          <span className="min-w-16 text-center sm:min-w-20 text-sm text-gray-600 tabular-nums" aria-live="polite">
            {at + 1} of {ids.length}
          </span>
          <button type="button" className={ARROW} disabled={!next} onClick={() => go(next)} aria-label="Next candidate" title="Next candidate (→)">
            <span className="hidden sm:inline">Next</span>
            <ChevronRight size={16} />
          </button>
        </nav>
      )}
      </div>
      <CandidateDetail key={id} slot={slot} onRated={rated} />
    </div>
  );
}
