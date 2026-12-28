import { useEffect, useRef } from 'react';
import { ExternalLink, House, Menu, X } from 'lucide-react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { navSectionsFor, tileTarget, type AppTile } from '../apps';
import { useAuth } from '../lib/auth';
import { useFocusTrap } from '../lib/focusTrap';
import { isSsoApp } from '../lib/sso';

// The hub's side menu (decision of 23.11.2026): the apps moved here from the home page, which became a dashboard.
// Desktop: a column next to the content. Phone and tablet: a button in the top bar opens the same menu
// as a drawer (23.12.2026; it had a bar of its own under the header, which took room from every page).

const ITEM =
  'flex items-center gap-3 min-h-11 lg:min-h-9 pointer-coarse:min-h-11 rounded-lg px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]';
const IDLE = 'text-gray-600 hover:bg-white hover:text-gray-900';
const ACTIVE = 'bg-white text-[#CC1F1F] font-semibold shadow-sm';

/** Which hub path a menu item stands for, so the item stays marked inside its module (/news/123 → News). */
const isActivePath = (path: string, pathname: string) => (path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(`${path}/`));

function Item({ app, onNavigate }: { app: AppTile; onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const Icon = app.icon;
  const target = tileTarget(app, isSsoApp);
  const body = (
    <>
      <Icon size={18} className="shrink-0" aria-hidden="true" />
      <span className="truncate">{app.name}</span>
    </>
  );
  if ('href' in target) {
    return (
      <a href={target.href} target={app.newTab ? '_blank' : undefined} rel={app.newTab ? 'noreferrer' : undefined} className={`${ITEM} ${IDLE}`} onClick={onNavigate}>
        {body}
        {app.newTab && (
          <>
            <ExternalLink size={14} className="ml-auto shrink-0 text-gray-400" aria-hidden="true" />
            <span className="sr-only">(opens in a new tab)</span>
          </>
        )}
      </a>
    );
  }
  const active = !target.path.startsWith('/sso') && isActivePath(target.path, pathname);
  return (
    <Link to={target.path} className={`${ITEM} ${active ? ACTIVE : IDLE}`} aria-current={active ? 'page' : undefined} onClick={onNavigate}>
      {body}
    </Link>
  );
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const user = useAuth((s) => s.user);
  if (!user) return null;
  return (
    <nav aria-label="Apps" className="space-y-5">
      <NavLink to="/" end className={({ isActive }) => `${ITEM} ${isActive ? ACTIVE : IDLE}`} onClick={onNavigate}>
        <House size={18} className="shrink-0" aria-hidden="true" />
        Home
      </NavLink>
      {navSectionsFor(user).map((section) => (
        <div key={section.title}>
          <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wider text-gray-500">{section.title}</p>
          <ul className="space-y-0.5">
            {section.apps.map((app) => (
              <li key={app.id}>
                <Item app={app} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/**
 * The menu as a column on large screens, with a scroll of its own (28.12.2026): it stays where it is while the page
 * scrolls, and a long menu scrolls without moving the page. The footer covers its bottom at the end of the
 * page, so the list ends with room for it (pb-36, scroll-pb-36 for the keyboard).
 */
export function SideNav() {
  const { pathname } = useLocation();
  const column = useRef<HTMLDivElement>(null);
  // The open module stays in sight, e.g. after opening a link to a module far down the list.
  useEffect(() => {
    const box = column.current;
    const active = box?.querySelector('[aria-current="page"]');
    if (!box || !active) return;
    const view = box.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    if (item.top < view.top || item.bottom > view.bottom - 144) box.scrollTop += item.top - view.top - view.height / 2;
  }, [pathname]);
  return (
    <aside className="hidden lg:block w-60 shrink-0">
      <div
        ref={column}
        data-testid="side-menu"
        className="fixed bottom-0 top-[calc(4rem+1px+env(safe-area-inset-top))] w-60 overflow-y-auto overscroll-contain pl-6 pr-2 pt-12 pb-36 scroll-pb-36 [scrollbar-width:thin] [scrollbar-color:#d1d5db_transparent]"
      >
        <NavList />
      </div>
    </aside>
  );
}

/** The menu button in the top bar on phones (the icon alone) and tablets. */
export function MenuButton({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="lg:hidden -ml-2 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-lg px-2 text-sm font-medium text-gray-700 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
      aria-label="Menu"
      aria-expanded={open}
      aria-controls="mobile-nav"
    >
      <Menu size={20} aria-hidden="true" />
      <span className="hidden sm:inline">Menu</span>
    </button>
  );
}

/** The drawer with the menu on phones and tablets. */
export function MobileNav({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { pathname } = useLocation();
  // Close when a link changes the page, and with Escape.
  useEffect(() => {
    onOpenChange(false);
  }, [pathname, onOpenChange]);
  const drawer = useRef<HTMLDivElement>(null);
  useFocusTrap(drawer, open, { onEscape: () => onOpenChange(false) });
  return (
    <>
      {open && (
        <div ref={drawer} className="lg:hidden fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Apps" id="mobile-nav">
          <div className="absolute inset-0 bg-black/30" onClick={() => onOpenChange(false)} aria-hidden="true" />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] overflow-y-auto overscroll-contain bg-[#F5F5F5] px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] shadow-xl">
            <div className="mb-3 flex justify-end">
              <button
                data-autofocus
                type="button"
                onClick={() => onOpenChange(false)}
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-gray-600 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F]"
                aria-label="Close menu"
              >
                <X size={20} />
              </button>
            </div>
            <NavList onNavigate={() => onOpenChange(false)} />
          </div>
        </div>
      )}
    </>
  );
}
