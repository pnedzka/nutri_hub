import { useState, type FormEvent } from 'react';
import { AWAY_MESSAGE_MAX, awayAllowed, defaultAwayMessage } from '../../../shared/awayMail';
import { Button } from '../../components/Button';
import { Card, CardBody, CardHeader } from '../../components/Card';
import { Select, Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useToast } from '../../lib/toast';
import {
  ADMIN_ONLY,
  datesProblem,
  DEDUCTED,
  formatDays,
  formatRange,
  LEAVE_TYPE_NAMES,
  LEAVE_TYPES,
  limitProblem,
  workingDays,
  YEARLY_LIMITS,
  type Balance,
  type LeaveType,
} from '../../../shared/leave';
import type { LeaveOverview, LeaveRequestView, NewLeaveRequest } from '../../../shared/leaveApi';
import { Empty, StatusBadge } from './ui';
import { askConfirm } from '../../lib/confirm';
import { ErrorNote } from '../../components/States';
import { Clashes } from '../../components/Clashes';
import { useClashes } from '../../lib/useClashes';
import { checkLeave } from '../home/calendarApi';

export function BalanceSummary({ balance }: { balance: Balance }) {
  const rows: [string, number][] = [
    [`Carried over into ${balance.year}`, balance.carriedOver],
    [`Granted for ${balance.year}`, balance.allowance],
    ['Taken or approved', -balance.used],
    ['Waiting for approval', -balance.pending],
  ];
  return (
    <div className="space-y-3">
      <div>
        <p className="text-3xl font-semibold text-gray-900">{formatDays(balance.available)}</p>
        <p className="text-sm text-gray-500">of annual leave available in {balance.year}</p>
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-gray-500">{label}</dt>
            <dd className="text-right tabular-nums text-gray-900">{value > 0 ? `+${value}` : value === 0 ? '0' : `−${-value}`}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-gray-500">
        Leave on demand: {balance.limited.on_demand ?? 0} of {YEARLY_LIMITS.on_demand} days (part of annual leave). Childcare: {balance.limited.childcare ?? 0} of{' '}
        {YEARLY_LIMITS.childcare} days.
      </p>
    </div>
  );
}

function RequestForm({ overview, onSaved }: { overview: LeaveOverview; onSaved: () => void }) {
  const toast = useToast();
  const isAdmin = useAuth((s) => s.user?.role === 'admin');
  const me = useAuth((s) => s.user);
  const [userId, setUserId] = useState('');
  const [type, setType] = useState<LeaveType>('vacation');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [halfDay, setHalfDay] = useState(false);
  const [note, setNote] = useState('');
  // Out of office (shared/awayMail.ts): who takes over the e-mails, and the automatic reply (on by default).
  const [delegateId, setDelegateId] = useState('');
  const [autoReply, setAutoReply] = useState(true);
  const [replyText, setReplyText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const forOther = Boolean(userId);
  const types = LEAVE_TYPES.filter((t) => overview.managesLeave || !ADMIN_ONLY.includes(t));
  const singleDay = Boolean(start) && start === (end || start);
  const lastDay = end || start;
  const dateIssue = start ? datesProblem({ start, end: lastDay, halfDay: halfDay && singleDay }) : null;
  const days = start && !dateIssue ? workingDays(start, lastDay, halfDay && singleDay) : 0;
  // The limits are checked against the signed-in person's balance only; the server checks everyone's.
  const sameYear = start.slice(0, 4) === String(overview.balance.year);
  const limitIssue = days && !forOther && sameYear ? limitProblem(type, days, overview.balance) : null;

  const ownerId = userId || me?.id || '';
  const ownerName = overview.colleagues.find((p) => p.id === ownerId)?.name ?? me?.name ?? me?.email ?? '';
  const colleagues = overview.colleagues.filter((p) => p.id !== ownerId);
  const delegate = colleagues.find((p) => p.id === delegateId) ?? null;
  const away = awayAllowed(type);
  // The suggested reply follows the dates and the colleague until the person edits it (replyText not null).
  const suggested = defaultAwayMessage({ name: ownerName, end: lastDay || start || overview.today, delegate });
  const message = replyText ?? suggested;
  const replyIssue = away && autoReply && !message.trim() ? 'Write the out-of-office reply.' : null;

  // One's own meetings and events on these days (Paweł 30.12.2026); remote work clashes with nothing.
  const asksCalendar = Boolean(start) && !dateIssue && !forOther && type !== 'remote_work';
  const { check, checking } = useClashes(asksCalendar ? `${start}:${lastDay}` : null, () => checkLeave(start, lastDay));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // Prośba właściciela 13.12.2026: bez kolegi do maili pytamy, czy na pewno nikt nie ma odpowiadać (własny wniosek).
    if (away && !forOther && !delegate && colleagues.length > 0) {
      const ok = await askConfirm(
        'Nobody will answer your e-mails?\n\nYou have not chosen a colleague to take over your e-mails while you are away. Clients writing to you will only get the out-of-office reply, if it is on.',
        { confirmLabel: 'Send without a colleague', cancelLabel: 'Choose a colleague' },
      );
      if (!ok) {
        // Po zamknięciu okno oddaje fokus przyciskowi, więc wybór kolegi dostaje go chwilę później.
        setTimeout(() => document.getElementById('leave-delegate')?.focus(), 0);
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      const body: NewLeaveRequest = {
        type,
        start,
        end: lastDay,
        halfDay: halfDay && singleDay,
        note: note.trim() || undefined,
        userId: userId || undefined,
        ...(away ? { delegateId: delegate?.id, autoReply, autoReplyText: autoReply ? message : undefined } : {}),
      };
      const saved = await api<{ request: LeaveRequestView }>('/api/leave', { method: 'POST', body });
      const approvedNow = saved.request.status === 'approved';
      toast.success(approvedNow ? (forOther ? 'Leave entered' : 'Leave saved') : 'Request sent', approvedNow ? (forOther ? undefined : 'Approved: no approval needed.') : forOther ? 'The manager will get an e-mail.' : 'Your manager will get an e-mail.');
      setStart('');
      setEnd('');
      setHalfDay(false);
      setNote('');
      setDelegateId('');
      setReplyText(null);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {overview.managesLeave && (
        <Select id="leave-person" label="For" value={userId} onChange={(e) => setUserId(e.target.value)} hint={forOther ? (isAdmin || type === 'sick' ? 'Entered for someone else: saved as approved.' : "Entered for someone else: goes to the person's manager for approval.") : undefined}>
          <option value="">Me</option>
          {overview.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      )}
      <Select id="leave-type" label="Type" value={type} onChange={(e) => setType(e.target.value as LeaveType)}>
        {types.map((t) => (
          <option key={t} value={t}>
            {LEAVE_TYPE_NAMES[t]}
          </option>
        ))}
      </Select>
      <div className="grid grid-cols-2 gap-3">
        <Input
          id="leave-start"
          label="First day"
          type="date"
          required
          value={start}
          onChange={(e) => {
            setStart(e.target.value);
            if (!end || end < e.target.value) setEnd(e.target.value);
          }}
        />
        <Input id="leave-end" label="Last day" type="date" required min={start || undefined} value={end} onChange={(e) => setEnd(e.target.value)} />
      </div>
      {singleDay && (
        <label className="flex items-center gap-2 min-h-11 text-sm text-gray-700">
          <input type="checkbox" className="h-4 w-4 accent-[#CC1F1F]" checked={halfDay} onChange={(e) => setHalfDay(e.target.checked)} />
          Half a day
        </label>
      )}
      <Textarea id="leave-note" label="Note (optional)" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      {away && (
        <fieldset className="space-y-3 rounded-lg border border-gray-100 p-3">
          <legend className="px-1 text-sm font-medium text-gray-900">While {forOther ? 'they are' : 'you are'} away</legend>
          <Select
            id="leave-delegate"
            label="Who takes over the e-mails (optional)"
            value={delegateId}
            onChange={(e) => setDelegateId(e.target.value)}
            hint={delegate ? `${delegate.name} gets a notification once the leave is approved.` : undefined}
          >
            <option value="">Nobody</option>
            {colleagues.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
          <label className="flex items-center gap-2 min-h-11 text-sm text-gray-700">
            <input id="leave-auto-reply" type="checkbox" className="h-4 w-4 accent-[#CC1F1F]" checked={autoReply} onChange={(e) => setAutoReply(e.target.checked)} />
            Set an out-of-office reply in the company mail
          </label>
          {autoReply && (
            <Textarea
              id="leave-auto-reply-text"
              label="Out-of-office reply"
              rows={9}
              maxLength={AWAY_MESSAGE_MAX}
              value={message}
              onChange={(e) => setReplyText(e.target.value)}
              hint={
                overview.autoReplyAvailable
                  ? 'Switched on in the mailbox once the leave is approved, for the days of the leave; off by itself after the last day.'
                  : 'Saved with the request; the company mail is not connected here yet, so no reply is set.'
              }
            />
          )}
          {autoReply && replyText !== null && (
            <button type="button" className="min-h-11 text-sm link" onClick={() => setReplyText(null)}>
              Use the suggested text again
            </button>
          )}
        </fieldset>
      )}
      {start && (
        <p className={`text-sm ${dateIssue || limitIssue || replyIssue ? 'text-red-600' : 'text-gray-600'}`}>
          {dateIssue ?? limitIssue ?? replyIssue ?? `${formatDays(days)} of ${DEDUCTED.includes(type) ? 'annual leave' : LEAVE_TYPE_NAMES[type].toLowerCase()} (working days, without weekends and public holidays).`}
        </p>
      )}
      {asksCalendar && (checking || Boolean(check?.conflicts.length)) && <Clashes check={check} checking={checking} ready withDay anyway="You can still send the request; move these or tell the people." />}
      {!forOther && overview.noApproval && <p className="text-sm text-gray-600">Your leave needs no approval: it is saved approved and goes to the calendar.</p>}
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex justify-end">
        <Button type="submit" className="w-full sm:w-auto min-h-11" isLoading={busy} disabled={!start || Boolean(dateIssue) || Boolean(limitIssue) || Boolean(replyIssue)}>
          {forOther || overview.noApproval ? 'Enter leave' : 'Send request'}
        </Button>
      </div>
    </form>
  );
}

/** "E-mails: Anna Nowak · Out-of-office reply set" under a request. */
function awayLine(request: LeaveRequestView): string {
  const reply = !request.autoReply
    ? null
    : request.autoReplyState === 'set'
      ? 'Out-of-office reply set'
      : request.autoReplyState === 'failed'
        ? 'Out-of-office reply could not be set (tried again every morning)'
        : request.status === 'pending'
          ? 'Out-of-office reply once approved'
          : request.status === 'approved'
            ? 'Out-of-office reply waiting to be set'
            : 'Out-of-office reply off';
  return [request.delegate ? `E-mails: ${request.delegate.name}` : null, reply].filter(Boolean).join(' · ');
}

function RequestItem({ request, today, onChange }: { request: LeaveRequestView; today: string; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const canRetry = request.autoReply && request.autoReplyState === 'failed' && request.status === 'approved' && request.end >= today;
  const retry = async () => {
    setRetrying(true);
    try {
      const { request: saved } = await api<{ request: LeaveRequestView }>('/api/leave', { method: 'PATCH', body: { id: request.id, action: 'retry_reply' } });
      if (saved.autoReplyState === 'set') toast.success('Out-of-office reply set');
      else toast.error('The company mail refused the reply again', 'Set it in the webmail for now.');
      onChange();
    } catch (err) {
      toast.error('Could not set the reply', (err as Error).message);
    } finally {
      setRetrying(false);
    }
  };
  const cancel = async () => {
    if (!(await askConfirm('Cancel this request?', { confirmLabel: 'Cancel request', cancelLabel: 'Keep it', danger: true }))) return;
    setBusy(true);
    try {
      await api('/api/leave', { method: 'PATCH', body: { id: request.id, action: 'cancel' } });
      toast.info('Request cancelled');
      onChange();
    } catch (err) {
      toast.error('Could not cancel', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-gray-900">
          {LEAVE_TYPE_NAMES[request.type]} · {formatDays(request.days)}
        </p>
        <p className="text-sm text-gray-600">{formatRange(request.start, request.end, request.halfDay)}</p>
        {request.note && <p className="mt-1 text-xs text-gray-500">{request.note}</p>}
        {request.enteredBy && <p className="mt-1 text-xs text-gray-500">Entered by {request.enteredBy.name}</p>}
        {(request.delegate || request.autoReply) && <p className="mt-1 text-xs text-gray-500">{awayLine(request)}</p>}
        {canRetry && (
          <Button variant="secondary" size="sm" className="mt-2 min-h-11 sm:min-h-0" onClick={() => void retry()} isLoading={retrying}>
            Try again
          </Button>
        )}
        {request.decidedBy && !request.enteredBy && request.status !== 'pending' && (
          <p className="mt-1 text-xs text-gray-500">
            {request.status === 'cancelled' ? 'Cancelled' : request.status === 'approved' ? 'Approved' : 'Rejected'} by {request.decidedBy.name}
            {request.decisionNote ? `: ${request.decisionNote}` : ''}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <StatusBadge status={request.status} />
        {request.status === 'pending' && (
          <Button variant="danger" size="sm" className="min-h-11 sm:min-h-0" onClick={() => void cancel()} isLoading={busy}>
            Cancel
          </Button>
        )}
      </div>
    </li>
  );
}

export function MyLeave({ overview, reload }: { overview: LeaveOverview; reload: () => void }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <h2 className="text-base font-semibold text-gray-900">Your balance</h2>
          </CardHeader>
          <CardBody>
            <BalanceSummary balance={overview.balance} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader>
            <h2 className="text-base font-semibold text-gray-900">New request</h2>
          </CardHeader>
          <CardBody>
            <RequestForm overview={overview} onSaved={reload} />
          </CardBody>
        </Card>
      </div>
      <Card className="self-start">
        <CardHeader>
          <h2 className="text-base font-semibold text-gray-900">Your requests in {overview.year}</h2>
        </CardHeader>
        <CardBody className="py-0">
          {overview.requests.length ? (
            <ul className="divide-y divide-gray-100">
              {overview.requests.map((r) => (
                <RequestItem key={r.id} request={r} today={overview.today} onChange={reload} />
              ))}
            </ul>
          ) : (
            <Empty>No requests yet.</Empty>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
