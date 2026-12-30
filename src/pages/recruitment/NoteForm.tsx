import { useRef, useState, type FormEvent } from 'react';
import { AtSign, Bell } from 'lucide-react';
import { mentionSuggestions, mentionedIn } from '../../../shared/recruitmentMentions.ts';
import { Button } from '../../components/Button';
import { Textarea } from '../../components/Field';
import { useAuth } from '../../lib/auth';
import { useSetup } from './common';

/** A new note about a candidate. "@" suggests people with Recruitment: whoever is mentioned gets a to-do and an e-mail. */
export function NoteForm({ busy, onAdd }: { busy: boolean; onAdd: (text: string, done: () => void) => void }) {
  const { setup } = useSetup();
  const me = useAuth((s) => s.user?.id);
  const [note, setNote] = useState('');
  const [caret, setCaret] = useState(0);
  const field = useRef<HTMLTextAreaElement>(null);
  // Everyone takes part in the reading (two people called Anna), but nobody is told about their own note.
  const people = setup.team.filter((p) => p.recruitment);
  const typing = mentionSuggestions(note, caret, people.filter((p) => p.id !== me));
  const told = people.filter((p) => p.id !== me && mentionedIn(note, people).includes(p.id));

  function pick(name: string) {
    if (!typing) return;
    const start = `${note.slice(0, typing.at)}@${name} `;
    setNote(start + note.slice(caret).replace(/^ /, ''));
    setCaret(start.length);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(start.length, start.length);
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (note.trim()) onAdd(note, () => setNote(''));
  }

  return (
    <form className="space-y-2" onSubmit={submit}>
      <Textarea
        ref={field}
        id="candidate-note"
        aria-label="New note"
        rows={2}
        placeholder="e.g. after the interview: … Type @ to ask someone for an opinion."
        value={note}
        onChange={(e) => {
          setNote(e.target.value);
          setCaret(e.target.selectionStart);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        className="text-base sm:text-sm"
      />
      {typing && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Mention">
          {typing.people.slice(0, 6).map((p) => (
            <button key={p.id} type="button" onClick={() => pick(p.name)} className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-3 py-1 text-sm text-gray-700 hover:bg-gray-50">
              <AtSign className="h-3.5 w-3.5 text-gray-400" aria-hidden />
              {p.name}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {told.length > 0 && (
          <p className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-gray-500">
            <Bell className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {told.map((p) => p.name).join(', ')} will get a notification and an e-mail.
          </p>
        )}
        <Button type="submit" size="sm" isLoading={busy} disabled={!note.trim()} className="min-h-11 sm:min-h-0">
          Add note
        </Button>
      </div>
    </form>
  );
}
