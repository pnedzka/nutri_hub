// The home page widget "Recruitment" (Paweł 31.12.2026; README "Dashboard"): what waits for a move in the recruitment.
// For the people who open Recruitment only. It holds names, but no contact details and nothing from a CV.

import { isClosedStatus, lastApplied, markOf, type CandidateStatus } from './recruitment.js';
import type { CandidateAnswer, InterviewMode } from './recruitmentInterviews.js';

/** The widget shows the interviews of so many days ahead, and counts the new applications of so many days back. */
export const OVERVIEW_DAYS = 7;
/** A candidate's e-mail waits too long after so many working days (as the reminder, recruitmentNotices.ts). */
export const REPLY_LATE_AFTER = 2;

export interface PositionProgress {
  /** null = candidates without a position. */
  id: string | null;
  title: string;
  open: boolean;
  /** Not hired, not rejected and without a rating: what the list shows with "Not rated". */
  toRate: number;
  /** Every rating given, also to candidates already hired or rejected. */
  yes: number;
  maybe: number;
  no: number;
}

/** reply = their last e-mail has no answer; step = rated Yes and nothing since; rate = an interview without a rating. */
export type WaitingKind = 'reply' | 'step' | 'rate';

export interface WaitingItem {
  kind: WaitingKind;
  candidateId: string;
  name: string;
  /** Working days it has waited. */
  days: number;
  /** rate: whose rating is missing. */
  people?: string[];
}

export interface OverviewInterview {
  id: string;
  candidateId: string;
  name: string;
  position: string | null;
  startsAt: string;
  mode: InterviewMode;
  answer: CandidateAnswer | null;
}

export interface RecruitmentOverview {
  toRate: number;
  /** Of them, those who applied in the last OVERVIEW_DAYS days. */
  newToRate: number;
  positions: PositionProgress[];
  /** The longest waiting first. */
  waiting: WaitingItem[];
  /** Interviews of the next OVERVIEW_DAYS days, the earliest first. */
  interviews: OverviewInterview[];
}

export interface OverviewCard {
  positionId: string | null;
  status: CandidateStatus;
  rating: number | null;
  receivedAt: string;
  lastReceivedAt: string | null;
}

/** A name for the home page; never the e-mail address (candidateName falls back to it). */
export const overviewName = (fullName: unknown): string => (typeof fullName === 'string' && fullName.trim()) || 'Name not read';

/**
 * What is left to rate, by position: the open positions and those with someone left to rate, most to rate first, and
 * last the candidates without a position. The numbers to rate add up to `toRate`.
 */
export function ratingProgress(cards: readonly OverviewCard[], positions: readonly { id: string; title: string; open: boolean }[], now: Date): Pick<RecruitmentOverview, 'toRate' | 'newToRate' | 'positions'> {
  const by = new Map<string | null, PositionProgress>(positions.map((p) => [p.id, { id: p.id, title: p.title, open: p.open, toRate: 0, yes: 0, maybe: 0, no: 0 }]));
  const none: PositionProgress = { id: null, title: 'No position', open: true, toRate: 0, yes: 0, maybe: 0, no: 0 };
  const since = now.getTime() - OVERVIEW_DAYS * 86_400_000;
  let newToRate = 0;
  for (const c of cards) {
    const row = by.get(c.positionId) ?? none;
    const mark = markOf(c.rating);
    if (mark) row[mark]++;
    else if (!isClosedStatus(c.status)) {
      row.toRate++;
      if (Date.parse(lastApplied(c)) >= since) newToRate++;
    }
  }
  const rows = [...by.values()].filter((p) => p.toRate > 0 || (p.open && p.yes + p.maybe + p.no > 0)).sort((a, b) => b.toRate - a.toRate || a.title.localeCompare(b.title, 'pl'));
  if (none.toRate > 0) rows.push(none);
  return { toRate: rows.reduce((sum, p) => sum + p.toRate, 0), newToRate, positions: rows };
}

/** The longest waiting first; an unanswered candidate before the others who wait as long. */
export const sortWaiting = (items: WaitingItem[]): WaitingItem[] => {
  const order: WaitingKind[] = ['reply', 'rate', 'step'];
  return [...items].sort((a, b) => b.days - a.days || order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name, 'pl'));
};
