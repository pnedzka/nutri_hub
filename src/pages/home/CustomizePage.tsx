import { useEffect, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { ArrowDown, ArrowUp, CalendarDays, FileSignature, Gauge, GripVertical, KeyRound, Medal, Newspaper, Plus, RotateCcw, SlidersHorizontal, Target, Trophy, Truck, UserRoundSearch, X, type LucideIcon } from 'lucide-react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  arrange,
  defaultLayout,
  moveBy,
  moveNextTo,
  resolveLayout,
  SIZE_LABELS,
  widgetInfo,
  type Device,
  type HomeLayout,
  type HomeWidgetId,
  type Placed,
  type Size,
} from '../../../shared/homeLayout';
import { Button } from '../../components/Button';
import { PageHeader } from '../../components/PageHeader';
import { ErrorNote, Loading } from '../../components/States';
import { useAuth } from '../../lib/auth';
import { chipClass } from '../../lib/chip';
import { useDevice, useHomeLayouts, useHomeWidgets } from '../../lib/homeLayout';
import { usePeople } from '../../lib/people';
import { useToast } from '../../lib/toast';
import { useSlide, useTileDrag } from './useTileDrag';

const ICONS: Record<HomeWidgetId, LucideIcon> = {
  'door-codes': KeyRound,
  news: Newspaper,
  team: Gauge,
  recruitment: UserRoundSearch,
  results: Target,
  contest: Medal,
  contracts: FileSignature,
  deliveries: Truck,
  leaderboard: Trophy,
  calendar: CalendarDays,
};

const DEVICE_NAMES: Record<Device, string> = { phone: 'phone', tablet: 'tablet', desktop: 'computer' };
const OTHERS: Record<Device, string> = { phone: 'tablet and computer', tablet: 'phone and computer', desktop: 'phone and tablet' };

/**
 * Arranging one's home page (Paweł 30.12.2026): add, remove and move widgets, separately for phones, tablets and
 * computers. The widgets are small tiles in the places they have on the page, so the whole page fits on a phone.
 * Every step works by dragging, with the arrows and from the keyboard.
 */
export function CustomizePage() {
  const user = useAuth((s) => s.user);
  const device = useDevice();
  const widgets = useHomeWidgets();
  // The department decides which widgets there are, so wait for the profile.
  const ready = usePeople((s) => Boolean(s.people || s.error));
  const { userId, layouts, loaded, error, load } = useHomeLayouts();
  const id = user?.id;
  useEffect(() => {
    if (id) void load(id);
  }, [load, id]);
  if (!user) return null;
  const header = (
    <PageHeader title="Customize home page" icon={SlidersHorizontal}>
      Drag the widgets, or use the arrows. Each kind of screen has its own layout; this is the one for your {DEVICE_NAMES[device]}.
    </PageHeader>
  );
  if (ready && widgets.length === 0) return <Navigate to="/" replace />;
  const known = ready && loaded && userId === id;
  return (
    <div className="space-y-6">
      {header}
      {known ? (
        // A window that becomes another kind of screen (a turned tablet) opens that screen's layout.
        <Editor key={device} device={device} userId={user.id} widgets={widgets} saved={resolveLayout(layouts?.[device], widgets)} />
      ) : error ? (
        <>
          <ErrorNote>{error}</ErrorNote>
          <Button type="button" variant="secondary" onClick={() => void load(user.id)}>Try again</Button>
        </>
      ) : (
        <Loading />
      )}
    </div>
  );
}

/** Where each tile stands in the three columns of a computer's page (rows of tiles, not of widgets). */
function gridPlaces(shown: Placed[]): Map<HomeWidgetId, CSSProperties> {
  const places = new Map<HomeWidgetId, CSSProperties>();
  let row = 1;
  for (const { left, right } of arrange(shown)) {
    const wideLeft = left[0].size === 'wide';
    const put = (list: Placed[], column: string) => list.forEach((p, i) => places.set(p.id, { gridColumn: column, gridRow: row + i }));
    if (!right.length) put(left, '1 / 4');
    else {
      put(left, wideLeft ? '1 / 3' : '1 / 2');
      put(right, wideLeft ? '3 / 4' : '2 / 4');
    }
    row += Math.max(left.length, right.length);
  }
  return places;
}

const iconButton =
  'inline-flex h-9 w-9 pointer-coarse:h-11 pointer-coarse:w-11 max-sm:h-11 max-sm:w-10 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900 aria-disabled:cursor-default aria-disabled:text-gray-300 aria-disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]';

function Editor({ device, userId, widgets, saved }: { device: Device; userId: string; widgets: HomeWidgetId[]; saved: HomeLayout }) {
  const toast = useToast();
  const navigate = useNavigate();
  const save = useHomeLayouts((s) => s.save);
  const [{ shown, hidden }, setLayout] = useState(saved);
  const [everywhere, setEverywhere] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  // While dragging, the tiles keep their order in the page's code and only their places change: moving the element
  // under the finger would end the touch on some phones.
  const [frozen, setFrozen] = useState<HomeWidgetId[] | null>(null);
  const columns = device === 'desktop';

  const setShown = (change: (shown: Placed[]) => Placed[]) => setLayout((l) => ({ ...l, shown: change(l.shown) }));
  const { drag, start, register, tiles } = useTileDrag(
    (id, target, after) => setShown((list) => moveNextTo(list, id, target, after)),
    () => setFrozen(null),
  );
  useSlide(tiles, JSON.stringify(shown));

  const step = (id: HomeWidgetId, by: -1 | 1) => {
    const next = moveBy(shown, id, by, columns);
    if (next === shown) return;
    setLayout({ shown: next, hidden });
    setSaid(`${widgetInfo(id).title}: place ${next.findIndex((p) => p.id === id) + 1} of ${next.length}`);
  };
  const remove = (id: HomeWidgetId) => {
    setLayout({ shown: shown.filter((p) => p.id !== id), hidden: [...hidden, id] });
    setSaid(`${widgetInfo(id).title} removed`);
  };
  const add = (id: HomeWidgetId) => {
    const usual = defaultLayout(widgets).shown.find((p) => p.id === id) ?? { id, size: widgetInfo(id).size };
    setLayout({ shown: [...shown, usual], hidden: hidden.filter((h) => h !== id) });
    setSaid(`${widgetInfo(id).title} added at the end`);
  };
  const resize = (id: HomeWidgetId, size: Size) => setShown((list) => list.map((p) => (p.id === id ? { ...p, size } : p)));
  const usual = defaultLayout(widgets);
  const isUsual = JSON.stringify({ shown, hidden }) === JSON.stringify(usual);

  const store = async () => {
    setBusy(true);
    try {
      // The usual page is stored as "no layout", so later changes to it reach this person too.
      await save(userId, { device, layout: isUsual ? null : { shown, hidden }, everywhere });
      toast.success('Home page saved');
      navigate('/');
    } catch (error) {
      toast.error('Could not save the home page', (error as Error).message);
      setBusy(false);
    }
  };

  const places = columns ? gridPlaces(shown) : new Map(shown.map((p, i) => [p.id, { gridRow: i + 1 } as CSSProperties]));
  const inOrder = frozen ? frozen.flatMap((id) => shown.find((p) => p.id === id) ?? []) : shown;

  return (
    <>
      {shown.length ? (
        <ul aria-label="Widgets on your home page" className={`relative grid gap-3 ${columns ? 'grid-cols-3' : 'grid-cols-1'}`}>
          {inOrder.map((placed) => (
            <Tile
              key={placed.id}
              placed={placed}
              style={places.get(placed.id)}
              columns={columns}
              dragging={drag?.id === placed.id}
              canUp={moveBy(shown, placed.id, -1, columns) !== shown}
              canDown={moveBy(shown, placed.id, 1, columns) !== shown}
              register={register(placed.id)}
              onGrab={(e) => {
                if (e.button !== 0) return;
                setFrozen(shown.map((p) => p.id));
                start(placed.id)(e);
              }}
              onStep={(by) => step(placed.id, by)}
              onRemove={() => remove(placed.id)}
              onSize={(size) => resize(placed.id, size)}
            />
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border border-dashed border-gray-300 px-5 py-8 text-center text-sm text-gray-600">No widgets on the page. Add some below.</p>
      )}

      <section aria-labelledby="add-widgets">
        <h2 id="add-widgets" className="mb-3 text-xs font-semibold uppercase tracking-wider text-gray-500">Add widgets</h2>
        {hidden.length ? (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {hidden.map((id) => {
              const { title, about } = widgetInfo(id);
              const Icon = ICONS[id];
              return (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => add(id)}
                    aria-label={`Add ${title}`}
                    className="flex h-full w-full items-center gap-3 rounded-xl border border-dashed border-gray-300 px-4 py-3 text-left hover:border-[#CC1F1F]/40 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
                  >
                    <Icon size={18} className="shrink-0 text-gray-500" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-gray-900">{title}</span>
                      <span className="block text-xs text-gray-500">{about}</span>
                    </span>
                    <Plus size={18} className="shrink-0 text-[#CC1F1F]" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-gray-500">Every widget you have access to is on the page. Removed ones wait here.</p>
        )}
      </section>

      <div className="sticky bottom-0 z-10 -mx-4 border-t border-gray-200 bg-white/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur sm:mx-0 sm:rounded-xl sm:border sm:px-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex min-h-9 pointer-coarse:min-h-11 w-full items-center gap-2 text-sm text-gray-700 sm:w-auto sm:flex-1">
            <input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} className="h-4 w-4 accent-[#CC1F1F]" />
            Use it on my {OTHERS[device]} too
          </label>
          <Button type="button" variant="ghost" onClick={() => setLayout(usual)} disabled={isUsual || busy} className="mr-auto max-sm:px-2 sm:mr-0">
            <RotateCcw size={16} aria-hidden="true" /> Reset
          </Button>
          <Button type="button" variant="secondary" onClick={() => navigate('/')} disabled={busy}>Cancel</Button>
          <Button type="button" onClick={() => void store()} isLoading={busy}>Save</Button>
        </div>
      </div>

      <p className="sr-only" aria-live="polite">{said}</p>
      {drag && (
        <div
          aria-hidden="true"
          style={{ left: drag.x, top: drag.y }}
          className="pointer-events-none fixed z-50 -translate-y-1/2 translate-x-3 rounded-lg bg-gray-900 px-3 py-1.5 text-sm font-medium text-white shadow-lg"
        >
          {widgetInfo(drag.id).title}
        </div>
      )}
    </>
  );
}

function Tile({ placed, style, columns, dragging, canUp, canDown, register, onGrab, onStep, onRemove, onSize }: {
  placed: Placed;
  style?: CSSProperties;
  columns: boolean;
  dragging: boolean;
  canUp: boolean;
  canDown: boolean;
  register: (element: HTMLElement | null) => void;
  onGrab: (e: React.PointerEvent) => void;
  onStep: (by: -1 | 1) => void;
  onRemove: () => void;
  onSize: (size: Size) => void;
}) {
  const { title, about, sizes } = widgetInfo(placed.id);
  const Icon = ICONS[placed.id];
  const narrow = columns && placed.size === 'narrow';
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    onStep(e.key === 'ArrowUp' ? -1 : 1);
  };
  return (
    <li
      ref={register}
      style={style}
      aria-label={title}
      className={`min-w-0 rounded-xl border bg-white shadow-sm ${dragging ? 'border-[#CC1F1F] opacity-60 ring-2 ring-[#CC1F1F]/20' : 'border-gray-100'}`}
    >
      <div className="flex items-center gap-1 xl:flex-wrap py-1.5 pl-1 pr-1.5 sm:py-2 sm:pr-2">
        {/* touch-none: a finger on the handle drags the tile instead of scrolling the page. */}
        <button
          type="button"
          onPointerDown={onGrab}
          onKeyDown={onKey}
          aria-label={`Move ${title}: drag, or press the up and down arrow keys`}
          className={`${iconButton} touch-none select-none ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
        >
          <GripVertical size={18} aria-hidden="true" />
        </button>
        <Icon size={18} className="shrink-0 text-[#CC1F1F]" aria-hidden="true" />
        <div className="min-w-0 flex-1 px-1.5">
          <p className="text-sm font-semibold leading-tight text-gray-900">{title}</p>
          {!narrow && <p className="hidden truncate text-xs text-gray-500 sm:block">{about}</p>}
        </div>
        {columns && (
          <div role="group" aria-label={`Width of ${title}`} className={`flex gap-1.5 ${narrow ? 'order-last w-full px-2 pt-1 pb-0.5' : 'mr-3'}`}>
            {sizes.map((size) => (
              <button key={size} type="button" onClick={() => onSize(size)} aria-pressed={placed.size === size} className={chipClass(placed.size === size)}>
                {SIZE_LABELS[size]}
              </button>
            ))}
          </div>
        )}
        <button type="button" onClick={() => onStep(-1)} aria-disabled={!canUp} aria-label={`Move ${title} up`} title="Move up" className={iconButton}>
          <ArrowUp size={16} aria-hidden="true" />
        </button>
        <button type="button" onClick={() => onStep(1)} aria-disabled={!canDown} aria-label={`Move ${title} down`} title="Move down" className={iconButton}>
          <ArrowDown size={16} aria-hidden="true" />
        </button>
        <button type="button" onClick={onRemove} aria-label={`Remove ${title}`} title="Remove" className={iconButton}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}
