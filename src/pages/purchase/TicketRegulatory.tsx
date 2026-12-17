// Regulatory details on a BID BUY ticket (16.12.2026, Paweł: the idea from his novel food procedure). Before the RFQ
// the Purchase Manager writes the Latin name, the part of the plant and the standardisation; Claude checks exactly that
// form against the sources of Regulatory status, and the result stays on the ticket and in its history.
// Server: view=regulatory and action 'regulatory' in api/_lib/purchase.ts; SQL db/central/bid_board_regulatory.sql.

import { ExternalLink, ShieldCheck, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ticketBadge, type RegulatorySuggestion, type TicketRegulatory, type TicketRegulatoryView } from '../../../shared/regulatory.ts';
import { Button } from '../../components/Button';
import { RegulatoryPill } from '../../components/Regulatory';
import { ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useToast } from '../../lib/toast';
import { useApi } from '../leave/useApi';
import { Entry } from '../regulatory/CheckTab';
import { PURCHASE_API } from './format';

const field =
  'min-h-11 w-full rounded-lg border border-gray-200 bg-white px-3 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#CC1F1F] focus:border-transparent';

/** The check on a board tile or a list row: "Regulatory: Not allowed" (17.12.2026). */
export function TicketCheckPill({ status }: { status: TicketRegulatory['status'] }) {
  const { label, tone } = ticketBadge(status);
  return <RegulatoryPill label={`Regulatory: ${label}`} tone={tone} />;
}

function Result({ r }: { r: TicketRegulatory }) {
  const { label, tone } = ticketBadge(r.status);
  return (
    <div className="mt-3 rounded-lg border border-gray-100" data-testid="ticket-regulatory">
      <div className="space-y-2 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <RegulatoryPill label={label} tone={tone} />
          <span className="text-sm text-gray-900 [overflow-wrap:anywhere]">
            <i>{r.latinName}</i>
            {r.plantPart && ` · ${r.plantPart}`}
            {r.standardisation && ` · ${r.standardisation}`}
          </span>
        </div>
        {r.summary && <p className="text-sm text-gray-700">{r.summary}</p>}
        {!r.status && <p className="text-sm text-gray-600">The details are saved, but the check did not run. Save again to check.</p>}
        {r.askSupplier.length > 0 && (
          <div className="text-sm">
            <p className="font-medium text-gray-900">Ask the supplier</p>
            <ul className="list-disc pl-5 text-gray-700">
              {r.askSupplier.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-xs text-gray-500">
          {r.updatedBy}, {formatDateTime(r.updatedAt)}
          {r.checkedAt && r.checkedAt !== r.updatedAt && ` · checked ${formatDateTime(r.checkedAt)}`} · checked automatically, not a legal
          opinion; when in doubt, treat it as not allowed.
        </p>
      </div>
      {r.matches.length > 0 && (
        <div className="divide-y divide-gray-100 border-t border-gray-100">
          {r.matches.map((i) => (
            <Entry key={i.id} item={i} why={i.why} />
          ))}
        </div>
      )}
    </div>
  );
}

function Form({ proposalId, saved, onSaved }: { proposalId: number; saved: TicketRegulatory | null; onSaved: () => void }) {
  const toast = useToast();
  const [latinName, setLatin] = useState(saved?.latinName ?? '');
  const [plantPart, setPart] = useState(saved?.plantPart ?? '');
  const [standardisation, setStd] = useState(saved?.standardisation ?? '');
  const [busy, setBusy] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const ok = latinName.trim().length >= 3;
  // Claude's guess from the product name fills only the empty fields; the person checks it and saves.
  const suggest = async () => {
    setSuggesting(true);
    setHint(null);
    try {
      const s = await api<RegulatorySuggestion>(`${PURCHASE_API}&view=regulatorySuggest&proposal=${proposalId}`);
      if (!latinName.trim() && s.latinName) setLatin(s.latinName);
      if (!plantPart.trim() && s.plantPart) setPart(s.plantPart);
      if (!standardisation.trim() && s.standardisation) setStd(s.standardisation);
      setHint(s.latinName || s.plantPart || s.standardisation ? s.note || 'Suggested from the product name: check it before saving.' : s.note || 'Claude could not tell from the product name.');
    } catch (e) {
      toast.error('No suggestion', (e as Error).message);
    } finally {
      setSuggesting(false);
    }
  };
  const save = async () => {
    setBusy(true);
    try {
      const res = await api<{ result: { checked?: boolean } | null }>(PURCHASE_API, {
        method: 'POST',
        body: { action: 'regulatory', proposalId, latinName, plantPart, standardisation },
      });
      if (res.result?.checked) toast.success('Saved and checked');
      else toast.error('Saved, but not checked', 'Claude did not answer. Try “Save and check again” in a moment.');
      onSaved();
    } catch (e) {
      toast.error('Not saved', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-2 grid gap-2 sm:grid-cols-3">
      <label className="text-xs text-gray-600">
        Latin name
        <input value={latinName} onChange={(e) => setLatin(e.target.value)} maxLength={200} placeholder="e.g. Withania somnifera" className={`${field} mt-1`} />
      </label>
      <label className="text-xs text-gray-600">
        Part of the plant or organism
        <input value={plantPart} onChange={(e) => setPart(e.target.value)} maxLength={200} placeholder="e.g. root" className={`${field} mt-1`} />
      </label>
      <label className="text-xs text-gray-600">
        Standardisation or form
        <input value={standardisation} onChange={(e) => setStd(e.target.value)} maxLength={300} placeholder="e.g. 5% withanolides, water extract" className={`${field} mt-1`} />
      </label>
      {hint && (
        <p className="text-xs text-gray-600 sm:col-span-3" data-testid="ticket-suggest-hint">
          {hint}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
        <button
          type="button"
          onClick={() => void suggest()}
          disabled={suggesting}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60"
        >
          <Sparkles size={15} aria-hidden /> {suggesting ? 'Suggesting…' : 'Suggest from the product name'}
        </button>
        <Button className="min-h-11" isLoading={busy} disabled={!ok} onClick={() => void save()}>
          {saved ? 'Save and check again' : 'Save and check'}
        </Button>
        {latinName.trim().length >= 3 && (
          <Link to={`/regulatory?q=${encodeURIComponent(latinName.trim())}`} target="_blank" className="inline-flex items-center gap-1 text-sm text-[#CC1F1F] hover:underline">
            Open in Check <ExternalLink size={12} aria-hidden />
          </Link>
        )}
      </div>
    </div>
  );
}

/** The ticket's regulatory section, between the offers and the history. */
export function TicketRegulatorySection({ proposalId, onChanged }: { proposalId: number; onChanged: () => void }) {
  const [version, setVersion] = useState(0);
  const { data, error } = useApi<TicketRegulatoryView>(`${PURCHASE_API}&view=regulatory&proposal=${proposalId}&v=${version}`);
  return (
    <section className="mt-6 border-t border-gray-100 pt-4" aria-label="Regulatory check">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
        <ShieldCheck size={15} className="text-gray-500" aria-hidden /> Regulatory check
      </h3>
      <p className="mt-0.5 text-xs text-gray-500">
        Before the RFQ: the exact species, part and standardisation decide if it may be sold in Poland. Claude checks them against the EU and Polish sources.
      </p>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Loading />}
      {data && !data.ready && <p className="mt-2 text-sm text-gray-600">Not available yet: the central database needs bid_board_regulatory.sql. Tell your administrator.</p>}
      {data?.ready && (
        <>
          {data.regulatory && <Result r={data.regulatory} />}
          <Form
            key={data.regulatory?.updatedAt ?? 'new'}
            proposalId={proposalId}
            saved={data.regulatory}
            onSaved={() => {
              setVersion((v) => v + 1);
              onChanged();
            }}
          />
        </>
      )}
    </section>
  );
}
