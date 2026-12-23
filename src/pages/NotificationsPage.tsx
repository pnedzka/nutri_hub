import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, MoreHorizontal } from 'lucide-react';
import { isOpenTodo, MODULE_NAMES, NOTIFICATION_MODULES, type NotificationItem, type NotificationModule } from '../../shared/notifications.ts';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { NotificationTabs, UpdateList } from '../components/NotificationBell';
import { DoneRow, TodoRow } from '../components/NotificationRows';
import { loadPage, PAGE, useNotifications, useOpenNotification, type NotificationTab } from '../lib/notifications';
import { ScrollRow } from '../components/ScrollRow';
import { PageHeader } from '../components/PageHeader';
import { Loading } from '../components/States';

/**
 * All notifications (9.12.2026): "To do" (open first, then done) and "Updates" (grouped by day and by what they are
 * about; read when shown, or one by one), by module. "Mark all as read" is in the "⋯" menu.
 */
export function NotificationsPage() {
  const [tab, setTab] = useState<NotificationTab>(() => (useNotifications.getState().todos.length || !useNotifications.getState().loaded ? 'todo' : 'updates'));
  const [module, setModule] = useState<NotificationModule | null>(null);
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const menuBox = useRef<HTMLDivElement>(null);
  const { todos, unreadUpdates, markAllRead, markRead, dismiss, refresh } = useNotifications();
  const open = useOpenNotification();

  const load = useCallback(async (append: NotificationItem[] | null) => {
    setBusy(true);
    setError(null);
    try {
      const page = await loadPage(tab, module, append?.length ? append[append.length - 1].created_at : null);
      setItems([...(append ?? []), ...page]);
      setMore(page.length === PAGE);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [tab, module]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount, on a new tab or filter; state is set when the request resolves
  useEffect(() => void load(null), [load]);
  // New to-dos and updates arrive through the bell's check; show them here too.
  const newest = useNotifications((s) => [s.todos[0]?.created_at ?? '', s.updates[0]?.created_at ?? ''].sort().pop());
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- refetch when the bell saw something newer
    if (newest && items?.length && newest > items[0].created_at) void load(null);
  }, [newest]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !menuBox.current?.contains(e.target as Node) && setMenu(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menu]);

  // Updates shown here are read; they stay marked new on this page until it is left.
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (tab !== 'updates' || !items) return;
    const unread = items.filter((n) => !n.read_at).map((n) => n.id);
    if (!unread.length) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- remember what was new before marking it read
    setFresh((s) => new Set([...s, ...unread]));
    const at = new Date().toISOString();
    setItems((list) => list?.map((n) => (n.read_at ? n : { ...n, read_at: at })) ?? list);
    void markRead(unread).then(refresh);
  }, [tab, items, markRead, refresh]);

  const readAll = async () => {
    setMenu(false);
    await markAllRead();
    const now = new Date().toISOString();
    setItems((list) => list?.map((n) => (n.read_at ? n : { ...n, read_at: now })) ?? list);
  };
  const done = async (n: NotificationItem) => {
    await dismiss(n.id);
    setItems((list) => list?.map((x) => (x.id === n.id ? { ...x, resolved_at: new Date().toISOString() } : x)) ?? list);
  };
  const go = (n: NotificationItem) => {
    setItems((list) => list?.map((x) => (x.id === n.id && !x.read_at ? { ...x, read_at: new Date().toISOString() } : x)) ?? list);
    open(n);
  };

  const filters: (NotificationModule | null)[] = [null, ...NOTIFICATION_MODULES];
  const openOnes = (items ?? []).filter(isOpenTodo);
  const doneOnes = (items ?? []).filter((n) => !isOpenTodo(n));
  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        icon={Bell}
        actions={
          <div className="relative" ref={menuBox}>
            <Button variant="secondary" aria-label="More" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
              <MoreHorizontal size={16} />
            </Button>
            {menu && (
              <div role="menu" className="absolute right-0 mt-2 w-56 rounded-xl border border-gray-100 bg-white py-1 shadow-lg z-30">
                <button type="button" role="menuitem" onClick={() => void readAll()} className="flex w-full items-center gap-2 px-4 py-2.5 min-h-11 text-left text-sm text-gray-700 hover:bg-gray-50">
                  <CheckCheck size={16} /> Mark all as read
                </button>
              </div>
            )}
          </div>
        }
      >
        {todos.length ? `${todos.length} to do.` : 'Nothing to do.'} {unreadUpdates ? `${unreadUpdates} new ${unreadUpdates === 1 ? 'update' : 'updates'}.` : ''} Notifications are kept for 180 days.
      </PageHeader>

      <div className="-mx-4 sm:mx-0">
      <ScrollRow watch={module}>
      <div className="flex gap-2 px-4 sm:px-0 sm:flex-wrap">
        {filters.map((m) => (
          <button
            key={m ?? 'all'}
            type="button"
            onClick={() => setModule(m)}
            aria-pressed={module === m}
            className={`shrink-0 rounded-full px-3 py-1.5 min-h-11 sm:min-h-0 pointer-coarse:min-h-11 text-sm border ${
              module === m ? 'bg-[#CC1F1F] border-[#CC1F1F] text-white' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
            }`}
          >
            {m ? MODULE_NAMES[m] : 'All'}
          </button>
        ))}
      </div>
      </ScrollRow>
      </div>

      <Card className="overflow-hidden">
        <NotificationTabs
          tab={tab}
          onTab={(t) => {
            setItems(null);
            setTab(t);
          }}
          todos={todos.length}
          fresh={tab === 'updates' ? 0 : unreadUpdates}
        />
        {error && <p className="px-4 py-3 text-sm text-red-700 bg-red-50">{error}</p>}
        {items === null ? (
          <Loading />
        ) : items.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-gray-500">
            {tab === 'todo' ? 'Nothing to do' : 'No updates'}{module ? ` in ${MODULE_NAMES[module]}` : ''}.
          </p>
        ) : tab === 'todo' ? (
          <div className="divide-y divide-gray-100">
            {openOnes.map((n) => <TodoRow key={n.id} item={n} onOpen={go} onDismiss={(item) => void done(item)} />)}
            {doneOnes.map((n) => <DoneRow key={n.id} item={n} onOpen={go} />)}
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            <UpdateList items={items} fresh={fresh} onOpen={go} onRead={(ids) => setFresh((s) => new Set([...s].filter((id) => !ids.includes(id))))} />
          </div>
        )}
        {more && (
          <div className="p-4 border-t border-gray-100">
            <Button variant="secondary" className="w-full" isLoading={busy} onClick={() => void load(items)}>
              Load more
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
