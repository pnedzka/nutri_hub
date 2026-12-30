// How User management shows apps and permissions: in groups, each hub module with its own roles, short names for
// summaries and the Access table, templates by department and the list of changes before saving. Rules only; the
// screens are src/components/AppPicker.tsx and src/pages/AccessMatrix.tsx.

import { APP_IDS, APP_NAMES, type AppId } from './access.ts';

/** The roles of a module, shown under it; they need the module (unticking it unticks them). */
export const SUB: Partial<Record<AppId, AppId[]>> = {
  contracts: ['contracts-admin', 'contracts-sign', 'contracts-for-others', 'contracts-packing', 'contracts-packing-sign', 'contracts-archive', 'contracts-archive-pdf'],
  leave: ['leave-admin'],
  complaints: ['complaints-admin'],
  recruitment: ['recruitment-admin'],
};

export const PARENT: Partial<Record<AppId, AppId>> = Object.fromEntries(
  Object.entries(SUB).flatMap(([parent, subs]) => (subs ?? []).map((sub) => [sub, parent])),
);

/**
 * Roles that also work with another top-level entry (Paweł 18.12.2026: logistics with View contracts prepares packing
 * lists without being a trader). They stay listed under their module (SUB).
 */
export const OTHER_PARENTS: Partial<Record<AppId, AppId[]>> = {
  'contracts-packing': ['contracts-view'],
};

/** What a role needs, any one of: its module and the other entries it works with. */
export const parentsOf = (id: AppId): AppId[] => [...(PARENT[id] ? [PARENT[id]] : []), ...(OTHER_PARENTS[id] ?? [])];

/** The ticks after (un)ticking one entry: unticking takes away the roles that have no other ticked parent left. */
export function toggleApp(value: readonly AppId[], id: AppId, on: boolean): AppId[] {
  const next = APP_IDS.filter((a) => (a === id ? on : value.includes(a)));
  if (on) return next;
  return next.filter((a) => {
    const parents = parentsOf(a);
    return parents.length === 0 || parents.some((p) => next.includes(p));
  });
}

export interface AccessGroup {
  title: string;
  /** Top-level entries; a module's roles follow it (SUB). */
  ids: AppId[];
}

/** Separate apps, hub modules and what a person may do in the hub, in this order. */
export const GROUPS: AccessGroup[] = [
  { title: 'Apps', ids: ['neutralizer', 'owner-lookup'] },
  { title: 'Intranet modules', ids: ['contracts', 'contracts-view', 'complaints', 'leave', 'news', 'purchase', 'phone-calls', 'contests', 'sales', 'commissions', 'recruitment', 'tool-invoices', 'onboarding', 'equipment', 'employee-files', 'apex-chat'] },
  { title: 'Permissions', ids: ['create-users', 'edit-users', 'calendar-events', 'calendar-all', 'calendar-labels', 'door-codes-admin', 'client-handover', 'hubspot-accounts', 'downloads-admin'] },
];

/** Short names for the summary of a collapsed module and the columns of the Access table. */
export const SHORT_NAMES: Record<AppId, string> = {
  neutralizer: 'Neutralizer',
  'owner-lookup': 'Owner lookup',
  contracts: 'Contracts',
  'contracts-admin': 'Accept',
  'contracts-sign': 'Sign',
  'contracts-for-others': 'For others',
  'contracts-packing': 'Packing lists',
  'contracts-packing-sign': 'Sign packing lists',
  'contracts-view': 'View contracts',
  'contracts-archive': 'Archive',
  'contracts-archive-pdf': 'Archive PDF',
  complaints: 'Complaints',
  'complaints-admin': 'Administration',
  leave: 'Leave',
  'leave-admin': 'Administration',
  news: 'News',
  purchase: 'Purchase',
  'create-users': 'Create accounts',
  'edit-users': 'Edit profiles',
  'calendar-events': 'Calendar events',
  'calendar-all': 'Full calendar',
  'calendar-labels': 'Calendar labels',
  'door-codes-admin': 'Door codes',
  'client-handover': 'Hand over clients',
  'hubspot-accounts': 'HubSpot accounts',
  'phone-calls': 'Phone calls',
  contests: 'Contests',
  sales: 'Sales performance',
  commissions: 'Commissions',
  recruitment: 'Recruitment',
  'recruitment-admin': 'Administration',
  'tool-invoices': 'Tool invoices',
  onboarding: 'Onboarding',
  equipment: 'Equipment',
  'employee-files': 'Employee files',
  'downloads-admin': 'Downloads',
  'apex-chat': 'AI Assistant',
};

/** "Contracts: Accept, Packing lists": a module with the roles the person has, for a collapsed block. */
export function moduleSummary(id: AppId, value: readonly AppId[]): string {
  if (!value.includes(id)) return 'Off';
  const roles = (SUB[id] ?? []).filter((sub) => value.includes(sub)).map((sub) => SHORT_NAMES[sub]);
  return roles.length ? `On: ${roles.join(', ')}` : 'On';
}

export interface AccessTemplate {
  id: string;
  label: string;
  description: string;
  apps: AppId[];
}

const TRADE: AppId[] = ['contracts', 'complaints', 'leave', 'news', 'neutralizer', 'owner-lookup', 'apex-chat'];

/**
 * Typical sets by department (decision of the owner of 1.12.2026). Applying one replaces the ticks; they can be changed
 * afterwards. Complaint administration stays a choice by hand
 * (only Jadwiga Woźny, decision of 25.11.2026).
 */
export const TEMPLATES: AccessTemplate[] = [
  { id: 'trade', label: 'Trade', description: 'Traders: contracts, complaints, leave, news, the neutralizer, HubSpot owner lookup and the AI Assistant.', apps: TRADE },
  {
    id: 'administration',
    label: 'Administration',
    description: 'As Trade, plus accepting contracts, contracts for others, packing lists, leave administration, tool invoices, onboarding, equipment, employee files, downloads, calendar events and user accounts.',
    apps: [...TRADE, 'contracts-admin', 'contracts-for-others', 'contracts-packing', 'contracts-archive', 'contracts-archive-pdf', 'leave-admin', 'tool-invoices', 'onboarding', 'equipment', 'employee-files', 'downloads-admin', 'calendar-events', 'calendar-all', 'calendar-labels', 'create-users', 'edit-users'],
  },
  // Logistics looks at every contract without files (Paweł, 9.12.2026) and prepares packing lists (Paweł 18.12.2026).
  { id: 'logistics', label: 'Logistics', description: 'Every contract without files, preparing packing lists, leave, news and the AI Assistant.', apps: ['contracts-view', 'contracts-packing', 'leave', 'news', 'apex-chat'] },
  { id: 'basic', label: 'Basic', description: 'Leave, news and the AI Assistant (e.g. Finances).', apps: ['leave', 'news', 'apex-chat'] },
];

/**
 * The ticks after applying a template: its apps that may be given here (`shown`), in the order of APP_IDS; ticks
 * outside `shown` (apps hidden in this environment, or that the person giving them lacks) are kept as they are.
 */
export function applyTemplate(template: AccessTemplate, value: readonly AppId[], shown: readonly AppId[]): AppId[] {
  return APP_IDS.filter((id) => (shown.includes(id) ? template.apps.includes(id) : value.includes(id)));
}

/** The template the ticks match exactly (within `shown`), if any. */
export function matchingTemplate(value: readonly AppId[], shown: readonly AppId[]): AccessTemplate | undefined {
  const mine = shown.filter((id) => value.includes(id));
  return TEMPLATES.find((t) => {
    const theirs = shown.filter((id) => t.apps.includes(id));
    return theirs.length === mine.length && theirs.every((id) => mine.includes(id));
  });
}

/** What saving would change: apps given and taken away, by full name. */
export function accessChanges(before: readonly AppId[], after: readonly AppId[]): { added: string[]; removed: string[] } {
  return {
    added: APP_IDS.filter((id) => after.includes(id) && !before.includes(id)).map((id) => APP_NAMES[id]),
    removed: APP_IDS.filter((id) => before.includes(id) && !after.includes(id)).map((id) => APP_NAMES[id]),
  };
}

/** Whether an entry matches the search words (its full name, short name and description). */
export function matchesSearch(id: AppId, words: readonly string[], description = ''): boolean {
  const text = `${APP_NAMES[id]} ${SHORT_NAMES[id]} ${description}`.toLowerCase();
  return words.every((w) => text.includes(w));
}
