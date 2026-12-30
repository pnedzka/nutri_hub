import type { ComponentType, ReactNode } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { HOME, type Crumb } from '../lib/breadcrumbs';

// The top of every page (W1 of the UI audit, 26.11.2026): the breadcrumbs, the title in one style, an optional icon
// and the page's buttons on the right.
//
// Breadcrumbs (Paweł 15.12.2026, "full path"): the trail lists the pages above this one, from Home down, each a link;
// the page itself is the title under it. On a computer the whole trail shows ("Home › Contracts › Archive (old intranet)"),
// on a phone only a link one level up ("← Archive (old intranet)"). Pages use this trail only, with no back links of their
// own, so there is never more than one way back at the top. A module page sets it with useModuleTrail and a page inside
// the module adds its steps with useExtraCrumbs (src/lib/breadcrumbs.ts).

export function Breadcrumbs({ trail }: { trail: Crumb[] }) {
  if (trail.length === 0) return null;
  const up = trail[trail.length - 1];
  const link = 'text-gray-500 hover:text-gray-800';
  return (
    <nav aria-label="Breadcrumb" className="text-sm">
      <Link to={up.to} className={`sm:hidden inline-flex min-h-11 items-center gap-1 ${link}`}>
        <ArrowLeft size={16} />
        {up.label}
      </Link>
      <ol className="hidden sm:flex flex-wrap items-center gap-1">
        {trail.map((c, i) => (
          <li key={`${c.to}-${i}`} className="inline-flex min-w-0 items-center gap-1">
            {i > 0 && <ChevronRight size={14} className="shrink-0 text-gray-400" aria-hidden="true" />}
            {/* On a touch screen (tablets show the whole trail) every step is a 44 px target. */}
            <Link to={c.to} className={`min-w-0 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center ${link}`}>
              <span className="truncate">{c.label}</span>
            </Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function PageHeader({
  title,
  icon: Icon,
  photo,
  trail = [HOME],
  actions,
  facts = false,
  children,
}: {
  title: ReactNode;
  icon?: ComponentType<{ size?: number; className?: string }>;
  /** A person's photo beside the title, on a page about them. */
  photo?: ReactNode;
  /** The pages above this one, from Home down. Empty: no breadcrumbs (the home page). */
  trail?: Crumb[];
  actions?: ReactNode;
  /** The line under the title says something about this very page (a person's e-mail, a count), so phones show it too. */
  facts?: boolean;
  /** A line under the title: what the module is for. Phones leave it out, the page starts higher (23.12.2026). */
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0 flex-1 basis-64">
        <Breadcrumbs trail={trail} />
        <div className={`${trail.length > 0 ? 'mt-1' : ''} ${photo ? 'flex items-center gap-3' : ''}`}>
          {photo}
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-xl sm:text-2xl font-semibold text-gray-900 [overflow-wrap:anywhere]">
              {Icon && <Icon size={24} className="shrink-0 text-[#CC1F1F]" />}
              <span className="min-w-0">{title}</span>
            </h1>
            {children && <div className={`mt-1 text-sm text-gray-500 ${facts ? '' : 'hidden sm:block'}`}>{children}</div>}
          </div>
        </div>
      </div>
      {actions && <div className="flex max-w-full shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
