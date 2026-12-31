import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ExternalLink, Merge, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ApexContextOf } from '../../components/apex/ApexAssistant';
import { useExtraCrumbs, usePageHead } from '../../lib/breadcrumbs';
import {
  MAX_FILE_MB,
  RECRUITMENT_API,
  STATUSES,
  STATUS_LABELS,
  MARK_LABELS,
  candidateName,
  markOf,
  daysLeft,
  fileSize,
  isStatus,
  markLabel,
  type Candidate,
  type CandidateEvent,
  type CandidateStatus,
} from '../../../shared/recruitment.ts';
import { Button } from '../../components/Button';
import { Select } from '../../components/Field';
import { Input } from '../../components/Input';
import { ErrorNote, Loading } from '../../components/States';
import { api } from '../../lib/api';
import { askConfirm } from '../../lib/confirm';
import { useToast } from '../../lib/toast';
import { dateTime, shortDate } from '../contracts/common';
import { Section } from '../contracts/ui';
import { post, uploadFiles, useSetup, type ListState } from './common';
import { CvPreview } from './CvPreview';
import { InterviewSection } from './InterviewSection';
import { MailSection } from './MailSection';
import { NoteForm } from './NoteForm';
import { MarkButtons, StatusPill } from './ui';
import { FileButton } from '../../components/FileButton';

/** The width of the names goes by the card, not by the window: next to the CV on a tablet it is as narrow as a phone. */
function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <div className="@container">
      <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-4 gap-y-2.5 sm:gap-y-2 @lg:gap-x-6 @lg:grid-cols-[10rem_minmax(0,1fr)] text-sm">
        {rows
          .filter(([, v]) => v !== '' && v !== null && v !== undefined)
          .map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-gray-500">{k}</dt>
              <dd className="min-w-0 text-gray-900 wrap-anywhere">{v}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}

function eventText(e: CandidateEvent, positions: Map<string, string>): string {
  const d = e.details;
  switch (e.action) {
    case 'created':
      return d.source === 'manual' ? 'Added by hand' : d.source === 'pracuj' ? 'Application from Pracuj.pl' : 'Application from join@';
    case 'status':
      return `Status: ${isStatus(d.to) ? STATUS_LABELS[d.to] : String(d.to)}${d.byRating ? ' (from the rating)' : ''}`;
    case 'position':
      return `Position: ${d.positionId ? (positions.get(String(d.positionId)) ?? 'a position') : 'Spontaneous application'}`;
    case 'rating':
      return d.rating ? `Rated: ${markLabel(Number(d.rating))}` : 'Rating cleared';
    case 'consent':
      return d.value ? 'Consent to future recruitments: yes' : 'Consent to future recruitments: no';
    case 'edited':
      return d.kind ? (d.kind === 'other' ? 'Moved to Other e-mails' : 'Moved to Candidates') : 'Contact details changed';
    case 'file_added':
      return `File added: ${String(d.file ?? '')}`;
    case 'file_opened':
      return `${d.assistant ? 'Read in AI Assistant:' : d.preview ? 'Viewed' : 'Opened'} ${String(d.file ?? 'a file')}`;
    case 'summary':
      return d.state === 'done' ? 'AI summary written' : d.state === 'failed' ? 'AI summary failed' : 'AI found nothing to summarise';
    case 'note':
      return 'Note added';
    case 'merged':
      return `Merged: another application of ${d.receivedAt ? shortDate(String(d.receivedAt)) : 'this person'}${d.files ? ` (${String(d.files)} file${d.files === 1 ? '' : 's'})` : ''}`;
    case 'mail_sent':
      return `E-mail sent: ${String(d.subject ?? '')}`;
    case 'mail_received':
      return `Reply from the candidate: ${String(d.subject ?? '')}${d.files ? ` (${String(d.files)} file${d.files === 1 ? '' : 's'})` : ''}`;
    case 'interview':
      return `Interview scheduled${d.at ? ` for ${dateTime(String(d.at))}` : ''}`;
    case 'interview_changed':
      return `Interview changed${d.at ? ` to ${dateTime(String(d.at))}` : ''}`;
    case 'interview_cancelled':
      return 'Interview cancelled';
    case 'candidate_answer':
      return d.answer === 'confirmed' ? 'The candidate confirmed the interview (link in the e-mail)' : 'The candidate asked for another interview time (link in the e-mail)';
    case 'interview_rated':
      return `Interview rated${d.rating ? `: ${markLabel(Number(d.rating))}` : ''}`;
  }
}

/** `slot`: the place in the bar above the card for the rating. */
/** `onRated` opens the next candidate and says whether it did. */
export function CandidateDetail({ slot, onRated }: { slot: HTMLElement | null; onRated: () => boolean }) {
  const { id = '' } = useParams();
  const { setup, reload } = useSetup();
  const navigate = useNavigate();
  const listState = useLocation().state as ListState | null;
  const search = listState?.search ? `?${listState.search}` : '';
  const toast = useToast();
  const [c, setC] = useState<Candidate | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [editing, setEditing] = useState(false);
  const [contact, setContact] = useState({ fullName: '', email: '', phone: '' });
  useExtraCrumbs(c?.kind === 'other' ? [{ to: `/recruitment/other${search}`, label: 'Other e-mails' }] : [{ to: `/recruitment${search}`, label: 'Candidates' }]);
  usePageHead(c ? candidateName(c) : undefined, c ? [c.positionTitle ?? (c.appliedFor ? `Applies for: ${c.appliedFor}` : c.kind === 'other' ? '' : 'Spontaneous application'), `received ${shortDate(c.receivedAt)}`].filter(Boolean).join(' · ') : undefined);

  const load = useCallback(
    () =>
      api<{ candidate: Candidate }>(`${RECRUITMENT_API}&view=candidate&id=${encodeURIComponent(id)}`)
        .then((r) => {
          setC(r.candidate);
          setError('');
        })
        .catch((e: Error) => setError(e.message)),
    [id],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function act(label: string, body: Record<string, unknown>, after?: () => void) {
    setBusy(label);
    try {
      await post({ ...body, id });
      after?.();
      await load();
    } catch (e) {
      toast.error('Not saved', (e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function rate(rating: number | null) {
    setBusy('rating');
    try {
      const { status } = await post<{ status: CandidateStatus | null }>({ action: 'rating', rating, id });
      const mark = markOf(rating);
      // Taking a rating off, or details still being edited: the card stays.
      if (mark && c && !editing && onRated()) toast.success(`${candidateName(c)}: ${MARK_LABELS[mark]}${status ? `, moved to ${STATUS_LABELS[status]}` : ''}`);
      else await load();
    } catch (e) {
      toast.error('Not saved', (e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function openFile(fileId: string) {
    // Opened first, so the browser does not block it as a pop-up after waiting for the link.
    const tab = window.open('', '_blank');
    try {
      const { url } = await api<{ url: string }>(`${RECRUITMENT_API}&view=file&id=${encodeURIComponent(fileId)}`);
      if (tab) tab.location.href = url;
      else window.location.assign(url);
      load();
    } catch (e) {
      tab?.close();
      toast.error('The file could not be opened', (e as Error).message);
    }
  }

  async function addFiles(list: File[]) {
    const files = [...list];
    if (!files.length) return;
    setBusy('upload');
    try {
      await uploadFiles(id, files);
      await load();
    } catch (e) {
      toast.error('Not uploaded', (e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function merge(sourceId: string, label: string) {
    const ok = await askConfirm(`Merge ${label} into this card?\n\nIts files, notes and history move here and the other card is removed. Do it only when it is the same person.`);
    if (ok) await act('merge', { action: 'merge', sourceId }, reload);
  }

  async function remove() {
    if (!c) return;
    const ok = await askConfirm(
      `Delete ${candidateName(c)}?\n\nTheir data, files, notes and history are deleted for good. Do it when the candidate asks for it (GDPR) or the data should not be here. Only the date of the deletion is kept.`,
    );
    if (!ok) return;
    setBusy('delete');
    try {
      await post({ action: 'delete', id, reason: 'request' });
      toast.success('Candidate deleted');
      reload();
      navigate(`/recruitment${search}`);
    } catch (e) {
      toast.error('Not deleted', (e as Error).message);
      setBusy('');
    }
  }

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!c) return <Loading />;

  const positions = new Map(setup.positions.map((p) => [p.id, p.title]));
  const left = c.deleteAfter ? daysLeft(c.deleteAfter) : null;

  return (
    <div className="space-y-4">
      {c.kind === 'application' && c.fullName && <ApexContextOf context={{ label: `Candidate · ${c.fullName}` }} />}
      {c.kind === 'application' && slot && createPortal(<MarkButtons value={c.rating} disabled={Boolean(busy)} onChange={rate} />, slot)}
      {c.duplicates.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-medium">May be the same person</p>
          <ul className="mt-2 space-y-2">
            {c.duplicates.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Link to={`/recruitment/${d.id}`} state={listState} className="underline">
                  {candidateName(d)}
                </Link>
                <span className="text-xs">
                  {d.email ?? 'no e-mail'} · {shortDate(d.receivedAt)}
                </span>
                <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" disabled={Boolean(busy)} onClick={() => merge(d.id, candidateName(d))}>
                  <Merge size={14} />
                  Merge into this card
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Two columns on a computer (K5, 23.12.2026): the person on the left, the correspondence and interviews on the
          right. On smaller screens one column, with data protection and the history at the end. */}
      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
      <div className="contents lg:block lg:min-w-0 lg:space-y-4">
      <div className="order-[-1] min-w-0">
      <Section title="Candidate" aside={c.kind === 'application' && <StatusPill status={c.status} />}>
        {editing ? (
          <div className="@container">
            <form
              className="grid gap-3 @lg:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault();
                act('edit', { action: 'edit', ...contact }, () => setEditing(false));
              }}
            >
              <Input label="Name" value={contact.fullName} onChange={(e) => setContact({ ...contact, fullName: e.target.value })} className="text-base sm:text-sm" />
              <Input label="E-mail" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} className="text-base sm:text-sm" />
              <Input label="Phone" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} className="text-base sm:text-sm" />
              <div className="flex justify-end gap-2 @lg:col-span-3">
                <Button type="button" size="sm" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" isLoading={busy === 'edit'} className="min-h-11 sm:min-h-0">
                  Save
                </Button>
              </div>
            </form>
          </div>
        ) : (
          <div className="space-y-4">
            <Rows
              rows={[
                ['E-mail', c.email ? <a href={`mailto:${c.email}`} className="tap link">{c.email}</a> : '–'],
                ['Phone', c.phone ? <a href={`tel:${c.phone.replace(/\s/g, '')}`} className="tap link">{c.phone}</a> : '–'],
                ['Applies for', c.appliedFor],
                ['Received', `${dateTime(c.receivedAt)} · ${c.source === 'manual' ? 'added by hand' : c.source === 'pracuj' ? 'Pracuj.pl' : 'join@'}`],
                ['Applications', c.applications > 1 ? `${c.applications} e-mails${c.lastReceivedAt ? `, last ${dateTime(c.lastReceivedAt)}` : ''}` : null],
              ]}
            />
            <Button
              size="sm"
              variant="secondary"
              className="min-h-11 sm:min-h-0"
              onClick={() => {
                setContact({ fullName: c.fullName ?? '', email: c.email ?? '', phone: c.phone ?? '' });
                setEditing(true);
              }}
            >
              Edit contact details
            </Button>
          </div>
        )}
        {c.kind === 'application' && (
          <div className="@container mt-4 border-t border-gray-100 pt-4">
            <div className="grid gap-4 @md:grid-cols-2">
              <Select id="candidate-status" label="Status" value={c.status} disabled={Boolean(busy)} onChange={(e) => act('status', { action: 'status', status: e.target.value })} className="text-base sm:text-sm">
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </option>
                ))}
              </Select>
              <Select
                id="candidate-position"
                label="Position"
                value={c.positionId ?? ''}
                disabled={Boolean(busy)}
                onChange={(e) => act('position', { action: 'position', positionId: e.target.value || null })}
                className="text-base sm:text-sm"
              >
                <option value="">Spontaneous application</option>
                {setup.positions
                  .filter((p) => p.open || p.id === c.positionId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                      {p.open ? '' : ' (closed)'}
                    </option>
                  ))}
              </Select>
            </div>
          </div>
        )}
      </Section>
      </div>

      <Section
        title="Summary (AI)"
        aside={
          <Button size="sm" variant="ghost" className="min-h-11 sm:min-h-0" isLoading={busy === 'summarise'} onClick={() => act('summarise', { action: 'summarise' })}>
            {busy !== 'summarise' && <RefreshCw size={14} />}
            {c.summary ? 'Write again' : 'Summarise'}
          </Button>
        }
      >
        {c.summary ? (
          <div className="space-y-3 text-sm">
            <p className="text-gray-900">{c.summary.summary}</p>
            <Rows
              rows={[
                ['Experience', c.summary.yearsExperience !== null ? `${c.summary.yearsExperience} years` : null],
                ['Education', c.summary.education],
                ['Languages', c.summary.languages.join(', ')],
                ['Location', c.summary.location],
                ['Fit', c.summary.fit],
              ]}
            />
            <p className="inline-flex items-center gap-1 text-xs text-gray-500">
              <Sparkles size={12} />
              Written by AI from the e-mail and files. It does not decide: always check the CV.
            </p>
          </div>
        ) : (
          <p className="text-sm text-gray-500">
            {c.summaryState === 'pending'
              ? 'The summary is written in a moment (with the next reading of join@).'
              : c.summaryState === 'failed'
                ? 'The summary could not be written. Try again.'
                : 'No CV or text to summarise.'}
          </p>
        )}
      </Section>

      <Section
        title={`Files (${c.files.length})`}
        aside={
          <FileButton label="Add files" multiple disabled={Boolean(busy)} accept=".pdf,.doc,.docx,.odt,.rtf,.txt,.jpg,.jpeg,.png,.webp" onFiles={addFiles}>
            {busy === 'upload' ? 'Uploading…' : 'Add files'}
          </FileButton>
        }
      >
        {c.files.length ? (
          <ul className="divide-y divide-gray-100">
            {c.files.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm text-gray-900">{f.name}</p>
                  <p className="text-xs text-gray-500">
                    {fileSize(f.size)} · {shortDate(f.createdAt)}
                  </p>
                </div>
                <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => openFile(f.id)}>
                  <ExternalLink size={14} />
                  Open
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-500">No files. Add the CV (up to {MAX_FILE_MB} MB).</p>
        )}
        <p className="mt-3 text-xs text-gray-500">Who views or opens a file is noted in the history (a preview once a day).</p>
      </Section>

      <div className="order-last min-w-0 space-y-4 lg:order-none">
      <Section title="Data protection (GDPR)">
        <div className="space-y-3 text-sm">
          <p className="text-gray-700">
            {c.deleteAfter
              ? left !== null && left <= 0
                ? 'The data is deleted tonight.'
                : `The data is deleted on ${shortDate(c.deleteAfter)} (in ${left} day${left === 1 ? '' : 's'}).`
              : 'The data is kept while the recruitment goes on. The time to delete it starts when the candidate is hired or rejected, or the position is closed.'}
          </p>
          {c.kind === 'application' && (
            <label className="flex min-h-11 items-start gap-3">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-[#CC1F1F]"
                checked={c.futureConsent}
                disabled={Boolean(busy)}
                onChange={(e) => act('consent', { action: 'consent', value: e.target.checked })}
              />
              <span>
                Consent to future recruitments
                <span className="block text-xs text-gray-500">
                  Data kept {setup.settings.consentMonths} months instead of {setup.settings.retentionMonths}. Tick only when the candidate agreed to it in writing.
                </span>
              </span>
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              className="min-h-11 sm:min-h-0"
              disabled={Boolean(busy)}
              onClick={() => act('kind', { action: 'kind', kind: c.kind === 'other' ? 'application' : 'other' }, reload)}
            >
              {c.kind === 'other' ? 'It is an application: move to Candidates' : 'Not an application: move to Other e-mails'}
            </Button>
            {setup.me.isAdmin && (
              <Button size="sm" variant="danger" className="min-h-11 sm:min-h-0" isLoading={busy === 'delete'} onClick={remove}>
                {busy !== 'delete' && <Trash2 size={14} />}
                Delete now
              </Button>
            )}
          </div>
        </div>
      </Section>

      <Section title="History">
        <ul className="space-y-1.5 text-sm">
          {c.events.map((e) => (
            <li key={e.id} className="flex flex-wrap gap-x-2 text-gray-700">
              <span>{eventText(e, positions)}</span>
              <span className="text-xs text-gray-500 self-center">
                {e.actor ? `${e.actor} · ` : ''}
                {dateTime(e.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      </Section>
      </div>
      </div>

      <div className="contents lg:block lg:min-w-0 lg:space-y-4">
      {/* On a phone the first thing on the card; on a computer at the top of the right column. */}
      <div className="order-[-2] min-w-0">
        <CvPreview files={c.files} onOpen={openFile} />
      </div>
      {(c.message || c.mailSubject) && (
        <Section title={c.source === 'manual' ? 'Where the candidate comes from' : c.source === 'pracuj' ? 'Application on Pracuj.pl' : 'E-mail to join@'}>
          <div className="space-y-2 text-sm">
            {c.mailSubject && <p className="font-medium text-gray-900 wrap-anywhere">{c.mailSubject}</p>}
            {c.mailFrom && <p className="text-xs text-gray-500 wrap-anywhere">From: {c.mailFrom}</p>}
            {c.message && <p className="whitespace-pre-wrap break-words text-gray-700 max-h-96 overflow-y-auto">{c.message}</p>}
          </div>
        </Section>
      )}

      {c.kind === 'application' && <InterviewSection c={c} onChange={load} />}

      {c.kind === 'application' && <MailSection c={c} onSent={load} />}

      <Section title={`Notes (${c.notes.length})`}>
        <div className="space-y-3">
          {c.notes.map((n) => (
            <div key={n.id} className="rounded-lg bg-gray-50 px-3 py-2 text-sm">
              <p className="whitespace-pre-wrap break-words text-gray-900">{n.body}</p>
              <p className="mt-1 text-xs text-gray-500">
                {n.author ?? 'Someone'} · {dateTime(n.createdAt)}
              </p>
            </div>
          ))}
          <NoteForm key={id} busy={busy === 'note'} onAdd={(body, done) => act('note', { action: 'note', body }, done)} />
        </div>
      </Section>
      </div>
      </div>
    </div>
  );
}
