import { useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { chipClass } from '../lib/chip';
import { APP_IDS, APP_NAMES, type AppId } from '../../shared/access.ts';
import { GROUPS, SUB, TEMPLATES, applyTemplate, matchesSearch, matchingTemplate, moduleSummary, parentsOf, toggleApp } from '../../shared/accessGroups.ts';
import { APPS, available } from '../apps';
import { Input } from './Input';

// The checkboxes of the apps a person may use: in the form for a new account (User management → Add user) and on
// the account's Edit page. Groups (shared/accessGroups.ts): separate apps, hub modules and permissions. A module with
// its own roles (Contracts, Complaints, Leave) is a block that folds; folded, it says which roles the person has.
// Templates by department tick a typical set in one click; a search narrows the list.

const DESCRIPTIONS: Partial<Record<AppId, string>> = {
  ...Object.fromEntries(APPS.map((a) => [a.id, a.description])),
  'leave-admin': "Manages everyone's leave: enters leave and sick leave for others, sets days of leave. Requests are still approved by the manager.",
  'contracts-admin': 'Accepts contracts after entering the order in enova; sees all contracts.',
  'contracts-sign': 'Signs contracts; board members sign those above 100 000 EUR.',
  'contracts-for-others': 'Creates contracts on behalf of other traders; they go through the usual approval.',
  'contracts-archive': 'Sees every old contract from the intranet in Archive (old intranet); without it a trader sees only their own.',
  'contracts-archive-pdf': 'Downloads the old contracts they see in Archive (old intranet) as a PDF.',
  'contracts-packing': 'Prepares and corrects packing lists of every accepted sales contract (e.g. logistics); signing stays with Sign packing lists, Contract signing and the board.',
  'contracts-packing-sign': 'Signs and issues packing lists (their signature goes into the PDF) and gets the e-mail when one waits for a signature. Does not sign contracts.',
  'contracts-view': 'Sees every contract and the whole intranet archive, its stage and shipments, without files (PDFs, scans). For logistics; with the packing lists role (under Contracts) it also prepares packing lists, still without files.',
  'complaints-admin': 'Sees and handles every complaint, assigns who handles it and cancels complaints.',
  'create-users': 'Invites new people, with apps they have themselves.',
  'calendar-events': "Adds events to the company's Google Calendar from the Calendar widget and deletes the ones they added.",
  'calendar-all': "Sees every event of the company calendar and the type of everyone's leave. Others see only events marked Visible to everyone.",
  'calendar-labels': 'Adds, renames, recolours and deletes the labels people choose for calendar events.',
  'door-codes-admin': 'Enters the shared and personal PINs of the office doors shown on the home page. Never sees anyone\'s personal code.',
  'client-handover': 'Gives their own clients in HubSpot (the company, its contacts and open tasks) to another trader on Client transfers, without asking for approval.',
  'hubspot-accounts': 'Gets a to-do and an e-mail when a new person needs a HubSpot account, as administrators do. Needs its own rights in HubSpot to add users.',
  'phone-calls': 'Imports the T-Mobile invoices and sees the phone calls report of every employee (personal data).',
  contests: "Sets up sales contests (participants, days, prize) and sees every participant's contracts and their value in EUR.",
  'tool-invoices': 'Downloads the invoices of the online tools the company pays for.',
  onboarding: 'Leads the onboarding of new people (tasks, equipment, handover card), with the equipment register. People who create user accounts have it anyway.',
  equipment: 'Keeps the register of company equipment: adds and corrects devices and changes who has them. Comes with Onboarding anyway.',
  'downloads-admin': 'Adds, replaces and deletes the files on Downloads (letterhead, templates, logos). Everyone can download them.',
  recruitment: "Sees candidates' applications and CVs from join@, changes their status, rates them and adds notes (personal data).",
  'recruitment-admin': 'Opens and closes positions, deletes candidates on request and sets how long applications are kept.',
  'edit-users': "Changes everyone's contact details, photo, name and manager in User management. Roles, apps and passwords stay with administrators.",
};

function Row({ id, checked, disabled, onToggle, nested }: { id: AppId; checked: boolean; disabled: boolean; onToggle: (on: boolean) => void; nested?: boolean }) {
  return (
    <label
      className={`flex items-start gap-3 px-4 py-3 min-h-11 ${nested ? 'pl-11 bg-gray-50/60' : ''} ${
        disabled ? 'cursor-default' : 'cursor-pointer hover:bg-gray-50'
      }`}
    >
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[#CC1F1F]" checked={checked} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} />
      <span className="min-w-0">
        <span className={`block text-sm font-medium ${disabled && !checked ? 'text-gray-500' : 'text-gray-900'}`}>{APP_NAMES[id]}</span>
        {DESCRIPTIONS[id] && <span className="block text-xs text-gray-500">{DESCRIPTIONS[id]}</span>}
      </span>
    </label>
  );
}

/**
 * Checkboxes for the apps a person may use. Administrators may use every app, so the list is then a note instead.
 * `options` limits the list (someone who is not an administrator gives only their own apps).
 */
export function AppPicker({
  value,
  onChange,
  admin,
  disabled,
  options = APP_IDS,
}: {
  value: AppId[];
  onChange: (apps: AppId[]) => void;
  admin: boolean;
  disabled?: boolean;
  options?: readonly AppId[];
}) {
  const [query, setQuery] = useState('');
  // Modules folded by hand; unfolded at first when the person has the module, so its roles are in sight.
  const [folded, setFolded] = useState<Partial<Record<AppId, boolean>>>({});
  if (admin) {
    return <p className="rounded-lg bg-gray-50 px-4 py-3 text-sm text-gray-600">Administrators can use every app and manage users.</p>;
  }
  const shown = options.filter((id) => available(id));
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (id: AppId) => matchesSearch(id, words, DESCRIPTIONS[id]);
  const toggle = (id: AppId, on: boolean) => {
    onChange(toggleApp(value, id, on));
  };
  const row = (id: AppId, nested = false) => {
    const parents = parentsOf(id);
    const needsParent = parents.length > 0 && !parents.some((p) => value.includes(p));
    return (
      <li key={id}>
        <Row id={id} nested={nested} checked={value.includes(id)} disabled={Boolean(disabled) || needsParent} onToggle={(on) => toggle(id, on)} />
      </li>
    );
  };
  const entry = (id: AppId) => {
    const subs = (SUB[id] ?? []).filter((sub) => shown.includes(sub));
    const visibleSubs = words.length ? subs.filter(hit) : subs;
    if (words.length && !hit(id) && visibleSubs.length === 0) return [];
    if (subs.length === 0) return [row(id)];
    const isFolded = words.length ? false : (folded[id] ?? !value.includes(id));
    return [
      <li key={id}>
        <div className="flex items-stretch">
          <div className="min-w-0 flex-1">
            <Row id={id} checked={value.includes(id)} disabled={Boolean(disabled)} onToggle={(on) => toggle(id, on)} />
          </div>
          <button
            type="button"
            className="flex shrink-0 items-center gap-1 px-4 text-xs font-medium text-gray-600 hover:bg-gray-50"
            aria-expanded={!isFolded}
            aria-label={`${isFolded ? 'Show' : 'Hide'} the roles in ${APP_NAMES[id]}`}
            onClick={() => setFolded({ ...folded, [id]: !isFolded })}
          >
            <span className="hidden sm:inline">{moduleSummary(id, value.filter((a) => a === id || subs.includes(a)))}</span>
            <ChevronDown size={16} className={`transition-transform ${isFolded ? '' : 'rotate-180'}`} />
          </button>
        </div>
      </li>,
      ...(isFolded ? [] : visibleSubs.map((sub) => row(sub, true))),
    ];
  };
  const chosen = shown.filter((id) => value.includes(id)).length;
  const current = matchingTemplate(value, shown);
  const groups = GROUPS.map((g) => ({ title: g.title, items: g.ids.filter((id) => shown.includes(id)).flatMap(entry) })).filter((g) => g.items.length > 0);
  return (
    <fieldset className="space-y-5" disabled={disabled}>
      <legend className="sr-only">Apps and permissions</legend>
      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">Start from a template</p>
        <div className="flex flex-wrap gap-2">
          {TEMPLATES.map((t) => (
            <button
              key={t.id}
              type="button"
              title={t.description}
              aria-pressed={current?.id === t.id}
              onClick={() => onChange(applyTemplate(t, value, shown))}
              className={chipClass(current?.id === t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-gray-500">A template replaces the ticks below; you can change them afterwards.</p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="sm:w-72">
          <Input
            id="apps-search"
            type="search"
            placeholder="Search apps and permissions…"
            aria-label="Search apps and permissions"
            leftIcon={<Search size={16} />}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500">
          <span>
            {chosen} of {shown.length} selected
          </span>
          <button type="button" className="font-medium link" onClick={() => onChange(APP_IDS.filter((id) => shown.includes(id) || value.includes(id)))}>
            Select all
          </button>
          <button type="button" className="font-medium text-gray-600 hover:underline" onClick={() => onChange(value.filter((id) => !shown.includes(id)))}>
            Clear
          </button>
        </div>
      </div>
      {groups.length === 0 && <p className="text-sm text-gray-500">Nothing matches “{query.trim()}”.</p>}
      {groups.map((g) => (
        <div key={g.title}>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-gray-500">{g.title}</p>
          <ul className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200">{g.items}</ul>
        </div>
      ))}
    </fieldset>
  );
}
