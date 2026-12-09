import { useNavigate } from 'react-router-dom';
import { create } from 'zustand';
import { NOTIFICATION_COLUMNS, safeLink, type NotificationItem, type NotificationModule } from '../../shared/notifications.ts';
import { supabase } from './supabase';

// The signed-in person's notifications, read straight from Supabase (RLS: only their own rows; the browser may only
// set read_at and resolved_at). The bell checks every minute and when the tab comes back; nothing goes through the
// hub's API. Since 9.12.2026 they come in two kinds: "To do" (action: the person has to act; done when the next
// step is taken, by them or someone else) and "Updates" (information, read when the Updates tab is opened).

export const PAGE = 25;
const UPDATES = 20;
const EVERY_MS = 60_000;
/** Done to-dos stay in the panel, greyed with "Done by …", for a day. */
const DONE_SHOWN_MS = 24 * 60 * 60 * 1000;

/** One row per subject: the newest open to-do (a reminder replaces the request it reminds of). */
export function openTodos(items: NotificationItem[]): NotificationItem[] {
  const seen = new Set<string>();
  return items.filter((n) => {
    if (!n.subject) return true;
    if (seen.has(n.subject)) return false;
    seen.add(n.subject);
    return true;
  });
}

interface NotificationsState {
  /** Open to-dos, newest first, one per subject. */
  todos: NotificationItem[];
  /** To-dos done in the last day (shown greyed). */
  done: NotificationItem[];
  /** The latest updates. */
  updates: NotificationItem[];
  /** Updates nobody has looked at yet. */
  unreadUpdates: number;
  loaded: boolean;
  /** The newest notification that arrived since the page opened (for a toast). */
  fresh: NotificationItem | null;
  refresh: () => Promise<void>;
  markRead: (ids: string[]) => Promise<void>;
  /** All unread updates read (the Updates tab was opened). */
  markUpdatesRead: () => Promise<void>;
  /** Ticks a to-do off by hand ("Done"). */
  dismiss: (id: string) => Promise<void>;
  /** Everything read (the Notifications page's menu); open to-dos stay to do. */
  markAllRead: () => Promise<void>;
}

let newestSeen: string | null = null;

const now = () => new Date().toISOString();

export const useNotifications = create<NotificationsState>((set, get) => ({
  todos: [],
  done: [],
  updates: [],
  unreadUpdates: 0,
  loaded: false,
  fresh: null,
  refresh: async () => {
    if (!supabase) return;
    const since = new Date(Date.now() - DONE_SHOWN_MS).toISOString();
    const [open, done, updates, unread] = await Promise.all([
      supabase.from('notifications').select(NOTIFICATION_COLUMNS).eq('action', true).is('resolved_at', null).order('created_at', { ascending: false }).limit(50),
      supabase.from('notifications').select(NOTIFICATION_COLUMNS).eq('action', true).gte('resolved_at', since).order('resolved_at', { ascending: false }).limit(5),
      supabase.from('notifications').select(NOTIFICATION_COLUMNS).eq('action', false).order('created_at', { ascending: false }).limit(UPDATES),
      supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('action', false).is('read_at', null),
    ]);
    if (open.error || done.error || updates.error || unread.error) return;
    const todos = openTodos((open.data ?? []) as NotificationItem[]);
    const list = (updates.data ?? []) as NotificationItem[];
    const top = [...todos, ...list].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    const fresh = get().loaded && top && newestSeen !== null && top.created_at > newestSeen && (top.action || !top.read_at) ? top : null;
    if (top && (newestSeen === null || top.created_at > newestSeen)) newestSeen = top.created_at;
    else if (newestSeen === null) newestSeen = '';
    const todoIds = new Set(todos.map((n) => n.id));
    set({
      todos,
      done: ((done.data ?? []) as NotificationItem[]).filter((n) => !todoIds.has(n.id)),
      updates: list,
      unreadUpdates: unread.count ?? 0,
      loaded: true,
      fresh,
    });
  },
  markRead: async (ids) => {
    if (!supabase || !ids.length) return;
    const at = now();
    const mark = (n: NotificationItem) => (ids.includes(n.id) && !n.read_at ? { ...n, read_at: at } : n);
    set((s) => ({
      todos: s.todos.map(mark),
      updates: s.updates.map(mark),
      unreadUpdates: Math.max(0, s.unreadUpdates - s.updates.filter((n) => ids.includes(n.id) && !n.read_at).length),
    }));
    await supabase.from('notifications').update({ read_at: at }).in('id', ids).is('read_at', null);
  },
  markUpdatesRead: async () => {
    if (!supabase || !get().unreadUpdates) return;
    const at = now();
    set((s) => ({ updates: s.updates.map((n) => (n.read_at ? n : { ...n, read_at: at })), unreadUpdates: 0 }));
    await supabase.from('notifications').update({ read_at: at }).eq('action', false).is('read_at', null);
  },
  dismiss: async (id) => {
    if (!supabase) return;
    const at = now();
    const item = get().todos.find((n) => n.id === id);
    set((s) => ({
      todos: s.todos.filter((n) => n.id !== id),
      done: item ? [{ ...item, resolved_at: at, read_at: item.read_at ?? at }, ...s.done].slice(0, 5) : s.done,
    }));
    await supabase.from('notifications').update({ resolved_at: at, read_at: item?.read_at ?? at }).eq('id', id).is('resolved_at', null);
  },
  markAllRead: async () => {
    if (!supabase) return;
    const at = now();
    set((s) => ({ updates: s.updates.map((n) => (n.read_at ? n : { ...n, read_at: at })), todos: s.todos.map((n) => (n.read_at ? n : { ...n, read_at: at })), unreadUpdates: 0 }));
    await supabase.from('notifications').update({ read_at: at }).is('read_at', null);
  },
}));

/** Keeps the bell up to date while the hub is open. */
export function startNotificationPolling(): () => void {
  const refresh = () => void useNotifications.getState().refresh();
  refresh();
  const timer = window.setInterval(() => document.visibilityState === 'visible' && refresh(), EVERY_MS);
  const onVisible = () => document.visibilityState === 'visible' && refresh();
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

export type NotificationTab = 'todo' | 'updates';

/** A page of the full list (Notifications page): to-dos (open first, then done) or updates, optionally one module. */
export async function loadPage(tab: NotificationTab, module: NotificationModule | null, before: string | null): Promise<NotificationItem[]> {
  if (!supabase) return [];
  let query = supabase.from('notifications').select(NOTIFICATION_COLUMNS).eq('action', tab === 'todo').order('created_at', { ascending: false }).limit(PAGE);
  if (module) query = query.eq('module', module);
  if (before) query = query.lt('created_at', before);
  const { data, error } = await query;
  if (error) throw new Error('Could not load notifications. Try again.');
  return (data ?? []) as NotificationItem[];
}

/** Where a notification leads: the router for hub paths, a new tab for https links. */
export function useFollowLink() {
  const navigate = useNavigate();
  return (item: Pick<NotificationItem, 'link'>) => {
    const link = safeLink(item.link);
    if (!link) return;
    if (link.internal) navigate(link.href);
    else window.open(link.href, '_blank', 'noopener');
  };
}

/** Opens a notification's link and marks it as read (a to-do stays to do until it is done). */
export function useOpenNotification() {
  const follow = useFollowLink();
  const markRead = useNotifications((s) => s.markRead);
  return (item: NotificationItem) => {
    if (!item.read_at) void markRead([item.id]);
    follow(item);
  };
}

/** The total the bell shows: open to-dos. */
export const useTodoCount = () => useNotifications((s) => s.todos.length);
