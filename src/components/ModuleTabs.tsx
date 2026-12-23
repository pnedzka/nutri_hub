import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { ScrollRow } from './ScrollRow';

export interface ModuleTab {
  to: string;
  label: string;
  count?: number;
}

const tabClass = (active: boolean) =>
  `inline-flex items-center gap-2 whitespace-nowrap min-h-11 px-3 border-b-2 text-sm font-medium ${
    active ? 'border-[#CC1F1F] text-gray-900' : 'border-transparent text-gray-500 hover:text-gray-800'
  }`;

/** The tabs under a module's heading (Leave, Contracts, Complaints, Purchase). */
export function ModuleTabs({ label, tabs }: { label: string; tabs: ModuleTab[] }) {
  return (
    <nav className="-mx-4 sm:mx-0 border-b border-gray-200" aria-label={label}>
      <ScrollRow>
        <div className="flex gap-1 px-4 sm:px-0">
          {tabs.map((tab) => (
            <NavLink key={tab.to} to={tab.to} end className={({ isActive }) => tabClass(isActive)}>
              {tab.label}
              {Boolean(tab.count) && <span className="rounded-full bg-[#CC1F1F] px-1.5 py-0.5 text-xs leading-none text-white">{tab.count}</span>}
            </NavLink>
          ))}
        </div>
      </ScrollRow>
    </nav>
  );
}

/** The same tabs for two views of one page (Team: Org chart / Directory), without an address of their own. */
export function ViewTabs<T extends string>({ label, tabs, value, onChange, className = '' }: {
  label: string;
  tabs: { id: T; label: ReactNode }[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div className={`flex gap-1 border-b border-gray-200 ${className}`} role="tablist" aria-label={label}>
      {tabs.map((tab) => (
        <button key={tab.id} type="button" role="tab" aria-selected={value === tab.id} className={tabClass(value === tab.id)} onClick={() => onChange(tab.id)}>
          {tab.label}
        </button>
      ))}
    </div>
  );
}
