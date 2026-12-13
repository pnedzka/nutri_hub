import { useEffect, useState } from 'react';
import { CalendarCheck, CalendarClock, MapPin, Video } from 'lucide-react';
import type { InterviewInvite } from '../../shared/recruitmentInterviews.ts';
import { Button } from '../components/Button';
import { Textarea } from '../components/Field';

/**
 * The candidate's page from the interview e-mail (/interview/<token>, stage 3b, owner's decision of 13.12.2026): no
 * sign-in, in English and Polish. It shows only the time and place, and saves "I will attend" or "I need another time"
 * (with a message). The token in the link is the key; the Intranet's participants are told.
 */
export function InterviewAnswerPage({ token }: { token: string }) {
  const [invite, setInvite] = useState<InterviewInvite | null>(null);
  const [error, setError] = useState('');
  const [other, setOther] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const url = `/api/people?resource=interview-answer&token=${encodeURIComponent(token)}`;

  useEffect(() => {
    fetch(url, { cache: 'no-store' })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error ?? 'This link is not valid. / Ten link jest nieprawidłowy.');
        setInvite(body as InterviewInvite);
      })
      .catch((e: Error) => setError(e.message));
  }, [url]);

  async function answer(value: 'confirmed' | 'reschedule') {
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/people?resource=interview-answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, answer: value, note: value === 'reschedule' ? note : null }) });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error ?? 'Not saved. Try again. / Nie zapisano. Spróbuj ponownie.');
      setInvite(body as InterviewInvite);
      setOther(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F5F5F5] px-4 py-10 safe-x">
      <main className="mx-auto max-w-lg rounded-xl border border-gray-100 bg-white p-6 shadow-sm">
        <img src="/logo.png" alt="Nutri Partners" width={150} height={29} />
        <h1 className="mt-6 text-xl font-semibold text-gray-900">
          Interview at Nutri Partners
          <span className="block text-base font-normal text-gray-500">Rozmowa rekrutacyjna w Nutri Partners</span>
        </h1>

        {!invite && !error && <p className="mt-6 text-sm text-gray-500">Loading… / Wczytywanie…</p>}
        {error && (
          <p className="mt-6 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
            {error}
          </p>
        )}

        {invite && (
          <div className="mt-6 space-y-5">
            <dl className="space-y-2 text-sm">
              <div className="flex gap-2">
                <dt className="w-28 shrink-0 text-gray-500">Date / Data</dt>
                <dd className="font-medium text-gray-900">{invite.date}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-28 shrink-0 text-gray-500">Time / Godzina</dt>
                <dd className="font-medium text-gray-900">{invite.time} (Polish time / czas polski)</dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-28 shrink-0 text-gray-500">Place / Miejsce</dt>
                <dd className="flex items-start gap-1.5 text-gray-900 break-words">
                  {invite.mode === 'online' ? <Video size={14} className="mt-0.5 shrink-0" /> : <MapPin size={14} className="mt-0.5 shrink-0" />}
                  {invite.mode === 'online' ? (
                    invite.meetingUrl ? (
                      <a href={invite.meetingUrl} className="text-[#CC1F1F] underline break-all">
                        {invite.meetingUrl}
                      </a>
                    ) : (
                      'Online (we will send the link / link wyślemy)'
                    )
                  ) : (
                    invite.place
                  )}
                </dd>
              </div>
            </dl>

            {invite.state === 'cancelled' && <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">This interview was cancelled. / Ta rozmowa została odwołana.</p>}
            {invite.state === 'over' && <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">This interview is over. Thank you! / Ta rozmowa już się odbyła. Dziękujemy!</p>}

            {invite.state === 'scheduled' && invite.answer && (
              <p className={`rounded-lg px-3 py-2 text-sm ${invite.answer === 'confirmed' ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900'}`} role="status">
                {invite.answer === 'confirmed'
                  ? 'Thank you, your attendance is confirmed. See you! / Dziękujemy, udział potwierdzony. Do zobaczenia!'
                  : 'Thank you, we will propose another time by e-mail. / Dziękujemy, zaproponujemy inny termin e-mailem.'}
              </p>
            )}

            {invite.state === 'scheduled' && (
              <div className="space-y-3">
                {!other ? (
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Button className="min-h-11" isLoading={busy} disabled={invite.answer === 'confirmed'} onClick={() => answer('confirmed')}>
                      {!busy && <CalendarCheck size={16} />}
                      I will attend / Potwierdzam udział
                    </Button>
                    <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => setOther(true)}>
                      <CalendarClock size={16} />
                      I need another time / Proszę o inny termin
                    </Button>
                  </div>
                ) : (
                  <form
                    className="space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      answer('reschedule');
                    }}
                  >
                    <Textarea
                      id="answer-note"
                      label="When suits you? / Jaki termin Panu/Pani pasuje?"
                      rows={3}
                      maxLength={1000}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      className="text-base sm:text-sm"
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button type="submit" className="min-h-11" isLoading={busy}>
                        Send / Wyślij
                      </Button>
                      <Button type="button" variant="ghost" className="min-h-11" onClick={() => setOther(false)}>
                        Back / Wróć
                      </Button>
                    </div>
                  </form>
                )}
                <p className="text-xs text-gray-500">You can also reply to our e-mail. / Można też odpowiedzieć na naszego e-maila.</p>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
