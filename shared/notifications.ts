// Notifications of the hub (the bell in the header, /notifications). The server writes them
// (api/_lib/notifications.ts); the browser reads its own rows straight from Supabase (RLS) and marks them as read.
// The full plan of notifications per module: README, "Powiadomienia".

export const NOTIFICATION_MODULES = ['leave', 'news', 'contracts', 'purchase', 'sales', 'contests', 'mailbox', 'account', 'calendar', 'complaints', 'offices', 'recruitment', 'apex', 'ai-costs', 'onboarding', 'employee-files', 'regulatory'] as const;
export type NotificationModule = (typeof NOTIFICATION_MODULES)[number];

export const MODULE_NAMES: Record<NotificationModule, string> = {
  leave: 'Leave',
  news: 'News',
  contracts: 'Contracts',
  purchase: 'Purchase',
  sales: 'Sales proposals',
  contests: 'Sales contests',
  mailbox: 'Mailbox',
  account: 'Account',
  calendar: 'Calendar',
  complaints: 'Complaints',
  offices: 'Offices',
  recruitment: 'Recruitment',
  apex: 'AI Assistant',
  'ai-costs': 'AI costs',
  onboarding: 'Onboarding',
  'employee-files': 'Employee files',
  regulatory: 'Regulatory status',
};

export const isNotificationModule = (value: unknown): value is NotificationModule =>
  typeof value === 'string' && (NOTIFICATION_MODULES as readonly string[]).includes(value);

/** A row of public.notifications as the browser reads it. */
export interface NotificationItem {
  id: string;
  module: NotificationModule;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  created_at: string;
  read_at: string | null;
  /** "To do": the person has to act (sign, accept, decide, answer); the bell counts only these (9.12.2026). */
  action: boolean;
  /** What it is about, e.g. 'contract:S/2026/112' (groups updates, closes to-dos); null for one-offs. */
  subject: string | null;
  /** A to-do that is done: by this person or someone else (resolved_by), or ticked off. */
  resolved_at: string | null;
  resolved_by: string | null;
  /** Who caused it; in "… joined the Intranet" the new person. */
  actor_id?: string | null;
}

/** The new person in "… joined the Intranet" / "… accepted your invitation" ("Add to contacts" in the bell), or null. */
export const newColleague = (n: Pick<NotificationItem, 'kind' | 'actor_id'>): string | null =>
  n.kind === 'account.joined' || n.kind === 'account.invite_accepted' ? (n.actor_id ?? null) : null;

export const NOTIFICATION_COLUMNS = 'id, module, kind, title, body, link, created_at, read_at, action, subject, resolved_at, resolved_by, actor_id';

/**
 * The kinds that ask the person to act ("To do"); everything else is an update. One list for the server (notify())
 * and the migration that sorted the old rows (db/schema.sql, 9.12.2026).
 */
export const ACTION_KINDS: readonly string[] = [
  'leave.submitted',
  'leave.reminder',
  'calendar.invited',
  'contracts.transfer_requested',
  'contracts.packing.submit',
  'contracts.packing.return',
  // The candidate asks for another interview time (Recruitment, 13.12.2026): someone has to propose one.
  'recruitment.candidate_reschedule',
  // A candidate replied to join@ (Recruitment stage 4, 21.12.2026): done when someone answers from the card.
  'recruitment.reply',
  // Recruitment (30.12.2026, api/_lib/recruitmentNotices.ts): mentioned in a note (done when the person rates, moves or
  // notes the candidate), an accepted candidate nobody moves on, an interview without a rating, an e-mail without an answer.
  'recruitment.mention',
  'recruitment.stuck',
  'recruitment.rate',
  'recruitment.unanswered',
  // Administration asks for a mailbox bigger than 10 GB (14.12.2026): an administrator approves or rejects.
  'mailbox.size-request',
  // A new person's Microsoft 365 account has no free licence (25.12.2026): an administrator buys one; done when the
  // Intranet assigns it (api/_lib/microsoftLicenseRequests.ts).
  'account.microsoft-license',
  // A new person needs a HubSpot account (26.12.2026): someone who makes them does; done when it shows up in HubSpot
  // (api/_lib/hubspotAccounts.ts).
  'account.hubspot',
  // Tasks of a new person's onboarding are late (27.12.2026); done when none of them is (api/_lib/onboarding.ts).
  'onboarding.overdue',
  // Documents of employees are missing or end (29.12.2026); done when every file is complete (api/_lib/employeeFiles.ts).
  'employee-files.attention',
  // The BID BUY board (15.12.2026): a new card, a card overdue in its column, a sale that may belong to a card. Done
  // when the card moves (api/_lib/purchase.ts).
  'purchase.bid.new',
  'purchase.bid.overdue',
  'purchase.bid.maybe-sold',
  // AI Assistant Insights (21.12.2026): a risky question or answer; done when an administrator marks it done or dismissed.
  'apex.risk',
];

/** Contract steps addressed to the person whose turn it is end with '.turn' (contracts.sign.turn, contracts.reminder.turn,
 * complaints.reminder.turn, complaints.mail.turn). */
export const isActionKind = (kind: string): boolean => kind.endsWith('.turn') || ACTION_KINDS.includes(kind);

/** An open to-do: asks to act and nobody has done it yet. */
export const isOpenTodo = (n: Pick<NotificationItem, 'action' | 'resolved_at'>): boolean => n.action && !n.resolved_at;

/** Updates of the same subject in a row form one group (newest first); the first item is shown, the rest folds. */
export interface UpdateGroup {
  key: string;
  items: NotificationItem[];
}

/**
 * Groups a list of updates (newest first): the items of one subject on the same day go into the group of the first
 * of them, so "signed, scan uploaded, tracking added" of one contract is one row. Items without a subject stay alone.
 */
export function groupUpdates(items: NotificationItem[]): UpdateGroup[] {
  const groups: UpdateGroup[] = [];
  const open = new Map<string, UpdateGroup>();
  for (const item of items) {
    const key = item.subject ? `${item.subject}|${item.created_at.slice(0, 10)}` : null;
    const found = key ? open.get(key) : undefined;
    if (found) {
      found.items.push(item);
      continue;
    }
    const group = { key: key ?? item.id, items: [item] };
    groups.push(group);
    if (key) open.set(key, group);
  }
  return groups;
}

/** "Today", "Yesterday" or the date, for the day headings of the updates. */
export function dayLabel(iso: string, now = new Date()): string {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(now) - day(new Date(iso))) / 86_400_000);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return new Date(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
}

/** How long notifications are kept. */
export const KEEP_DAYS = 180;

/** A link inside the hub (opened by the router) or nothing; outside links must be https. */
export function safeLink(link: string | null | undefined): { internal: boolean; href: string } | null {
  if (!link) return null;
  if (link.startsWith('/') && !link.startsWith('//')) return { internal: true, href: link };
  if (/^https:\/\/[^\s]+$/i.test(link)) return { internal: false, href: link };
  return null;
}

/** "just now", "5 min ago", "3 h ago", "yesterday", or the date. */
export function timeAgo(iso: string, now = new Date()): string {
  const then = new Date(iso);
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return 'yesterday';
  return then.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(then.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}

/** How long a to-do has waited, from the second day on: "2 days". */
export function waiting(iso: string, now = new Date()): string | null {
  const days = Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000);
  return days >= 1 ? `${days} day${days === 1 ? '' : 's'}` : null;
}
