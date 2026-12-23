import { ApexContextOf } from '../../components/apex/ApexAssistant';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, Download, FileText, Pencil, ShieldAlert, Upload } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  BOARD_THRESHOLD_EUR,
  INCOTERM_NAMES,
  STATUS_LABELS,
  anyOf,
  approvalPath,
  contractChanges,
  editStarts,
  type ContractChange,
  type ContractEvent,
  TERMS_TITLE,
  countryName,
  lineTotal,
  money,
  formatCn,
  paymentText,
  type ApprovalPeople,
  type ClientTransfer,
  type Contract,
  type ContractAction,
  type ShippingInfo,
  type ShippingInput,
} from '../../../shared/contractsApi.ts';
import { Button } from '../../components/Button';
import { Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { api } from '../../lib/api';
import { useToast } from '../../lib/toast';
import { CONTRACTS_API, dateTime, shortDate, uploadTo, useSetup } from './common';
import { Section, StatusPill } from './ui';
import { Shipments } from './PackingLists';
import { contractPdfBlob, downloadContractPdf, downloadFile, fetchFile, saveBlobs } from './pdf';
import { Loading } from '../../components/States';
import { ErrorNote } from '../../components/States';

interface Detail {
  contract: Contract;
  can: ContractAction[];
  files: { terms: string | null; signature: string | null; scan: string | null };
  /** Who takes each step (2.12.2026): the trader sees who is next. */
  path?: ApprovalPeople;
  /** The request to move the client of another trader in HubSpot (3.12.2026). */
  transfer?: ClientTransfer | null;
  transferCan?: { request: boolean; decide: boolean };
  /** View contracts (read only, 9.12.2026): no files and no steps. */
  viewOnly?: boolean;
  /** Without the contract's files (logistics preparing packing lists, 18.12.2026). */
  filesHidden?: boolean;
  /** Tracking and notes about the shipment (9.12.2026). */
  shipping?: ShippingInfo | null;
  canEditShipping?: boolean;
}

/** Asking to take over the client of another trader, and the administrator's decision (3.12.2026). */
function ClientTransferBox({ detail, onDone }: { detail: Detail; onDone: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const t = detail.transfer ?? null;
  const can = detail.transferCan ?? { request: false, decide: false };
  const owner = detail.contract.data.clientOwner;
  if (!owner || (!t && !can.request)) return null;

  const post = async (key: string, body: Record<string, unknown>, done: string) => {
    setBusy(key);
    try {
      await api(CONTRACTS_API, { method: 'POST', body: { id: detail.contract.id, ...body } });
      toast.success(done);
      setComment('');
      onDone();
    } catch (error) {
      toast.error('Not saved', (error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const other = !t || t.contractId === detail.contract.id ? '' : t.contractId ? ` (from contract ${t.contractId})` : ' (asked in HubSpot owner lookup)';
  const state = !t
    ? null
    : t.status === 'pending'
      ? `${t.requestedByName} asked on ${dateTime(t.requestedAt)} to move ${t.companyName} from ${t.fromName} to ${t.toName}${other}. Waiting for administration or the trader's manager.`
      : t.status === 'approved'
        ? `${t.decidedByName} approved moving ${t.companyName} to ${t.toName}${other}. HubSpot changes within 15 minutes on working days (7–19).`
        : t.status === 'done'
          ? `${t.companyName} was moved to ${t.toName} in HubSpot on ${dateTime(t.processedAt ?? t.decidedAt ?? t.requestedAt)} (approved by ${t.decidedByName}).`
          : t.status === 'failed'
            ? `Approved by ${t.decidedByName}, but HubSpot was not changed${t.error ? `: ${t.error}` : ''}. Administration can approve it again.`
            : `${t.decidedByName} rejected moving ${t.companyName} to ${t.toName}${t.decisionComment ? `: ${t.decisionComment}` : ''}.`;

  return (
    <Section title="Client in HubSpot">
      <div className="space-y-3 text-sm text-gray-700">
        {state && <p aria-label="Client transfer">{state}</p>}
        {can.request && (
          <div className="space-y-2">
            <p>
              {owner.companyName} is a client of {owner.name}. You can ask to move the client to {detail.contract.ownerName} in HubSpot:
              administration or your manager decides, and {owner.name} is told.
            </p>
            <Button className="min-h-11" isLoading={busy === 'request'} onClick={() => post('request', { action: 'transfer_request' }, 'Request sent to the administrators')}>
              Ask to take over this client
            </Button>
          </div>
        )}
        {can.decide && t && (
          <div className="space-y-2">
            <Textarea id="transfer-comment" label="Comment (optional)" rows={2} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} className="text-base sm:text-sm" />
            <div className="flex flex-wrap gap-2">
              <Button className="min-h-11" isLoading={busy === 'approve'} onClick={() => post('approve', { action: 'transfer_decide', transferId: t.id, approve: true, comment }, 'Approved: HubSpot changes within 15 minutes')}>
                Approve the move
              </Button>
              {t.status === 'pending' && (
                <Button variant="secondary" className="min-h-11" isLoading={busy === 'reject'} onClick={() => post('reject', { action: 'transfer_decide', transferId: t.id, approve: false, comment }, 'Request rejected')}>
                  Reject
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </Section>
  );
}

/** The approval path with who does each step and the step the contract waits for. */
function ApprovalPath({ contract, people }: { contract: Contract; people: ApprovalPeople }) {
  const steps = approvalPath(contract, people);
  if (!steps.length) return null;
  return (
    <Section title="Approval path">
      <ol aria-label="Approval path" className="flex flex-col gap-3 sm:flex-row sm:gap-2">
        {steps.map((step, i) => (
          <li
            key={step.key}
            aria-current={step.state === 'current' ? 'step' : undefined}
            className={`flex-1 rounded-lg border px-3 py-2 text-sm ${
              step.state === 'current'
                ? 'border-[#CC1F1F] bg-red-50'
                : step.state === 'done'
                  ? 'border-green-200 bg-green-50'
                  : 'border-gray-100 bg-white'
            }`}
          >
            <p className="flex items-center gap-1.5 text-xs font-medium text-gray-500">
              {step.state === 'done' ? <Check size={14} className="text-green-700" aria-hidden /> : <span aria-hidden>{i + 1}.</span>}
              {step.state === 'done' ? 'Done' : step.state === 'current' ? 'Waiting now' : 'Next'}
            </p>
            <p className="font-medium text-gray-900">{step.by ?? step.who}</p>
            <p className="text-gray-600">{step.label}</p>
            {step.at && <p className="text-xs text-gray-500">{dateTime(step.at)}</p>}
          </li>
        ))}
      </ol>
    </Section>
  );
}

const ACTION_TEXT: Record<string, string> = {
  create: 'Generated',
  created: 'Generated',
  update: 'Corrected and sent again',
  corrected: 'Corrected and sent again',
  edited: 'Edited: the approval starts again',
  edited_returned: 'Edited and sent back to the trader',
  accept: 'Accepted by administration',
  approve: 'Approved (for the board)',
  sign: 'Signed',
  return: 'Returned for corrections',
  cancel: 'Cancelled',
  client_scan: 'Scan signed by the client uploaded',
  order_number: 'Internal order number set',
  shipping: 'Shipping details updated',
  pl_created: 'Packing list prepared',
  pl_updated: 'Packing list corrected',
  pl_submit: 'Packing list sent for signature',
  pl_sign: 'Packing list signed and issued',
  pl_return: 'Packing list returned for corrections',
  pl_cancel: 'Packing list cancelled',
  transfer_request: 'Asked to take over the client in HubSpot',
  transfer_approve: 'Client move approved',
  transfer_reject: 'Client move rejected',
  transfer_done: 'Client moved in HubSpot',
  transfer_failed: 'Client move in HubSpot failed',
};

/** The history newest first; a step that saved a new version gets the fields changed since the version before it. */
function historyWithChanges(events: ContractEvent[]): { event: ContractEvent; changes: ContractChange[] | null }[] {
  const ordered = [...events].sort((x, y) => x.at.localeCompare(y.at));
  let previous: ContractEvent['snapshot'] = null;
  const rows = ordered.map((event) => {
    if (!event.snapshot) return { event, changes: null };
    const changes = previous ? contractChanges(previous, event.snapshot) : null;
    previous = event.snapshot;
    return { event, changes };
  });
  return rows.reverse();
}

function Changes({ changes }: { changes: ContractChange[] }) {
  const [open, setOpen] = useState(false);
  if (!changes.length) return <span className="w-full text-xs text-gray-500">No changes to the content.</span>;
  return (
    <div className="w-full">
      <button type="button" className="min-h-11 sm:min-h-0 text-xs font-medium text-[#CC1F1F] hover:underline" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide changes' : `Show changes (${changes.length})`}
      </button>
      {open && (
        <ul className="mt-1 space-y-1 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2 text-xs">
          {changes.map((ch, j) => (
            <li key={j} className="break-words">
              <span className="font-medium text-gray-700">{ch.field}:</span>{' '}
              <span className="text-gray-500 line-through">{ch.before || '(empty)'}</span> → <span className="text-gray-900">{ch.after || '(empty)'}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Rows({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-2.5 sm:gap-x-6 sm:gap-y-2 sm:grid-cols-[10rem_1fr] text-sm">
      {rows
        .filter(([, v]) => v !== '' && v !== null && v !== undefined)
        .map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-gray-500">{k}</dt>
            <dd className="text-gray-900 break-words">{v}</dd>
          </div>
        ))}
    </dl>
  );
}

/** The step the person may take now: one panel with what it needs (the enova order number, a comment). */
function Actions({ detail, onDone }: { detail: Detail; onDone: (c: Contract) => void }) {
  const { contract, can } = detail;
  const toast = useToast();
  const navigate = useNavigate();
  // After an edit the contract is accepted again: the order number from before is suggested.
  const [enovaOrder, setEnovaOrder] = useState(contract.enovaOrder ?? '');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<'return' | 'cancel' | null>(null);
  const setup = useSetup();

  const run = async (action: 'accept' | 'approve' | 'sign' | 'return' | 'cancel', body: Record<string, unknown> = {}) => {
    setBusy(action);
    try {
      const { contract: next } = await api<{ contract: Contract }>(CONTRACTS_API, { method: 'POST', body: { action, id: contract.id, ...body } });
      toast.success(STATUS_LABELS[next.status]);
      setMode(null);
      setComment('');
      onDone(next);
    } catch (error) {
      toast.error('The step was not saved', (error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const main = can.find((a) => a === 'accept' || a === 'approve' || a === 'sign');
  // Editing at every stage (2.12.2026): the author's edit goes to administration again, anyone else's back to the author.
  const author = setup ? editStarts(contract, setup.me.email) === 'admin_review' : false;
  const correcting = contract.status === 'returned' && author;
  const afterAcceptance = !['admin_review', 'returned'].includes(contract.status);
  const editText = correcting
    ? 'Correct the contract and send it again to administration.'
    : `${afterAcceptance ? 'Changes clear the acceptance and the signatures. ' : ''}${
        author ? 'After saving, the contract goes to administration again.' : `After saving, the contract goes back to ${contract.ownerName} to check and send again.`
      }`;
  const signer = anyOf(detail.path?.signers ?? [], 'a signer');
  const next = contract.boardRequired
    ? `It goes to ${signer} for approval, then ${anyOf(detail.path?.board ?? [], 'a board member')} signs it.`
    : `It goes to ${signer} for signature.`;
  if (!main && !can.includes('edit') && !can.includes('return') && !can.includes('cancel')) return null;

  return (
    <Section title="Your step">
      <div className="space-y-4">
        {main === 'accept' && (
          <div className="space-y-3">
            <p className="text-sm text-gray-700">Enter the order in enova, then accept the contract. {next}</p>
            <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
              <div className="sm:w-64">
                <Input label="Internal order number (enova)" required maxLength={60} value={enovaOrder} onChange={(e) => setEnovaOrder(e.target.value)} className="text-base sm:text-sm" />
              </div>
              <Button className="min-h-11" isLoading={busy === 'accept'} disabled={!enovaOrder.trim()} onClick={() => run('accept', { enovaOrder: enovaOrder.trim() })}>
                Accept the contract
              </Button>
            </div>
          </div>
        )}
        {main === 'approve' && (
          <div className="space-y-3">
            <p className="text-sm text-gray-700">
              The contract is above {BOARD_THRESHOLD_EUR.toLocaleString('en-GB')} EUR net ({money(contract.amountEur, 'EUR')}). Approve it and a board member signs it.
            </p>
            <Button className="min-h-11" isLoading={busy === 'approve'} onClick={() => run('approve')}>
              Approve for the board
            </Button>
          </div>
        )}
        {main === 'sign' && (
          <div className="space-y-3">
            <p className="text-sm text-gray-700">
              Your signature from Settings goes into the contract{setup ? '' : ''}. The trader gets an e-mail to send the contract to the client.
            </p>
            <Button className="min-h-11" isLoading={busy === 'sign'} onClick={() => run('sign')}>
              Sign the contract
            </Button>
          </div>
        )}
        {can.includes('edit') && (
          <div className={`space-y-3 ${main ? 'border-t border-gray-100 pt-4' : ''}`}>
            <p className="text-sm text-gray-700">{editText}</p>
            <Button variant={correcting ? 'primary' : 'secondary'} className="min-h-11 inline-flex items-center gap-1.5"
              onClick={() => navigate(`/contracts/${encodeURIComponent(contract.id)}/edit`)}>
              <Pencil size={16} /> {correcting ? 'Correct the contract' : 'Edit the contract'}
            </Button>
          </div>
        )}
        {(can.includes('return') || can.includes('cancel')) && (
          <div className="flex flex-wrap gap-2 border-t border-gray-100 pt-4">
            {can.includes('return') && (
              <Button variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => setMode(mode === 'return' ? null : 'return')}>
                Return for corrections
              </Button>
            )}
            {can.includes('cancel') && (
              <Button variant="ghost" className="min-h-11 sm:min-h-0 text-red-700" onClick={() => setMode(mode === 'cancel' ? null : 'cancel')}>
                Cancel the contract
              </Button>
            )}
          </div>
        )}
        {mode && (
          <div className="space-y-3">
            <Textarea id="step-comment" label={mode === 'return' ? 'What should the trader correct?' : 'Why is it cancelled?'} rows={3} value={comment}
              onChange={(e) => setComment(e.target.value)} className="text-base sm:text-sm" />
            <Button variant={mode === 'cancel' ? 'danger' : 'primary'} className="min-h-11" disabled={!comment.trim()} isLoading={busy === mode} onClick={() => run(mode, { comment })}>
              {mode === 'return' ? 'Return to the trader' : 'Cancel the contract'}
            </Button>
          </div>
        )}
      </div>
    </Section>
  );
}

const EMPTY_SHIPPING: ShippingInput = { trackingNumber: '', trackingLink: '', notes: '', customerPickup: false };

/**
 * Tracking number, tracking link and notes about the shipment (Paweł 9.12.2026): optional, filled in by logistics,
 * contract administration and admins, seen by everyone who sees the contract. Changing them keeps the approval.
 */
function ShippingDetails({ detail, onDone }: { detail: Detail; onDone: () => void }) {
  const toast = useToast();
  const saved = detail.shipping ?? null;
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<ShippingInput>(saved ?? EMPTY_SHIPPING);
  const [busy, setBusy] = useState(false);
  const sale = detail.contract.type === 'S';
  const pickup = sale && saved?.customerPickup === true;
  const has = Boolean(saved && (saved.trackingNumber || saved.trackingLink || saved.notes || pickup));
  if (!has && !detail.canEditShipping) return null;

  const save = async () => {
    setBusy(true);
    try {
      await api(CONTRACTS_API, { method: 'POST', body: { action: 'shipping', id: detail.contract.id, shipping: form } });
      toast.success('Shipping details saved');
      setEditing(false);
      onDone();
    } catch (error) {
      toast.error('The shipping details were not saved', (error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const set = (key: keyof ShippingInput) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  if (editing) {
    return (
      <Section title="Shipping details">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Tracking number" maxLength={120} value={form.trackingNumber} onChange={set('trackingNumber')} className="text-base sm:text-sm" />
            <Input label="Tracking link" type="url" inputMode="url" maxLength={500} placeholder="https://…" value={form.trackingLink} onChange={set('trackingLink')} className="text-base sm:text-sm" />
          </div>
          {sale && (
            <label className="flex items-start gap-2 text-sm text-gray-800">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#CC1F1F]" checked={form.customerPickup === true}
                onChange={(e) => setForm({ ...form, customerPickup: e.target.checked })} />
              <span>
                <span className="font-medium">Customer pickup</span>
                <span className="block text-xs text-gray-500">The customer collects the goods from our warehouse; the delivery address does not matter.</span>
              </span>
            </label>
          )}
          <Textarea id="shipping-notes" label="Notes" hint="Shipment details, delivery notes and the like." rows={3} maxLength={2000} value={form.notes} onChange={set('notes')} className="text-base sm:text-sm" />
          <div className="flex gap-2">
            <Button className="min-h-11" isLoading={busy} onClick={save}>Save</Button>
            <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => { setForm(saved ?? EMPTY_SHIPPING); setEditing(false); }}>Cancel</Button>
          </div>
        </div>
      </Section>
    );
  }

  return (
    <Section title="Shipping details">
      {has && saved ? (
        <div className="space-y-2 text-sm">
          <Rows rows={[
            ['Delivery', pickup ? 'Customer pickup from our warehouse' : ''],
            ['Tracking number', saved.trackingNumber],
            ['Tracking link', saved.trackingLink && (
              <a href={saved.trackingLink} target="_blank" rel="noreferrer noopener" className="font-medium text-[#CC1F1F] hover:underline break-all">
                {saved.trackingLink}
              </a>
            )],
            ['Notes', saved.notes && <span className="whitespace-pre-line">{saved.notes}</span>],
          ]} />
          {saved.updatedBy && saved.updatedAt && (
            <p className="text-xs text-gray-500">Updated by {saved.updatedBy.name} on {dateTime(saved.updatedAt)}</p>
          )}
        </div>
      ) : (
        <p className="text-sm text-gray-500">No tracking or notes yet.</p>
      )}
      {detail.canEditShipping && (
        <div className="mt-3">
          <Button variant="secondary" className="min-h-11" onClick={() => { setForm(saved ?? EMPTY_SHIPPING); setEditing(true); }}>
            {has ? 'Edit shipping details' : sale ? 'Add tracking, notes or pickup' : 'Add tracking or notes'}
          </Button>
        </div>
      )}
    </Section>
  );
}

/** Administration adds or corrects the internal enova order number after accepting the contract. */
function OrderNumber({ detail, onDone }: { detail: Detail; onDone: () => void }) {
  const { contract, can } = detail;
  const toast = useToast();
  const [value, setValue] = useState(contract.enovaOrder ?? '');
  const [busy, setBusy] = useState(false);
  if (!can.includes('order_number')) return null;
  const changed = value.trim() !== '' && value.trim() !== (contract.enovaOrder ?? '');

  const save = async () => {
    setBusy(true);
    try {
      await api<{ contract: Contract }>(CONTRACTS_API, { method: 'POST', body: { action: 'order_number', id: contract.id, enovaOrder: value.trim() } });
      toast.success('Order number saved');
      onDone();
    } catch (error) {
      toast.error('The order number was not saved', (error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Internal order number">
      <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
        <div className="sm:w-64">
          <Input label="Internal order number (enova)" maxLength={60} value={value} onChange={(e) => setValue(e.target.value)} className="text-base sm:text-sm" />
        </div>
        <Button variant="secondary" className="min-h-11" isLoading={busy} disabled={!changed} onClick={save}>
          Save
        </Button>
      </div>
    </Section>
  );
}

function Documents({ detail, onDone }: { detail: Detail; onDone: () => void }) {
  const { contract, files, can } = detail;
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const signed = Boolean(contract.signedBy);
  const short = contract.type === 'S' ? 'OWS' : 'OWZ';

  const wrap = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (error) {
      toast.error('Something went wrong', (error as Error).message);
    } finally {
      setBusy(null);
    }
  };

  // The file links last 2 hours; they are asked for again when a download starts, for a page left open longer.
  const freshFiles = async () => {
    try {
      return (await api<Detail>(`${CONTRACTS_API}&view=one&id=${encodeURIComponent(contract.id)}`)).files;
    } catch {
      return files;
    }
  };
  const termsUrl = (now: Detail['files']) => {
    if (!now.terms) throw new Error(`The ${TERMS_TITLE[contract.type]} are not uploaded yet. Administration adds them in Settings.`);
    return now.terms;
  };
  const contractPdf = async () => downloadContractPdf(contract, (await freshFiles()).signature);
  const terms = async () => downloadFile(termsUrl(await freshFiles()), `${contract.id} - ${short}.pdf`);
  // Both files are built first and then saved a moment apart, so the browser keeps both downloads.
  const both = async () => {
    const now = await freshFiles();
    const [pdf, termsFile] = await Promise.all([contractPdfBlob(contract, now.signature), fetchFile(termsUrl(now))]);
    await saveBlobs([{ blob: pdf, fileName: `${contract.id}.pdf` }, { blob: termsFile, fileName: `${contract.id} - ${short}.pdf` }]);
  };

  const uploadScan = (file: File) =>
    wrap('scan', async () => {
      const { path, signedUrl } = await api<{ path: string; signedUrl: string }>(CONTRACTS_API, {
        method: 'POST',
        body: { action: 'scanUploadUrl', id: contract.id, fileName: file.name },
      });
      await uploadTo(signedUrl, file);
      await api(CONTRACTS_API, { method: 'POST', body: { action: 'client_scan', id: contract.id, path, fileName: file.name } });
      toast.success('Scan uploaded', 'Administration got an e-mail.');
      onDone();
    });

  return (
    <Section title="Documents">
      <div className="space-y-4">
        {signed ? (
          <>
            <p className="text-sm text-gray-700">
              Send the client both files: the contract signed by Nutri Partners and the {TERMS_TITLE[contract.type]} ({short}).
            </p>
            <div className="flex flex-wrap gap-2">
              <Button className="min-h-11 inline-flex items-center gap-1.5" isLoading={busy === 'both'}
                onClick={() => wrap('both', both)}>
                <Download size={16} /> Download both PDFs
              </Button>
              <Button variant="secondary" className="min-h-11 sm:min-h-0 inline-flex items-center gap-1.5" isLoading={busy === 'pdf'} onClick={() => wrap('pdf', contractPdf)}>
                <FileText size={16} /> Contract
              </Button>
              <Button variant="secondary" className="min-h-11 sm:min-h-0 inline-flex items-center gap-1.5" isLoading={busy === 'terms'} onClick={() => wrap('terms', terms)}>
                <FileText size={16} /> {short}
              </Button>
            </div>
            {!files.signature && <p className="text-xs text-amber-700">The signer's signature image is not uploaded yet (Settings), so the PDF has an empty signature line.</p>}
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" className="min-h-11 sm:min-h-0 inline-flex items-center gap-1.5" isLoading={busy === 'pdf'} onClick={() => wrap('pdf', contractPdf)}>
              <FileText size={16} /> Preview PDF (draft)
            </Button>
            <p className="text-xs text-gray-500">The PDF to send to the client is ready after Nutri Partners signs.</p>
          </div>
        )}
        {contract.clientScan && files.scan && (
          <p className="text-sm text-gray-700">
            Signed by the client:{' '}
            <button type="button" className="text-[#CC1F1F] hover:underline" onClick={() => wrap('scan-dl', async () => downloadFile((await freshFiles()).scan ?? files.scan!, contract.clientScan!.fileName || `${contract.id} - signed.pdf`))}>
              {contract.clientScan.fileName}
            </button>{' '}
            <span className="text-gray-500">({contract.clientScan.email}, {dateTime(contract.clientScan.at)})</span>
          </p>
        )}
        {can.includes('client_scan') && (
          <div className="border-t border-gray-100 pt-4 space-y-2">
            <p className="text-sm text-gray-700">
              {contract.clientScan ? 'Upload a newer scan if the client sent another one.' : 'When the client returns the signed contract, upload the scan here (PDF, JPG or PNG).'}
            </p>
            <input ref={fileInput} type="file" accept="application/pdf,image/jpeg,image/png" className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) uploadScan(file);
              }} />
            <Button variant={contract.clientScan ? 'secondary' : 'primary'} className="min-h-11 inline-flex items-center gap-1.5" isLoading={busy === 'scan'} onClick={() => fileInput.current?.click()}>
              <Upload size={16} /> Upload the signed scan
            </Button>
          </div>
        )}
      </div>
    </Section>
  );
}

export function ContractDetail() {
  const { id = '' } = useParams();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const setup = useSetup();
  const navigate = useNavigate();

  const load = useCallback(() => {
    api<Detail>(`${CONTRACTS_API}&view=one&id=${encodeURIComponent(id)}`)
      .then((d) => {
        setDetail(d);
        setError('');
      })
      .catch((e: Error) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!detail) return <Loading />;
  const c = detail.contract;
  const { party, products, delivery, payment, documents } = c.data;
  // Sent back after someone else's edit (2.12.2026), not returned with a comment.
  const lastReturn = [...(c.events ?? [])].filter((e) => e.toStatus === 'returned').sort((x, y) => y.at.localeCompare(x.at))[0];
  const changedBy = lastReturn?.action === 'edited_returned' ? lastReturn.actorName : null;
  // Changed after it was accepted (2.12.2026): everyone who accepts again sees why it is back in the flow.
  const reopened = [...(c.events ?? [])]
    .filter((e) => (e.action === 'edited' || e.action === 'edited_returned') && !['admin_review', 'returned'].includes(e.fromStatus ?? ''))
    .sort((x, y) => y.at.localeCompare(x.at))[0];
  const showReopened = reopened && !['signed', 'client_signed', 'cancelled'].includes(c.status);
  const sale = c.type === 'S';

  return (
    <div className="space-y-5">
      <ApexContextOf context={{ label: `${sale ? 'Sales' : 'Purchase'} contract ${c.id} · ${c.companyName}`, client: sale ? c.companyName : null, product: products[0]?.name || null }} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs text-gray-500">{sale ? 'Sales' : 'Purchase'} contract {c.id}{c.version > 1 ? ` · version ${c.version}` : ''}</p>
          <h2 className="text-lg font-semibold text-gray-900">{c.companyName}</h2>
          <p className="text-sm text-gray-500">
            {money(c.amountNet, c.currency)} net{c.currency !== 'EUR' ? ` (${money(c.amountEur, 'EUR')})` : ''} · {c.ownerName} · {shortDate(c.submissionDate)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {c.factoring && <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-800">Factoring</span>}
          {c.boardRequired && <span className="rounded-full border border-purple-200 bg-purple-50 px-2 py-0.5 text-xs font-medium text-purple-800">Board signs</span>}
          {c.data.clientOwner && <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">Client of {c.data.clientOwner.name}</span>}
          {c.data.regulatory && <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">Not allowed in EU</span>}
          <StatusPill status={c.status} />
          {/* A new contract from this one (Paweł, 9.12.2026): everyone who may create contracts. */}
          {setup && setup.owners.length > 0 && (
            <Button variant="secondary" className="min-h-11 sm:min-h-0 inline-flex items-center gap-1.5"
              onClick={() => navigate(`/contracts/new?similar=${encodeURIComponent(c.id)}`)}>
              <Copy size={16} /> Create similar
            </Button>
          )}
        </div>
      </div>

      {c.data.clientOwner && (
        <p role="note" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            <span className="font-semibold">{c.data.clientOwner.companyName} is a client of {c.data.clientOwner.name}</span> (owner in HubSpot).
            Reason from the trader: {c.data.clientOwner.reason}
          </span>
        </p>
      )}

      {c.data.regulatory && (
        <div role="note" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <ShieldAlert size={18} className="mt-0.5 shrink-0" aria-hidden />
          <div>
            <p className="font-semibold">
              {c.data.regulatory.products.map((p) => p.name).join(', ')} {c.data.regulatory.products.length === 1 ? 'was' : 'were'} not allowed in the EU as food when the contract was saved
            </p>
            {c.data.regulatory.products.map((p) => <p key={p.productId}>{p.why}</p>)}
            <p className="mt-1">Reason from the trader: {c.data.regulatory.reason}</p>
          </div>
        </div>
      )}

      <ClientTransferBox detail={detail} onDone={load} />

      {showReopened && (
        <p role="note" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            <span className="font-semibold">Edited after acceptance</span> by {reopened.actorName} on {dateTime(reopened.at)} (it was {STATUS_LABELS[reopened.fromStatus as Contract['status']] ?? reopened.fromStatus}).
            The earlier acceptance and signatures no longer apply: the contract goes through the approval again.
          </span>
        </p>
      )}

      {c.status === 'returned' && c.returnComment && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <span className="font-semibold">{changedBy ? `Changed by ${changedBy}, check it and send it again:` : 'Returned for corrections:'}</span> {c.returnComment}
        </p>
      )}

      {detail.path && <ApprovalPath contract={c} people={detail.path} />}
      <Actions detail={detail} onDone={load} />
      <OrderNumber key={`order-${c.enovaOrder ?? ''}`} detail={detail} onDone={load} />
      {c.status !== 'cancelled' && !detail.viewOnly && !detail.filesHidden && <Documents detail={detail} onDone={load} />}
      <ShippingDetails key={`shipping-${detail.shipping?.updatedAt ?? ''}`} detail={detail} onDone={load} />
      <Shipments contract={c} />

      <Section title={sale ? 'Buyer' : 'Supplier'}>
        <Rows rows={[
          ['Company', party.companyName],
          ['VAT ID', party.vatId],
          ['Address', `${party.street}, ${party.postalCode} ${party.city}, ${countryName(party.country)}`],
          ['Contact', [`${party.contactFirstName} ${party.contactLastName}`.trim(), party.contactPosition].filter(Boolean).join(', ')],
          ['E-mail', party.email],
          ['Phone', party.phone],
        ]} />
      </Section>

      <Section title="Goods">
        <div className="-mx-4 sm:mx-0 overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-gray-500">
              <tr>
                <th className="px-4 sm:px-0 py-2 font-semibold">Product</th>
                <th className="px-3 py-2 font-semibold text-right">Quantity</th>
                <th className="px-3 py-2 font-semibold text-right">Price</th>
                <th className="px-4 sm:px-0 py-2 font-semibold text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {products.map((line, i) => (
                <tr key={i}>
                  <td className="px-4 sm:px-0 py-2 text-gray-900">
                    {line.name}
                    {line.cnCode && <span className="block text-xs text-gray-500 tabular-nums">CN {formatCn(line.cnCode)}</span>}
                    {line.notes && <span className="block text-xs text-gray-600 whitespace-pre-line">{line.notes}</span>}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{line.quantity.toLocaleString('en-GB')} {line.unit}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{money(line.unitPrice, c.currency)} / {line.priceUnit === '1000PCS' ? '1000 PCS' : line.priceUnit}</td>
                  <td className="px-4 sm:px-0 py-2 text-right whitespace-nowrap font-medium">{money(lineTotal(line) ?? 0, c.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Delivery and payment">
        <Rows rows={[
          ['Incoterms 2020', `${delivery.incoterm} – ${INCOTERM_NAMES[delivery.incoterm]}${delivery.byAir ? ' (by air)' : ''}`],
          ['Address', `${delivery.street}, ${delivery.postalCode} ${delivery.city}, ${countryName(delivery.country)}`],
          ['Delivery', `${shortDate(delivery.dateFrom)}${delivery.dateTo !== delivery.dateFrom ? ` – ${shortDate(delivery.dateTo)}` : ''}`],
          ['Delivery contact', [delivery.contactName, delivery.contactEmail, delivery.contactPhone].filter(Boolean).join(', ')],
          ['Instructions', delivery.instructions],
          ['Payment', paymentText(payment)],
          ['Factoring', payment.factoring ? 'Yes' : 'No'],
          ['Payment notes', payment.notes],
          ['Documents', documents.join(', ')],
          ['Internal order number (enova)', c.enovaOrder ?? ''],
        ]} />
      </Section>

      {/* Newest first (Paweł, 1.12.2026); each new version can show what changed (2.12.2026). */}
      <Section title="History">
        <ol className="space-y-2 text-sm">
          {historyWithChanges(c.events ?? []).map(({ event: e, changes }, i) => (
            <li key={i} className="flex flex-wrap gap-x-2">
              <span className="text-gray-500 whitespace-nowrap">{dateTime(e.at)}</span>
              <span className="text-gray-900">{ACTION_TEXT[e.action] ?? e.action}</span>
              <span className="text-gray-500">· {e.actorName}</span>
              {e.comment && <span className="w-full text-gray-600 italic">“{e.comment}”</span>}
              {changes && <Changes changes={changes} />}
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}
