import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Bell } from 'lucide-react';
import { Link } from 'react-router-dom';
import { dayLabel, groupUpdates, type NotificationItem } from '../../shared/notifications.ts';
import { startNotificationPolling, useNotifications, useOpenNotification, type NotificationTab } from '../lib/notifications';
import { useToastStore } from '../lib/toast';
import { useFocusTrap } from '../lib/focusTrap';
import { DoneRow, TodoRow, UpdateRow } from './NotificationRows';

/** The two tabs of the bell and the Notifications page: "To do" with its count, "Updates" with the new ones. */
export function NotificationTabs({ tab, onTab, todos, fresh }: { tab: NotificationTab; onTab: (tab: NotificationTab) => void; todos: number; fresh: number }) {
  const base = 'inline-flex items-center gap-1.5 px-3 py-2 min-h-11 sm:min-h-9 pointer-coarse:min-h-11 text-sm border-b-2 -mb-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]';
  const item = (id: NotificationTab, label: string, badge: ReactNode) => (
    <button
      key={id}
      type="button"
      role="tab"
      aria-selected={tab === id}
      onClick={() => onTab(id)}
      className={`${base} ${tab === id ? 'border-[#CC1F1F] text-[#CC1F1F] font-semibold' : 'border-transparent text-gray-600 hover:text-gray-900'}`}
    >
      {label}
      {badge}
    </button>
  );
  return (
    <div role="tablist" className="flex gap-1 border-b border-gray-100 px-2">
      {item('todo', 'To do', todos > 0 && <span className="min-w-5 h-5 px-1.5 rounded-full bg-[#CC1F1F] text-white text-[11px] font-semibold leading-5 text-center">{todos}</span>)}
      {item('updates', 'Updates', fresh > 0 && <span className="h-5 px-1.5 rounded-full bg-gray-100 text-gray-600 text-[11px] font-medium leading-5">{fresh} new</span>)}
    </div>
  );
}

/** The updates in day groups ("Today", "Yesterday"), each thing (contract, post) in one row. */
export function UpdateList({ items, fresh, onOpen, onRead }: { items: NotificationItem[]; fresh: Set<string>; onOpen: (item: NotificationItem) => void; onRead: ((ids: string[]) => void) | null }) {
  const groups = groupUpdates(items);
  const labels = groups.map((g) => dayLabel(g.items[0].created_at));
  return (
    <>
      {groups.map((g, i) => {
        const heading = i === 0 || labels[i] !== labels[i - 1] ? labels[i] : null;
        return (
          <div key={g.key}>
            {heading && <p className="px-4 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">{heading}</p>}
            <UpdateRow
              group={g}
              fresh={g.items.some((n) => fresh.has(n.id))}
              onOpen={onOpen}
              onRead={onRead ? (group) => onRead(group.items.map((n) => n.id)) : null}
            />
          </div>
        );
      })}
    </>
  );
}

/**
 * The bell in the header (9.12.2026): the number = open to-dos only, a dot = new updates. The panel has "To do"
 * (done ones greyed for a day) and "Updates" (grouped; read when the tab is shown, still marked new while it is open).
 */
export function NotificationBell() {
  const { todos, done, updates, unreadUpdates, fresh, dismiss, markUpdatesRead } = useNotifications();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<NotificationTab>('todo');
  const [seenNew, setSeenNew] = useState<Set<string>>(new Set());
  const box = useRef<HTMLDivElement>(null);
  const openItem = useOpenNotification();
  const addToast = useToastStore((s) => s.addToast);

  useEffect(() => startNotificationPolling(), []);
  useEffect(() => {
    if (fresh) addToast({ type: 'info', title: fresh.title, message: fresh.body ?? undefined });
  }, [fresh, addToast]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  // Showing the updates reads them; they stay marked new until the panel closes.
  useEffect(() => {
    if (!open || tab !== 'updates' || !unreadUpdates) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- remember what was new before marking it read
    setSeenNew((s) => new Set([...s, ...updates.filter((n) => !n.read_at).map((n) => n.id)]));
    void markUpdatesRead();
  }, [open, tab, unreadUpdates, updates, markUpdatesRead]);
  const panel = useRef<HTMLDivElement>(null);
  useFocusTrap(panel, open, { onEscape: () => setOpen(false), trap: () => !window.matchMedia('(min-width: 640px)').matches });

  const toggle = () => {
    if (!open) {
      setTab(todos.length ? 'todo' : 'updates');
      setSeenNew(new Set());
    }
    setOpen((o) => !o);
  };
  const go = (n: NotificationItem) => {
    setOpen(false);
    openItem(n);
  };

  const label = todos.length ? `Notifications (${todos.length} to do)` : unreadUpdates ? `Notifications (${unreadUpdates} new)` : 'Notifications';
  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        onClick={toggle}
        aria-label={label}
        title={label}
        aria-expanded={open}
        className="relative inline-flex items-center justify-center min-h-11 min-w-11 sm:min-h-9 sm:min-w-9 pointer-coarse:min-h-11 pointer-coarse:min-w-11 rounded-lg text-gray-600 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
      >
        <Bell size={18} />
        {todos.length > 0 ? (
          <span className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-[#CC1F1F] text-white text-[10px] font-semibold leading-4 text-center">
            {todos.length > 99 ? '99+' : todos.length}
          </span>
        ) : unreadUpdates > 0 ? (
          <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-[#CC1F1F]" data-testid="bell-dot" />
        ) : null}
      </button>
      {open && (
        <div ref={panel} role="dialog" aria-label="Notifications" className="fixed sm:absolute inset-x-2 sm:inset-x-auto sm:right-0 top-[calc(4rem+env(safe-area-inset-top))] sm:top-full sm:mt-2 sm:w-96 bg-white rounded-xl shadow-lg border border-gray-100 overflow-hidden z-40">
          <div className="px-4 pt-3">
            <p className="font-semibold text-gray-900">Notifications</p>
          </div>
          <NotificationTabs tab={tab} onTab={setTab} todos={todos.length} fresh={tab === 'updates' ? 0 : unreadUpdates} />
          <div className="max-h-[60vh] overflow-y-auto divide-y divide-gray-100">
            {tab === 'todo' ? (
              todos.length || done.length ? (
                <>
                  {todos.map((n) => <TodoRow key={n.id} item={n} onOpen={go} onDismiss={(item) => void dismiss(item.id)} />)}
                  {done.map((n) => <DoneRow key={n.id} item={n} onOpen={go} />)}
                </>
              ) : (
                <p className="px-4 py-8 text-center text-sm text-gray-500">Nothing to do. You are up to date.</p>
              )
            ) : updates.length ? (
              <UpdateList items={updates} fresh={seenNew} onOpen={go} onRead={null} />
            ) : (
              <p className="px-4 py-8 text-center text-sm text-gray-500">No updates yet.</p>
            )}
          </div>
          <Link to="/notifications" onClick={() => setOpen(false)} className="block px-4 py-3 border-t border-gray-100 text-center text-sm font-medium text-[#CC1F1F] hover:bg-gray-50">
            See all notifications
          </Link>
        </div>
      )}
    </div>
  );
}
