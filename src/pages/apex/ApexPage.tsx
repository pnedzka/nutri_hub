import { useCallback, useEffect, useState } from 'react';
import { BarChart3, History, MessageSquarePlus, Sparkles, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { suggestionsFor, type ApexConversationSummary, type ApexUsage } from '../../../shared/apexChat.ts';
import { Card } from '../../components/Card';
import { PageHeader } from '../../components/PageHeader';
import { ErrorNote } from '../../components/States';
import { ApexInput, ApexThread } from '../../components/apex/ApexChat';
import { api } from '../../lib/api';
import { useApex } from '../../lib/apex';
import { askConfirm } from '../../lib/confirm';

// Your personal Nutri APEX (/apex, 14.12.2026): the chat on a full page with the person's conversations (90 days).
// Administrators may ask as a trader to check what that trader would see ("Ask as").

const URL = '/api/people?resource=apex';

export function ApexPage() {
  const { conversationId, load, newConversation, setDraft, messages, as, setAs, usage: lastUsage, close } = useApex();
  const [list, setList] = useState<ApexConversationSummary[]>([]);
  const [usage, setUsage] = useState<ApexUsage | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(() => {
    api<{ conversations: ApexConversationSummary[]; usage: ApexUsage; isAdmin: boolean }>(URL)
      .then((d) => {
        setList(d.conversations);
        setUsage(d.usage);
        setIsAdmin(d.isAdmin);
        setError('');
      })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    close();
    refresh();
  }, [refresh, close]);
  // A new answer: the list (titles, order) and the spending change.
  useEffect(() => {
    if (lastUsage) refresh();
  }, [lastUsage, refresh, messages.length]);

  const remove = async (id: string) => {
    if (!(await askConfirm('Delete this conversation?', { confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api(URL, { method: 'POST', body: { action: 'delete', conversationId: id } });
      if (id === conversationId) newConversation();
      refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="AI Assistant" icon={Sparkles}>
        Ask about your clients, contracts, supplier offers, BIDs and your e-mails. You see only what you may see in the Intranet.
      </PageHeader>
      {isAdmin && (
        <div className="flex flex-wrap gap-2">
          <Link to="/apex/history" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-700 hover:border-[#CC1F1F] hover:text-[#CC1F1F]">
            <History size={16} /> Team history
          </Link>
          <Link to="/apex/insights" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-700 hover:border-[#CC1F1F] hover:text-[#CC1F1F]">
            <BarChart3 size={16} /> Insights
          </Link>
        </div>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
        <Card className="min-w-0 p-3 space-y-2 self-start">
          <button type="button" onClick={newConversation} className="flex w-full min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-[#CC1F1F] hover:bg-red-50">
            <MessageSquarePlus size={16} /> New conversation
          </button>
          <nav aria-label="Conversations" className="space-y-0.5">
            {list.length === 0 && <p className="px-3 py-2 text-xs text-gray-500">No conversations yet.</p>}
            {list.map((c) => (
              <div key={c.id} className={`group flex items-center rounded-lg ${c.id === conversationId ? 'bg-gray-100' : 'hover:bg-gray-50'}`}>
                <button type="button" onClick={() => void load(c.id)} className="min-w-0 flex-1 truncate px-3 py-2 text-left text-sm text-gray-700" aria-current={c.id === conversationId || undefined}>
                  {c.title}
                </button>
                <button type="button" aria-label={`Delete ${c.title}`} onClick={() => void remove(c.id)} className="rounded p-2 text-gray-400 hover:text-[#CC1F1F]">
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </nav>
          <p className="px-3 pt-2 text-xs text-gray-400">Conversations are kept for 90 days. Administrators can read them, and every answer is reviewed automatically for quality and safety, to improve the assistant.</p>
        </Card>
        <Card className="min-w-0 flex flex-col p-4 sm:p-5 min-h-[60vh]">
          {isAdmin && !conversationId && (
            <label className="mb-3 flex flex-wrap items-center gap-2 text-xs text-gray-600">
              Ask as (trader's e-mail, optional)
              <input
                type="email"
                value={as}
                onChange={(e) => setAs(e.target.value)}
                placeholder="your own view"
                className="min-h-9 flex-1 rounded-lg border border-gray-300 px-2 py-1 text-sm pointer-coarse:text-base"
              />
            </label>
          )}
          <div className="flex-1 overflow-y-auto">
            <ApexThread
              empty={
                <div className="space-y-2">
                  <p className="text-sm text-gray-500">For example:</p>
                  {suggestionsFor('/apex').map((s) => (
                    <button key={s.question} type="button" onClick={() => setDraft(s.question)} className="block w-full rounded-lg border border-gray-200 px-3 py-2 text-left text-sm text-gray-700 hover:border-[#CC1F1F] hover:text-[#CC1F1F]">
                      {s.question}
                    </button>
                  ))}
                </div>
              }
            />
          </div>
          <div className="mt-4 border-t border-gray-100 pt-4 space-y-1">
            <ApexInput />
            {usage && <p className="text-xs text-gray-400">Used in the last 24 hours: ${usage.spentToday.toFixed(2)} of ${usage.limit.toFixed(2)}</p>}
          </div>
        </Card>
      </div>
    </div>
  );
}
