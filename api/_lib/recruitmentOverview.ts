// What waits in Recruitment now: for the home page widget "Recruitment" (Paweł 31.12.2026) and the AI Assistant
// (recruitment_waiting), with the rules of the reminders (recruitmentNotices.ts), so all three name the same people.
// The callers check the access (requireRecruitment, seesRecruitment).

import { dayStart, shiftDay } from '../../shared/dashboard.js';
import { isClosedStatus, type CandidateStatus } from '../../shared/recruitment.js';
import { OVERVIEW_DAYS, overviewName, ratingProgress, sortWaiting, type OverviewCard, type RecruitmentOverview, type WaitingItem } from '../../shared/recruitmentOverview.js';
import { workingDaysSince } from './contractReminders.js';
import { HttpError } from './http.js';
import { todayInPoland } from './leave.js';
import { logError } from './monitoring.js';
import { interviewsBetween } from './recruitmentInterviews.js';
import { stuckCards, unansweredCards } from './recruitmentNotices.js';
import { db } from './supabase.js';

type Row = Record<string, unknown>;

/** Interviews of the last so many days are asked about; older ones are left alone. */
const RATE_DAYS = 30;
/** The API gives at most so many rows at a time. */
const PAGE = 1000;

/** Unanswered e-mails (from the first day), accepted candidates nobody moves on, and interviews without a rating. */
export async function waitingNow(now: Date, today = todayInPoland()) {
  const [mails, stuck, past] = await Promise.all([
    unansweredCards(today, now, 0),
    stuckCards(today, now),
    interviewsBetween(dayStart(shiftDay(today, -RATE_DAYS)), now.toISOString()),
  ]);
  const unrated = past.filter((i) => i.status !== 'cancelled' && new Date(i.endsAt) < now && !isClosedStatus(i.candidate.status) && i.people.some((p) => !p.rating));
  return { today, mails, stuck, unrated };
}

async function cards(): Promise<OverviewCard[]> {
  const out: OverviewCard[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db().from('recruitment_candidates').select('position_id, status, rating, received_at, last_received_at').eq('kind', 'application').order('id').range(from, from + PAGE - 1);
    if (error) {
      logError('recruitment.overview', new Error(`recruitment.overview failed (${error.code ?? 'unknown'})`), { code: error.code });
      throw new HttpError(500, 'The recruitment data could not be read. Try again in a moment.');
    }
    for (const r of data as Row[])
      out.push({
        positionId: (r.position_id as string | null) ?? null,
        status: r.status as CandidateStatus,
        rating: (r.rating as number | null) ?? null,
        receivedAt: String(r.received_at),
        lastReceivedAt: (r.last_received_at as string | null) ?? null,
      });
    if (data.length < PAGE) return out;
  }
}

/** The widget's data; `positions` come from recruitment.ts, which calls this. */
export async function overview(positions: Promise<{ id: string; title: string; open: boolean }[]>, now = new Date()): Promise<RecruitmentOverview> {
  const ahead = new Date(now.getTime() + OVERVIEW_DAYS * 86_400_000).toISOString();
  const [all, titles, { today, mails, stuck, unrated }, next] = await Promise.all([cards(), positions, waitingNow(now), interviewsBetween(now.toISOString(), ahead)]);
  const waiting: WaitingItem[] = [
    ...mails.map(({ card, mail }) => ({ kind: 'reply' as const, candidateId: String(card.id), name: overviewName(card.full_name), days: workingDaysSince(String(mail.sent_at), today) })),
    ...stuck.map(({ card, latest }) => ({ kind: 'step' as const, candidateId: String(card.id), name: overviewName(card.full_name), days: workingDaysSince(latest, today) })),
    ...unrated.map((i) => ({ kind: 'rate' as const, candidateId: i.candidate.id, name: overviewName(i.candidate.name), days: workingDaysSince(i.endsAt, today), people: i.people.filter((p) => !p.rating).map((p) => p.name) })),
  ];
  return {
    ...ratingProgress(all, titles, now),
    waiting: sortWaiting(waiting),
    interviews: next
      .filter((i) => i.status === 'scheduled')
      .map((i) => ({ id: i.id, candidateId: i.candidate.id, name: overviewName(i.candidate.name), position: i.candidate.position, startsAt: i.startsAt, mode: i.mode, answer: i.candidateAnswer })),
  };
}
