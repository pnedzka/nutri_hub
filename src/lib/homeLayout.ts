import { useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { canSeeWidget } from '../../shared/dashboard';
import { cleanLayout, DEVICES, type Device, type HomeLayout, type HomeLayouts, type HomeWidgetId } from '../../shared/homeLayout';
import { available } from '../apps';
import { api } from './api';
import { useAuth } from './auth';
import { useMyProfile } from './people';

// The person's own arrangement of the home page (shared/homeLayout.ts). The last known one is kept in the browser, so
// the page opens arranged at once; the server's answer then replaces it.

const URL_BASE = '/api/people?resource=home-layout';
const cacheKey = (userId: string) => `home-layout-${userId}`;

function cached(userId: string): HomeLayouts | null {
  try {
    const stored = JSON.parse(localStorage.getItem(cacheKey(userId)) ?? 'null') as Record<string, unknown> | null;
    if (!stored) return null;
    return Object.fromEntries(DEVICES.flatMap((d) => (cleanLayout(stored[d]) ? [[d, cleanLayout(stored[d])]] : [])));
  } catch {
    return null;
  }
}

function remember(userId: string, layouts: HomeLayouts) {
  try {
    localStorage.setItem(cacheKey(userId), JSON.stringify(layouts));
  } catch {
    // Private windows may refuse; the server has it anyway.
  }
}

interface HomeLayoutState {
  userId: string | null;
  /** null until known: neither remembered here nor answered by the server yet. */
  layouts: HomeLayouts | null;
  /** The server has answered, so changing the layout does not overwrite one we have not seen. */
  loaded: boolean;
  error: string | null;
  load: (userId: string) => Promise<void>;
  save: (userId: string, change: { device: Device; layout: HomeLayout | null; everywhere: boolean }) => Promise<void>;
}

export const useHomeLayouts = create<HomeLayoutState>((set, get) => ({
  userId: null,
  layouts: null,
  loaded: false,
  error: null,
  load: async (userId) => {
    if (get().userId !== userId) set({ userId, layouts: cached(userId), loaded: false });
    set({ error: null });
    const before = get().layouts;
    try {
      const { layouts = {} } = await api<{ layouts: HomeLayouts }>(URL_BASE);
      // Saved or signed in as someone else meanwhile: the newer state stays.
      if (get().userId !== userId || get().layouts !== before) return;
      remember(userId, layouts);
      set({ layouts, loaded: true });
    } catch (error) {
      // The home page must open anyway: as remembered, or the usual one.
      if (get().userId === userId) set({ layouts: get().layouts ?? {}, error: (error as Error).message });
    }
  },
  save: async (userId, change) => {
    const { layouts } = await api<{ layouts: HomeLayouts }>(URL_BASE, { method: 'PUT', body: change });
    remember(userId, layouts);
    set({ userId, layouts, loaded: true, error: null });
  },
}));

const TABLET = '(min-width: 640px)';
const DESKTOP = '(min-width: 1280px)';
const currentDevice = (): Device => (window.matchMedia(DESKTOP).matches ? 'desktop' : window.matchMedia(TABLET).matches ? 'tablet' : 'phone');
const onDeviceChange = (notify: () => void) => {
  const queries = [TABLET, DESKTOP].map((q) => window.matchMedia(q));
  queries.forEach((q) => q.addEventListener('change', notify));
  return () => queries.forEach((q) => q.removeEventListener('change', notify));
};

/** The kind of screen by the window's width: from 1280 px there is room for two columns (Tailwind's xl). */
export const useDevice = () => useSyncExternalStore(onDeviceChange, currentDevice);

/** The widgets the signed-in person may have on the home page; empty for someone who gets the app tiles instead. */
export function useHomeWidgets(): HomeWidgetId[] {
  const user = useAuth((s) => s.user);
  const profile = useMyProfile();
  if (!user) return [];
  const viewer = { role: user.role, apps: user.apps, department: profile?.department ?? null };
  const own: HomeWidgetId[] = [
    ...(canSeeWidget(viewer, 'news', available('news')) ? ['news' as const] : []),
    ...(canSeeWidget(viewer, 'team', available('sales')) ? ['team' as const] : []),
    ...(canSeeWidget(viewer, 'results', available('sales')) ? ['results' as const] : []),
    ...(canSeeWidget(viewer, 'contracts') ? ['contracts' as const] : []),
    ...(canSeeWidget(viewer, 'deliveries', available('contracts')) ? ['deliveries' as const] : []),
    ...(canSeeWidget(viewer, 'leaderboard') ? ['leaderboard' as const] : []),
    ...(canSeeWidget(viewer, 'recruitment', available('recruitment')) ? ['recruitment' as const] : []),
    ...(canSeeWidget(viewer, 'calendar', available('leave')) ? ['calendar' as const] : []),
  ];
  // Everyone may have these two; they show only when there is something in them, so they do not count as widgets.
  return own.length ? ['door-codes', 'contest', ...own] : [];
}
