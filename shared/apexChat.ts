// Your personal Nutri APEX (14.12.2026, Paweł): a chat assistant on every screen of the Intranet. Rules shared by
// the screens (src/components/apex/) and the server (api/_lib/apexChat.ts): suggested questions per screen, the cost
// of an answer and the shapes of the API.
//
// Suggestions are fixed templates per screen (no AI, no cost). Answers come from the central database through
// read-only functions (db/central/apex_chat_api.sql) that show a trader only their own portfolio of clients.

/** What the person is looking at, set by a page (e.g. a contract) so suggestions and the question can name it. */
export interface ApexContext {
  /** A short label for the strip "On this screen: …", e.g. "Contract S/2026/0412 · Acme Nutrition GmbH". */
  label: string;
  /** Client (company) name, when the screen is about one client. */
  client?: string | null;
  /** Product name, when the screen is about one product. */
  product?: string | null;
}

export interface ApexSuggestion {
  /** The question put in the chat box; the person can send it or change it first. */
  question: string;
}

const s = (question: string): ApexSuggestion => ({ question });

/** Suggested questions for a path of the Intranet (and the context a page set). Three at most; people who see the sales history (administrators, Sales performance) get two about it. */
export function suggestionsFor(path: string, context: ApexContext | null = null, salesHistory = false): ApexSuggestion[] {
  const client = context?.client?.trim();
  const product = context?.product?.trim();
  if (client && product) {
    return [
      s(`What did ${client} pay for ${product} before, and how often do they buy it?`),
      s(`Which suppliers offer ${product} now, and at what purchase price?`),
      s(`Summarise my recent e-mails with ${client}.`),
    ];
  }
  if (client) {
    return [
      s(`Show the contract history of ${client} in the last 24 months.`),
      s(`What does ${client} usually buy, and when did they last order?`),
      s(`Summarise my recent e-mails with ${client}.`),
    ];
  }
  if (product && path.startsWith('/regulatory')) {
    return [
      s(`Who sold ${product}, and what reasons were given in the contracts?`),
      s(`Why does ${product} have this regulatory status, and since when?`),
      s(`Which of my clients bought ${product}, and at what price?`),
    ];
  }
  if (product) {
    return [
      s(`Which of my clients bought ${product}, and at what price?`),
      s(`Which suppliers offer ${product} now, and at what purchase price?`),
      s(`May ${product} be sold in Poland (novel food)?`),
    ];
  }
  const p = path.replace(/\/+$/, '') || '/';
  if (salesHistory && (p === '/' || p.startsWith('/apex') || p.startsWith('/sales'))) {
    return [s('How long does it take from an inquiry to a contract, month by month?'), s('Which client inquiries from the last 2 weeks have no reply yet?'), s('What are the newest BID SELL offers from Apex?')];
  }
  if (p.startsWith('/contracts/deliveries')) {
    return [s('Which of my clients have not bought anything for more than 90 days?'), s('Show my sales proposals and BID SELL alerts from the last 2 weeks.'), s('Which of my clients bought from us in the last 30 days?')];
  }
  if (p.startsWith('/contracts')) {
    return [
      s('Which of my contracts are still waiting, and for whom?'),
      s('Which of my clients have not bought anything for more than 90 days?'),
      s('Show my sales proposals and BID SELL alerts from the last 2 weeks.'),
    ];
  }
  if (p.startsWith('/purchase')) {
    return [s('Which cards on the BID board are overdue, and since when?'), s('What are the cheapest supplier offers for whey protein in the last 90 days?'), s('How did the BID board go in the last 30 days: won, lost and why?')];
  }
  if (p.startsWith('/regulatory')) {
    return [s('May cordyceps extract be sold in Poland (novel food)?'), s('Is NMN allowed in food supplements in the EU?'), s('Which of my clients bought products with a novel food warning?')];
  }
  if (p.startsWith('/recruitment/') && context) {
    return [s('Summarise this candidate: experience, languages and how they fit the position.'), s('What happened with this candidate so far, and what is the next step?'), s('Which other candidates have similar experience?')];
  }
  if (p.startsWith('/recruitment')) {
    return [s('How many new applications came in the last 7 days, and for which positions?'), s('Which candidates speak English at C1 or higher and live near Rzeszów or Lublin?'), s('Which candidates wait for our answer or for the next step?')];
  }
  if (p.startsWith('/leave')) {
    return [s('How many days of leave do I have left this year?'), s('Who is away this week and next week?'), s('What is the status of my leave requests?')];
  }
  if (p.startsWith('/calendar')) {
    return [s('What is in the company calendar this week?'), s('Who is away or working remotely tomorrow?'), s('Which public holidays are in the next two months?')];
  }
  if (p === '/') {
    return [s('Who is away this week?'), s('Which of my clients have not bought anything for more than 90 days?'), s('What are the newest BID SELL offers from Apex?')];
  }
  if (p.startsWith('/apex')) {
    return [s('Which of my clients have not bought anything for more than 90 days?'), s('What are the newest BID SELL offers from Apex?'), s('Summarise my e-mails from today.')];
  }
  return [
    s('Which of my clients have not bought anything for more than 90 days?'),
    s('What are the newest BID SELL offers from Apex?'),
    s('Summarise my e-mails from the last 2 days.'),
  ];
}

export { usageCost, type TokenUsage } from './aiPrices.js';

/** Default daily limit per person in USD (APEX_CHAT_DAILY_LIMIT_USD overrides it). */
export const DEFAULT_DAILY_LIMIT_USD = 0.5;

export function dailyLimit(value: string | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_DAILY_LIMIT_USD;
}

export const MAX_QUESTION_LENGTH = 2000;

/** The question as it is saved and sent: trimmed, at most MAX_QUESTION_LENGTH characters; null when empty. */
export function cleanQuestion(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+\n/g, '\n').trim();
  return text ? text.slice(0, MAX_QUESTION_LENGTH) : null;
}

/** Where an answer came from, shown as chips under it. */
export interface ApexSource {
  /** The tool's name for people, e.g. "Contract history". */
  label: string;
  /** What it was asked, e.g. "Acme Nutrition GmbH". */
  detail: string | null;
  /** Owners of companies and contacts: the search to open in HubSpot owner lookup for more (21.12.2026). */
  ownerLookup?: string;
  /** Recruitment: the candidates the answer shows, so the conversation goes when their data is deleted (30.12.2026). */
  candidates?: string[];
}

/** Names of the chat's tools for the source chips. */
export const TOOL_LABELS: Record<string, string> = {
  find_companies: 'Clients and companies',
  find_contacts: 'Contact owners',
  client_history: 'Contract history',
  my_clients: 'My clients',
  find_products: 'Products',
  supplier_offers: 'Supplier offers',
  apex_bids: 'Apex BIDs',
  product_buyers: 'Buyers of a product',
  my_mail: 'My mailbox',
  my_signals: 'Proposals and alerts',
  my_leave: 'My leave',
  company_calendar: 'Company calendar',
  my_contracts: 'Contract statuses',
  deliveries: 'Deliveries',
  delivery_details: 'Delivery details',
  contract_archive: 'Intranet archive',
  complaints: 'Complaints',
  complaint_details: 'Complaint card',
  complaint_stats: 'Complaint totals',
  client_transfers: 'Client transfers',
  company_news: 'News',
  sales_results: 'Contract results',
  my_results: 'My results',
  product_regulatory: 'Regulatory status',
  product_card: 'Product card',
  law_changes: 'Changes in food law',
  tool_invoices: 'Tool invoices',
  onboarding: 'Onboarding and equipment',
  my_equipment: 'Your company equipment',
  employee_files: 'Employee files',
  recruitment_candidates: 'Recruitment',
  recruitment_candidate: 'Candidate card',
  recruitment_interviews: 'Interviews with candidates',
  recruitment_waiting: 'What waits in Recruitment',
  company_files: 'Downloads',
  ai_costs: 'AI costs',
  bid_cards: 'BID board',
  bid_card: 'BID card',
  bid_board_stats: 'BID board in numbers',
  sales_stats: 'Sales speed and results',
  sales_cases: 'Sales history',
  sales_case: 'One sale step by step',
  sales_traders: 'Inquiries per trader',
};

export interface ApexMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sources: ApexSource[];
  rating: -1 | 0 | 1;
  createdAt: string;
}

export interface ApexConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
}

export interface ApexConversation extends ApexConversationSummary {
  messages: ApexMessage[];
}

/** Team history (administrators, 14.12.2026): a conversation of anyone, with who asked and what it cost. */
export interface ApexTeamConversation extends ApexConversationSummary {
  person: { id: string; name: string };
  /** "Ask as": the trader whose view an administrator tested. */
  asEmail: string | null;
  questions: number;
  costUsd: number;
  thumbsUp: number;
  thumbsDown: number;
}

export interface ApexTeamList {
  total: number;
  page: number;
  pageSize: number;
  items: ApexTeamConversation[];
  /** Everyone who has a conversation, for the filter. */
  people: { id: string; name: string }[];
}

/** The page size of the team history. */
export const TEAM_PAGE_SIZE = 25;

/** Sums the messages of each conversation: questions, cost and ratings. */
export function teamStats(rows: { conversation_id: string; role: string; rating: number | null; cost_usd: number | string | null }[]) {
  const stats = new Map<string, { questions: number; costUsd: number; thumbsUp: number; thumbsDown: number }>();
  for (const r of rows) {
    const s = stats.get(r.conversation_id) ?? { questions: 0, costUsd: 0, thumbsUp: 0, thumbsDown: 0 };
    if (r.role === 'user') s.questions += 1;
    s.costUsd += Number(r.cost_usd ?? 0);
    if (r.rating === 1) s.thumbsUp += 1;
    if (r.rating === -1) s.thumbsDown += 1;
    stats.set(r.conversation_id, s);
  }
  for (const s of stats.values()) s.costUsd = Math.round(s.costUsd * 10000) / 10000;
  return stats;
}

export interface ApexAskResult {
  conversation: ApexConversationSummary;
  question: ApexMessage;
  answer: ApexMessage;
  /** What the person has spent today and their daily limit (USD). */
  usage: ApexUsage;
}

export interface ApexUsage {
  spentToday: number;
  limit: number;
}

/** A conversation's title: the first question, cut to 80 characters. */
export function conversationTitle(question: string): string {
  const line = question.split('\n')[0].trim();
  return line.length > 80 ? `${line.slice(0, 77).trimEnd()}…` : line;
}

/** Whether the assistant button is hidden today (the person closed it); `today` is YYYY-MM-DD. */
export const hiddenToday = (stored: string | null, today: string) => stored === today;
