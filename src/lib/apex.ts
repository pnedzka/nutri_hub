import { create } from 'zustand';
import type { ApexAskResult, ApexContext, ApexConversation, ApexMessage, ApexUsage } from '../../shared/apexChat.ts';
import { api } from './api';

// Your personal Nutri APEX: the state of the chat shared by the assistant button (every screen) and /apex.

const URL = '/api/people?resource=apex';

interface ApexState {
  /** What the current page is about (a contract, a client); pages set it with useApexContext. */
  context: ApexContext | null;
  /** The chat panel is open (the floating one). */
  open: boolean;
  /** The text in the question box. */
  draft: string;
  conversationId: string | null;
  messages: ApexMessage[];
  /** An administrator's "Ask as" (a trader's e-mail) for a new conversation. */
  as: string;
  sending: boolean;
  error: string | null;
  usage: ApexUsage | null;
  setContext: (context: ApexContext | null) => void;
  openWith: (question?: string) => void;
  close: () => void;
  setDraft: (draft: string) => void;
  setAs: (as: string) => void;
  newConversation: () => void;
  load: (id: string) => Promise<void>;
  send: () => Promise<void>;
  rate: (messageId: string, rating: -1 | 0 | 1) => Promise<void>;
}

export const useApex = create<ApexState>((set, get) => ({
  context: null,
  open: false,
  draft: '',
  conversationId: null,
  messages: [],
  as: '',
  sending: false,
  error: null,
  usage: null,
  setContext: (context) => set({ context }),
  openWith: (question) => set((s) => ({ open: true, draft: question ?? s.draft, error: null })),
  close: () => set({ open: false }),
  setDraft: (draft) => set({ draft }),
  setAs: (as) => set({ as }),
  newConversation: () => set({ conversationId: null, messages: [], error: null }),
  load: async (id) => {
    set({ error: null });
    try {
      const { conversation } = await api<{ conversation: ApexConversation }>(`${URL}&id=${encodeURIComponent(id)}`);
      set({ conversationId: conversation.id, messages: conversation.messages });
    } catch (error) {
      set({ error: (error as Error).message });
    }
  },
  send: async () => {
    const { draft, conversationId, context, as, sending } = get();
    const question = draft.trim();
    if (!question || sending) return;
    const pending: ApexMessage = { id: `pending-${Date.now()}`, role: 'user', text: question, sources: [], rating: 0, createdAt: new Date().toISOString() };
    set((s) => ({ sending: true, error: null, draft: '', messages: [...s.messages, pending] }));
    try {
      const result = await api<ApexAskResult>(URL, {
        method: 'POST',
        body: { action: 'ask', conversationId: conversationId ?? undefined, question, context: context ?? undefined, as: conversationId ? undefined : as.trim() || undefined },
      });
      set((s) => ({
        conversationId: result.conversation.id,
        messages: [...s.messages.filter((m) => m.id !== pending.id), result.question, result.answer],
        usage: result.usage,
      }));
    } catch (error) {
      // The question goes back to the box, so nothing is lost.
      set((s) => ({ error: (error as Error).message, draft: question, messages: s.messages.filter((m) => m.id !== pending.id) }));
    } finally {
      set({ sending: false });
    }
  },
  rate: async (messageId, rating) => {
    set((s) => ({ messages: s.messages.map((m) => (m.id === messageId ? { ...m, rating } : m)) }));
    try {
      await api(URL, { method: 'POST', body: { action: 'rate', messageId, rating } });
    } catch (error) {
      set({ error: (error as Error).message });
    }
  },
}));

/** Tells the assistant what the page is about while it is shown (a contract, a client), e.g. `<ApexContextOf … />`. */
export function setApexContext(context: ApexContext | null) {
  useApex.getState().setContext(context);
}
