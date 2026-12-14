import { useEffect, useState } from 'react';
import { AlertTriangle, Inbox } from 'lucide-react';
import {
  needsAdminConsent,
  sizeLabel,
  formatMb,
  sizeOfQuota,
  usageLevel,
  usedPercent,
  ADMINISTRATION_MAX_GB,
  DEFAULT_MAILBOX_SIZE,
  FULL_PERCENT,
  MAILBOX_SIZES,
  WARN_PERCENT,
  type CompanyMailboxAnswer,
  type MailboxSize,
} from '../../shared/companyMailbox';
import { api } from '../lib/api';
import { useToast } from '../lib/toast';
import { Button } from './Button';
import { Card, CardBody, CardHeader } from './Card';
import { Select } from './Field';
import { ErrorNote } from './States';

const BASE = '/api/people?resource=company-mailbox';

const BAR = { ok: 'bg-green-600', warning: 'bg-amber-500', full: 'bg-[#CC1F1F]' } as const;

/**
 * The company mailbox on dhosting (14.12.2026): how full it is, with a warning from WARN_PERCENT, and for
 * administrators the size. My profile shows one's own; User management → Edit the person's (`userId`).
 * Hidden where there is no company mailbox (dev, other domains).
 */
export function CompanyMailboxCard({ userId, owner }: { userId?: string; owner?: string }) {
  const toast = useToast();
  const [state, setState] = useState<CompanyMailboxAnswer | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [size, setSize] = useState<MailboxSize>(DEFAULT_MAILBOX_SIZE);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api<CompanyMailboxAnswer>(userId ? `${BASE}&user=${encodeURIComponent(userId)}` : BASE)
      .then((answer) => {
        if (!live) return;
        setState(answer);
        setSize(sizeOfQuota(answer.usage) ?? DEFAULT_MAILBOX_SIZE);
      })
      .catch((e: Error) => live && (setError(e.message), setState(null)));
    return () => {
      live = false;
    };
  }, [userId]);

  if (state === undefined) return null;
  if (state === null)
    return error ? (
      <Card>
        <CardBody>
          <ErrorNote>Could not check the mailbox: {error}</ErrorNote>
        </CardBody>
      </Card>
    ) : null;
  if (!state.available) return null;

  const usage = state.usage;
  const percent = usedPercent(usage);
  const level = usageLevel(usage);
  const current = sizeOfQuota(usage);

  // Administration sets up to 10 GB at once; a bigger size goes to an administrator (owner, 14.12.2026).
  const asks = state.maxSize !== null && needsAdminConsent(size);

  const send = async (body: Record<string, unknown>, done: (answer: CompanyMailboxAnswer) => [string, string]) => {
    setBusy(true);
    try {
      const answer = await api<CompanyMailboxAnswer>(BASE, { method: 'PUT', body: { user: userId, ...body } });
      setState(answer);
      setSize(sizeOfQuota(answer.usage) ?? size);
      toast.success(...done(answer));
    } catch (e) {
      toast.error('Could not change the size', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    send({ size }, () => (asks ? ['Sent to an administrator', `${sizeLabel(size)} needs an administrator's approval.`] : ['Mailbox size changed', `${sizeLabel(size)} on dhosting.`]));
  const decide = (decision: 'approve' | 'reject') =>
    send({ decision }, () => (decision === 'approve' ? ['Bigger mailbox approved', 'The new size is set on dhosting.'] : ['Request rejected', 'The size stays as it was.']));

  return (
    <Card>
      <CardHeader className="flex items-center gap-2">
        <Inbox size={16} className="text-[#CC1F1F]" />
        <h2 className="text-sm font-semibold text-gray-900">Company mailbox</h2>
        <span className="text-xs text-gray-500 truncate">{state.email}</span>
      </CardHeader>
      <CardBody className="space-y-4">
        {!usage ? (
          <p className="text-sm text-gray-600">dhosting did not say how full this mailbox is. Try again later.</p>
        ) : (
          <div className="space-y-2" data-testid="mailbox-usage">
            <div className="flex items-baseline justify-between gap-4 text-sm">
              <span className="text-gray-900">
                {usage.usedMb !== null ? formatMb(usage.usedMb) : 'Unknown'} used
                {usage.unlimited ? ' · no own limit (within the mail plan)' : usage.quotaMb ? ` of ${formatMb(usage.quotaMb)}` : ''}
              </span>
              {percent !== null && <span className="font-medium text-gray-900">{percent}%</span>}
            </div>
            {percent !== null && level && (
              <div className="h-2 rounded-full bg-gray-100 overflow-hidden" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Mailbox used">
                <div className={`h-full ${BAR[level]}`} style={{ width: `${Math.min(percent, 100)}%` }} />
              </div>
            )}
            {usage.status && usage.status !== 'Active' && <p className="text-sm text-red-700">dhosting status: {usage.status}</p>}
          </div>
        )}
        {level && level !== 'ok' && (
          <div role="alert" className={`flex gap-2 rounded-lg border p-3 text-sm ${level === 'full' ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <p>
              {level === 'full' ? 'The mailbox is almost full: new e-mails will soon stop arriving. ' : 'The mailbox is filling up. '}
              {userId
                ? `${owner ?? 'The person'} and Administration got a warning.`
                : 'Delete old e-mails with large attachments (also in Sent and Trash), or ask Administration for a bigger mailbox.'}
            </p>
          </div>
        )}
        {state.pending && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900 space-y-2" data-testid="mailbox-size-request">
            <p>
              {state.pending.requestedBy} asked for <strong>{sizeLabel(state.pending.size)}</strong>. Above {ADMINISTRATION_MAX_GB} GB an administrator approves.
            </p>
            {state.canDecide && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => void decide('approve')} isLoading={busy}>
                  Approve {sizeLabel(state.pending.size)}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => void decide('reject')} disabled={busy}>
                  Reject
                </Button>
              </div>
            )}
          </div>
        )}
        {state.canChange && (
          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <div className="sm:w-56">
              <Select id="company-mailbox-size" label="Mailbox size" value={size} onChange={(e) => setSize(e.target.value as MailboxSize)}>
                {MAILBOX_SIZES.map((s) => (
                  <option key={s} value={s}>
                    {sizeLabel(s)}
                    {state.maxSize !== null && needsAdminConsent(s) ? ' – needs an administrator' : ''}
                  </option>
                ))}
              </Select>
            </div>
            <Button variant="secondary" onClick={() => void save()} isLoading={busy} disabled={size === current}>
              {asks ? 'Ask an administrator' : 'Change size'}
            </Button>
          </div>
        )}
        <p className="text-xs text-gray-500">
          The person and Administration get a warning at {WARN_PERCENT}% and again at {FULL_PERCENT}%.
        </p>
      </CardBody>
    </Card>
  );
}
