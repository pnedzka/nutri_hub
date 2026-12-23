import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRightLeft, Search } from 'lucide-react';
import {
  CLIENT_TRANSFERS_API,
  HANDOVER_MAX,
  REASON_MAX,
  hubspotIdOf,
  type ClientTransfersView,
  type HandoverResult,
  type MyCompaniesView,
  type TransferCompany,
  type TransferItem,
} from '../../shared/clientTransfers.ts';
import type { ClientTransfer, TransferStatus } from '../../shared/contractsApi.ts';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { Select, Textarea } from '../components/Field';
import { Input } from '../components/Input';
import { PageHeader } from '../components/PageHeader';
import { Pill, type PillTone } from '../components/Pill';
import { EmptyState, ErrorNote, Loading } from '../components/States';
import { api } from '../lib/api';
import { askConfirm } from '../lib/confirm';
import { formatDateTime } from '../lib/format';
import { useToast } from '../lib/toast';

// Client transfers (Paweł, 7.12.2026): asking to take over a client found in HubSpot owner lookup
// (/client-transfers?company=<HubSpot id>), and every request to move a client in HubSpot with the decision. The same
// people decide as in a contract: administrators, contract administration and the new owner's manager.
// Hand over your clients (Paweł, 17.12.2026: Michał Roman): with client-handover a person gives their own companies to
// another trader at once, without a request.

const STATUS: Record<TransferStatus, { label: string; tone: PillTone }> = {
  pending: { label: 'Waiting for decision', tone: 'amber' },
  approved: { label: 'Approved, HubSpot within 15 min', tone: 'blue' },
  rejected: { label: 'Rejected', tone: 'muted' },
  done: { label: 'Moved in HubSpot', tone: 'green' },
  failed: { label: 'HubSpot not changed', tone: 'red' },
};

function AskCard({ hubspotId, onSent, onOwn }: { hubspotId: number; onSent: () => void; onOwn: (companyName: string) => void }) {
  const toast = useToast();
  const [company, setCompany] = useState<TransferCompany | null | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<ClientTransfer | null>(null);

  useEffect(() => {
    let live = true;
    api<{ company: TransferCompany | null; problem: string | null }>(`${CLIENT_TRANSFERS_API}&company=${hubspotId}`)
      .then((r) => {
        if (!live) return;
        setCompany(r.company);
        setProblem(r.problem);
        // One's own client with "Hand over your clients": find it there.
        if (r.company && r.problem?.startsWith('This is your client')) onOwn(r.company.companyName);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [hubspotId, onOwn]);

  const send = async () => {
    setBusy(true);
    try {
      const r = await api<{ transfer: ClientTransfer }>(CLIENT_TRANSFERS_API, { method: 'POST', body: { action: 'request', hubspotCompanyId: hubspotId, reason } });
      setSent(r.transfer);
      toast.success('Request sent', 'Administration or your manager decides.');
      onSent();
    } catch (e) {
      toast.error('Not sent', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-4 sm:p-5 space-y-3">
      <h2 className="text-base font-semibold text-gray-900">Ask to take over this client</h2>
      {error ? (
        <ErrorNote>{error}</ErrorNote>
      ) : company === undefined ? (
        <Loading compact />
      ) : (
        <>
          {company && (
            <p className="text-sm text-gray-700" aria-label="Company">
              <span className="font-semibold">{company.companyName}</span>
              {company.country ? ` · ${company.country}` : ''} · owner:{' '}
              <span className="font-semibold">{company.ownerName ?? 'no owner'}</span>
            </p>
          )}
          {sent ? (
            <p className="text-sm text-green-800" role="status" aria-label="Request">
              Sent. {sent.fromEmail ? `${sent.fromName} is told, and ` : ''}administration or your manager decides. You get a notification with the decision.
            </p>
          ) : problem ? (
            <p className="text-sm text-amber-800" role="status" aria-label="Request">{problem}</p>
          ) : (
            <>
              <p className="text-sm text-gray-600">
                If it is approved, the company, its contacts and the open tasks of {company?.ownerName ?? 'the previous owner'} move to you in HubSpot
                {company?.ownerName ? `, and ${company.ownerName} is told` : ''}.
              </p>
              <Textarea
                id="transfer-reason"
                label="Why should you take over this client?"
                rows={3}
                maxLength={REASON_MAX}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="text-base sm:text-sm"
              />
              <Button className="min-h-11" isLoading={busy} disabled={reason.trim().length < 3} onClick={() => void send()}>
                Send the request
              </Button>
            </>
          )}
        </>
      )}
    </Card>
  );
}

function HandoverCard({ initialQuery, onDone }: { initialQuery: string; onDone: () => void }) {
  const toast = useToast();
  const [query, setQuery] = useState(initialQuery);
  const [view, setView] = useState<MyCompaniesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Map<number, string>>(new Map());
  const [toEmail, setToEmail] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<MyCompaniesView>(`${CLIENT_TRANSFERS_API}&mine=${encodeURIComponent(query.trim())}`, { signal: controller.signal })
        .then((r) => {
          setView(r);
          setError(null);
        })
        .catch((e: Error) => !controller.signal.aborted && setError(e.message));
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, round]);

  const toggle = (c: TransferCompany, on: boolean) =>
    setPicked((before) => {
      const next = new Map(before);
      if (on) next.set(c.hubspotCompanyId, c.companyName);
      else next.delete(c.hubspotCompanyId);
      return next;
    });

  const owner = view?.owners.find((o) => o.email === toEmail);
  const send = async () => {
    if (!owner || !picked.size) return;
    const names = [...picked.values()];
    const ok = await askConfirm(
      `Hand over ${names.length === 1 ? names[0] : `${names.length} clients`} to ${owner.name}?\n\n${owner.name} becomes the owner of ${names.length === 1 ? 'the company' : 'the companies'}, ${names.length === 1 ? 'its' : 'their'} contacts and your open tasks in HubSpot within 15 minutes, and is told. Only administration can move ${names.length === 1 ? 'it' : 'them'} back.`,
      { confirmLabel: 'Hand over' },
    );
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api<HandoverResult>(CLIENT_TRANSFERS_API, {
        method: 'POST',
        body: { action: 'handover', hubspotCompanyIds: [...picked.keys()], toEmail: owner.email, reason },
      });
      if (r.moved.length) toast.success(`Handed over: ${r.moved.length}`, `${owner.name} becomes the owner in HubSpot within 15 minutes.`);
      if (r.skipped.length) toast.error(`Not handed over: ${r.skipped.length}`, r.skipped[0].error);
      setPicked(new Map());
      setReason('');
      setRound((n) => n + 1);
      onDone();
    } catch (e) {
      toast.error('Not handed over', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-4 sm:p-5 space-y-3" aria-label="Hand over your clients">
      <h2 className="text-base font-semibold text-gray-900">Hand over your clients</h2>
      <p className="text-sm text-gray-600">
        Choose your companies from HubSpot and the new owner. The company, its contacts and your open tasks move to them at once, without approval.
      </p>
      <Input
        id="handover-search"
        label="Your clients"
        placeholder="Search by company name"
        leftIcon={<Search size={16} />}
        className="pl-9 text-base sm:text-sm"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {error ? (
        <ErrorNote>{error}</ErrorNote>
      ) : !view ? (
        <Loading compact />
      ) : view.companies.length === 0 ? (
        <p className="text-sm text-gray-500">{query.trim() ? 'None of your clients matches.' : 'You are not the owner of any client in HubSpot.'}</p>
      ) : (
        <>
          <ul className="max-h-80 overflow-y-auto rounded-lg border border-gray-100 divide-y divide-gray-100" aria-label="Clients to choose">
            {view.companies.map((c) => (
              <li key={c.hubspotCompanyId}>
                <label className={`flex items-center gap-3 px-3 py-2 min-h-11 ${c.open ? 'cursor-default' : 'cursor-pointer hover:bg-gray-50'}`}>
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[#CC1F1F]"
                    disabled={Boolean(c.open) || (!picked.has(c.hubspotCompanyId) && picked.size >= HANDOVER_MAX)}
                    checked={picked.has(c.hubspotCompanyId)}
                    onChange={(e) => toggle(c, e.target.checked)}
                  />
                  <span className="min-w-0 flex-1 text-sm text-gray-900">
                    {c.companyName}
                    {c.country ? <span className="text-gray-500"> · {c.country}</span> : null}
                  </span>
                  {c.open && <Pill tone="amber">Moving to {c.open.toName}</Pill>}
                </label>
              </li>
            ))}
          </ul>
          <p className="text-xs text-gray-500">
            {view.total > view.companies.length ? `Showing ${view.companies.length} of ${view.total}; search to find the others. ` : ''}
            Chosen: {picked.size}{picked.size >= HANDOVER_MAX ? ` (at most ${HANDOVER_MAX} at once)` : ''}
          </p>
        </>
      )}
      <Select id="handover-to" label="New owner" value={toEmail} onChange={(e) => setToEmail(e.target.value)} className="text-base sm:text-sm">
        <option value="">Choose a person</option>
        {view?.owners.map((o) => (
          <option key={o.email} value={o.email}>{o.name}</option>
        ))}
      </Select>
      <Textarea
        id="handover-note"
        label="Note for the new owner (optional)"
        rows={2}
        maxLength={REASON_MAX}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className="text-base sm:text-sm"
      />
      <Button className="min-h-11" isLoading={busy} disabled={!picked.size || !owner} onClick={() => void send()}>
        {picked.size > 1 ? `Hand over ${picked.size} clients` : 'Hand over'}
      </Button>
    </Card>
  );
}

function TransferRow({ t, onDone }: { t: TransferItem; onDone: () => void }) {
  const toast = useToast();
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const status = STATUS[t.status];

  const decide = async (approve: boolean) => {
    setBusy(approve ? 'approve' : 'reject');
    try {
      await api(CLIENT_TRANSFERS_API, { method: 'POST', body: { action: 'decide', id: t.id, approve, comment } });
      toast.success(approve ? 'Approved: HubSpot changes within 15 minutes' : 'Request rejected');
      onDone();
    } catch (e) {
      toast.error('Not saved', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <li className="p-4 space-y-2" aria-label={`Request for ${t.companyName}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-gray-900">{t.companyName}</span>
        <Pill tone={status.tone}>{status.label}</Pill>
      </div>
      <p className="text-sm text-gray-700">
        {t.fromName} → <span className="font-medium">{t.toName}</span> · asked by {t.requestedByName} on {formatDateTime(t.requestedAt)} ·{' '}
        {t.contractId ? <Link className="tap underline hover:text-[#CC1F1F]" to={`/contracts/${encodeURIComponent(t.contractId)}`}>contract {t.contractId}</Link> : t.source === 'handover' ? 'handed over by the owner' : 'HubSpot owner lookup'}
      </p>
      {t.reason && <p className="text-sm text-gray-600">{t.source === 'handover' ? 'Note' : 'Reason'}: {t.reason}</p>}
      {t.decidedByName && t.status !== 'pending' && (
        <p className="text-sm text-gray-500">
          {t.status === 'rejected' ? 'Rejected' : t.source === 'handover' ? 'Handed over' : 'Approved'} by {t.decidedByName}
          {t.decidedAt ? ` on ${formatDateTime(t.decidedAt)}` : ''}
          {t.decisionComment ? `: ${t.decisionComment}` : ''}
          {t.status === 'failed' && t.error ? ` · ${t.error}` : ''}
        </p>
      )}
      {t.canDecide && (
        <div className="space-y-2 pt-1">
          <Textarea id={`comment-${t.id}`} label="Comment (optional)" rows={2} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} className="text-base sm:text-sm" />
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11" isLoading={busy === 'approve'} onClick={() => void decide(true)}>
              Approve the move
            </Button>
            {t.status === 'pending' && (
              <Button variant="secondary" className="min-h-11" isLoading={busy === 'reject'} onClick={() => void decide(false)}>
                Reject
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

export function ClientTransfersPage() {
  const [params] = useSearchParams();
  const hubspotId = hubspotIdOf(params.get('company'));
  const [view, setView] = useState<ClientTransfersView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [askedFor, setAskedFor] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setView(await api<ClientTransfersView>(CLIENT_TRANSFERS_API));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is set when the request resolves
  useEffect(() => void load(), [load]);

  const waiting = view?.transfers.filter((t) => t.canDecide) ?? [];
  const rest = view?.transfers.filter((t) => !t.canDecide) ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="Client transfers" icon={ArrowRightLeft}>
        Requests to move a client to another trader in HubSpot, from contracts and from HubSpot owner lookup.
      </PageHeader>
      {params.get('company') !== null && (hubspotId ? <AskCard hubspotId={hubspotId} onSent={() => void load()} onOwn={setAskedFor} /> : <ErrorNote>The company link is not valid.</ErrorNote>)}
      {view?.canHandover && <HandoverCard key={askedFor ?? ''} initialQuery={askedFor ?? ''} onDone={() => void load()} />}
      {error && <ErrorNote>{error}</ErrorNote>}
      {!view && !error ? (
        <Loading />
      ) : view && (
        <>
          {waiting.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-gray-500">Waiting for your decision</h2>
              <Card className="overflow-hidden">
                <ul className="divide-y divide-gray-100">{waiting.map((t) => <TransferRow key={t.id} t={t} onDone={() => void load()} />)}</ul>
              </Card>
            </section>
          )}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-gray-500">{view.decider ? 'All requests' : 'Your requests'}</h2>
            {rest.length ? (
              <Card className="overflow-hidden">
                <ul className="divide-y divide-gray-100">{rest.map((t) => <TransferRow key={t.id} t={t} onDone={() => void load()} />)}</ul>
              </Card>
            ) : (
              <EmptyState card>No requests in the last 90 days.</EmptyState>
            )}
          </section>
        </>
      )}
    </div>
  );
}
