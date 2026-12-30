import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Maximize2, MessageSquarePlus, Sparkles, X } from 'lucide-react';
import { canUse } from '../../../shared/access.ts';
import { hiddenToday, suggestionsFor, type ApexContext } from '../../../shared/apexChat.ts';
import { available } from '../../apps';
import { setApexContext, useApex } from '../../lib/apex';
import { useAuth } from '../../lib/auth';
import { ApexInput, ApexThread } from './ApexChat';

// "Your personal Nutri APEX" on every screen (Paweł, 14.12.2026): a button in the corner suggests questions about the
// current screen; a suggestion opens the chat with the question ready to send or change. Closing the button hides it
// for the rest of the day (the module's page /apex stays in the menu).

const HIDDEN_KEY = 'apex-assistant-hidden';
const today = () => new Date().toLocaleDateString('sv-SE');

/** Sets what the page is about while it is shown; renders nothing. */
export function ApexContextOf({ context }: { context: ApexContext }) {
  const { label, client, product } = context;
  useEffect(() => {
    setApexContext({ label, client, product });
    return () => setApexContext(null);
  }, [label, client, product]);
  return null;
}

/** Screens where the button would cover the page's own buttons at the bottom (sticky Save bars) and the chat page itself. */
const NOT_HERE = [/^\/customize$/, /^\/apex(\/|$)/, /^\/users(\/|$)/, /^\/onboarding\/[0-9a-f-]{36}$/];

export function ApexAssistant() {
  const user = useAuth((s) => s.user);
  const { pathname } = useLocation();
  const { open, context, openWith, close, newConversation } = useApex();
  // The suggestions are open on the screen where they were opened; another screen closes them.
  const [menuAt, setMenuAt] = useState<string | null>(null);
  const menu = menuAt === pathname;
  const [hidden, setHidden] = useState(() => hiddenToday(localStorage.getItem(HIDDEN_KEY), today()));
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  // The button does not lie on what is being read: it moves away while the page scrolls down and returns when the
  // page scrolls up or reaches its end, where the page leaves room for it (review on a phone and a tablet, 29.12.2026).
  // Kept with the screen it was scrolled on: another screen starts with the button in place.
  const [awayAt, setAwayAt] = useState<string | null>(null);
  const away = awayAt === pathname;
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      const atEnd = y + window.innerHeight >= document.documentElement.scrollHeight - 80;
      if (atEnd || y < last - 4 || y < 80) setAwayAt(null);
      else if (y > last + 4) setAwayAt(window.location.pathname);
      last = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  if (!user || !available('apex-chat') || !canUse(user, 'apex-chat')) return null;
  if (NOT_HERE.some((re) => re.test(pathname))) return null;
  const suggestions = suggestionsFor(pathname, context, canUse(user, 'sales'));

  if (open) {
    return (
      <section
        role="dialog"
        aria-label="AI Assistant"
        className="fixed inset-0 z-50 flex flex-col bg-white sm:inset-auto sm:bottom-4 sm:right-4 sm:h-[620px] sm:max-h-[calc(100vh-2rem)] sm:w-[400px] sm:rounded-2xl sm:border sm:border-gray-100 sm:shadow-2xl"
      >
        <header className="flex items-start gap-2 border-b border-gray-100 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 sm:pt-3">
          <Sparkles size={20} className="mt-0.5 text-[#CC1F1F]" aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-gray-900">AI Assistant</h2>
            <p className="text-xs text-gray-500">Answers from data you can see in the Intranet</p>
          </div>
          <button type="button" aria-label="New conversation" title="New conversation" onClick={newConversation} className="rounded p-2 text-gray-500 hover:bg-gray-100">
            <MessageSquarePlus size={18} />
          </button>
          <Link to="/apex" aria-label="Open the full page" title="Open the full page" onClick={close} className="rounded p-2 text-gray-500 hover:bg-gray-100">
            <Maximize2 size={18} />
          </Link>
          <button type="button" aria-label="Close the chat" onClick={close} className="rounded p-2 text-gray-500 hover:bg-gray-100">
            <X size={18} />
          </button>
        </header>
        {context?.label && <p className="border-b border-gray-100 bg-gray-50 px-4 py-2 text-xs text-gray-600">On this screen: {context.label}</p>}
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <ApexThread
            empty={
              <div className="space-y-2">
                <p className="text-xs font-medium text-gray-500">Try</p>
                {suggestions.map((s) => (
                  <button key={s.question} type="button" onClick={() => openWith(s.question)} className="block w-full rounded-lg border border-gray-200 px-3 py-2 text-left text-sm text-gray-700 hover:border-[#CC1F1F] hover:text-[#CC1F1F]">
                    {s.question}
                  </button>
                ))}
                <p className="pt-1 text-xs text-gray-500">Administrators can read conversations and answers are reviewed automatically, to improve the assistant.</p>
              </div>
            }
          />
        </div>
        <div className="border-t border-gray-100 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <ApexInput autoFocus />
        </div>
      </section>
    );
  }

  if (hidden) return null;
  return (
    <>
    {/* Phones: room at the end of the page, so the last rows, buttons and the footer scroll out from under the button.
        From tablets up the button sits beside the footer's text instead (Layout.tsx). */}
    <div className="h-16 shrink-0 bg-white sm:hidden" aria-hidden="true" />
    {/* .ask-apex hides under an open window, drawer or gallery (src/index.css). */}
    <div
      className={`ask-apex fixed bottom-3 right-3 sm:right-4 z-40 flex flex-col items-end gap-2 pb-[env(safe-area-inset-bottom)] transition-transform duration-200 motion-reduce:transition-none focus-within:translate-y-0 ${
        away && !menu ? 'translate-y-24' : ''
      }`}
    >
      {menu && (
        <div role="menu" aria-label="Ask AI Assistant about this screen" className="w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-gray-100 bg-white p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-semibold text-gray-700">Ask AI Assistant about this screen</p>
            <button
              type="button"
              aria-label="Hide for today"
              title="Hide for today"
              onClick={() => {
                localStorage.setItem(HIDDEN_KEY, today());
                setHidden(true);
              }}
              className="rounded p-1 text-gray-400 hover:bg-gray-100"
            >
              <X size={14} />
            </button>
          </div>
          <div className="space-y-1.5">
            {suggestions.map((s) => (
              <button key={s.question} role="menuitem" type="button" onClick={() => openWith(s.question)} className="block w-full rounded-lg bg-gray-50 px-3 py-2 text-left text-sm text-gray-700 hover:bg-red-50 hover:text-[#CC1F1F]">
                {s.question}
              </button>
            ))}
            <button role="menuitem" type="button" onClick={() => openWith('')} className="block w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-gray-700 hover:bg-gray-100">
              Ask your own question…
            </button>
          </div>
        </div>
      )}
      <button
        type="button"
        aria-expanded={menu}
        onClick={() => setMenuAt(menu ? null : pathname)}
        aria-label="Ask AI Assistant"
        title="Ask AI Assistant"
        className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-[#CC1F1F] text-white shadow-lg hover:bg-[#A01818] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#CC1F1F] focus-visible:ring-offset-2"
      >
        <Sparkles size={20} aria-hidden />
      </button>
    </div>
    </>
  );
}
