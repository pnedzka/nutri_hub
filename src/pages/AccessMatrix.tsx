import { useState } from 'react';
import { Check, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { APP_NAMES, type AppId } from '../../shared/access.ts';
import { GROUPS, SHORT_NAMES, SUB } from '../../shared/accessGroups.ts';
import { available } from '../apps';
import type { UserRow } from './UsersPage';

// User management → Access: who has what, as a table of people and apps (in the groups of the Edit page), with
// "Who has…" to list the people with one app or role. Administrators have everything. Clicking a person opens Edit.

/** The columns: each group's entries, a module followed by its roles; only what this environment offers. */
function accessColumns(): { title: string; ids: AppId[] }[] {
  return GROUPS.map((g) => ({ title: g.title, ids: g.ids.flatMap((id) => [id, ...(SUB[id] ?? [])]).filter((id) => available(id)) })).filter((g) => g.ids.length > 0);
}

const has = (u: UserRow, id: AppId) => u.role === 'admin' || u.apps.includes(id);

export function AccessMatrix({ users }: { users: UserRow[] }) {
  const groups = accessColumns();
  const columns = groups.flatMap((g) => g.ids);
  const [only, setOnly] = useState<AppId | ''>('');
  const people = users.filter((u) => u.status !== 'deactivated' && (!only || has(u, only)));
  return (
    <div>
      <div className="flex flex-col gap-2 border-b border-gray-100 px-4 py-3 sm:flex-row sm:items-center sm:px-6">
        <label htmlFor="access-only" className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
          Who has
        </label>
        <select
          id="access-only"
          value={only}
          onChange={(e) => setOnly(e.target.value as AppId | '')}
          className="min-h-11 sm:min-h-9 rounded-lg border border-gray-200 bg-white px-3 text-base sm:text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#CC1F1F] focus:border-transparent"
        >
          <option value="">Anything (everyone)</option>
          {groups.map((g) => (
            <optgroup key={g.title} label={g.title}>
              {g.ids.map((id) => (
                <option key={id} value={id}>
                  {APP_NAMES[id]}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <span className="text-xs text-gray-500">
          {people.length} {people.length === 1 ? 'person' : 'people'}
          {only && ' (administrators have everything)'}
        </span>
      </div>
      {/* Phones: each person with what they have, by name; the table needs a wide screen. */}
      <ul className="divide-y divide-gray-100 sm:hidden" aria-label="People and their access">
        {people.map((u) => {
          const own = columns.filter((id) => has(u, id));
          return (
            <li key={u.id}>
              <Link to={`/users/${u.id}`} className="block px-4 py-3 active:bg-gray-50">
                <span className="block font-medium text-gray-900 [overflow-wrap:anywhere]">{u.full_name || u.email}</span>
                <span className="flex items-center gap-1 text-xs text-gray-500">
                  {u.role === 'admin' && <ShieldCheck size={12} className="text-[#CC1F1F]" />}
                  {u.role === 'admin' ? 'Admin' : u.profile.department || 'No department'}
                </span>
                <span className="mt-2 flex flex-wrap gap-1.5">
                  {u.role === 'admin' ? (
                    <span className="text-sm text-gray-600">Everything</span>
                  ) : own.length === 0 ? (
                    <span className="text-sm text-gray-500">No apps</span>
                  ) : (
                    own.map((id) => (
                      <span key={id} className={`rounded-full px-2 py-0.5 text-xs ${only === id ? 'bg-[#CC1F1F]/10 font-medium text-[#CC1F1F]' : 'bg-gray-100 text-gray-700'}`}>
                        {APP_NAMES[id]}
                      </span>
                    ))
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              <th rowSpan={2} className="sticky left-0 z-10 bg-white px-4 sm:px-6 py-2 text-left align-bottom border-b border-gray-100">
                Person
              </th>
              {groups.map((g) => (
                <th key={g.title} colSpan={g.ids.length} className="px-2 pt-3 pb-1 text-center border-l border-gray-100">
                  {g.title}
                </th>
              ))}
            </tr>
            <tr className="text-xs text-gray-600 border-b border-gray-100">
              {groups.flatMap((g) =>
                g.ids.map((id, i) => (
                  <th
                    key={id}
                    scope="col"
                    title={APP_NAMES[id]}
                    className={`px-2 py-2 font-medium align-bottom ${i === 0 ? 'border-l border-gray-100' : ''}`}
                  >
                    <span className={`block min-w-16 max-w-24 leading-tight ${isRole(id) ? 'font-normal' : ''}`}>
                      {isRole(id) && <span aria-hidden="true">↳ </span>}
                      {SHORT_NAMES[id]}
                    </span>
                  </th>
                )),
              )}
            </tr>
          </thead>
          <tbody>
            {people.map((u) => (
              <tr key={u.id} className="border-b border-gray-50 last:border-0 hover:bg-gray-50/60">
                <th scope="row" className="sticky left-0 z-10 bg-white px-4 sm:px-6 py-2 text-left font-normal">
                  <Link to={`/users/${u.id}`} className="block min-w-40 hover:underline">
                    <span className="block font-medium text-gray-900">{u.full_name || u.email}</span>
                    <span className="flex items-center gap-1 text-xs text-gray-500">
                      {u.role === 'admin' && <ShieldCheck size={12} className="text-[#CC1F1F]" />}
                      {u.role === 'admin' ? 'Admin' : u.profile.department || 'No department'}
                    </span>
                  </Link>
                </th>
                {columns.map((id) => (
                  <td key={id} className={`px-2 py-2 text-center ${only === id ? 'bg-[#CC1F1F]/5' : ''}`}>
                    {has(u, id) ? (
                      <Check size={16} className={`mx-auto ${u.role === 'admin' ? 'text-gray-400' : 'text-[#CC1F1F]'}`} aria-label={`${APP_NAMES[id]}: yes`} />
                    ) : (
                      <span className="text-gray-300" aria-label={`${APP_NAMES[id]}: no`}>
                        ·
                      </span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-gray-100 text-xs text-gray-500">
              <th scope="row" className="sticky left-0 z-10 bg-white px-4 sm:px-6 py-2 text-left font-medium">
                Without administrators
              </th>
              {columns.map((id) => (
                <td key={id} className="px-2 py-2 text-center">
                  {people.filter((u) => u.role !== 'admin' && u.apps.includes(id)).length}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

const isRole = (id: AppId) => Object.values(SUB).some((subs) => subs?.includes(id));
