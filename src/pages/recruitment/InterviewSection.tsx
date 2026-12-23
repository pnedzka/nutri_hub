import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarPlus, CheckCircle2, MapPin, Video } from 'lucide-react';
import { warsawTime } from '../../../shared/dashboard.ts';
import { fillTemplate, missingBeforeSending, positionForLetter, type Candidate } from '../../../shared/recruitment.ts';
import {
  DURATIONS,
  MODE_LABELS,
  averageScore,
  conflictText,
  interviewFacts,
  interviewForm,
  officePlace,
  type ConflictCheck,
  type Interview,
  type InterviewMode,
} from '../../../shared/recruitmentInterviews.ts';
import { Button } from '../../components/Button';
import { Select, Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { Pill } from '../../components/Pill';
import { askConfirm } from '../../lib/confirm';
import { useAuth } from '../../lib/auth';
import { useToast } from '../../lib/toast';
import { dateTime } from '../contracts/common';
import { Section } from '../contracts/ui';
import { post, useSetup } from './common';
import { Stars } from './ui';

interface Form {
  date: string;
  time: string;
  duration: number;
  mode: InterviewMode;
  officeId: string;
  meetingUrl: string;
  people: string[];
}

const ANSWERS = { going: 'Going', not_going: 'Not going', pending: 'No answer' } as const;
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Warsaw' });

/** Interviews (stage 3, 13.12.2026): one time chosen by us, the team members, online or at an office. */
export function InterviewSection({ c, onChange }: { c: Candidate; onChange: () => Promise<void> | void }) {
  const { setup } = useSetup();
  const me = useAuth((s) => s.user);
  const [editing, setEditing] = useState<Interview | 'new' | null>(null);
  // The time the card was read (which interviews have started); the card is read again after every change.
  const [now] = useState(() => Date.now());

  return (
    <Section
      title={`Interviews (${c.interviews.length})`}
      aside={
        !editing && (
          <Button size="sm" className="min-h-11 sm:min-h-0" onClick={() => setEditing('new')}>
            <CalendarPlus size={14} />
            Schedule interview
          </Button>
        )
      }
    >
      <div className="space-y-4">
        {editing && (
          <InterviewForm
            c={c}
            interview={editing === 'new' ? null : editing}
            onDone={async () => {
              setEditing(null);
              await onChange();
            }}
            onCancel={() => setEditing(null)}
          />
        )}
        {!editing && !c.interviews.length && <p className="text-sm text-gray-500">No interviews yet.</p>}
        {c.interviews.map((i) => (
          <InterviewCard
            key={i.id}
            i={i}
            meId={me?.id ?? ''}
            started={new Date(i.startsAt).getTime() <= now}
            over={new Date(i.endsAt).getTime() <= now}
            calendar={setup.calendar}
            onEdit={() => setEditing(i)}
            onChange={onChange}
          />
        ))}
      </div>
    </Section>
  );
}

function InterviewCard({ i, meId, started, over, calendar, onEdit, onChange }: { i: Interview; meId: string; started: boolean; over: boolean; calendar: boolean; onEdit: () => void; onChange: () => Promise<void> | void }) {
  const toast = useToast();
  const mine = i.people.find((p) => p.id === meId);
  const [rating, setRating] = useState<number | null>(mine?.rating ?? null);
  const [note, setNote] = useState(mine?.note ?? '');
  const [busy, setBusy] = useState('');
  const average = averageScore(i.people);
  const cancelled = i.status === 'cancelled';

  async function cancel() {
    if (!(await askConfirm('Cancel this interview?\n\nThe participants are told and the event leaves the company calendar. Tell the candidate in an e-mail below.', { confirmLabel: 'Cancel interview', cancelLabel: 'Keep it', danger: true }))) return;
    setBusy('cancel');
    try {
      await post({ action: 'interview.cancel', id: i.id });
      toast.success('Interview cancelled');
      await onChange();
    } catch (e) {
      toast.error('Not cancelled', (e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function rate() {
    setBusy('rate');
    try {
      await post({ action: 'interview.rate', id: i.id, rating, note });
      toast.success('Rating saved');
      await onChange();
    } catch (e) {
      toast.error('Not saved', (e as Error).message);
    } finally {
      setBusy('');
    }
  }

  return (
    <article className={`rounded-lg border border-gray-100 p-3 text-sm ${cancelled ? 'opacity-60' : ''}`} aria-label={`Interview ${dateTime(i.startsAt)}`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-medium text-gray-900">
          {dateTime(i.startsAt)}–{TIME.format(new Date(i.endsAt))}
        </p>
        <Pill tone={i.mode === 'online' ? 'blue' : 'purple'}>{MODE_LABELS[i.mode]}</Pill>
        {cancelled && <Pill tone="muted">Cancelled</Pill>}
        {!cancelled && over && <Pill tone="green">Done</Pill>}
        {average !== null && <span className="text-xs text-gray-600">Average {average} of 5</span>}
      </div>
      <p className="mt-1 flex items-start gap-1.5 text-gray-700 break-words">
        {i.mode === 'online' ? <Video size={14} className="mt-0.5 shrink-0" /> : <MapPin size={14} className="mt-0.5 shrink-0" />}
        {i.mode === 'online' ? (
          i.meetingUrl ? (
            <a href={i.meetingUrl} target="_blank" rel="noreferrer" className="link break-all">
              {i.meetingUrl}
            </a>
          ) : (
            'Online, no link yet'
          )
        ) : (
          (i.place ?? 'Office')
        )}
      </p>
      <ul className="mt-2 space-y-1.5">
        {i.people.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-gray-900">{p.name}</span>
            {p.response && !cancelled && <span className={`text-xs ${p.response === 'not_going' ? 'text-red-700' : p.response === 'going' ? 'text-green-700' : 'text-gray-500'}`}>{ANSWERS[p.response]}</span>}
            <Stars value={p.rating} />
            {p.note && <span className="w-full whitespace-pre-wrap break-words text-xs text-gray-600">{p.note}</span>}
          </li>
        ))}
      </ul>
      {!cancelled && i.candidateAnswer && (
        <div className={`mt-2 rounded-lg px-3 py-2 text-xs ${i.candidateAnswer === 'confirmed' ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900'}`}>
          {i.candidateAnswer === 'confirmed' ? 'The candidate confirmed' : 'The candidate asks for another time'}
          {i.candidateAnsweredAt ? ` · ${dateTime(i.candidateAnsweredAt)}` : ''}
          {i.candidateNote && <span className="mt-1 block whitespace-pre-wrap break-words">{i.candidateNote}</span>}
        </div>
      )}
      {!cancelled && !i.inCalendar && calendar && <p className="mt-2 text-xs text-amber-700">Not in the company calendar (Google did not answer). Save it again to retry.</p>}
      {!cancelled && mine && started && (
        <div className="mt-3 space-y-2 border-t border-gray-100 pt-3">
          <p className="text-xs font-medium text-gray-600">Your rating</p>
          <Stars value={rating} onChange={setRating} disabled={Boolean(busy)} />
          <Textarea id={`interview-note-${i.id}`} aria-label="Your note on the interview" rows={2} placeholder="Strengths, doubts, next step" value={note} onChange={(e) => setNote(e.target.value)} className="text-base sm:text-sm" />
          <div className="flex justify-end">
            <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" isLoading={busy === 'rate'} disabled={!rating} onClick={rate}>
              Save rating
            </Button>
          </div>
        </div>
      )}
      {!cancelled && !over && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" disabled={Boolean(busy)} onClick={onEdit}>
            Change
          </Button>
          <Button size="sm" variant="danger" className="min-h-11 sm:min-h-0" isLoading={busy === 'cancel'} onClick={cancel}>
            Cancel interview
          </Button>
        </div>
      )}
    </article>
  );
}

function InterviewForm({ c, interview, onDone, onCancel }: { c: Candidate; interview: Interview | null; onDone: () => Promise<void> | void; onCancel: () => void }) {
  const { setup } = useSetup();
  const me = useAuth((s) => s.user);
  const toast = useToast();
  const [form, setForm] = useState<Form>(() =>
    interview
      ? interviewForm(interview)
      : { date: '', time: '10:00', duration: 60, mode: 'online', officeId: setup.offices[0]?.id ?? '', meetingUrl: '', people: me?.id && setup.team.some((t) => t.id === me.id) ? [me.id] : [] },
  );
  const [filter, setFilter] = useState('');
  const [check, setCheck] = useState<ConflictCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const interviewTemplates = setup.templates.filter((t) => /\{interview_(date|time|place)\}/.test(`${t.subject}${t.body}`));
  const [mail, setMail] = useState(!interview && setup.canSend && Boolean(c.email) && interviewTemplates.length > 0);
  const [templateId, setTemplateId] = useState(interviewTemplates[0]?.id ?? '');
  const [edited, setEdited] = useState<{ subject: string; body: string } | null>(null);
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  const ready = Boolean(form.date && form.time && form.people.length && (form.mode === 'online' || form.officeId));
  const payload = { date: form.date, time: form.time, duration: form.duration, mode: form.mode, officeId: form.mode === 'onsite' ? form.officeId : null, meetingUrl: form.mode === 'online' ? form.meetingUrl : null, people: form.people };
  const key = JSON.stringify(payload);

  // The clashes, asked again (after a short pause) whenever the time or the people change.
  useEffect(() => {
    if (!ready) return;
    let live = true;
    const timer = setTimeout(() => {
      setChecking(true);
      post<ConflictCheck>({ action: 'interview.check', ...payload, interviewId: interview?.id ?? null })
        .then((r) => live && setCheck(r))
        .catch(() => live && setCheck(null))
        .finally(() => live && setChecking(false));
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready]);

  const facts = useMemo(() => {
    if (!form.date || !form.time) return null;
    const startsAt = warsawTime(form.date, form.time);
    const endsAt = new Date(new Date(startsAt).getTime() + form.duration * 60_000).toISOString();
    const office = setup.offices.find((o) => o.id === form.officeId);
    return interviewFacts({ startsAt, endsAt, mode: form.mode, place: office ? officePlace(office) : null, meetingUrl: form.meetingUrl.trim() || null });
  }, [form.date, form.time, form.duration, form.mode, form.officeId, form.meetingUrl, setup.offices]);

  const template = interviewTemplates.find((t) => t.id === templateId);
  const letterFacts = { fullName: c.fullName, position: positionForLetter(c.positionTitle), sender: me?.name || me?.email || '', interview: facts };
  const subject = edited?.subject ?? (template ? fillTemplate(template.subject, letterFacts) : '');
  const body = edited?.body ?? (template ? fillTemplate(template.body, letterFacts) : '');
  const missing = mail ? missingBeforeSending(`${subject}\n${body}`) : [];

  const shown = setup.team.filter((t) => !filter.trim() || t.name.toLowerCase().includes(filter.trim().toLowerCase()) || form.people.includes(t.id));
  const noAccess = setup.team.filter((t) => form.people.includes(t.id) && !t.recruitment);

  async function save() {
    const clashes = check?.conflicts.length ?? 0;
    const question = [
      interview ? 'Save the changes?\n\nThe participants are told.' : 'Schedule this interview?\n\nThe participants get a notification and an e-mail.',
      clashes ? `\n\n${clashes} clash${clashes === 1 ? '' : 'es'} found: ${check!.conflicts.slice(0, 3).map(conflictText).join('; ')}${clashes > 3 ? '…' : ''}` : '',
      mail ? `\n\nThe details go to ${c.email} from join@.` : '',
    ].join('');
    if (!(await askConfirm(question))) return;
    setBusy(true);
    try {
      await post({ action: 'interview.save', candidateId: c.id, interviewId: interview?.id ?? null, ...payload });
      if (mail) {
        try {
          await post({ action: 'send', id: c.id, subject, body, templateId: templateId || null, setStatus: null });
          toast.success(interview ? 'Interview changed' : 'Interview scheduled', `The details went to ${c.email}.`);
        } catch (e) {
          toast.error('The interview is saved, but the e-mail was not sent', (e as Error).message);
        }
      } else toast.success(interview ? 'Interview changed' : 'Interview scheduled');
      await onDone();
    } catch (e) {
      toast.error('Not saved', (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-4 rounded-lg border border-gray-200 p-3"
      aria-label={interview ? 'Change the interview' : 'Schedule an interview'}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Input id="interview-date" label="Date" type="date" value={form.date} onChange={(e) => set('date', e.target.value)} className="text-base sm:text-sm" />
        <Input id="interview-time" label="Time (Polish time)" type="time" step={300} value={form.time} onChange={(e) => set('time', e.target.value)} className="text-base sm:text-sm" />
        <Select id="interview-duration" label="Length" value={String(form.duration)} onChange={(e) => set('duration', Number(e.target.value))} className="text-base sm:text-sm">
          {[...new Set([...DURATIONS, form.duration])].sort((a, b) => a - b).map((d) => (
            <option key={d} value={d}>
              {d < 60 ? `${d} min` : `${d / 60} h`.replace('.5 h', ' h 30 min')}
            </option>
          ))}
        </Select>
      </div>

      <fieldset>
        <legend className="mb-1 text-xs font-semibold text-gray-500 uppercase tracking-wider">Where</legend>
        <div className="flex flex-wrap gap-4">
          {(['online', 'onsite'] as const).map((m) => (
            <label key={m} className="flex min-h-11 items-center gap-2 text-sm">
              <input type="radio" name="interview-mode" className="h-4 w-4 accent-[#CC1F1F]" checked={form.mode === m} onChange={() => set('mode', m)} />
              {MODE_LABELS[m]}
            </label>
          ))}
        </div>
      </fieldset>
      {form.mode === 'onsite' ? (
        <Select id="interview-office" label="Office" value={form.officeId} onChange={(e) => set('officeId', e.target.value)} className="text-base sm:text-sm">
          <option value="">Choose the office</option>
          {setup.offices.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
              {o.address ? ` · ${o.address}` : ''}
            </option>
          ))}
        </Select>
      ) : (
        <Input id="interview-url" label="Meeting link (optional)" placeholder="https://meet.google.com/…" value={form.meetingUrl} onChange={(e) => set('meetingUrl', e.target.value)} className="text-base sm:text-sm" />
      )}

      <fieldset>
        <legend className="mb-1 text-xs font-semibold text-gray-500 uppercase tracking-wider">Participants ({form.people.length})</legend>
        <Input id="interview-find" aria-label="Find a person" placeholder="Find a person" value={filter} onChange={(e) => setFilter(e.target.value)} className="text-base sm:text-sm" />
        <div className="mt-2 max-h-56 overflow-y-auto rounded-lg border border-gray-100">
          {shown.map((t) => (
            <label key={t.id} className="flex min-h-11 items-center gap-3 px-3 py-1.5 text-sm hover:bg-gray-50">
              <input
                type="checkbox"
                className="h-4 w-4 accent-[#CC1F1F]"
                checked={form.people.includes(t.id)}
                onChange={(e) => set('people', e.target.checked ? [...form.people, t.id] : form.people.filter((p) => p !== t.id))}
              />
              <span className="text-gray-900">{t.name}</span>
              {!t.recruitment && <span className="text-xs text-gray-500">no Recruitment access</span>}
            </label>
          ))}
        </div>
        {noAccess.length > 0 && (
          <p className="mt-2 text-xs text-gray-600">
            {noAccess.map((t) => t.name).join(', ')} {noAccess.length === 1 ? 'does' : 'do'} not see the candidate's card and CV. They get the time and place; give Recruitment in User management if they should see the CV.
          </p>
        )}
      </fieldset>

      <Clashes check={ready ? check : null} checking={checking} ready={ready} />

      {setup.canSend && c.email && interviewTemplates.length > 0 ? (
        <div className="space-y-3">
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-[#CC1F1F]" checked={mail} onChange={(e) => setMail(e.target.checked)} />
            Send the details to the candidate ({c.email})
          </label>
          {mail && (
            <>
              <Select
                id="interview-template"
                label="Template"
                value={templateId}
                onChange={(e) => {
                  setTemplateId(e.target.value);
                  setEdited(null);
                }}
                className="text-base sm:text-sm"
              >
                {interviewTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
              <Input id="interview-subject" label="Subject" value={subject} onChange={(e) => setEdited({ subject: e.target.value, body })} className="text-base sm:text-sm" />
              <Textarea id="interview-mail" label="E-mail with the details" rows={10} value={body} onChange={(e) => setEdited({ subject, body: e.target.value })} className="text-base sm:text-sm" hint="From join@nutripartners.co. Replies come to join@. The link to confirm or ask for another time is added when the e-mail is sent." />
              {missing.length > 0 && <p className="text-sm text-amber-700">Fill in {missing.join(', ')} before sending.</p>}
            </>
          )}
        </div>
      ) : (
        <p className="text-xs text-gray-500">
          {!setup.canSend ? 'The e-mail to the candidate is sent from join@ in the production Intranet only.' : !c.email ? 'The candidate has no e-mail address: tell them the time yourself.' : 'Add a template with {interview_date} in Settings to send the details.'}
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" className="min-h-11 sm:min-h-0" onClick={onCancel}>
          Back
        </Button>
        <Button type="submit" size="sm" isLoading={busy} disabled={!ready || (mail && (missing.length > 0 || !subject.trim() || !body.trim()))} className="min-h-11 sm:min-h-0">
          {interview ? 'Save changes' : 'Schedule'}
        </Button>
      </div>
    </form>
  );
}

function Clashes({ check, checking, ready }: { check: ConflictCheck | null; checking: boolean; ready: boolean }) {
  if (!ready) return <p className="text-xs text-gray-500">Choose the date, time and participants to check their calendars.</p>;
  if (!check) return <p className="text-xs text-gray-500">{checking ? 'Checking the calendars…' : 'The calendars could not be checked.'}</p>;
  const note = check.calendarChecked
    ? 'Checked: the company calendar, Leave and other interviews. Private calendars are not visible.'
    : 'Checked: Leave and other interviews. The company calendar is checked in the production Intranet only.';
  if (!check.conflicts.length)
    return (
      <div className="flex items-start gap-2 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800" role="status">
        <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
        <span>
          No clashes found.
          <span className="block text-xs text-green-700">{note}</span>
        </span>
      </div>
    );
  return (
    <div className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" />
      <div>
        <p className="font-medium">
          {check.conflicts.length} clash{check.conflicts.length === 1 ? '' : 'es'} at this time
        </p>
        <ul className="mt-1 list-disc pl-4">
          {check.conflicts.map((x, n) => (
            <li key={n}>{conflictText(x)}</li>
          ))}
        </ul>
        <p className="mt-1 text-xs text-amber-800">You can still schedule it. {note}</p>
      </div>
    </div>
  );
}
