import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ExternalLink, Search, Sparkles } from 'lucide-react';
import {
  asStatus,
  badge,
  day,
  searchHeadline,
  sourceName,
  type RegSearchItem,
  type RegulatoryAssessment,
  type RegulatorySearch,
} from '../../../shared/regulatory.ts';
import { Card } from '../../components/Card';
import { RegulatoryBadge, RegulatoryPill } from '../../components/Regulatory';
import { ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { useApi } from '../leave/useApi';

// Check tab (16.12.2026, Paweł: the module works on its own, traders check any ingredient by name, code and so on):
// search the sources (EU Novel Food status Catalogue, Union list, EU Annex III of Reg. 1925/2006, the Polish list of
// banned substances) and our products; when nothing names the ingredient, Claude reads it against the same list.
// Rules from Paweł's procedure: no entry is not proof that it is allowed, any doubt counts as not allowed.

const API = '/api/people?resource=regulatory';

export function Entry({ item, why }: { item: RegSearchItem; why?: string }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-2 p-4 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-medium text-gray-900 [overflow-wrap:anywhere]">
          {item.substance}
          {item.part && <span className="font-normal text-gray-500"> · {item.part.toLowerCase()}</span>}
        </p>
        {item.note && <p className="text-gray-600">{item.note}</p>}
        {why && <p className="text-gray-600">{why}</p>}
        <p className="text-xs text-gray-500">
          {item.source === 'eu' ? 'EU sources' : sourceName(item.source)}
          {item.legalBasis && ` · ${item.legalBasis}`}
          {item.url && (
            <>
              {' · '}
              <a href={item.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-[#CC1F1F] hover:underline">
                Source <ExternalLink size={11} aria-hidden />
              </a>
            </>
          )}
        </p>
      </div>
      <RegulatoryBadge status={asStatus(item)} />
    </div>
  );
}

function Assessment({ query }: { query: string }) {
  const [result, setResult] = useState<RegulatoryAssessment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function ask() {
    setBusy(true);
    setError(null);
    try {
      setResult(await api<RegulatoryAssessment>(`${API}&view=assess&q=${encodeURIComponent(query)}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!result) {
    return (
      <div className="space-y-2">
        <button type="button" onClick={ask} disabled={busy || query.length < 3}
          className="inline-flex min-h-11 sm:min-h-9 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60">
          <Sparkles size={15} aria-hidden /> {busy ? 'Claude is checking…' : `Ask Claude about “${query}”`}
        </button>
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    );
  }
  return <AssessmentResult result={result} />;
}

/** Claude's reading: the badge, the summary, the questions for the supplier and the entries it relied on. */
export function AssessmentResult({ result }: { result: RegulatoryAssessment }) {
  const { label, tone } = badge({ status: result.status, items: result.items.map((i) => asStatus(i).items[0]) });
  return (
    <Card className="overflow-hidden" data-testid="reg-assessment">
      <div className="space-y-2 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Sparkles size={15} className="text-gray-500" aria-hidden />
          <p className="text-sm font-semibold text-gray-900">Claude’s reading</p>
          <RegulatoryPill label={result.status === 'not_applicable' ? 'Not a novel food' : label} tone={result.status === 'pending' ? 'amber' : tone} />
        </div>
        <p className="text-sm text-gray-700">{result.summary}</p>
        {result.askSupplier.length > 0 && (
          <div className="text-sm">
            <p className="font-medium text-gray-900">Ask the supplier</p>
            <ul className="list-disc pl-5 text-gray-700">
              {result.askSupplier.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-xs text-gray-500">Read automatically against the entries below; not a legal opinion. When in doubt, treat it as not allowed.</p>
      </div>
      {result.items.length > 0 && (
        <div className="divide-y divide-gray-100 border-t border-gray-100">
          {result.items.map((i) => (
            <Entry key={i.id} item={i} why={i.why} />
          ))}
        </div>
      )}
    </Card>
  );
}

export function CheckTab() {
  // ?q= opens Check with a name already typed (the link from a BID BUY ticket in Purchase).
  const [params] = useSearchParams();
  const [typed, setTyped] = useState(() => params.get('q')?.slice(0, 100) ?? '');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.replace(/\s+/g, ' ').trim()), 400);
    return () => clearTimeout(timer);
  }, [typed]);
  const { data, error } = useApi<RegulatorySearch>(`${API}&view=search&q=${encodeURIComponent(q)}`);
  const ready = data && data.query === q && q.length >= 2;
  const direct = ready ? data.items.filter((i) => i.direct) : [];
  const similar = ready ? data.items.filter((i) => !i.direct) : [];
  const head = ready ? searchHeadline(data.items) : null;

  return (
    <div className="space-y-4">
      <Card className="p-4 sm:p-5 space-y-3">
        <label htmlFor="reg-check" className="block text-sm font-semibold text-gray-900">Can I sell this in Poland?</label>
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden />
          <input id="reg-check" type="search" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off"
            placeholder="Any ingredient: name, Latin name, synonym, enova or CN code"
            className="w-full min-h-11 rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#CC1F1F]/30" />
        </div>
        <p className="text-xs text-gray-500">
          Sources: EU Novel Food status Catalogue, Union list of novel foods, Annex III of Reg. (EC) 1925/2006 and the Polish list of substances banned in
          food (Dz.U. 2024 poz. 420 as amended). The status depends on the species, the part of the plant, the process and the use (food supplement or
          ordinary food). No entry does not mean the ingredient is allowed.
          {data?.updatedAt && ` EU data from ${day(data.updatedAt)}.`}
        </p>
      </Card>

      {error && <ErrorNote>{error}</ErrorNote>}
      {q.length >= 2 && !ready && !error && <Loading />}

      {ready && head && (
        <>
          <Card className="p-4 sm:p-5 space-y-2" data-testid="reg-headline">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-gray-900 [overflow-wrap:anywhere]">“{q}”</p>
              <RegulatoryPill label={head.label} tone={head.tone} />
            </div>
            <p className="text-sm text-gray-700">{head.text}</p>
            {(!direct.length || direct.some((i) => i.status !== 'forbidden')) && q.length >= 3 && <Assessment key={q} query={q} />}
          </Card>

          {direct.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold text-gray-900">In the sources</h2>
              <Card className="divide-y divide-gray-100">
                {direct.map((i) => (
                  <Entry key={i.id} item={i} />
                ))}
              </Card>
            </section>
          )}

          {similar.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold text-gray-900">Similar names</h2>
              <Card className="divide-y divide-gray-100">
                {similar.map((i) => (
                  <Entry key={i.id} item={i} />
                ))}
              </Card>
            </section>
          )}

          {data.products.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold text-gray-900">Our products</h2>
              <Card className="divide-y divide-gray-100">
                {data.products.map((p) => (
                  <div key={p.productId} className="flex flex-wrap items-start justify-between gap-2 p-4 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-gray-900 [overflow-wrap:anywhere]">{p.product}</p>
                      <p className="text-xs text-gray-500">{[p.category, p.enovaCode && `enova ${p.enovaCode}`, p.cnCode && `CN ${p.cnCode}`].filter(Boolean).join(' · ')}</p>
                      {p.note && <p className="text-gray-600">{p.note}</p>}
                    </div>
                    <RegulatoryBadge status={p} />
                  </div>
                ))}
              </Card>
            </section>
          )}
        </>
      )}
    </div>
  );
}
