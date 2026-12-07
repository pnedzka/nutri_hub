import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRightLeft } from 'lucide-react';
import {
  CLIENT_TRANSFERS_API,
  REASON_MAX,
  hubspotIdOf,
  type ClientTransfersView,
  type TransferCompany,
  type TransferItem,
} from '../../shared/clientTransfers.ts';
import type { ClientTransfer, TransferStatus } from '../../shared/contractsApi.ts';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { Textarea } from '../components/Field';
import { PageHeader } from '../components/PageHeader';
import { Pill, type PillTone } from '../components/Pill';
import { EmptyState, ErrorNote, Loading } from '../components/States';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useToast } from '../lib/toast';

// Client transfers (Paweł, 7.12.2026): asking to take over a client found in HubSpot owner lookup
// (/client-transfers?company=<HubSpot id>), and every request to move a client in HubSpot with the decision. The same
// people decide as in a contract: administrators, contract administration and the new owner's manager.

const STATUS: Record<TransferStatus, { label: string; tone: PillTone }> = {
  pending: { label: 'Waiting for decision', tone: 'amber' },
  approved: { label: 'Approved, HubSpot within 15 min', tone: 'blue' },
  rejected: { label: 'Rejected', tone: 'muted' },
  done: { label: 'Moved in HubSpot', tone: 'green' },
  failed: { label: 'HubSpot not changed', tone: 'red' },
};

function AskCard({ hubspotId, onSent }: { hubspotId: number; onSent: () => void }) {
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
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [hubspotId]);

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
        {t.contractId ? <Link className="underline hover:text-[#CC1F1F]" to={`/contracts/${encodeURIComponent(t.contractId)}`}>contract {t.contractId}</Link> : 'HubSpot owner lookup'}
      </p>
      {t.reason && <p className="text-sm text-gray-600">Reason: {t.reason}</p>}
      {t.decidedByName && t.status !== 'pending' && (
        <p className="text-sm text-gray-500">
          {t.status === 'rejected' ? 'Rejected' : 'Approved'} by {t.decidedByName}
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
      {params.get('company') !== null && (hubspotId ? <AskCard hubspotId={hubspotId} onSent={() => void load()} /> : <ErrorNote>The company link is not valid.</ErrorNote>)}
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
