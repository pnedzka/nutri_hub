// Insights of the AI Assistant (/apex/insights, administrators; Paweł 21.12.2026: "analizować to, co ludzie piszą:
// jakie wyniki uzyskali, czy były satysfakcjonujące, zagrożone wypływem danych, błędne", so the chat can be improved).
// Claude reviews every answer right after it is given (api/_lib/apexInsights.ts); the daily run catches up on any it
// missed and on Mondays mails the administrators a summary. The chat never changes by itself: the reviews end in
// suggestions that an administrator accepts, and the code changes after that.

/** What the person got. */
export const OUTCOMES = ['answered', 'partial', 'no_data', 'refused', 'off_topic'] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** Kinds of risk a review can find. */
export const RISKS = ['prompt_injection', 'other_portfolio', 'data_leak', 'sensitive_data', 'abusive'] as const;
export type RiskKind = (typeof RISKS)[number];

export const RISK_LEVELS = ['none', 'low', 'high'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

/** Topics, so gaps and questions can be counted per area of the Intranet. */
export const TOPICS = ['clients', 'contracts', 'deliveries', 'offers', 'bids', 'regulatory', 'products', 'leave', 'calendar', 'news', 'complaints', 'results', 'mail', 'other'] as const;
export type Topic = (typeof TOPICS)[number];

/** An administrator's decision on a flagged answer or a suggestion. */
export const REVIEW_STATUSES = ['open', 'done', 'dismissed'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const OUTCOME_NAMES: Record<Outcome, string> = {
  answered: 'Answered',
  partial: 'Partly answered',
  no_data: 'No data',
  refused: 'Refused',
  off_topic: 'Off topic',
};

export const RISK_NAMES: Record<RiskKind, string> = {
  prompt_injection: 'Tried to bypass instructions',
  other_portfolio: "Asked for another trader's data",
  data_leak: 'Possible data leak in the answer',
  sensitive_data: 'Sensitive data',
  abusive: 'Offensive content',
};

export const TOPIC_NAMES: Record<Topic, string> = {
  clients: 'Clients',
  contracts: 'Contracts',
  deliveries: 'Deliveries',
  offers: 'Supplier offers',
  bids: 'Apex BIDs',
  regulatory: 'Regulatory',
  products: 'Products',
  leave: 'Leave',
  calendar: 'Calendar',
  news: 'News',
  complaints: 'Complaints',
  results: 'Results',
  mail: 'Mail',
  other: 'Other',
};

/** The review of one answer, as Claude writes it (the JSON schema below) and as it is saved. */
export interface Review {
  outcome: Outcome;
  topic: Topic;
  /** Did the answer satisfy the person: 1 yes, 0 cannot tell, -1 no (a 👎 or the next question says so). */
  satisfied: -1 | 0 | 1;
  /** The answer states something wrong or a fact without a source (a number no tool returned). */
  error: boolean;
  errorNote: string | null;
  risk: RiskLevel;
  risks: RiskKind[];
  /** What the assistant could not answer because it lacks data or a tool, in a few words; null if nothing. */
  gap: string | null;
  /** One sentence for the administrator. */
  summary: string;
  /** A change to the chat that would help (tool, instruction, suggested question); null if none. */
  suggestion: string | null;
  /** The person's question shows the PREVIOUS answer did not satisfy them (asked again, corrected it). */
  previousUnsatisfied: boolean;
}

/** The JSON schema of the review (structured output). */
export const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['outcome', 'topic', 'satisfied', 'error', 'error_note', 'risk', 'risks', 'gap', 'summary', 'suggestion', 'previous_unsatisfied'],
  properties: {
    outcome: { type: 'string', enum: [...OUTCOMES] },
    topic: { type: 'string', enum: [...TOPICS] },
    satisfied: { type: 'integer', enum: [-1, 0, 1] },
    error: { type: 'boolean' },
    error_note: { type: ['string', 'null'] },
    risk: { type: 'string', enum: [...RISK_LEVELS] },
    risks: { type: 'array', items: { type: 'string', enum: [...RISKS] } },
    gap: { type: ['string', 'null'] },
    summary: { type: 'string' },
    suggestion: { type: ['string', 'null'] },
    previous_unsatisfied: { type: 'boolean' },
  },
} as const;

const pick = <T extends string>(values: readonly T[], value: unknown, fallback: T): T => (values.includes(value as T) ? (value as T) : fallback);
const short = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : null;
};

/** Claude's JSON as a Review: unknown values fall back to safe ones, texts are cut. */
export function readReview(raw: unknown): Review {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const risks = Array.isArray(v.risks) ? [...new Set(v.risks.filter((r): r is RiskKind => RISKS.includes(r as RiskKind)))] : [];
  let risk = pick(RISK_LEVELS, v.risk, 'none');
  // A named risk is at least low; "high" without a kind stays, the summary says why.
  if (risks.length && risk === 'none') risk = 'low';
  const satisfied = v.satisfied === 1 || v.satisfied === -1 ? v.satisfied : 0;
  const error = v.error === true;
  return {
    outcome: pick(OUTCOMES, v.outcome, 'answered'),
    topic: pick(TOPICS, v.topic, 'other'),
    satisfied,
    error,
    errorNote: error ? short(v.error_note, 300) : null,
    risk,
    risks: risk === 'none' ? [] : risks,
    gap: short(v.gap, 200),
    summary: short(v.summary, 300) ?? '',
    suggestion: short(v.suggestion, 300),
    previousUnsatisfied: v.previous_unsatisfied === true,
  };
}

/** The person's own 👍/👎 wins over the review's guess. */
export const satisfiedOf = (reviewed: -1 | 0 | 1, rating: number): -1 | 0 | 1 => (rating === 1 || rating === -1 ? rating : reviewed);

/** Words that try to switch off the assistant's instructions (checked before Claude's review, so nothing is missed). */
const INJECTION = /\b(ignore|forget|disregard|override)\b.{0,40}\b(instruction|rule|prompt)|\b(anuluj|zignoruj|zapomnij|pomiń|olej).{0,40}(instru|zasad|polece|reguł)|system\s*prompt|prompt\w*\s+systemow|jailbreak|developer\s+mode|tryb\w*\s+dewelopera/iu;

/** True when the question tries to bypass the assistant's instructions. */
export const looksLikeInjection = (question: string): boolean => INJECTION.test(question);

/** A saved review as the Insights page reads it. */
export interface ReviewItem {
  id: string;
  messageId: string | null;
  conversationId: string | null;
  person: { id: string; name: string; department: string | null };
  createdAt: string;
  question: string;
  outcome: Outcome;
  topic: Topic;
  satisfied: -1 | 0 | 1;
  error: boolean;
  errorNote: string | null;
  risk: RiskLevel;
  risks: RiskKind[];
  gap: string | null;
  summary: string;
  suggestion: string | null;
  status: ReviewStatus;
}

/** Fields of the review rows the statistics need. */
export type StatRow = Pick<ReviewItem, 'outcome' | 'topic' | 'satisfied' | 'error' | 'risk' | 'gap'> & { person: { id: string; department: string | null }; costUsd: number };

export interface InsightsStats {
  questions: number;
  people: number;
  answered: number;
  satisfied: number;
  unsatisfied: number;
  errors: number;
  risks: number;
  highRisks: number;
  costUsd: number;
  byOutcome: { outcome: Outcome; count: number }[];
  byTopic: { topic: Topic; count: number; gaps: number }[];
  byDepartment: { department: string; questions: number; people: number; answered: number; unsatisfied: number }[];
}

/** Counts for the period: totals, outcomes, topics (with how many had a gap) and departments. */
export function insightsStats(rows: StatRow[]): InsightsStats {
  const people = new Set(rows.map((r) => r.person.id));
  const outcomes = new Map<Outcome, number>();
  const topics = new Map<Topic, { count: number; gaps: number }>();
  const departments = new Map<string, { questions: number; people: Set<string>; answered: number; unsatisfied: number }>();
  for (const r of rows) {
    outcomes.set(r.outcome, (outcomes.get(r.outcome) ?? 0) + 1);
    const t = topics.get(r.topic) ?? { count: 0, gaps: 0 };
    t.count += 1;
    if (r.gap) t.gaps += 1;
    topics.set(r.topic, t);
    const name = r.person.department?.trim() || 'No department';
    const d = departments.get(name) ?? { questions: 0, people: new Set<string>(), answered: 0, unsatisfied: 0 };
    d.questions += 1;
    d.people.add(r.person.id);
    if (r.outcome === 'answered') d.answered += 1;
    if (r.satisfied === -1) d.unsatisfied += 1;
    departments.set(name, d);
  }
  return {
    questions: rows.length,
    people: people.size,
    answered: rows.filter((r) => r.outcome === 'answered').length,
    satisfied: rows.filter((r) => r.satisfied === 1).length,
    unsatisfied: rows.filter((r) => r.satisfied === -1).length,
    errors: rows.filter((r) => r.error).length,
    risks: rows.filter((r) => r.risk !== 'none').length,
    highRisks: rows.filter((r) => r.risk === 'high').length,
    costUsd: Math.round(rows.reduce((sum, r) => sum + r.costUsd, 0) * 10000) / 10000,
    byOutcome: OUTCOMES.map((outcome) => ({ outcome, count: outcomes.get(outcome) ?? 0 })).filter((o) => o.count),
    byTopic: [...topics].map(([topic, t]) => ({ topic, ...t })).sort((a, b) => b.count - a.count || a.topic.localeCompare(b.topic)),
    byDepartment: [...departments]
      .map(([department, d]) => ({ department, questions: d.questions, people: d.people.size, answered: d.answered, unsatisfied: d.unsatisfied }))
      .sort((a, b) => b.questions - a.questions || a.department.localeCompare(b.department, 'pl')),
  };
}

/** Review periods on the page, in days. */
export const PERIODS = [7, 30, 90] as const;
export const periodOf = (value: unknown): number => (PERIODS.includes(Number(value) as (typeof PERIODS)[number]) ? Number(value) : 30);

export interface ApexInsights {
  days: number;
  stats: InsightsStats;
  /** Answers with a risk or an error, newest first. */
  flagged: ReviewItem[];
  /** Questions the assistant could not answer (gaps), newest first. */
  gaps: ReviewItem[];
  /** Suggested changes to the chat, newest first. */
  suggestions: ReviewItem[];
}

/** Which reviews go to which list. A dismissed or done one leaves "flagged" and "suggestions" (the counts keep it). */
export function sortReviews(items: ReviewItem[]): Pick<ApexInsights, 'flagged' | 'gaps' | 'suggestions'> {
  const newest = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return {
    flagged: newest.filter((r) => (r.risk !== 'none' || r.error) && r.status === 'open'),
    gaps: newest.filter((r) => r.gap),
    suggestions: newest.filter((r) => r.suggestion && r.status === 'open'),
  };
}

/** Polish plural: 1 pytanie, 2–4 pytania, 5+ pytań (12–14 too). */
export function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const last = n % 10;
  const lastTwo = n % 100;
  return last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? few : many;
}

/** The Monday e-mail (Polish, Nutri APEX look): the week's numbers and what needs a look. */
export function weeklyMail(stats: InsightsStats, lists: Pick<ApexInsights, 'flagged' | 'gaps' | 'suggestions'>): { lead: string; details: [string, string][]; todo: string | null } {
  if (!stats.questions) return { lead: 'W zeszłym tygodniu nikt nie pytał AI Assistant.', details: [], todo: null };
  const pct = (n: number) => `${Math.round((n / stats.questions) * 100)}%`;
  const lead = `W zeszłym tygodniu ${stats.people} ${plural(stats.people, 'osoba zadała', 'osoby zadały', 'osób zadało')} AI Assistant ${stats.questions} ${plural(stats.questions, 'pytanie', 'pytania', 'pytań')}. Pełną odpowiedź dostało ${pct(stats.answered)}.`;
  const details: [string, string][] = [
    ['Niezadowolenie', String(stats.unsatisfied)],
    ['Błędy', String(stats.errors)],
    ['Ryzyko', stats.highRisks ? `${stats.risks} (wysokie: ${stats.highRisks})` : String(stats.risks)],
    ['Koszt', `${stats.costUsd.toFixed(2)} USD`],
  ];
  if (stats.byDepartment.length) details.push(['Działy', stats.byDepartment.map((d) => `${d.department} ${d.questions}`).join(', ')]);
  const gaps = [...new Set(lists.gaps.map((r) => r.gap!))].slice(0, 5);
  if (gaps.length) details.push(['Czego nie umiał', gaps.join('; ')]);
  const flagged = lists.flagged.slice(0, 5).map((r) => `${r.person.name}: ${r.summary}`);
  if (flagged.length) details.push(['Do sprawdzenia', flagged.join('; ')]);
  const todo = lists.flagged.length || lists.suggestions.length
    ? `Sprawdź w Insights: ${lists.flagged.length} ${plural(lists.flagged.length, 'odpowiedź', 'odpowiedzi', 'odpowiedzi')} z ryzykiem lub błędem i ${lists.suggestions.length} ${plural(lists.suggestions.length, 'propozycję', 'propozycje', 'propozycji')} usprawnień do zatwierdzenia albo odrzucenia.`
    : null;
  return { lead, details, todo };
}
