import { useRef, useState, type ReactNode } from 'react';
import { Bell, Bot, BriefcaseBusiness, CalendarClock, CalendarDays, Check, ChevronDown, DoorOpen, FileSignature, FolderLock, Gauge, Inbox, Laptop, Newspaper, ShieldAlert, ShieldCheck, ShoppingCart, Trophy, UserRound, UserRoundSearch, type LucideIcon } from 'lucide-react';
import { newColleague, timeAgo, waiting, type NotificationItem, type NotificationModule, type UpdateGroup } from '../../shared/notifications.ts';
import { AddToContacts } from './AddToContacts';
import { api } from '../lib/api';
import { useToastStore } from '../lib/toast';

// The rows of the bell and the Notifications page (9.12.2026): "To do" (the person has to act; quick answers for
// leave requests and invitations, a tick to mark it done), done to-dos (greyed, "Done by …") and updates (grouped by
// what they are about). On phones a row swipes left: done or read.

const MODULE_ICONS: Record<NotificationModule, LucideIcon> = {
  leave: CalendarDays,
  news: Newspaper,
  contracts: FileSignature,
  complaints: ShieldAlert,
  purchase: ShoppingCart,
  sales: BriefcaseBusiness,
  contests: Trophy,
  mailbox: Inbox,
  account: UserRound,
  calendar: CalendarClock,
  offices: DoorOpen,
  recruitment: UserRoundSearch,
  onboarding: Laptop,
  'employee-files': FolderLock,
  regulatory: ShieldCheck,
  apex: Bot,
  'ai-costs': Gauge,
};

/** Swipe left on a touch screen (more than 80 px) does `onSwipe`; the row slides back otherwise. */
function Swipeable({ onSwipe, label, children }: { onSwipe: (() => void) | null; label: string; children: ReactNode }) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  if (!onSwipe) return <>{children}</>;
  return (
    <div className="relative overflow-hidden bg-green-700">
      <span aria-hidden className="absolute inset-y-0 right-0 flex w-24 items-center justify-center gap-1 text-xs font-semibold text-white">
        <Check size={14} /> {label}
      </span>
      <div
        className="relative bg-white transition-transform duration-150"
        style={{ transform: `translateX(${dx}px)`, transitionDuration: dragging ? '0ms' : undefined }}
        onTouchStart={(e) => {
          start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
          setDragging(true);
        }}
        onTouchMove={(e) => {
          if (!start.current) return;
          const x = e.touches[0].clientX - start.current.x;
          const y = e.touches[0].clientY - start.current.y;
          if (Math.abs(y) > Math.abs(x)) return;
          setDx(Math.max(-120, Math.min(0, x)));
        }}
        onTouchEnd={() => {
          const swiped = dx < -80;
          start.current = null;
          setDragging(false);
          setDx(0);
          if (swiped) onSwipe();
        }}
      >
        {children}
      </div>
    </div>
  );
}

function Icon({ item, active }: { item: NotificationItem; active: boolean }) {
  const Glyph = MODULE_ICONS[item.module] ?? Bell;
  return (
    <span className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${active ? 'bg-[#CC1F1F]/10 text-[#CC1F1F]' : 'bg-gray-100 text-gray-500'}`}>
      <Glyph size={16} />
    </span>
  );
}

/** The tick beside a row: shown on hover and focus, always on touch screens. */
function Tick({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={label}
      title={label}
      className="shrink-0 inline-flex items-center justify-center h-8 w-8 pointer-coarse:h-11 pointer-coarse:w-11 rounded-full text-gray-400 hover:text-green-700 hover:bg-green-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F] sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 pointer-coarse:opacity-100"
    >
      <Check size={16} />
    </button>
  );
}

const small = 'inline-flex items-center justify-center rounded-lg px-3 text-sm font-medium min-h-8 min-w-20 pointer-coarse:min-h-11 pointer-coarse:min-w-24 pointer-coarse:px-4';

/** Quick answers inside a to-do: a leave request (Approve / Reject) and an invitation (Going / Not going). */
function QuickActions({ item, onDone, onOpen }: { item: NotificationItem; onDone: () => void; onOpen: () => void }) {
  const [busy, setBusy] = useState(false);
  const addToast = useToastStore((s) => s.addToast);
  const [kind, id] = (item.subject ?? '').split(/:(.*)/s);
  const run = async (call: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await call();
      addToast({ type: 'success', title: done });
      onDone();
    } catch (e) {
      addToast({ type: 'error', title: 'Could not save it', message: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const answers: { label: string; primary?: boolean; act: () => void }[] =
    kind === 'leave' && id && (item.kind === 'leave.submitted' || item.kind === 'leave.reminder')
      ? [
          { label: 'Approve', primary: true, act: () => void run(() => api('/api/leave', { method: 'PATCH', body: { id, action: 'approve' } }), 'Approved') },
          { label: 'Reject', act: () => void run(() => api('/api/leave', { method: 'PATCH', body: { id, action: 'reject' } }), 'Rejected') },
        ]
      : kind === 'event' && id && item.kind === 'calendar.invited'
      ? (['going', 'not_going'] as const).map((response) => ({
          label: response === 'going' ? 'Going' : 'Not going',
          primary: response === 'going',
          act: () => void run(() => api('/api/people?resource=dashboard&widget=calendar', { method: 'POST', body: { action: 'respond', id, response } }), response === 'going' ? 'You are going' : 'You are not going'),
        }))
      : [{ label: 'Open', primary: true, act: onOpen }];
  return (
    <span className="mt-2 flex flex-wrap gap-2">
      {answers.map((a) => (
        <button
          key={a.label}
          type="button"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            a.act();
          }}
          className={`${small} ${a.primary ? 'bg-[#CC1F1F] text-white hover:bg-[#B01A1A]' : 'border border-gray-200 bg-white text-gray-700 hover:bg-gray-50'} disabled:opacity-60`}
        >
          {a.label}
        </button>
      ))}
    </span>
  );
}

/** An open to-do: what to do, how long it has waited, quick answers, a tick. */
export function TodoRow({ item, onOpen, onDismiss }: { item: NotificationItem; onOpen: (item: NotificationItem) => void; onDismiss: (item: NotificationItem) => void }) {
  const age = waiting(item.created_at);
  return (
    <Swipeable onSwipe={() => onDismiss(item)} label="Done">
      <div className="group flex items-start gap-3 px-4 py-3" data-testid="todo">
        <Icon item={item} active />
        <div className="min-w-0 flex-1">
          <button type="button" onClick={() => onOpen(item)} className="block w-full text-left focus-visible:outline-none focus-visible:underline">
            <span className="block text-sm font-semibold text-gray-900 [overflow-wrap:anywhere]">
              {item.title}
              {age && <span className="ml-1.5 whitespace-nowrap rounded-md bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">{age}</span>}
            </span>
            {item.body && <span className="block text-xs text-gray-500 mt-0.5 line-clamp-2 [overflow-wrap:anywhere]">{item.body}</span>}
          </button>
          <QuickActions item={item} onDone={() => onDismiss(item)} onOpen={() => onOpen(item)} />
        </div>
        <Tick label="Mark as done" onClick={() => onDismiss(item)} />
      </div>
    </Swipeable>
  );
}

/** A to-do that is done: greyed, "Done by …". */
export function DoneRow({ item, onOpen }: { item: NotificationItem; onOpen: (item: NotificationItem) => void }) {
  return (
    <button type="button" onClick={() => onOpen(item)} className="w-full text-left flex items-start gap-3 px-4 py-3 opacity-60 hover:opacity-80" data-testid="done">
      <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-500">
        <Check size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-gray-700 line-through [overflow-wrap:anywhere]">{item.title}</span>
        <span className="block text-xs text-green-700 mt-0.5">
          {item.resolved_by ? `Done by ${item.resolved_by}` : 'Done'}
          {item.resolved_at ? ` · ${timeAgo(item.resolved_at)}` : ''}
        </span>
      </span>
    </button>
  );
}

/** Updates about one thing (a contract, a post): the newest one, the others fold out. `fresh`: not seen before. */
export function UpdateRow({ group, fresh, onOpen, onRead }: { group: UpdateGroup; fresh: boolean; onOpen: (item: NotificationItem) => void; onRead: ((group: UpdateGroup) => void) | null }) {
  const [open, setOpen] = useState(false);
  const [first, ...rest] = group.items;
  return (
    <Swipeable onSwipe={onRead && fresh ? () => onRead(group) : null} label="Read">
      <div className={`group flex items-start gap-3 px-4 py-3 ${fresh ? 'bg-[#CC1F1F]/[0.03]' : ''}`} data-testid="update">
        <Icon item={first} active={fresh} />
        <div className="min-w-0 flex-1">
          <button type="button" onClick={() => onOpen(first)} className="block w-full text-left focus-visible:outline-none focus-visible:underline">
            <span className={`block text-sm [overflow-wrap:anywhere] ${fresh ? 'font-semibold text-gray-900' : 'text-gray-700'}`}>{first.title}</span>
            {first.body && <span className="block text-xs text-gray-500 mt-0.5 line-clamp-2 [overflow-wrap:anywhere]">{first.body}</span>}
          </button>
          {newColleague(first) && <AddToContacts personId={newColleague(first)!} className="mt-2 mr-3" />}
          {rest.length > 0 && (
            <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="mt-1 inline-flex items-center gap-1 text-xs font-medium link min-h-8 pointer-coarse:min-h-11">
              {rest.length + 1} updates <ChevronDown size={14} className={open ? 'rotate-180' : ''} />
            </button>
          )}
          {open && (
            <ul className="mt-1 space-y-1 border-l-2 border-gray-100 pl-3">
              {rest.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => onOpen(n)} className="text-left text-xs text-gray-600 hover:text-gray-900">
                    {n.title} <span className="text-gray-500">· {timeAgo(n.created_at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <span className="block text-xs text-gray-500 mt-1">{timeAgo(first.created_at)}</span>
        </div>
        {onRead && fresh && <Tick label="Mark as read" onClick={() => onRead(group)} />}
        {fresh && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-[#CC1F1F]" aria-label="New" />}
      </div>
    </Swipeable>
  );
}
