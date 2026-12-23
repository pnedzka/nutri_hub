import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { FileText, History, Search, Sparkles, Ticket } from 'lucide-react';
import { STAGE_NAMES, ticketId } from '../../../shared/bidBoard.ts';
import {
  contractLink,
  day,
  historyReason,
  quantity,
  reasons,
  sourceLine,
  ticketQuery,
  type ProductCard as Card_,
  type ProductCardView,
  type RegulatoryAssessment,
  type RegulatorySuggestion,
} from '../../../shared/regulatory.ts';
import { ApexContextOf } from '../../components/apex/ApexAssistant';
import { Card } from '../../components/Card';
import { RegulatoryBadge } from '../../components/Regulatory';
import { TicketCheckPill } from '../purchase/TicketRegulatory';
import { EmptyState, ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { useExtraCrumbs, usePageHead } from '../../lib/breadcrumbs';
import { useApi } from '../leave/useApi';
import { AssessmentResult, Entry } from './CheckTab';

// Product card (17.12.2026, Paweł: a row of "Our products" opens the product's details, with a way to find the Latin
// name and the list of contracts with the product). The status itself stays the automation's (Paweł 11.12.2026):
// Claude's reading of the Latin name here is shown, not saved. Since 26.65 also the codes, copyable supplier
// questions and the reasons traders gave in contracts; since 26.66 the status history and open BID BUY tickets. Server: view=product in api/_lib/regulatory.ts,
// SQL db/central/regulatory_product_card.sql.

const API = '/api/people?resource=regulatory';

const field =
  'min-h-11 w-full rounded-lg border border-gray-200 bg-white px-3 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#CC1F1F]/30';

const button =
  'inline-flex min-h-11 sm:min-h-9 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60';

/** The Latin name, part and standardisation: Claude suggests them from the product name, then reads that form. */
function LatinName({ card }: { card: Card_ }) {
  const [latinName, setLatin] = useState('');
  const [plantPart, setPart] = useState('');
  const [standardisation, setStd] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const [result, setResult] = useState<RegulatoryAssessment | null>(null);
  const [busy, setBusy] = useState<'suggest' | 'check' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function suggest() {
    setBusy('suggest');
    setError(null);
    try {
      const s = await api<RegulatorySuggestion>(`${API}&view=suggest&q=${encodeURIComponent(card.product)}`);
      if (s.latinName) setLatin(s.latinName);
      if (s.plantPart) setPart(s.plantPart);
      if (s.standardisation) setStd(s.standardisation);
      setHint(s.note || (s.latinName ? null : 'Claude could not tell the Latin name from the product name. Ask the supplier.'));
      setResult(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function check() {
    setBusy('check');
    setError(null);
    try {
      const q = ticketQuery(card.product, { latinName, plantPart, standardisation });
      setResult(await api<RegulatoryAssessment>(`${API}&view=assess&q=${encodeURIComponent(q)}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="p-4 sm:p-5 space-y-3" data-testid="product-latin">
      <div>
        <h2 className="text-sm font-semibold text-gray-900">Latin name and form</h2>
        <p className="text-xs text-gray-500">
          The status depends on the species, the part of the plant and the process. Claude suggests them from the product name; correct them if
          the supplier says otherwise, then check that exact form. Nothing here changes the product’s status.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm">
          <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">Latin name</span>
          <input className={field} value={latinName} onChange={(e) => { setLatin(e.target.value); setResult(null); }} placeholder="e.g. Withania somnifera" />
        </label>
        <label className="block text-sm">
          <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">Part</span>
          <input className={field} value={plantPart} onChange={(e) => { setPart(e.target.value); setResult(null); }} placeholder="e.g. root" />
        </label>
        <label className="block text-sm">
          <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">Standardisation</span>
          <input className={field} value={standardisation} onChange={(e) => { setStd(e.target.value); setResult(null); }} placeholder="e.g. 5% withanolides" />
        </label>
      </div>
      {hint && <p className="text-sm text-gray-600" data-testid="product-suggest-hint">{hint}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={suggest} disabled={busy !== null}>
          <Sparkles size={15} aria-hidden /> {busy === 'suggest' ? 'Claude is thinking…' : 'Find the Latin name'}
        </button>
        <button type="button" className={button} onClick={check} disabled={busy !== null || latinName.trim().length < 3}>
          <Search size={15} aria-hidden /> {busy === 'check' ? 'Claude is checking…' : 'Check this form'}
        </button>
        <Link to={`/regulatory?q=${encodeURIComponent(latinName.trim() || card.product)}`} className={button}>
          Open in Check
        </Link>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {result && <AssessmentResult result={result} about={card.product} />}
    </Card>
  );
}

function Contracts({ card }: { card: Card_ }) {
  return (
    <section className="space-y-2" data-testid="product-contracts">
      <h2 className="text-sm font-semibold text-gray-900">Contracts with this product</h2>
      {card.contracts.length === 0 ? (
        <EmptyState card>
          {card.otherContracts > 0 ? 'None of your contracts has this product.' : 'No contract has this product yet.'}
        </EmptyState>
      ) : (
        <Card className="divide-y divide-gray-100">
          {card.contracts.map((c) => (
            <Link key={c.id} to={contractLink(c)} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm hover:bg-gray-50">
              <span className="inline-flex items-center gap-1.5 font-medium text-gray-900">
                <FileText size={14} className="text-gray-400" aria-hidden /> {c.id}
              </span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${c.type === 'P' ? 'bg-blue-50 text-blue-700' : 'bg-green-50 text-green-700'}`}>
                {c.type === 'P' ? 'Purchase' : 'Sale'}
              </span>
              <span className="min-w-0 flex-1 text-gray-700 [overflow-wrap:anywhere]">{c.company ?? '—'}</span>
              <span className="text-gray-500">{[quantity(c.quantityKg), c.trader, day(c.date)].filter(Boolean).join(' · ')}</span>
            </Link>
          ))}
        </Card>
      )}
      {card.otherContracts > 0 && (
        <p className="text-xs text-gray-500">
          {card.otherContracts} {card.otherContracts === 1 ? 'contract' : 'contracts'} of other traders with this product {card.otherContracts === 1 ? 'is' : 'are'} not shown.
        </p>
      )}
    </section>
  );
}

/** Open BID BUY tickets with the product (Purchase and admins only; 17.12.2026). */
function Tickets({ card }: { card: Card_ }) {
  if (!card.tickets) return null;
  return (
    <section className="space-y-2" data-testid="product-tickets">
      <h2 className="text-sm font-semibold text-gray-900">Open BID BUY tickets</h2>
      {card.tickets.length === 0 ? (
        <EmptyState card>No open ticket has this product.</EmptyState>
      ) : (
        <Card className="divide-y divide-gray-100">
          {card.tickets.map((t) => (
            <Link key={t.id} to={`/purchase?card=${ticketId(t.id)}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm hover:bg-gray-50">
              <span className="inline-flex items-center gap-1.5 font-medium text-gray-900">
                <Ticket size={14} className="text-gray-400" aria-hidden /> {ticketId(t.id)}
              </span>
              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">{STAGE_NAMES[t.stage]}</span>
              <span className="min-w-0 flex-1 text-gray-700 [overflow-wrap:anywhere]">{t.customer ?? '—'}</span>
              <span className="text-gray-500">{[quantity(t.quantityKg), day(t.createdAt)].filter(Boolean).join(' · ')}</span>
              {t.check && <TicketCheckPill status={t.check} />}
            </Link>
          ))}
        </Card>
      )}
    </section>
  );
}

/** When and why the status changed (core.product_regulatory_history, recorded from 17.12.2026). */
function StatusHistory({ card }: { card: Card_ }) {
  return (
    <section className="space-y-2" data-testid="product-history">
      <h2 className="text-sm font-semibold text-gray-900">Status history</h2>
      {card.history.length === 0 ? (
        <EmptyState card>No change recorded yet. Changes are recorded from 17 Dec 2026.</EmptyState>
      ) : (
        <Card className="divide-y divide-gray-100">
          {card.history.map((h) => (
            <div key={`${h.at}-${h.status}`} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3 text-sm">
              <History size={14} className="mt-0.5 text-gray-400" aria-hidden />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <RegulatoryBadge status={h} />
                  <span className="text-gray-500">
                    {h.previousStatus ? 'changed' : 'first recorded'} {day(h.at)}
                  </span>
                </div>
                {historyReason(h) && <p className="text-gray-700 [overflow-wrap:anywhere]">{historyReason(h)}</p>}
              </div>
            </div>
          ))}
        </Card>
      )}
    </section>
  );
}

export function ProductCard() {
  const { id = '' } = useParams();
  const { data, error } = useApi<ProductCardView>(`${API}&view=product&id=${encodeURIComponent(id)}`);
  useExtraCrumbs([{ to: '/regulatory/products', label: 'Our products' }]);
  usePageHead(data?.card?.product);
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Loading />;
  if (!data.ready || !data.card) {
    return <EmptyState card>Product details are not available yet: the central database needs an update. Tell your administrator.</EmptyState>;
  }
  const card = data.card;
  // The card's entries in the shape of a product's status (badge, reasons, source line).
  const reg = { status: card.status, checkedAt: card.checkedAt, items: card.items.map((i) => ({ ...i, confidence: null })) };
  const why = reasons(reg);
  return (
    <div className="space-y-4">
      <ApexContextOf context={{ label: `Product card · ${card.product}`, client: null, product: card.product }} />
      <Card className="p-4 sm:p-5 space-y-2" data-testid="product-card">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="min-w-0 text-sm text-gray-500" data-testid="product-codes">
            {[card.category, card.enovaCode ? `enova ${card.enovaCode}` : 'no enova code yet', card.cnCode ? `CN ${card.cnCode}` : 'no CN code yet'].filter(Boolean).join(' · ')}
          </p>
          <RegulatoryBadge status={reg} />
        </div>
        {card.note && <p className="text-sm text-gray-600">{card.note}</p>}
        {why.map((w) => (
          <p key={w} className="text-sm text-gray-700">{w}</p>
        ))}
        {!why.length && (
          <p className="text-sm text-gray-600">
            {card.status === 'unchecked' ? 'Waiting for the automatic check.' : card.status === 'not_applicable' ? 'Not a novel food (regular food ingredient).' : ''}
          </p>
        )}
        {card.status !== 'unchecked' && <p className="text-xs text-gray-500">{sourceLine(reg)}</p>}
      </Card>

      <LatinName card={card} />

      {card.items.length > 0 && (
        <section className="space-y-2" data-testid="product-sources">
          <h2 className="text-sm font-semibold text-gray-900">In the sources</h2>
          <Card className="divide-y divide-gray-100">
            {card.items.map((i) => (
              <Entry key={i.id} item={{ ...i, direct: true }} why={i.reason ?? undefined} />
            ))}
          </Card>
        </section>
      )}

      <Contracts card={card} />

      <Tickets card={card} />

      {card.reasons.length > 0 && (
        <section className="space-y-2" data-testid="product-reasons">
          <h2 className="text-sm font-semibold text-gray-900">Reasons given in contracts</h2>
          <p className="text-xs text-gray-500">Why traders sold it although it is not allowed in the EU (required in a sales contract).</p>
          <Card className="divide-y divide-gray-100">
            {card.reasons.map((r) => (
              <div key={r.contractId} className="px-4 py-3 text-sm">
                <p className="text-gray-800 [overflow-wrap:anywhere]">{r.reason}</p>
                <p className="text-xs text-gray-500">
                  <Link to={contractLink({ id: r.contractId, inHub: true })} className="link">{r.contractId}</Link>
                  {[r.owner, day(r.date)].filter(Boolean).map((x) => ` · ${x}`).join('')}
                </p>
              </div>
            ))}
          </Card>
        </section>
      )}

      <StatusHistory card={card} />
    </div>
  );
}
