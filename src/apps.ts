import { ArrowLeftRight, BarChart3, CalendarDays, CalendarRange, Download, FileSignature, FileText, Gauge, Laptop, MonitorSmartphone, Newspaper, PackageSearch, PhoneCall, ReceiptText, ShieldAlert, ShieldCheck, Sparkles, Trophy, UserPlus, UserRoundSearch, UserSearch, Users, UsersRound, type LucideIcon } from 'lucide-react';
import { canUse, isAppId, isAvailable, seesRegulatory, type AppId, type ModuleId } from '../shared/access.ts';
import { usesContracts } from '../shared/contractsApi.ts';
import { seesEquipment, seesOnboarding } from '../shared/onboarding.ts';
import { canSeeWidget } from '../shared/dashboard.ts';
import type { AppUser } from './lib/user';

export interface AppTile {
  /** 'users', 'calls', 'sales' and 'ai-costs' are administrators' tools (not in profiles.apps), 'team' and 'downloads' are for everyone. */
  id: AppId | 'users' | 'team' | 'calls' | 'sales' | 'ai-costs' | 'calendar' | 'regulatory' | 'client-transfers' | 'downloads';
  name: string;
  description: string;
  /** An address, or a path inside the hub (starts with "/"). */
  url: string;
  icon: LucideIcon;
  /**
   * 'app': shown to people who may use the app (`profiles.apps`; administrators see all).
   * 'everyone': every signed-in person (Team, Downloads).
   * 'calendar': the Calendar module, for the people who see the calendar widget (seesCalendar).
   * 'regulatory': Regulatory status, for everyone who works with products (seesRegulatory, shared/access.ts).
   * 'transfers': Client transfers, for the people who ask for a client, decide or hand over (seesClientTransfers).
   * 'onboarding': Onboarding, also for people who create user accounts (seesOnboarding, shared/onboarding.ts).
   * 'equipment': the register of equipment, also for everyone who opens Onboarding (seesEquipment).
   * 'admin': administrators, and people with the permission of the same id if there is one (Sales contests). Hiding a tile is only a convenience: each app checks access itself.
   */
  audience: 'app' | 'everyone' | 'calendar' | 'regulatory' | 'transfers' | 'onboarding' | 'equipment' | 'admin';
  /**
   * Opens in a new tab: apps outside our user base (the intranet). Our own apps open in the same tab and link back
   * to the hub from their header.
   */
  newTab?: boolean;
  /** A short label on the tile, e.g. "Separate sign-in". */
  note?: string;
}

// Production addresses by default. Preview deployments (the develop branch and pull requests) point the tiles at the
// apps' develop deployments with VITE_NEUTRALIZER_URL and VITE_OWNER_LOOKUP_URL.
const env = import.meta.env;
const address = (value: string | undefined, fallback: string) => (value || fallback).replace(/\/+$/, '');

export const OWNER_LOOKUP_URL = address(env.VITE_OWNER_LOOKUP_URL, 'https://whoisowner.vercel.app');
export const NEUTRALIZER_URL = address(env.VITE_NEUTRALIZER_URL, 'https://nutridocumentation-nxdi.vercel.app');

/** Whether an app is switched on here: News, Leave and Phone calls analyser only where VITE_HUB_MODULES lists them (shared/access.ts). */
export const available = (id: ModuleId, enabledModules: string | undefined = env.VITE_HUB_MODULES) => isAvailable(id, enabledModules);

/**
 * Every app of the hub. A new app is one entry here and one id in shared/access.ts (see README). News and Leave are
 * modules of the hub itself (paths), the others separate apps reached through one sign-in.
 */
export const APPS: AppTile[] = [
  {
    id: 'neutralizer',
    name: 'Document neutralizer',
    description: 'Remove client details from documents before you share them.',
    url: NEUTRALIZER_URL,
    icon: FileText,
    audience: 'app',
  },
  {
    id: 'owner-lookup',
    name: 'HubSpot owner lookup',
    description: 'Find out who owns a company or contact in HubSpot.',
    url: OWNER_LOOKUP_URL,
    icon: UserSearch,
    audience: 'app',
  },
  {
    id: 'news',
    name: 'News',
    description: 'Company events and welcomes, with photos, comments and likes.',
    url: '/news',
    icon: Newspaper,
    audience: 'app',
  },
  {
    id: 'leave',
    name: 'Leave',
    description: "Leave requests, your balance and the team's absence calendar.",
    url: '/leave',
    icon: CalendarDays,
    audience: 'app',
  },
  {
    // The Calendar module (9.12.2026): the month of the company calendar and its labels.
    id: 'calendar',
    name: 'Calendar',
    description: 'The company calendar by month: events, holidays and who is away.',
    url: '/calendar',
    icon: CalendarRange,
    audience: 'calendar',
  },
  {
    id: 'purchase',
    name: 'Purchase',
    description: 'The BID BUY board and ticket list, and products AI proposed.',
    url: '/purchase',
    icon: PackageSearch,
    audience: 'app',
  },
  {
    id: 'contracts',
    name: 'Contracts',
    description: 'Sales and purchase contracts: generate, accept, sign and send them to the client.',
    url: '/contracts',
    icon: FileSignature,
    audience: 'app',
  },
  {
    // Client transfers (in the menu since 23.12.2026; before, only links led to it).
    id: 'client-transfers',
    name: 'Client transfers',
    description: 'Ask to take over a client in HubSpot, and follow or decide on the requests.',
    url: '/client-transfers',
    icon: ArrowLeftRight,
    audience: 'transfers',
  },
  {
    // Regulatory status (11.12.2026): may a product be sold in Poland (EU novel food).
    id: 'regulatory',
    name: 'Regulatory status',
    description: 'Can I sell this in Poland? Novel food status of our products from the EU sources.',
    url: '/regulatory',
    icon: ShieldCheck,
    audience: 'regulatory',
  },
  {
    id: 'complaints',
    name: 'Complaints',
    description: "Clients' complaints about delivered goods: register, handle with the supplier and settle them.",
    url: '/complaints',
    icon: ShieldAlert,
    audience: 'app',
  },
  {
    id: 'team',
    name: 'Team',
    description: 'Contact details of your colleagues: phones, e-mails and offices.',
    url: '/team',
    icon: UsersRound,
    audience: 'everyone',
  },
  {
    // Company files (28.12.2026): everyone downloads, people with "Manage downloads" add them.
    id: 'downloads',
    name: 'Downloads',
    description: 'Company files to download: the letterhead, templates, logos and forms.',
    url: '/downloads',
    icon: Download,
    audience: 'everyone',
  },
  {
    // The "Create user accounts" permission: User management with only the form for a new account.
    id: 'create-users',
    name: 'New user accounts',
    description: 'Invite new colleagues and choose which of your apps they can use.',
    url: '/users/new',
    icon: UserPlus,
    audience: 'app',
  },
  {
    // The "Edit user profiles" permission: User management with contact details, photo, name and manager of everyone.
    id: 'edit-users',
    name: 'User profiles',
    description: "Change colleagues' contact details, photo and manager.",
    url: '/users',
    icon: Users,
    audience: 'app',
  },
  {
    // "Phone calls analyser" for someone who is not an administrator (12.12.2026); administrators use the tile below.
    id: 'phone-calls',
    name: 'Phone calls analyser',
    description: 'Import T-Mobile invoices and see who called how much, month by month.',
    url: '/calls',
    icon: PhoneCall,
    audience: 'app',
  },
  {
    // Recruitment (12.12.2026): candidates' applications from join@ with the CV and an AI summary.
    id: 'recruitment',
    name: 'Recruitment',
    description: "Job applications from join@: candidates' CVs, AI summaries, statuses and notes.",
    url: '/recruitment',
    icon: UserRoundSearch,
    audience: 'app',
  },
  {
    // Tool invoices (22.12.2026): administration downloads the invoices of the company's online tools itself.
    id: 'tool-invoices',
    name: 'Tool invoices',
    description: 'Invoices of the online tools we pay for, month by month, ready to download.',
    url: '/tool-invoices',
    icon: ReceiptText,
    audience: 'app',
  },
  {
    // Onboarding (27.12.2026): the tasks for each new person and their equipment.
    id: 'onboarding',
    name: 'Onboarding',
    description: 'Prepare the phone, laptop and accounts of a new person, step by step.',
    url: '/onboarding',
    icon: Laptop,
    audience: 'onboarding',
  },
  {
    // The register of company equipment (28.12.2026, Paweł: a module of its own, not a tab of Onboarding).
    id: 'equipment',
    name: 'Equipment',
    description: 'Company laptops, phones, monitors and accessories: who has what and what is free.',
    url: '/equipment',
    icon: MonitorSmartphone,
    audience: 'equipment',
  },
  {
    // Your personal Nutri APEX (14.12.2026): chat about the data the person may see in the Intranet; the assistant
    // button is on every screen, this tile opens the history of conversations.
    id: 'apex-chat',
    name: 'AI Assistant',
    description: 'Ask about your clients, contracts, supplier offers and BIDs in plain language.',
    url: '/apex',
    icon: Sparkles,
    audience: 'app',
  },
  {
    id: 'users',
    name: 'User management',
    description: 'Invite people, choose their apps, reset passwords and assign roles.',
    url: '/users',
    icon: Users,
    audience: 'admin',
  },
  {
    id: 'calls',
    name: 'Phone calls analyser',
    description: 'Import T-Mobile invoices and see who called how much, month by month.',
    url: '/calls',
    icon: PhoneCall,
    audience: 'admin',
  },
  {
    id: 'sales',
    name: 'Sales performance',
    description: 'The sales team at a glance: alerts, ranking, trends and a report for each trader.',
    url: '/sales',
    icon: BarChart3,
    audience: 'admin',
  },
  {
    id: 'ai-costs',
    name: 'AI costs',
    description: 'What AI costs us: budgets, the forecast for the month, alerts and every key, workflow and tool.',
    url: '/ai-costs',
    icon: Gauge,
    audience: 'admin',
  },
  {
    id: 'contests',
    name: 'Sales contests',
    description: 'Set up sales contests: participants, days, prize and what counts.',
    url: '/contests',
    icon: Trophy,
    audience: 'admin',
  },
];

export interface AppSection {
  title: string;
  apps: AppTile[];
}

/** The Calendar module: the same people as the calendar widget on the home page (canSeeWidget, shared/dashboard.ts). */
export const seesCalendar = (user: Pick<AppUser, 'role' | 'apps'>, enabledModules: string | undefined = env.VITE_HUB_MODULES) =>
  canSeeWidget({ role: user.role, apps: user.apps, department: null }, 'calendar', available('leave', enabledModules));

/**
 * Client transfers in the menu: administrators, contract administration (they decide), and the people who may ask
 * (Contracts or HubSpot owner lookup) or hand over their own clients, as the server checks (api/_lib/clientTransfers.ts).
 * A manager with none of these decides from the notification; the browser does not know who manages whom here.
 */
export const seesClientTransfers = (user: Pick<AppUser, 'role' | 'apps'>, enabledModules: string | undefined = env.VITE_HUB_MODULES) =>
  user.role === 'admin' ||
  canUse(user, 'owner-lookup') ||
  canUse(user, 'client-handover') ||
  (available('contracts', enabledModules) && (canUse(user, 'contracts') || canUse(user, 'contracts-admin')));

/** The tiles a person sees, in sections; admins also get "Administration". Empty sections are left out. */
export function sectionsFor(
  user: Pick<AppUser, 'role' | 'apps'>,
  apps: AppTile[] = APPS,
  enabledModules: string | undefined = env.VITE_HUB_MODULES,
): AppSection[] {
  const sections: AppSection[] = [
    {
      title: 'Your apps',
      apps: apps.filter(
        (a) =>
          a.audience === 'everyone' ||
          (a.audience === 'calendar' && seesCalendar(user, enabledModules)) ||
          (a.audience === 'transfers' && seesClientTransfers(user, enabledModules)) ||
          (a.audience === 'regulatory' && available('regulatory', enabledModules) && seesRegulatory(user)) ||
          (a.audience === 'onboarding' && available('onboarding', enabledModules) && seesOnboarding(user)) ||
          (a.audience === 'equipment' && available('equipment', enabledModules) && seesEquipment(user)) ||
          // An administrators' tool given to someone else (Sales contests, 22.12.2026).
          (a.audience === 'admin' && user.role !== 'admin' && isAppId(a.id) && available(a.id, enabledModules) && canUse(user, a.id)) ||
          // Administrators create accounts in User management (Administration).
          (a.audience === 'app' && isAppId(a.id) && available(a.id, enabledModules) && (a.id === 'contracts' ? usesContracts(user) : canUse(user, a.id)) && !(a.id === 'create-users' && user.role === 'admin') &&
            !(a.id === 'edit-users' && user.role === 'admin') &&
            // Administrators open Phone calls analyser from Administration.
            !(a.id === 'phone-calls' && user.role === 'admin') &&
            // With "Edit user profiles", "Add user" is on the User profiles page.
            !(a.id === 'create-users' && user.apps.includes('edit-users'))),
      ),
    },
  ];
  if (user.role === 'admin') {
    sections.push({ title: 'Administration', apps: apps.filter((a) => a.audience === 'admin' && (!(a.id === 'calls' || a.id === 'sales' || a.id === 'ai-costs') || available(a.id, enabledModules))) });
  }
  return sections.filter((s) => s.apps.length > 0);
}

/** Where a tile leads: a path of the hub, an app reached through one sign-in (/sso), or an outside address. */
export function tileTarget(app: AppTile, ssoApp: (id: string) => boolean): { path: string } | { href: string } {
  if (app.url.startsWith('/')) return { path: app.url };
  if (ssoApp(app.id)) return { path: `/sso?${new URLSearchParams({ app: app.id })}` };
  return { href: app.url };
}

/**
 * The side menu (decision of 23.11.2026: apps move from the home page to a menu): "Work" = modules of the hub,
 * "Tools" = separate apps, "Administration" = administrators' tools and "New user accounts". Same apps and the same
 * rules as the tiles (sectionsFor).
 */
export function navSectionsFor(
  user: Pick<AppUser, 'role' | 'apps'>,
  apps: AppTile[] = APPS,
  enabledModules: string | undefined = env.VITE_HUB_MODULES,
): AppSection[] {
  const visible = sectionsFor(user, apps, enabledModules).flatMap((s) => s.apps);
  const isAdminTool = (a: AppTile) => a.audience === 'admin' || a.id === 'create-users' || a.id === 'edit-users' || a.id === 'phone-calls' || a.id === 'onboarding' || a.id === 'equipment';
  const sections: AppSection[] = [
    { title: 'Work', apps: visible.filter((a) => !isAdminTool(a) && a.url.startsWith('/')) },
    { title: 'Tools', apps: visible.filter((a) => !isAdminTool(a) && !a.url.startsWith('/')) },
    { title: 'Administration', apps: visible.filter(isAdminTool) },
  ];
  return sections.filter((s) => s.apps.length > 0);
}
