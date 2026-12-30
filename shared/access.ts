// Which apps a person may use. The list lives in `profiles.apps` (shared Supabase of the Document neutralizer);
// administrators may use every app. Each app checks access itself; the hub only shows the tiles a person may use.
// News, Leave and Purchase Manager are modules of the hub itself (/news, /leave, /purchase); their API checks access
// with requireApp. "Create user accounts" is not an app but a permission kept in the same list: its holder opens
// User management to invite new people (see canCreateAccount).

export const APP_IDS = [
  'neutralizer',
  'owner-lookup',
  'news',
  'leave',
  'leave-admin',
  'purchase',
  'contracts',
  'contracts-admin',
  'contracts-sign',
  'contracts-for-others',
  'contracts-packing',
  'contracts-packing-sign',
  'contracts-view',
  'contracts-archive',
  'contracts-archive-pdf',
  'complaints',
  'complaints-admin',
  'create-users',
  'edit-users',
  'calendar-events',
  'calendar-all',
  'calendar-labels',
  'door-codes-admin',
  'client-handover',
  'hubspot-accounts',
  'phone-calls',
  'contests',
  'sales',
  'commissions',
  'recruitment',
  'recruitment-admin',
  'tool-invoices',
  'onboarding',
  'equipment',
  'employee-files',
  'downloads-admin',
  'apex-chat',
] as const;
export type AppId = (typeof APP_IDS)[number];

export const APP_NAMES: Record<AppId, string> = {
  neutralizer: 'Document neutralizer',
  'owner-lookup': 'HubSpot owner lookup',
  news: 'News',
  leave: 'Leave',
  'leave-admin': 'Leave administration',
  purchase: 'Purchase',
  contracts: 'Contracts',
  'contracts-admin': 'Contract administration (accepts contracts)',
  'contracts-sign': 'Contract signing',
  'contracts-for-others': 'Create contracts for other traders',
  'contracts-packing': 'Prepare packing lists',
  'contracts-packing-sign': 'Sign packing lists',
  'contracts-view': 'View contracts (read only)',
  'contracts-archive': 'Intranet contract archive (all contracts)',
  'contracts-archive-pdf': 'Download old contracts as PDF',
  complaints: 'Complaints',
  'complaints-admin': 'Complaint administration',
  'create-users': 'Create user accounts',
  'edit-users': 'Edit user profiles',
  'calendar-events': 'Add calendar events',
  'calendar-all': 'Full calendar',
  'calendar-labels': 'Manage calendar labels',
  'door-codes-admin': 'Manage door codes',
  'client-handover': 'Hand over own clients',
  'hubspot-accounts': 'Create HubSpot accounts',
  'phone-calls': 'Phone calls analyser',
  contests: 'Sales contests',
  sales: 'Sales performance',
  commissions: 'Commission settlements',
  recruitment: 'Recruitment',
  'recruitment-admin': 'Recruitment administration',
  'tool-invoices': 'Tool invoices',
  onboarding: 'Onboarding',
  equipment: 'Equipment',
  'employee-files': 'Employee files',
  'downloads-admin': 'Manage downloads',
  'apex-chat': 'AI Assistant',
};

/**
 * The apps a new account gets ticked by default: all except Purchase Manager, which only the purchase team uses
 * (supplier offers and purchase prices), the permission to create accounts, Leave administration (decision of
 * 25.11.2026: chosen people manage everyone's leave without being administrators) and the permissions of the
 * Contract generator (accepting contracts: administration; signing: Marcin Niećko and the board; creating contracts
 * for other traders: chosen people of administration, e.g. Klaudia Adamek). Complaints are ticked by hand (decision of
 * 25.11.2026), their administration too (Jadwiga Woźny). "Add calendar events" (decision of 30.11.2026) is ticked
 * for Board and Administration, by hand or by the migration that gave it to them. "Manage door codes" (3.12.2026)
 * changes the PINs of the office doors (every active account sees them anyway); ticked by hand, e.g. Jadwiga Woźny.
 * "Full calendar" (decision of 9.12.2026) shows every event of the company calendar and the type of everyone's leave;
 * ticked by hand (at the start: everyone of Board and Administration, who saw it by department before). "Manage
 * calendar labels" (9.12.2026) keeps the list of labels of events (name and colour); at the start administration.
 * "View contracts (read only)" (Paweł, 9.12.2026: logistics, e.g. Marek Wilk) shows every contract without files.
 * "Intranet contract archive (all contracts)" (Paweł, 11.12.2026: Jadwiga Woźny, Klaudia Adamek) shows every old
 * contract in Contracts → Archive (old intranet); without it a trader sees only their own.
 * "Download old contracts as PDF" (Paweł, 17.12.2026: Jadwiga Woźny, Klaudia Adamek; administrators anyway) downloads
 * an old contract from Archive (old intranet) as a PDF; ticked by hand.
 * "Sign packing lists" (Paweł, 14.12.2026: Jadwiga Woźny of administration) signs and issues packing lists like
 * Contract signing and the board, without signing contracts; ticked by hand.
 * "Phone calls analyser" (Paweł, 12.12.2026: Klaudia Adamek of administration imports the T-Mobile invoices) opens
 * /calls without the administrator's role; administrators have it anyway.
 * "Sales contests" (Paweł, 22.12.2026: Klaudia Adamek, Jadwiga Woźny) sets up contests on /contests and sees every
 * participant's value in EUR, without the administrator's role; ticked by hand.
 * "Recruitment" and "Recruitment administration" (Paweł, 12.12.2026: candidates' CVs from join@, personal data) are
 * ticked by hand; at the start only administrators use the module.
 * "Hand over own clients" (Paweł, 17.12.2026: Michał Roman) gives one's own HubSpot companies, their contacts and open
 * tasks to another trader on Client transfers, without a request and an approval; ticked by hand.
 * "Create HubSpot accounts" (Paweł, 26.12.2026: Jadwiga Woźny) gets the to-do and the e-mail when a new person needs a
 * HubSpot account, like the administrators; ticked by hand. The account itself is made in HubSpot.
 * "Tool invoices" (Paweł, 22.12.2026: administration downloads the invoices of the company's online tools itself) is
 * ticked by hand.
 * "Onboarding" (Paweł, 27.12.2026: whoever prepares the phone, laptop and accounts of a new person) is ticked by hand;
 * people with "Create user accounts" open it too (seesOnboarding). "Equipment" (Paweł, 28.12.2026: a module of its own)
 * opens only the register of company equipment; everyone who opens Onboarding has it (seesEquipment).
 * "Employee files" (Paweł, 29.12.2026: administration, i.e. Jadwiga Woźny and Klaudia Adamek) opens everyone's contracts,
 * NDAs and handover protocols (personal data) and brings the alerts about them; only administrators give it.
 * "Manage downloads" (Paweł, 28.12.2026) adds, replaces and deletes the files on Downloads, which everyone downloads;
 * ticked by hand.
 * "Sales performance" (`sales`, Paweł, 29.12.2026: Marcin Niećko) opens /sales to read: the team, each trader's report
 * and the monthly reports. Settings (pay, targets) and writing, correcting and approving the monthly reports stay with
 * administrators. In the AI Assistant it opens the sales history of every trader (30.12.2026). Ticked by hand.
 * "Commission settlements" (`commissions`, Paweł, 30.12.2026: Jadwiga Woźny) opens the quarterly commissions of every
 * trader to answer the administrators' questions; without Sales performance only that tab. Only administrators give it.
 * The AI Assistant (`apex-chat`) is ticked for new accounts too (Paweł, 15.12.2026: everyone has it; what it knows
 * follows the other permissions).
 */
const NOT_DEFAULT: readonly string[] = ['purchase', 'create-users', 'edit-users', 'leave-admin', 'contracts-admin', 'contracts-sign', 'contracts-for-others', 'contracts-packing', 'contracts-packing-sign', 'contracts-view', 'contracts-archive', 'contracts-archive-pdf', 'complaints', 'complaints-admin', 'calendar-events', 'calendar-all', 'calendar-labels', 'door-codes-admin', 'client-handover', 'hubspot-accounts', 'phone-calls', 'contests', 'sales', 'commissions', 'recruitment', 'recruitment-admin', 'tool-invoices', 'onboarding', 'equipment', 'employee-files', 'downloads-admin'];
export const DEFAULT_APPS: readonly AppId[] = APP_IDS.filter((id) => !NOT_DEFAULT.includes(id));

export type Role = 'admin' | 'user';

export const isAppId = (value: unknown): value is AppId => typeof value === 'string' && (APP_IDS as readonly string[]).includes(value);

/** Known app ids only, without duplicates, in the order of APP_IDS. */
export function toApps(value: unknown): AppId[] {
  const given = new Set(Array.isArray(value) ? value.filter(isAppId) : []);
  return APP_IDS.filter((id) => given.has(id));
}

/**
 * Hub modules still in development (decision of 20.10.2026; Phone calls analyser from 22.10.2026, Purchase Manager
 * from 28.10.2026): they work only
 * where VITE_HUB_MODULES lists them (Preview: "news,leave,calls"). On production the variable is not set, so their tiles, pages and choices in User
 * management are hidden and their API answers 404. Releasing a module: add it to VITE_HUB_MODULES in Production,
 * or remove it from this list.
 */
export const DEV_MODULES: readonly ModuleId[] = ['news', 'leave', 'calls', 'contracts', 'complaints', 'sales', 'regulatory', 'recruitment', 'apex-chat', 'tool-invoices', 'ai-costs', 'onboarding'];

/**
 * An app, or a tool of the hub that is not an app in profiles.apps (administrators only): Phone calls analyser (its
 * permission for others is 'phone-calls', from 12.12.2026). Sales performance (/sales, from 3.12.2026: the board's view of the sales team) has the permission 'sales' from 29.12.2026.
 */
export type ModuleId = AppId | 'calls' | 'regulatory' | 'ai-costs';

/**
 * Regulatory status (/regulatory, 11.12.2026): may a product be sold in Poland (EU novel food). Not a permission of
 * its own: everyone who works with products (Contracts or Purchase Manager) and administrators. The same module
 * switches on the warnings in Contracts and Purchase Manager.
 */
export const seesRegulatory = (person: { role: Role; apps: readonly string[] }) =>
  person.role === 'admin' || ['contracts', 'contracts-admin', 'contracts-sign', 'contracts-view', 'contracts-for-others', 'contracts-packing', 'contracts-packing-sign', 'purchase'].some((app) => person.apps.includes(app));

/** Whether an app is switched on; `enabledModules` is the value of VITE_HUB_MODULES (module ids, comma-separated). */
export function isAvailable(app: ModuleId, enabledModules: string | undefined): boolean {
  // The permissions of a module (Contract generator, Leave) are on wherever the module is; Equipment comes with Onboarding.
  const module: ModuleId = app.startsWith('contracts-') ? 'contracts' : app === 'leave-admin' ? 'leave' : app === 'complaints-admin' ? 'complaints' : app === 'phone-calls' ? 'calls' : app === 'recruitment-admin' ? 'recruitment' : app === 'equipment' ? 'onboarding' : app === 'commissions' ? 'sales' : app;
  if (!DEV_MODULES.includes(module)) return true;
  return (enabledModules ?? '').split(',').map((id) => id.trim()).includes(module);
}

/**
 * What "Create user accounts" opens by itself, because the Add user wizard and an onboarding take it (Paweł,
 * 28.12.2026): the list of tasks, the equipment, everyone's contact details and the door codes. The days of leave of the
 * new person are set in the wizard; Leave administration stays separate, as it shows everyone's kind of leave.
 */
export const WITH_CREATE_USERS: readonly AppId[] = ['onboarding', 'equipment', 'edit-users', 'door-codes-admin'];

export function canUse(person: { role: Role; apps: readonly string[] }, app: AppId): boolean {
  return person.role === 'admin' || person.apps.includes(app) || (WITH_CREATE_USERS.includes(app) && person.apps.includes('create-users'));
}

/**
 * The apps a person may give a new account: administrators any, others only the ones ticked for them, except
 * "Edit user profiles", "Employee files" (personal data) and "Commission settlements" (pay), which only administrators give.
 */
export function grantableApps(person: { role: Role; apps: readonly string[] }): AppId[] {
  return APP_IDS.filter((id) => person.role === 'admin' || (person.apps.includes(id) && !['edit-users', 'employee-files', 'commissions'].includes(id)));
}

/**
 * "Edit user profiles" (decision of 25.11.2026, Klaudia Adamek of administration): its holder opens User management
 * and changes everyone's contact details, photo, name and manager, without being an administrator. Roles, apps,
 * passwords, e-mail links, deactivation and deletion stay with administrators.
 */
export function canEditProfiles(person: { role: Role; apps: readonly string[] }): boolean {
  return canUse(person, 'edit-users');
}

/**
 * Why a person may not create this account, or null when they may. Administrators create any account; a person
 * with "Create user accounts" goes through the whole Add user wizard (manager, mailbox, start password; owner's
 * decision of 13.12.2026), but only for users (not administrators) with apps they have themselves, so nobody gets
 * more access through an account they set up.
 */
export function newAccountProblem(
  creator: { role: Role; apps: readonly string[] },
  account: { role: Role; apps: readonly AppId[] },
): string | null {
  if (creator.role === 'admin') return null;
  if (!creator.apps.includes('create-users')) return 'Only administrators and people allowed to create user accounts can do this.';
  if (account.role === 'admin') return 'Only administrators can create administrator accounts.';
  const extra = account.apps.filter((id) => !grantableApps(creator).includes(id));
  if (extra.length) return `You can only give apps you have yourself (not: ${extra.map((id) => APP_NAMES[id]).join(', ')}).`;
  return null;
}
