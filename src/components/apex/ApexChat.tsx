import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Database, ExternalLink, Send, ThumbsDown, ThumbsUp } from 'lucide-react';
import type { ApexMessage } from '../../../shared/apexChat.ts';
import { parseAnswer, type Inline } from '../../../shared/apexMarkdown.ts';
import { useApex } from '../../lib/apex';
import { OWNER_LOOKUP_URL } from '../../apps';

// The conversation and the question box of "Your personal Nutri APEX": in the floating panel and on /apex.

function Text({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((p, i) => (p.bold ? <strong key={i} className="font-semibold">{p.text}</strong> : <span key={i}>{p.text}</span>))}
    </>
  );
}

export function Answer({ text }: { text: string }) {
  return (
    <div className="space-y-2">
      {parseAnswer(text).map((block, i) => {
        if (block.type === 'heading') return <p key={i} className="font-semibold"><Text parts={block.text} /></p>;
        if (block.type === 'paragraph') {
          return (
            <p key={i}>
              {block.lines.map((line, j) => (
                <span key={j}>{j > 0 && <br />}<Text parts={line} /></span>
              ))}
            </p>
          );
        }
        if (block.type === 'list') {
          const List = block.ordered ? 'ol' : 'ul';
          return (
            <List key={i} className={`${block.ordered ? 'list-decimal' : 'list-disc'} pl-5 space-y-0.5`}>
              {block.items.map((item, j) => <li key={j}><Text parts={item} /></li>)}
            </List>
          );
        }
        return (
          <div key={i} className="overflow-x-auto">
            <table className="text-xs border-collapse">
              <thead>
                <tr>{block.head.map((c, j) => <th key={j} className="border-b border-gray-200 px-2 py-1 text-left font-semibold whitespace-nowrap"><Text parts={c} /></th>)}</tr>
              </thead>
              <tbody>
                {block.rows.map((row, j) => (
                  <tr key={j}>{row.map((c, k) => <td key={k} className="border-b border-gray-100 px-2 py-1 whitespace-nowrap"><Text parts={c} /></td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

/** HubSpot owner lookup with the search filled in (its `?q=` link). */
const ownerLookupLink = (query: string) => `${OWNER_LOOKUP_URL}/?${new URLSearchParams({ q: query })}`;

/** One message; readOnly (team history): the person's rating is shown, not changed. */
export function Message({ message, readOnly = false }: { message: ApexMessage; readOnly?: boolean }) {
  const rate = useApex((s) => s.rate);
  if (message.role === 'user') {
    return <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-[#CC1F1F] px-3 py-2 text-sm text-white whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text}</div>;
  }
  const pending = message.id.startsWith('pending-');
  // Answers about owners: "for more information" in HubSpot owner lookup, with the same search (Paweł 21.12.2026).
  const lookup = message.sources.find((s) => s.ownerLookup)?.ownerLookup;
  return (
    <div className="max-w-[95%] space-y-2">
      <div className="rounded-2xl rounded-bl-sm bg-gray-100 px-3 py-2 text-sm text-gray-900 [overflow-wrap:anywhere]">
        <Answer text={message.text} />
      </div>
      {message.sources.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Sources">
          {message.sources.map((s, i) => (
            <span key={i} className="inline-flex max-w-full items-center gap-1 rounded-full border border-gray-200 bg-white px-2 py-0.5 text-xs text-gray-600">
              <Database size={12} className="shrink-0" aria-hidden />
              <span className="min-w-0 [overflow-wrap:anywhere]">{s.label}{s.detail ? `: ${s.detail}` : ''}</span>
            </span>
          ))}
        </div>
      )}
      {lookup && (
        <a href={ownerLookupLink(lookup)} className="inline-flex items-center gap-1 text-xs font-medium link">
          <ExternalLink size={12} aria-hidden />
          For more information, open HubSpot owner lookup
        </a>
      )}
      {readOnly && message.rating !== 0 && (
        <p className={`flex items-center gap-1 text-xs ${message.rating === 1 ? 'text-green-700' : 'text-[#CC1F1F]'}`}>
          {message.rating === 1 ? <ThumbsUp size={12} aria-hidden /> : <ThumbsDown size={12} aria-hidden />}
          {message.rating === 1 ? 'Rated good' : 'Rated bad'}
        </p>
      )}
      {!pending && !readOnly && (
        <div className="flex gap-1">
          <button type="button" aria-label="Good answer" aria-pressed={message.rating === 1} onClick={() => void rate(message.id, message.rating === 1 ? 0 : 1)} className={`rounded p-1 hover:bg-gray-100 ${message.rating === 1 ? 'text-green-700' : 'text-gray-400'}`}>
            <ThumbsUp size={14} />
          </button>
          <button type="button" aria-label="Bad answer" aria-pressed={message.rating === -1} onClick={() => void rate(message.id, message.rating === -1 ? 0 : -1)} className={`rounded p-1 hover:bg-gray-100 ${message.rating === -1 ? 'text-[#CC1F1F]' : 'text-gray-400'}`}>
            <ThumbsDown size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

export function ApexThread({ empty }: { empty?: ReactNode }) {
  const { messages, sending } = useApex();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [messages.length, sending]);
  return (
    <div className="space-y-3" aria-live="polite">
      {messages.length === 0 && empty}
      {messages.map((m) => <Message key={m.id} message={m} />)}
      {sending && (
        <div className="inline-flex items-center gap-2 rounded-2xl bg-gray-100 px-3 py-2 text-sm text-gray-500">
          <span className="animate-spin h-3.5 w-3.5 rounded-full border-2 border-gray-300 border-t-[#CC1F1F]" />
          Looking in the data…
        </div>
      )}
      <div ref={end} />
    </div>
  );
}

export function ApexInput({ autoFocus }: { autoFocus?: boolean }) {
  const { draft, setDraft, send, sending, error } = useApex();
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };
  return (
    <div className="space-y-1">
      {error && <p role="alert" className="text-xs text-[#CC1F1F]">{error}</p>}
      <div className="flex items-end gap-2">
        <textarea
          aria-label="Your question"
          autoFocus={autoFocus}
          rows={2}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          placeholder="Ask about your clients, contracts, offers…"
          className="min-h-11 flex-1 resize-none rounded-lg border border-gray-300 px-3 py-2 text-sm pointer-coarse:text-base focus:border-[#CC1F1F] focus:outline-none focus:ring-1 focus:ring-[#CC1F1F]"
        />
        <button
          type="button"
          aria-label="Send"
          disabled={!draft.trim() || sending}
          onClick={() => void send()}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[#CC1F1F] text-white hover:bg-[#A01818] disabled:opacity-50"
        >
          <Send size={18} />
        </button>
      </div>
    </div>
  );
}
