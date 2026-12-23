import { SignaturePreview } from '../../components/SignatureEditor';
import { Link } from 'react-router-dom';
import { useState } from 'react';
import { CornerDownLeft, Reply, Send } from 'lucide-react';
import { STATUS_LABELS, fillTemplate, missingBeforeSending, positionForLetter, type Candidate, type CandidateStatus, type SentMessage } from '../../../shared/recruitment.ts';
import { interviewFacts, nextInterview } from '../../../shared/recruitmentInterviews.ts';
import { Button } from '../../components/Button';
import { Select, Textarea } from '../../components/Field';
import { Input } from '../../components/Input';
import { askConfirm } from '../../lib/confirm';
import { useAuth } from '../../lib/auth';
import { useToast } from '../../lib/toast';
import { dateTime } from '../contracts/common';
import { Section } from '../contracts/ui';
import { post, useSetup } from './common';

/** An e-mail to the candidate from join@, from a template or blank, and the conversation: our e-mails and the replies. */
export function MailSection({ c, onSent }: { c: Candidate; onSent: () => Promise<void> | void }) {
  const { setup } = useSetup();
  const me = useAuth((s) => s.user);
  const toast = useToast();
  const [templateId, setTemplateId] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [setStatus, setSetStatus] = useState<CandidateStatus | ''>('');
  const [busy, setBusy] = useState(false);
  const sender = me?.name || me?.email || '';
  const template = setup.templates.find((t) => t.id === templateId);

  function choose(id: string) {
    setTemplateId(id);
    const t = setup.templates.find((x) => x.id === id);
    const next = nextInterview(c.interviews);
    const facts = { fullName: c.fullName, position: positionForLetter(c.positionTitle), sender, interview: next ? interviewFacts(next) : null };
    setSubject(t ? fillTemplate(t.subject, facts) : '');
    setBody(t ? fillTemplate(t.body, facts) : '');
    setSetStatus(t?.setsStatus ?? '');
  }

  const missing = missingBeforeSending(`${subject}\n${body}`);
  const replies = c.messages.filter((m) => m.direction === 'in').length;

  /** "Reply": a blank e-mail with "Re:" and the subject of the candidate's e-mail. */
  function answer(m: SentMessage) {
    setTemplateId('');
    setSubject(/^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`);
    setSetStatus('');
    document.getElementById('mail-body')?.focus();
  }

  async function send() {
    if (!c.email) return;
    const ok = await askConfirm(`Send this e-mail to ${c.email} from join@nutripartners.co?${setStatus ? `\n\nThe status changes to ${STATUS_LABELS[setStatus]}.` : ''}`);
    if (!ok) return;
    setBusy(true);
    try {
      await post({ action: 'send', id: c.id, subject, body, templateId: templateId || null, setStatus: setStatus || null });
      toast.success('E-mail sent', `To ${c.email}, from join@.`);
      setTemplateId('');
      setSubject('');
      setBody('');
      setSetStatus('');
      await onSent();
    } catch (e) {
      toast.error('Not sent', (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title={`E-mails with the candidate (${c.messages.length})`}>
      <div className="space-y-4">
        {!setup.canSend ? (
          <p className="text-sm text-gray-500">Sending from join@ works in the production Intranet only.</p>
        ) : !c.email ? (
          <p className="text-sm text-gray-500">The candidate has no e-mail address. Add it in the contact details.</p>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <Select id="mail-template" label="Template" value={templateId} onChange={(e) => choose(e.target.value)} className="text-base sm:text-sm">
              <option value="">Blank e-mail</option>
              {setup.templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
            <Input label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} className="text-base sm:text-sm" />
            <Textarea id="mail-body" label="E-mail" rows={10} value={body} onChange={(e) => setBody(e.target.value)} className="text-base sm:text-sm" hint={`To ${c.email}, from join@nutripartners.co. Replies come to join@.${body.includes('{interview_confirm_link}') ? ' The link to confirm the interview is added when the e-mail is sent.' : ''}`} />
            <div data-testid="mail-signature">
              <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Your signature (added below)</p>
              <div className="mt-1">
                <SignaturePreview html={setup.signature.html} title="Your signature" />
              </div>
              <p className="mt-1 text-xs text-gray-500">
                Your e-mail signature. Change it in <Link to="/profile" className="link">My profile</Link>.
              </p>
            </div>
            {missing.length > 0 && <p className="text-sm text-amber-700">Fill in {missing.join(', ')} before sending.</p>}
            <Select
              id="mail-status"
              label="Then set the status"
              value={setStatus}
              onChange={(e) => setSetStatus(e.target.value as CandidateStatus | '')}
              className="text-base sm:text-sm"
              hint={template?.setsStatus ? `The template sets ${STATUS_LABELS[template.setsStatus]}.` : undefined}
            >
              <option value="">Keep {STATUS_LABELS[c.status]}</option>
              {(['screening', 'interview', 'offer', 'hired', 'rejected'] as const).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </Select>
            <div className="flex justify-end">
              <Button type="submit" size="sm" isLoading={busy} disabled={!subject.trim() || !body.trim() || missing.length > 0} className="min-h-11 sm:min-h-0">
                {!busy && <Send size={14} />}
                Send
              </Button>
            </div>
          </form>
        )}
        {replies > 0 && <p className="text-xs text-gray-500">Replies to join@ are added to this card when join@ is read (every 2 hours on working days), with any files.</p>}
        {c.messages.length > 0 && (
          <ul className="divide-y divide-gray-100 border-t border-gray-100">
            {c.messages.map((m, i) =>
              m.direction === 'in' ? (
                <li key={m.id} className="py-2" data-testid="candidate-reply">
                  <details open={c.messages.findIndex((x) => x.direction === 'in') === i}>
                    <summary className="cursor-pointer text-sm text-gray-900">
                      <CornerDownLeft size={14} className="mr-1 inline text-[#CC1F1F]" aria-hidden />
                      <span className="font-medium">Reply from the candidate:</span> {m.subject}
                      <span className="ml-2 text-xs text-gray-500">
                        {m.from ?? c.email ?? 'Candidate'} · {dateTime(m.sentAt)}
                      </span>
                    </summary>
                    <p className="mt-2 whitespace-pre-wrap break-words rounded-lg border border-red-100 bg-red-50/40 px-3 py-2 text-sm text-gray-800">{m.body}</p>
                    {setup.canSend && c.email && (
                      <Button type="button" variant="secondary" size="sm" className="mt-2 min-h-11 sm:min-h-0" onClick={() => answer(m)}>
                        <Reply size={14} />
                        Reply
                      </Button>
                    )}
                  </details>
                </li>
              ) : (
                <li key={m.id} className="py-2">
                  <details>
                    <summary className="cursor-pointer text-sm text-gray-900">
                      {m.subject}
                      <span className="ml-2 text-xs text-gray-500">
                        {m.sentBy ?? 'Someone'} · {dateTime(m.sentAt)}
                      </span>
                    </summary>
                    <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">{m.body}</p>
                  </details>
                </li>
              ),
            )}
          </ul>
        )}
      </div>
    </Section>
  );
}
