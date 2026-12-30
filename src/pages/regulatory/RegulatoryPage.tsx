import { useEffect, useState } from 'react';
import { Link, Route, Routes, useNavigate } from 'react-router-dom';
import { Search, ShieldCheck } from 'lucide-react';
import { chipClass } from '../../lib/chip';
import { asStatus, badge, day, lawBase, lawEffect, reasons, sourceLine, type RegStatus, type RegulatoryBoard, type RegulatoryChange, type RegulatoryLaws, type RegulatoryRestriction } from '../../../shared/regulatory.ts';
import { Card } from '../../components/Card';
import { ModuleTabs } from '../../components/ModuleTabs';
import { PageHeader } from '../../components/PageHeader';
import { RegulatoryBadge, RegulatoryPill } from '../../components/Regulatory';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { useApi } from '../leave/useApi';
import { CheckTab } from './CheckTab';
import { ProductCard } from './ProductCard';
import { CrumbsContext, useModuleTrail } from '../../lib/breadcrumbs';

// Regulatory status (/regulatory, 11.12.2026): may a product be sold in Poland (EU novel food). The status of each
// catalogue product is set by the automation (n8n matches products to the EU Novel Food status Catalogue, the Union
// list and a few restrictions entered by hand); nobody confirms it (Paweł's decision). Tabs: Products, Changes in
// sources, Restrictions; since 16.12.2026 the first tab is Check (any ingredient, CheckTab.tsx). API: api/_lib/regulatory.ts, rules: shared/regulatory.ts.

const API = '/api/people?resource=regulatory';
const PAGE = 50;

const FILTERS: { id: 'all' | RegStatus; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'forbidden', label: 'Not allowed' },
  { id: 'conditional', label: 'Conditional' },
  { id: 'allowed', label: 'Allowed' },
  { id: 'pending', label: 'Unclear' },
  { id: 'unchecked', label: 'Not checked yet' },
];

function count(board: RegulatoryBoard | null, id: 'all' | RegStatus) {
  if (!board) return null;
  const c = board.counts;
  if (id === 'all') return Object.values(c).reduce((a, b) => a + (b ?? 0), 0);
  if (id === 'allowed') return (c.allowed ?? 0) + (c.not_applicable ?? 0);
  return c[id] ?? 0;
}

function Products() {
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'all' | RegStatus>('all');
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const navigate = useNavigate();
  const { data, error } = useApi<RegulatoryBoard>(`${API}&view=board&status=${status}&limit=${limit}${q.length >= 2 ? `&q=${encodeURIComponent(q)}` : ''}`);

  return (
    <div className="space-y-4">
      <Card className="p-4 sm:p-5 space-y-3">
        <label htmlFor="reg-search" className="block text-sm font-semibold text-gray-900">Status of our products</label>
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden />
          <input id="reg-search" type="search" value={typed} onChange={(e) => { setTyped(e.target.value); setLimit(PAGE); }}
            placeholder="Search our products, e.g. cordyceps"
            className="w-full min-h-11 rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#CC1F1F]/30" />
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Status">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={status === f.id} onClick={() => { setStatus(f.id); setLimit(PAGE); }}
              className={chipClass(status === f.id)}>
              {f.label}
              {count(data, f.id) !== null && <span className="ml-1.5 text-xs opacity-70">{count(data, f.id)}</span>}
            </button>
          ))}
        </div>
        <p className="text-xs text-gray-500">
          The status comes from the EU Novel Food status Catalogue, the Union list of novel foods and EU restrictions, matched to our products
          automatically. It says whether a product may be sold as food in the EU; feed, cosmetics and export outside the EU follow other rules.
          {data?.updatedAt && ` EU data from ${day(data.updatedAt)}.`}
        </p>
      </Card>

      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading />}
      {data && data.items.length === 0 && <EmptyState card>No products found.</EmptyState>}
      {data && data.items.length > 0 && (
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead className="hidden sm:table-header-group bg-gray-50 text-left text-xs font-semibold uppercase tracking-wider text-gray-500">
              <tr>
                <th className="px-4 py-2">Product</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Why</th>
                <th className="px-4 py-2 text-right whitespace-nowrap">Sold in 12 months</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {data.items.map((r) => {
                const why = reasons(r);
                return (
                  <tr key={r.productId} onClick={(e) => { if (!(e.target as HTMLElement).closest('a')) navigate(`/regulatory/products/${r.productId}`); }}
                    className="grid grid-cols-1 gap-1 px-4 py-3 sm:table-row sm:p-0 cursor-pointer hover:bg-gray-50">
                    <td className="sm:px-4 sm:py-3 align-top">
                      <Link to={`/regulatory/products/${r.productId}`} className="tap font-medium text-gray-900 hover:link [overflow-wrap:anywhere]">{r.product}</Link>
                      {r.category && <p className="text-xs text-gray-500">{r.category}</p>}
                    </td>
                    <td className="sm:px-4 sm:py-3 align-top"><RegulatoryBadge status={r} /></td>
                    <td className="sm:px-4 sm:py-3 align-top text-gray-700">
                      {why.length > 0 && r.note && <p className="text-xs text-gray-500">{r.note}</p>}
                      {why.length > 0 ? why.slice(0, 2).map((w) => <p key={w}>{w}</p>) : (
                        <p className="text-gray-500">{r.status === 'unchecked' ? 'Waiting for the automatic check.' : r.status === 'not_applicable' ? 'Not a novel food (regular food ingredient).' : r.note ?? '—'}</p>
                      )}
                      {r.status !== 'unchecked' && <p className="text-xs text-gray-500">{sourceLine(r)}</p>}
                    </td>
                    <td className="sm:px-4 sm:py-3 align-top sm:text-right text-gray-700">
                      <span className="sm:hidden text-xs text-gray-500">Sold in 12 months: </span>
                      {r.sold12m > 0 ? `${r.sold12m} ${r.sold12m === 1 ? 'contract' : 'contracts'}` : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {data.total > data.items.length && (
            <div className="border-t border-gray-100 p-3 text-center">
              <button type="button" onClick={() => setLimit((l) => l + PAGE)} className="min-h-11 px-3 text-sm font-medium link">
                Show more ({data.total - data.items.length} left)
              </button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

const CHANGE_NAMES: Record<RegulatoryChange['change'], string> = { added: 'Added', changed: 'Changed', removed: 'Removed' };

function partsText(parts: unknown): string {
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p) => {
      const r = (p ?? {}) as Record<string, unknown>;
      const status = typeof r.status === 'string' ? badge({ status: statusOfSource(r.status), items: [] }).label : '';
      return [typeof r.part === 'string' && r.part ? r.part : '', status].filter(Boolean).join(': ');
    })
    .filter(Boolean)
    .join(' · ');
}

function statusOfSource(code: string): RegStatus {
  if (code === 'NOT_YET_AUTHORISED_NOVEL_FOOD') return 'forbidden';
  if (code === 'NOT_NOVEL_IN_FOOD_SUPPLEMENTS' || code === 'AUTHORISED_NOVEL_FOOD') return 'conditional';
  if (code === 'SUBJECT_TO_A_CONSULTATION_REQUEST') return 'pending';
  return 'allowed';
}

/** New EU and Polish acts, read by Claude every Monday, with our products they concern (30.12.2026). */
function Laws() {
  const { data, error } = useApi<RegulatoryLaws>(`${API}&view=laws`);
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Loading />;
  if (!data.ready) return <EmptyState card>The check of new laws is not switched on yet.</EmptyState>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600">
        New acts that change EU Annex III, the Union list of novel foods or the Polish list of banned substances. They are checked every Monday and read
        automatically; open the act before an important decision.{data.checkedAt && ` Last checked ${day(data.checkedAt)}.`}
      </p>
      {!data.acts.length && <EmptyState card>No new acts.</EmptyState>}
      {data.acts.length > 0 && (
        <Card className="divide-y divide-gray-100">
          {data.acts.map((a) => (
            <article key={a.id} aria-label={a.name} className="space-y-2 p-4 text-sm">
              <div>
                <p className="font-medium text-gray-900">
                  {a.url ? <a href={a.url} target="_blank" rel="noreferrer" className="tap link">{a.name}</a> : a.name}
                </p>
                <p className="text-xs text-gray-500">
                  {[lawBase(a.baseAct), a.date && day(a.date), a.effectiveFrom && `applies from ${day(a.effectiveFrom)}`].filter(Boolean).join(' · ')}
                </p>
              </div>
              <p className="text-gray-700">{a.read ? a.summary : 'Not read yet.'}</p>
              {a.needsCheck && <p className="text-amber-800">Something was lifted or repealed. Our entries do not change by themselves: check them.</p>}
              {a.substances.length > 0 && (
                <ul className="space-y-1">
                  {a.substances.slice(0, 12).map((s, i) => {
                    const { label, tone } = lawEffect(s.effect);
                    return (
                      <li key={`${s.name}-${i}`} className="flex flex-wrap items-center gap-2">
                        <RegulatoryPill label={label} tone={tone} />
                        <span className="min-w-0 text-gray-700 [overflow-wrap:anywhere]">{s.name}</span>
                      </li>
                    );
                  })}
                  {a.substances.length > 12 && <li className="text-gray-500">and {a.substances.length - 12} more, see the act</li>}
                </ul>
              )}
              {a.read && (
                <div className="text-gray-700">
                  {a.products.length === 0 ? <span className="text-gray-500">None of our products.</span> : (
                    <>
                      <span className="text-gray-500">Our products: </span>
                      {a.products.map((p, i) => (
                        <span key={p.productId}>
                          {i > 0 && ', '}
                          <Link to={`/regulatory/products/${p.productId}`} className="tap link">{p.product}</Link>
                        </span>
                      ))}
                    </>
                  )}
                </div>
              )}
            </article>
          ))}
        </Card>
      )}
    </div>
  );
}

function Changes() {
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-gray-900">New laws</h2>
        <Laws />
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-gray-900">EU novel food catalogue</h2>
        <CatalogueChanges />
      </section>
    </div>
  );
}

function CatalogueChanges() {
  const { data, error } = useApi<{ changes: RegulatoryChange[] }>(`${API}&view=changes`);
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Loading />;
  if (!data.changes.length) return <EmptyState card>No changes in the EU sources since the first import. They are checked every Monday morning.</EmptyState>;
  return (
    <Card className="divide-y divide-gray-100">
      {data.changes.map((c) => (
        <div key={c.id} className="p-4 text-sm">
          <p className="font-medium text-gray-900">
            {CHANGE_NAMES[c.change]}: {c.name ?? c.code}
            <span className="ml-2 text-xs font-normal text-gray-500">{c.source === 'catalogue' ? 'Novel Food status Catalogue' : 'Union list'} · {day(c.detectedAt)}</span>
          </p>
          {c.change === 'changed' && <p className="text-gray-600">Before: {partsText(c.oldParts) || '—'}</p>}
          {c.change !== 'removed' && partsText(c.newParts) && <p className="text-gray-600">{c.change === 'changed' ? 'Now: ' : ''}{partsText(c.newParts)}</p>}
        </div>
      ))}
    </Card>
  );
}

const RESTRICTION_GROUPS: { title: string; sources: string[] }[] = [
  { title: 'Poland: substances banned in food (Dz.U. 2024 poz. 420 as amended)', sources: ['pl_national'] },
  { title: 'EU: Annex III of Reg. (EC) 1925/2006 (banned, restricted, under scrutiny)', sources: ['eu_annex3', 'manual'] },
];

function Restrictions() {
  const { data, error } = useApi<{ restrictions: RegulatoryRestriction[] }>(`${API}&view=restrictions`);
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Loading />;
  if (!data.restrictions.length) return <EmptyState card>No restrictions entered.</EmptyState>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">Bans and limits that the Novel Food catalogue does not cover. They apply whatever the novel food status is.</p>
      {RESTRICTION_GROUPS.map((g) => {
        const rows = data.restrictions.filter((r) => g.sources.includes(r.source));
        if (!rows.length) return null;
        return (
          <section key={g.title} className="space-y-2">
            <h2 className="text-sm font-semibold text-gray-900">{g.title}</h2>
            <Card className="divide-y divide-gray-100">
              {rows.map((r) => (
                <div key={r.id} className="flex flex-wrap items-start justify-between gap-2 p-4 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-gray-900">{r.substance}</p>
                    {r.note && <p className="text-gray-600">{r.note}</p>}
                    {r.legalBasis && (
                      <p className="text-xs text-gray-500">
                        {r.url ? <a href={r.url} target="_blank" rel="noreferrer" className="hover:underline">{r.legalBasis}</a> : r.legalBasis}
                      </p>
                    )}
                  </div>
                  <RegulatoryBadge status={asStatus({ status: r.status, source: r.source, note: r.note, substance: r.substance, part: '' })} />
                </div>
              ))}
            </Card>
          </section>
        );
      })}
    </div>
  );
}

export function RegulatoryPage() {
  const tabs = [
    { to: '/regulatory', label: 'Check' },
    { to: '/regulatory/products', label: 'Our products' },
    { to: '/regulatory/changes', label: 'Changes in sources' },
    { to: '/regulatory/restrictions', label: 'Restrictions' },
  ];
  const { trail, title, facts, onTab, context } = useModuleTrail({ to: '/regulatory', label: 'Regulatory status' }, tabs.map((t) => t.to));
  return (
    <div className="space-y-6">
      <PageHeader title={title} icon={ShieldCheck} trail={trail} facts={!onTab}>
        {onTab ? 'May a product be sold as food in Poland and the EU (novel food).' : facts}
      </PageHeader>
      <ModuleTabs label="Regulatory status" tabs={tabs} />
      <CrumbsContext.Provider value={context}>
      <Routes>
        <Route index element={<CheckTab />} />
        <Route path="products" element={<Products />} />
        <Route path="changes" element={<Changes />} />
        <Route path="restrictions" element={<Restrictions />} />
        <Route path="products/:id" element={<ProductCard />} />
      </Routes>
      </CrumbsContext.Provider>
    </div>
  );
}
