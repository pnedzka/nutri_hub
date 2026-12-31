// The home page as each person arranges it (Paweł 30.12.2026: add, remove and move widgets on phones, tablets and
// computers). A layout belongs to a person and a kind of screen; without one the page has the usual order. It only
// says what is shown and where: who may see a widget is still decided by canSeeWidget (shared/dashboard.ts).

export const DEVICES = ['phone', 'tablet', 'desktop'] as const;
export type Device = (typeof DEVICES)[number];
export const isDevice = (value: unknown): value is Device => DEVICES.includes(value as Device);

/** Widths on a computer (3 columns): the whole row, two thirds, one third. Phones and tablets have one column. */
export type Size = 'full' | 'wide' | 'narrow';
export const SIZE_LABELS: Record<Size, string> = { full: 'Full', wide: 'Wide', narrow: 'Narrow' };

/** Every widget in the usual order. A new widget is one row here and one case in src/pages/home/HomeWidget.tsx. */
export const HOME_WIDGETS = [
  { id: 'door-codes', title: 'Office door codes', about: 'Shown when there are codes for you.', sizes: ['full', 'wide', 'narrow'], size: 'full' },
  { id: 'news', title: 'Latest news', about: 'The three newest posts.', sizes: ['full', 'wide'], size: 'full' },
  { id: 'team', title: 'Team results', about: 'Trade in the quarter: margin, traders and alerts.', sizes: ['full', 'wide', 'narrow'], size: 'full' },
  { id: 'results', title: 'My results', about: 'Your quarter, calls and meetings with clients.', sizes: ['full', 'wide', 'narrow'], size: 'full' },
  { id: 'contest', title: 'Sales contests', about: 'Shown while you take part in a contest.', sizes: ['full', 'wide'], size: 'full' },
  { id: 'contracts', title: 'Contracts', about: 'Contracts of the month and their value.', sizes: ['full', 'wide', 'narrow'], size: 'wide' },
  { id: 'deliveries', title: 'Deliveries', about: 'Overdue and due this week.', sizes: ['full', 'wide'], size: 'wide' },
  { id: 'leaderboard', title: 'Sales leaderboard', about: 'Contracts per person in the month.', sizes: ['full', 'wide', 'narrow'], size: 'narrow' },
  { id: 'recruitment', title: 'Recruitment', about: 'Candidates to rate, to answer and to meet.', sizes: ['full', 'wide', 'narrow'], size: 'full' },
  { id: 'calendar', title: 'Calendar', about: 'Seven days: events, absences and holidays.', sizes: ['full', 'wide', 'narrow'], size: 'full' },
] as const satisfies readonly { id: string; title: string; about: string; sizes: readonly Size[]; size: Size }[];

export type HomeWidgetId = (typeof HOME_WIDGETS)[number]['id'];
export const widgetInfo = (id: HomeWidgetId) => HOME_WIDGETS.find((w) => w.id === id)!;
const isWidget = (id: unknown): id is HomeWidgetId => HOME_WIDGETS.some((w) => w.id === id);
const allowsSize = (id: HomeWidgetId, size: unknown): size is Size => (widgetInfo(id).sizes as readonly unknown[]).includes(size);

export interface Placed {
  id: HomeWidgetId;
  size: Size;
}

/** What is stored. `hidden` is kept too, so a widget made later is told from one the person removed. */
export interface HomeLayout {
  shown: Placed[];
  hidden: HomeWidgetId[];
}

export type HomeLayouts = Partial<Record<Device, HomeLayout>>;

/** A layout from the browser or the database: unknown widgets and repeats left out; null when it is not a layout. */
export function cleanLayout(input: unknown): HomeLayout | null {
  const { shown, hidden } = (input ?? {}) as { shown?: unknown; hidden?: unknown };
  if (!Array.isArray(shown) || !Array.isArray(hidden)) return null;
  const seen = new Set<HomeWidgetId>();
  const fresh = (id: unknown): id is HomeWidgetId => isWidget(id) && !seen.has(id) && Boolean(seen.add(id));
  return {
    shown: (shown as unknown[]).flatMap((item) => {
      const { id, size } = (item ?? {}) as { id?: unknown; size?: unknown };
      return fresh(id) ? [{ id, size: allowsSize(id, size) ? size : widgetInfo(id).size }] : [];
    }),
    hidden: (hidden as unknown[]).filter(fresh),
  };
}

/**
 * The usual page: Contracts and Deliveries beside the leaderboard. Someone without one of the two (a trader has no
 * Contracts) gets every widget across the page, as before there were layouts.
 */
export function defaultLayout(available: HomeWidgetId[]): HomeLayout {
  const beside = available.includes('contracts') && available.includes('leaderboard');
  return {
    shown: HOME_WIDGETS.filter((w) => available.includes(w.id)).map((w) => ({ id: w.id, size: beside ? w.size : 'full' })),
    hidden: [],
  };
}

/**
 * The page of a person: their layout with the widgets they may see now. A widget the layout does not know (a new one,
 * or one they got access to later) appears after its neighbour of the usual order, so nobody misses it.
 */
export function resolveLayout(saved: HomeLayout | null | undefined, available: HomeWidgetId[]): HomeLayout {
  const usual = defaultLayout(available);
  if (!saved) return usual;
  const shown = saved.shown.filter((p) => available.includes(p.id));
  const hidden = saved.hidden.filter((id) => available.includes(id));
  usual.shown.forEach((placed, i) => {
    if (hidden.includes(placed.id) || shown.some((p) => p.id === placed.id)) return;
    const before = usual.shown.slice(0, i).reverse().find((u) => shown.some((p) => p.id === u.id));
    shown.splice(before ? shown.findIndex((p) => p.id === before.id) + 1 : 0, 0, placed);
  });
  return { shown, hidden };
}

/** One part of the page, top to bottom: `right` is empty unless widgets of two widths stand side by side. */
export interface Block {
  left: Placed[];
  right: Placed[];
}

/**
 * How a computer shows the list: neighbours that are not full width share a row in two columns, wide ones in one and
 * narrow ones in the other; the first of them stands on the left. With only one width there is nothing to share.
 */
export function arrange(shown: Placed[]): Block[] {
  const blocks: Block[] = [];
  let run: Block | null = null;
  for (const placed of shown) {
    if (placed.size === 'full') {
      blocks.push({ left: [placed], right: [] });
      run = null;
    } else if (!run) {
      run = { left: [placed], right: [] };
      blocks.push(run);
    } else {
      (placed.size === run.left[0].size ? run.left : run.right).push(placed);
    }
  }
  return blocks;
}

const picture = (shown: Placed[], columns: boolean) => (columns ? JSON.stringify(arrange(shown).map((b) => [b.left.map((p) => p.id), b.right.map((p) => p.id)])) : shown.map((p) => p.id).join());

/** Moves a widget next to another one. */
export function moveNextTo(shown: Placed[], id: HomeWidgetId, target: HomeWidgetId, after: boolean): Placed[] {
  const moving = shown.find((p) => p.id === id);
  if (!moving || id === target) return shown;
  const rest = shown.filter((p) => p.id !== id);
  const at = rest.findIndex((p) => p.id === target);
  if (at < 0) return shown;
  rest.splice(after ? at + 1 : at, 0, moving);
  return rest;
}

/**
 * One step up (-1) or down (1). With columns, places in the list that look the same are skipped, so every press
 * changes the page. The same array comes back when there is nowhere to go.
 */
export function moveBy(shown: Placed[], id: HomeWidgetId, step: -1 | 1, columns: boolean): Placed[] {
  const before = picture(shown, columns);
  for (let at = shown.findIndex((p) => p.id === id) + step; at >= 0 && at < shown.length; at += step) {
    const next = moveNextTo(shown, id, shown[at].id, step > 0);
    if (picture(next, columns) !== before) return next;
  }
  return shown;
}
