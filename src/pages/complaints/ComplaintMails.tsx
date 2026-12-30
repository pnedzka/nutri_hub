import { useState } from 'react';
import { MAIL_FIELD_LABELS, PARTY_LABELS, fieldNames, mailSuggestions, type ComplaintMail, type MailSuggestion } from '../../../shared/complaintMails.ts';
import type { Complaint } from '../../../shared/complaintsApi.ts';
import { Button } from '../../components/Button';
import { Pill } from '../../components/Pill';
import { dateTime } from '../contracts/common';
import { Section } from '../contracts/ui';

/** E-mails shown before "Show all". */
const SHOWN = 5;

/** E-mails about the complaint, read automatically: what they say, what they filled in and what they say otherwise than the card. */
export function ComplaintMails({ complaint, mails, editable, onUse }: { complaint: Complaint; mails: ComplaintMail[]; editable: boolean; onUse: (s: MailSuggestion) => Promise<void> }) {
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState('');
  if (!mails.length) return null;
  const suggestions = mailSuggestions(complaint, mails);

  async function use(s: MailSuggestion) {
    setBusy(s.field);
    try {
      await onUse(s);
    } finally {
      setBusy('');
    }
  }

  return (
    <Section title={`E-mails (${mails.length})`}>
      <p className="mb-3 text-xs text-gray-500">
        Read by AI from connected mailboxes: e-mails with the number {complaint.id} and e-mails from the client about it. Only empty fields are filled in; people change the status.
      </p>
      <ul className="divide-y divide-gray-100 text-sm">
        {(all ? mails : mails.slice(0, SHOWN)).map((m) => (
          <li key={m.id} className="py-3 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Pill tone={m.party === 'client' ? 'blue' : 'gray'}>{PARTY_LABELS[m.party]}</Pill>
              {m.fromName && <span className="text-gray-900">{m.fromName}</span>}
              <span className="text-xs text-gray-500">{dateTime(m.sentAt)}</span>
            </div>
            <p className="mt-1 break-words text-gray-900">{m.summary}</p>
            <p className="mt-0.5 break-words text-xs text-gray-500">{m.subject || 'No subject'}</p>
            {m.attachments.length > 0 && <p className="mt-0.5 break-words text-xs text-gray-500">In the mailbox: {m.attachments.join(', ')}</p>}
            {m.filled.length > 0 && <p className="mt-1 text-xs text-green-700">Filled in: {fieldNames(m.filled)}</p>}
            {suggestions.filter((s) => s.mailId === m.id).map((s) => (
              <div key={s.field} className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
                <span className="min-w-0 flex-1 break-words">
                  {MAIL_FIELD_LABELS[s.field]}: the e-mail says {s.value}, the card {s.current ? `has ${s.current}` : 'is empty'}.
                </span>
                {editable && s.details && (
                  <Button type="button" variant="secondary" size="sm" className="min-h-11 sm:min-h-0" isLoading={busy === s.field} aria-label={`Use ${s.value} as ${MAIL_FIELD_LABELS[s.field]}`} onClick={() => use(s)}>
                    Use it
                  </Button>
                )}
              </div>
            ))}
          </li>
        ))}
      </ul>
      {mails.length > SHOWN && !all && (
        <Button type="button" variant="secondary" size="sm" className="mt-3 min-h-11 sm:min-h-0" onClick={() => setAll(true)}>Show all {mails.length}</Button>
      )}
    </Section>
  );
}
