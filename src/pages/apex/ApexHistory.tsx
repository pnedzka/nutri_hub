import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { History, ThumbsDown, ThumbsUp } from 'lucide-react';
import type { ApexConversation, ApexTeamList } from '../../../shared/apexChat.ts';
import { Card } from '../../components/Card';
import { PageHeader } from '../../components/PageHeader';
import { HOME } from '../../lib/breadcrumbs';
import { ErrorNote } from '../../components/States';
import { Message } from '../../components/apex/ApexChat';
import { api } from '../../lib/api';

// Team history of the AI Assistant (/apex/history, administrators, Paweł 14.12.2026): every person's conversations,
// read only, to see what people ask and which answers were rated bad. 25 per page, kept 90 days like the conversations.

const URL = '/api/people?resource=apex&view=team';

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function ApexHistory() {
  const [person, setPerson] = useState('');
  const [onlyBad, setOnlyBad] = useState(false);
  const [page, setPage] = useState(1);
  const [list, setList] = useState<ApexTeamList | null>(null);
  const [open, setOpen] = useState<{ conversation: ApexConversation; person: { name: string }; as: string | null } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const q = `${URL}&page=${page}${person ? `&person=${person}` : ''}${onlyBad ? '&rated=down' : ''}`;
    api<ApexTeamList>(q)
      .then((d) => {
        setList(d);
        setError('');
      })
      .catch((e: Error) => setError(e.message));
  }, [page, person, onlyBad]);

  const show = (id: string) => {
    api<{ conversation: ApexConversation; person: { name: string }; as: string | null }>(`${URL}&id=${encodeURIComponent(id)}`)
      .then(setOpen)
      .catch((e: Error) => setError(e.message));
  };

  // A link from Insights opens its conversation (?id=).
  const [params] = useSearchParams();
  const linked = params.get('id');
  useEffect(() => {
    if (!linked) return;
    api<{ conversation: ApexConversation; person: { name: string }; as: string | null }>(`${URL}&id=${encodeURIComponent(linked)}`)
      .then(setOpen)
      .catch((e: Error) => setError(e.message));
  }, [linked]);

  const pages = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;

  return (
    <div className="space-y-5">
      <PageHeader title="Team history" icon={History} trail={[HOME, { to: '/apex', label: 'AI Assistant' }]}>
        Conversations of everyone with the AI Assistant, read only. Conversations are kept for 90 days; one the person deleted is gone here too.{' '}
        <Link to="/apex/insights" className="text-[#CC1F1F] hover:underline">Insights</Link> shows what Claude found in them.
      </PageHeader>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        <Card className="min-w-0 p-3 space-y-3 self-start">
          <div className="flex flex-wrap items-center gap-3 px-1">
            <label className="flex min-w-0 max-w-full items-center gap-2 text-sm text-gray-600">
              Person
              <select
                aria-label="Person"
                value={person}
                onChange={(e) => {
                  setPerson(e.target.value);
                  setPage(1);
                }}
                className="min-h-9 min-w-0 rounded-lg border border-gray-300 px-2 text-sm pointer-coarse:text-base"
              >
                <option value="">Everyone</option>
                {list?.people.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </label>
            <label className="flex min-h-9 items-center gap-2 text-sm text-gray-600">
              <input
                type="checkbox"
                checked={onlyBad}
                onChange={(e) => {
                  setOnlyBad(e.target.checked);
                  setPage(1);
                }}
              />
              Only rated bad
            </label>
          </div>
          <ul aria-label="Team conversations" className="divide-y divide-gray-100">
            {list && list.items.length === 0 && <li className="px-2 py-3 text-sm text-gray-500">No conversations.</li>}
            {list?.items.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => show(c.id)}
                  aria-current={open?.conversation.id === c.id || undefined}
                  className={`w-full min-w-0 rounded-lg px-2 py-2 text-left hover:bg-gray-50 ${open?.conversation.id === c.id ? 'bg-gray-100' : ''}`}
                >
                  <span className="block truncate text-sm font-medium text-gray-900">{c.title}</span>
                  <span className="flex flex-wrap items-center gap-x-2 text-xs text-gray-500">
                    <span>{c.person.name}</span>
                    {c.asEmail && <span>as {c.asEmail}</span>}
                    <span>{when(c.updatedAt)}</span>
                    <span>{c.questions} {c.questions === 1 ? 'question' : 'questions'}</span>
                    <span>${c.costUsd.toFixed(3)}</span>
                    {c.thumbsUp > 0 && <span className="inline-flex items-center gap-0.5 text-green-700"><ThumbsUp size={11} aria-label="good" />{c.thumbsUp}</span>}
                    {c.thumbsDown > 0 && <span className="inline-flex items-center gap-0.5 text-[#CC1F1F]"><ThumbsDown size={11} aria-label="bad" />{c.thumbsDown}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <div className="flex items-center justify-between px-1 text-sm">
              <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="min-h-9 rounded-lg px-3 text-gray-600 hover:bg-gray-100 disabled:opacity-40">Previous</button>
              <span className="text-xs text-gray-500">Page {page} of {pages}</span>
              <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)} className="min-h-9 rounded-lg px-3 text-gray-600 hover:bg-gray-100 disabled:opacity-40">Next</button>
            </div>
          )}
        </Card>
        <Card className="min-w-0 p-4 sm:p-5">
          {!open && <p className="text-sm text-gray-500">Choose a conversation.</p>}
          {open && (
            <div className="space-y-4">
              <div>
                <h2 className="text-base font-semibold text-gray-900">{open.conversation.title}</h2>
                <p className="text-xs text-gray-500">{open.person.name}{open.as ? ` · asked as ${open.as}` : ''}</p>
              </div>
              <div className="space-y-4" aria-label="Messages">
                {open.conversation.messages.map((m) => (
                  <div key={m.id} className="space-y-1">
                    <Message message={m} readOnly />
                    <p className={`text-[11px] text-gray-400 ${m.role === 'user' ? 'text-right' : ''}`}>{when(m.createdAt)}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
