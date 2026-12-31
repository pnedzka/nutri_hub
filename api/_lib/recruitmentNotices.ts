// Recruitment tells the people of the module what happens with candidates (30.12.2026, Paweł; README "Rekrutacja",
// "Powiadomienia"). At once, only the bell: a candidate accepted (Yes, Interview, Offer, Hired), a note, someone else's
// decision changed. To do, with an e-mail: a mention in a note. The daily run (remindRecruitment, working days): what the
// team did since the last working day (the bell), and to-dos for an accepted candidate nobody moves on, an interview
// without a rating and a candidate's e-mail without an answer. Telling never fails the change itself.
//
// Names of candidates are personal data: never logged, and forgetNotices() removes the notices with a deleted card.

import { canUse, toApps } from '../../shared/access.js';
import {
  MARK_LABELS,
  STATUS_LABELS,
  canManageRecruitment,
  candidateName,
  isClosedStatus,
  isStatus,
  markOf,
  type CandidateMark,
  type CandidateStatus,
} from '../../shared/recruitment.js';
import { mentionedIn } from '../../shared/recruitmentMentions.js';
import { REPLY_LATE_AFTER } from '../../shared/recruitmentOverview.js';
import { whenInPolish } from './calendarInvites.js';
import { workingDaysSince } from './contractReminders.js';
import { logError } from './monitoring.js';
import { mailNotice, notify, resolveTodos, type Recipient } from './notifications.js';
import { db } from './supabase.js';

type Row = Record<string, unknown>;
export interface Actor {
  id: string;
  name: string;
}
export type ModulePerson = Recipient & { manager: boolean; admin: boolean };

/** Working days without anything new on an accepted candidate's card before the to-do. */
export const STUCK_AFTER = 3;
/** Working days a candidate waits for an answer to their e-mail before the to-do. */
export const ANSWER_AFTER = REPLY_LATE_AFTER;
/** Older e-mails and interviews are left alone (the first run must not dig out history). */
const LOOK_BACK_DAYS = 30;
const DAY_MS = 86_400_000;
const FOOTER = 'Dostajesz tę wiadomość, bo masz dostęp do modułu Recruitment w Intranecie Nutri Partners.';

const cardLink = (id: string) => `/recruitment/${id}`;
const stuckSubject = (id: string) => `recruitment-stuck:${id}`;
const mentionSubject = (id: string) => `recruitment-mention:${id}`;
const replySubject = (id: string) => `recruitment-reply:${id}`;
const rateSubject = (interviewId: string) => `recruitment-rate:${interviewId}`;
/** Subjects made of a candidate's id (they move with the card when two are merged). */
const CARD_SUBJECTS = [(id: string) => `recruitment:${id}`, stuckSubject, mentionSubject, replySubject];

async function rows(query: PromiseLike<{ data: unknown; error: { code?: string } | null }>): Promise<Row[]> {
  const { data, error } = await query;
  // Only the code: Postgres details may quote the row.
  if (error) throw new Error(`query failed (${error.code ?? 'unknown'})`);
  return (data ?? []) as Row[];
}

/** Runs a step that must not fail the change it tells about. */
async function quietly<T>(where: string, step: () => Promise<T>, otherwise: T): Promise<T> {
  try {
    return await step();
  } catch (error) {
    logError(where, error instanceof Error && error.message.startsWith('query failed') ? error : new Error('Telling the team failed'));
    return otherwise;
  }
}

/** Everyone who opens Recruitment (active accounts); `manager` = Recruitment administration given by name. */
async function people(): Promise<ModulePerson[]> {
  const list = await rows(db().from('profiles').select('id, email, full_name, role, apps').is('deactivated_at', null));
  return list
    .map((r) => {
      const who = { role: r.role === 'admin' ? ('admin' as const) : ('user' as const), apps: toApps(r.apps) };
      return { r, who, uses: canUse(who, 'recruitment') || canManageRecruitment(who) };
    })
    .filter((x) => x.uses)
    .map(({ r, who }) => ({
      id: String(r.id),
      email: String(r.email ?? ''),
      name: (r.full_name as string | null)?.trim() || String(r.email ?? ''),
      admin: who.role === 'admin',
      manager: who.apps.includes('recruitment-admin'),
    }));
}

/** Who runs the recruitment day to day: Recruitment administration, or the administrators when nobody has it. */
export function runners(all: ModulePerson[]): ModulePerson[] {
  const managers = all.filter((p) => p.manager);
  return managers.length ? managers : all.filter((p) => p.admin);
}

export const nameFrom = (r: Row) => candidateName({ fullName: (r.full_name as string | null) ?? null, email: (r.email as string | null) ?? null });

// --- a decision: the rating or the status ---------------------------------------------------------------------------

export interface DecisionBefore {
  name: string;
  application: boolean;
  status: CandidateStatus;
  rating: number | null;
  /** Who set the current status or rating (null: nobody, or the Intranet itself). */
  by: string | null;
}

/** The card before a change of its status or rating; read before the change is saved. */
export const decisionBefore = (id: string, what: 'status' | 'rating'): Promise<DecisionBefore | null> =>
  quietly('recruitment.tell.before', async () => {
    const [[card], events] = await Promise.all([
      rows(db().from('recruitment_candidates').select('kind, full_name, email, status, rating').eq('id', id).limit(1)),
      rows(db().from('recruitment_events').select('actor_id, details').eq('candidate_id', id).eq('action', what).order('id', { ascending: false }).limit(50)),
    ]);
    if (!card) return null;
    // The event that set today's value: after a merge the card holds the history of both, so not simply the last one.
    const event = events.find((e) => ((e.details as Row | null)?.[what === 'status' ? 'to' : 'rating'] ?? null) === (card[what] ?? null));
    return { name: nameFrom(card), application: card.kind === 'application', status: card.status as CandidateStatus, rating: (card.rating as number | null) ?? null, by: (event?.actor_id as string | null) ?? null };
  }, null);

const ACCEPTED_STATUSES: readonly CandidateStatus[] = ['interview', 'offer', 'hired'];
const markName = (mark: CandidateMark | null) => (mark ? MARK_LABELS[mark] : 'no rating');

export interface DecisionNotice {
  kind: 'recruitment.accepted' | 'recruitment.changed';
  /** 'all' = everyone in the module but `not`; otherwise one person's id. */
  to: 'all' | string;
  not?: string;
  title: string;
  body: string | null;
}

/** Who hears about a change of the status or rating. Pure. */
export function planDecision(before: DecisionBefore, change: { status: CandidateStatus } | { rating: number | null }, actor: Actor): DecisionNotice[] {
  if (!before.application) return [];
  let title: string;
  let accepted: boolean;
  let had: boolean;
  if ('status' in change) {
    if (change.status === before.status) return [];
    title = `${actor.name} moved ${before.name} to ${STATUS_LABELS[change.status]}`;
    accepted = ACCEPTED_STATUSES.includes(change.status);
    had = true;
  } else {
    const [from, to] = [markOf(before.rating), markOf(change.rating)];
    if (from === to) return [];
    title = to ? `${actor.name} said ${MARK_LABELS[to]} to ${before.name}` : `${actor.name} removed the rating of ${before.name}`;
    accepted = to === 'yes';
    had = from !== null;
  }
  const was = 'status' in change ? STATUS_LABELS[before.status] : markName(markOf(before.rating));
  const other = had && before.by && before.by !== actor.id ? before.by : null;
  return [
    ...(other ? [{ kind: 'recruitment.changed' as const, to: other, title, body: `It changes your decision: ${was}.` }] : []),
    ...(accepted ? [{ kind: 'recruitment.accepted' as const, to: 'all' as const, ...(other ? { not: other } : {}), title, body: null }] : []),
  ];
}

/** Tells about a saved change of the status or rating; `skip` = people who hear about it another way. */
export async function tellDecision(baseUrl: string, id: string, before: DecisionBefore | null, change: { status: CandidateStatus } | { rating: number | null }, actor: Actor, skip: readonly string[] = []): Promise<void> {
  if (!before) return;
  const plan = planDecision(before, change, actor);
  if (!plan.length) return;
  await quietly('recruitment.tell.decision', async () => {
    const all = await people();
    for (const n of plan) {
      const to = all.filter((p) => (n.to === 'all' ? p.id !== n.not : p.id === n.to) && !skip.includes(p.id));
      await notify(baseUrl, { module: 'recruitment', kind: n.kind, to, actorId: actor.id, title: n.title, body: n.body, link: cardLink(id), subject: `recruitment:${id}` });
    }
  }, undefined);
}

/** Something new on the card (also a smaller change, a merge or the candidate's e-mail): it is not forgotten any more. */
export const cardMoved = (id: string, actor: Actor | null) => resolveTodos(stuckSubject(id), actor);

/** Someone worked on the candidate: as above, and the ask for their own opinion is done. */
export async function cardTouched(id: string, actor: Actor): Promise<void> {
  await Promise.all([cardMoved(id, actor), resolveTodos(mentionSubject(id), actor, [actor.id])]);
}

/** Hired or Rejected: nobody waits for an answer or for ratings of the interviews any more (the daily run agrees). */
export async function cardClosed(id: string, actor: Actor): Promise<void> {
  await quietly('recruitment.tell.closed', async () => {
    const interviews = await rows(db().from('recruitment_interviews').select('id').eq('candidate_id', id));
    await Promise.all([resolveTodos(replySubject(id), actor), ...interviews.map((i) => resolveTodos(rateSubject(String(i.id)), actor))]);
  }, undefined);
}

// --- a note ---------------------------------------------------------------------------------------------------------

/** What counts as working on a card (opening a file does not; neither does importing the application). */
const WORK = ['status', 'position', 'rating', 'consent', 'edited', 'file_added', 'note', 'merged', 'mail_sent', 'interview', 'interview_changed', 'interview_cancelled', 'interview_rated'];

/** A new note: the people mentioned get a to-do and an e-mail, the others who worked on the card the bell. */
export async function tellNote(baseUrl: string, id: string, text: string, actor: Actor): Promise<void> {
  await quietly('recruitment.tell.note', async () => {
    const [[card], events, interviews, all] = await Promise.all([
      rows(db().from('recruitment_candidates').select('full_name, email').eq('id', id).limit(1)),
      rows(db().from('recruitment_events').select('actor_id').eq('candidate_id', id).in('action', WORK).not('actor_id', 'is', null).limit(500)),
      rows(db().from('recruitment_interviews').select('id').eq('candidate_id', id)),
      people(),
    ]);
    if (!card) return;
    const guests = interviews.length ? await rows(db().from('recruitment_interview_people').select('user_id').in('interview_id', interviews.map((i) => String(i.id)))) : [];
    const worked = new Set([...events.map((e) => String(e.actor_id)), ...guests.map((g) => String(g.user_id))]);
    const mentioned = mentionedIn(text, all);
    const who = nameFrom(card);
    const common = { module: 'recruitment' as const, actorId: actor.id, link: cardLink(id) };
    // The text stays on the card: a notice says only that it is there.
    await notify(baseUrl, {
      ...common,
      kind: 'recruitment.mention',
      to: all.filter((p) => mentioned.includes(p.id)),
      title: `${actor.name} asks for your opinion on ${who}`,
      body: 'You are mentioned in a note. Rate the candidate or answer with a note.',
      subject: mentionSubject(id),
      email: {
        module: 'Rekrutacja',
        title: `Prośba o opinię: ${who}`,
        lead: `${actor.name} wspomina o Tobie w notatce o kandydacie ${who}.`,
        todo: 'Otwórz kartę, przeczytaj notatkę i oceń kandydata albo odpowiedz notatką.',
        button: 'Otwórz kartę kandydata',
        footer: FOOTER,
      },
    });
    await notify(baseUrl, { ...common, kind: 'recruitment.note', to: all.filter((p) => worked.has(p.id) && !mentioned.includes(p.id)), title: `${actor.name} added a note about ${who}`, subject: `recruitment:${id}` });
  }, undefined);
}

/** An interview was rated or cancelled: the to-do to rate it is done (for one person, or for everyone). */
export const interviewSettled = (interviewId: string, actor: Actor, everyone = false) => resolveTodos(rateSubject(interviewId), actor, everyone ? undefined : [actor.id]);

// --- the card is gone -----------------------------------------------------------------------------------------------

/**
 * A deleted candidate also leaves the notices (they hold the name): those about the card, and the warnings before a
 * deletion that list several names. Called before the card goes, and a failure stops the deletion, so it is repeated.
 */
export async function forgetNotices(id: string, name: string): Promise<void> {
  await rows(db().from('notifications').delete().eq('module', 'recruitment').eq('link', cardLink(id)).select('id'));
  const lists = await rows(db().from('notifications').select('id, body').eq('module', 'recruitment').eq('kind', 'recruitment.retention'));
  const ids = lists.filter((n) => String(n.body ?? '').includes(name)).map((n) => String(n.id));
  if (ids.length) await rows(db().from('notifications').delete().in('id', ids).select('id'));
}

/** Two cards of one person became one: the notices of the removed card lead to the kept one. */
export async function moveNotices(from: string, to: string): Promise<void> {
  await quietly('recruitment.tell.move', async () => {
    for (const subject of CARD_SUBJECTS) await rows(db().from('notifications').update({ subject: subject(to) }).eq('module', 'recruitment').eq('subject', subject(from)).select('id'));
    await rows(db().from('notifications').update({ link: cardLink(to) }).eq('module', 'recruitment').eq('link', cardLink(from)).select('id'));
  }, undefined);
}

// --- the daily run --------------------------------------------------------------------------------------------------

export interface DigestEvent {
  candidateId: string;
  actorId: string;
  action: string;
  details: Row;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const tally = (labels: string[], order: string[]) => order.filter((l) => labels.includes(l)).map((l) => `${labels.filter((x) => x === l).length} ${l}`).join(', ');

/** What one person did, e.g. "18 rated (2 Yes, 3 Maybe, 13 No), 13 Rejected, 2 notes"; the last decision on a card counts. */
export function digestLine(events: DigestEvent[]): string | null {
  const marks = new Map<string, string>();
  const statuses = new Map<string, string>();
  const positions = new Set<string>();
  let notes = 0;
  for (const e of events) {
    if (e.action === 'rating') {
      const mark = markOf((e.details.rating as number | null) ?? null);
      if (mark) marks.set(e.candidateId, MARK_LABELS[mark]);
      else marks.delete(e.candidateId);
    } else if (e.action === 'status' && e.details.byRating) statuses.delete(e.candidateId); // The rating already says it.
    else if (e.action === 'status' && isStatus(e.details.to)) statuses.set(e.candidateId, STATUS_LABELS[e.details.to]);
    else if (e.action === 'position') positions.add(e.candidateId);
    else if (e.action === 'note') notes++;
  }
  const parts = [
    marks.size ? `${marks.size} rated (${tally([...marks.values()], Object.values(MARK_LABELS))})` : '',
    statuses.size ? `status: ${tally([...statuses.values()], Object.values(STATUS_LABELS))}` : '',
    notes ? count(notes, 'note') : '',
    positions.size ? `position set for ${positions.size}` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

/** The morning summary for one person: what the others did (oldest event first), or null when they did nothing. */
export function digestFor(personId: string, events: DigestEvent[], names: ReadonlyMap<string, string>): { title: string; body: string } | null {
  const others = events.filter((e) => e.actorId !== personId);
  const lines: { name: string; line: string; cards: string[] }[] = [];
  for (const actorId of new Set(others.map((e) => e.actorId))) {
    const own = others.filter((e) => e.actorId === actorId);
    const line = digestLine(own);
    if (line) lines.push({ name: names.get(actorId) ?? 'Former user', line, cards: own.map((e) => e.candidateId) });
  }
  if (!lines.length) return null;
  const cards = count(new Set(lines.flatMap((l) => l.cards)).size, 'candidate');
  return lines.length === 1
    ? { title: `${lines[0].name} worked on ${cards}`, body: lines[0].line }
    : { title: `The team worked on ${cards}`, body: lines.map((l) => `${l.name}: ${l.line}`).join('. ') };
}

async function sendDigest(baseUrl: string, all: ModulePerson[], from: string, to: string): Promise<number> {
  // Once a day, also when the run is repeated.
  if ((await rows(db().from('notifications').select('id').eq('module', 'recruitment').eq('kind', 'recruitment.digest').gte('created_at', to).limit(1))).length) return 0;
  const found = await rows(
    db().from('recruitment_events').select('candidate_id, actor_id, action, details').in('action', ['status', 'rating', 'note', 'position']).not('actor_id', 'is', null).gte('created_at', from).lt('created_at', to).order('id').limit(1000),
  );
  if (!found.length) return 0;
  const events = found.map((e): DigestEvent => ({ candidateId: String(e.candidate_id), actorId: String(e.actor_id), action: String(e.action), details: (e.details as Row | null) ?? {} }));
  const names = new Map((await rows(db().from('profiles').select('id, email, full_name').in('id', [...new Set(events.map((e) => e.actorId))]))).map((p) => [String(p.id), (p.full_name as string | null)?.trim() || String(p.email ?? '')]));
  let sent = 0;
  for (const person of all) {
    const text = digestFor(person.id, events, names);
    if (!text) continue;
    await notify(baseUrl, { module: 'recruitment', kind: 'recruitment.digest', to: [person], ...text, link: '/recruitment' });
    sent++;
  }
  return sent;
}

/** The latest notice of these kinds per subject. */
async function lastNotices(kinds: string[], subjects: string[]): Promise<Row[]> {
  if (!subjects.length) return [];
  return rows(db().from('notifications').select('kind, subject, created_at, resolved_at').eq('module', 'recruitment').in('kind', kinds).in('subject', subjects).order('created_at', { ascending: false }).limit(1000));
}

const inChunks = async (ids: string[], size: number, read: (part: string[]) => Promise<Row[]>): Promise<Row[]> => {
  const out: Row[] = [];
  for (let i = 0; i < ids.length; i += size) out.push(...(await read(ids.slice(i, i + size))));
  return out;
};

const later = (a: string, b: string) => (new Date(a).getTime() >= new Date(b).getTime() ? a : b);

/** Accepted (Yes) and open, but nothing new on the card for STUCK_AFTER working days; `latest` = when something last happened. */
export async function stuckCards(today: string, now: Date): Promise<{ card: Row; latest: string }[]> {
  const cards = (await rows(db().from('recruitment_candidates').select('id, full_name, email, status, received_at, last_received_at').eq('kind', 'application').gte('rating', 4).limit(1000))).filter((c) => !isClosedStatus(c.status as CandidateStatus));
  const ids = cards.map((c) => String(c.id));
  const [events, interviews] = await Promise.all([
    inChunks(ids, 40, (part) => rows(db().from('recruitment_events').select('candidate_id, created_at').in('candidate_id', part).in('action', [...WORK, 'mail_received', 'candidate_answer']).order('created_at', { ascending: false }).limit(1000))),
    inChunks(ids, 100, (part) => rows(db().from('recruitment_interviews').select('candidate_id, ends_at').in('candidate_id', part).eq('status', 'scheduled'))),
  ]);
  const latest = new Map(cards.map((c) => [String(c.id), String(c.last_received_at ?? c.received_at)]));
  for (const e of events) latest.set(String(e.candidate_id), later(latest.get(String(e.candidate_id))!, String(e.created_at)));
  // An interview still ahead is the next step, so its end counts as the latest thing that happened.
  for (const i of interviews) latest.set(String(i.candidate_id), later(latest.get(String(i.candidate_id))!, String(i.ends_at)));
  return cards.map((card) => ({ card, latest: latest.get(String(card.id))! })).filter((c) => new Date(c.latest) < now && workingDaysSince(c.latest, today) >= STUCK_AFTER);
}

/** The accepted candidates nobody moves on: told once, until something happens. */
async function remindStuck(baseUrl: string, all: ModulePerson[], today: string, now: Date): Promise<number> {
  const found = await stuckCards(today, now);
  const latest = new Map(found.map((c) => [String(c.card.id), c.latest]));
  const quiet = found.map((c) => c.card);
  const told = await inChunks(quiet.map((c) => stuckSubject(String(c.id))), 100, (part) => lastNotices(['recruitment.stuck'], part));
  const due = quiet.filter((c) => !told.some((n) => n.subject === stuckSubject(String(c.id)) && new Date(String(n.created_at)) > new Date(latest.get(String(c.id))!)));
  if (!due.length) return 0;
  const to = runners(all);
  for (const c of due) {
    const id = String(c.id);
    await resolveTodos(stuckSubject(id), null);
    await notify(baseUrl, {
      module: 'recruitment',
      kind: 'recruitment.stuck',
      to,
      title: `${nameFrom(c)} is accepted, but nothing happens`,
      body: `Rated Yes, status ${STATUS_LABELS[c.status as CandidateStatus]}. No news for ${workingDaysSince(latest.get(id)!, today)} working days.`,
      link: cardLink(id),
      subject: stuckSubject(id),
    });
  }
  // One e-mail about all of them.
  const one = due.length === 1;
  await mailNotice(baseUrl, {
    module: 'recruitment',
    to,
    link: one ? cardLink(String(due[0].id)) : '/recruitment?rating=yes',
    email: {
      module: 'Rekrutacja',
      title: one ? `Kandydat czeka na następny krok: ${nameFrom(due[0])}` : `Kandydaci czekają na następny krok (${due.length})`,
      lead: `${one ? 'Ten kandydat ma' : 'Ci kandydaci mają'} ocenę Yes, ale od co najmniej ${STUCK_AFTER} dni roboczych nic się nie dzieje.`,
      todo: 'Zaproś na rozmowę, napisz do kandydata albo zmień status na karcie.',
      sections: [{ title: one ? 'Kandydat' : 'Kandydaci', tone: 'amber', rows: due.slice(0, 20).map((c) => ({ title: nameFrom(c), url: new URL(cardLink(String(c.id)), baseUrl).toString(), text: `Status: ${STATUS_LABELS[c.status as CandidateStatus]}` })), note: due.length > 20 ? `I jeszcze ${due.length - 20}.` : null }],
      button: one ? 'Otwórz kartę kandydata' : 'Otwórz listę kandydatów',
      footer: 'Dostajesz tę wiadomość, bo prowadzisz rekrutację w Intranecie.',
    },
  });
  return due.length;
}

/** Interviews that ended before today: the participants (with Recruitment) who have not rated them, once. */
async function remindRatings(baseUrl: string, all: ModulePerson[], startOfToday: string, now: Date): Promise<number> {
  const since = new Date(now.getTime() - LOOK_BACK_DAYS * DAY_MS).toISOString();
  const interviews = await rows(db().from('recruitment_interviews').select('id, candidate_id, starts_at, ends_at').eq('status', 'scheduled').gte('ends_at', since).lt('ends_at', startOfToday).limit(500));
  if (!interviews.length) return 0;
  const ids = interviews.map((i) => String(i.id));
  const [guests, cards, told] = await Promise.all([
    inChunks(ids, 100, (part) => rows(db().from('recruitment_interview_people').select('interview_id, user_id').in('interview_id', part).is('rated_at', null))),
    inChunks([...new Set(interviews.map((i) => String(i.candidate_id)))], 100, (part) => rows(db().from('recruitment_candidates').select('id, full_name, email, status').in('id', part))),
    inChunks(ids.map(rateSubject), 100, (part) => lastNotices(['recruitment.rate'], part)),
  ]);
  let sent = 0;
  for (const i of interviews) {
    const id = String(i.id);
    const card = cards.find((c) => c.id === i.candidate_id);
    if (!card || isClosedStatus(card.status as CandidateStatus) || told.some((n) => n.subject === rateSubject(id))) continue;
    const to = all.filter((p) => guests.some((g) => g.interview_id === i.id && g.user_id === p.id));
    if (!to.length) continue;
    const who = nameFrom(card);
    const when = whenInPolish({ allDay: false, start: String(i.starts_at), end: String(i.ends_at) });
    await notify(baseUrl, {
      module: 'recruitment',
      kind: 'recruitment.rate',
      to,
      title: `Rate the interview with ${who}`,
      body: 'You took part in it. Your rating helps to decide.',
      link: cardLink(String(card.id)),
      subject: rateSubject(id),
      email: {
        module: 'Rekrutacja',
        title: `Oceń rozmowę: ${who}`,
        lead: `Rozmowa z kandydatem ${who} już się odbyła, a Twojej oceny jeszcze nie ma.`,
        todo: 'Otwórz kartę i w części „Interviews” zaznacz ocenę. Możesz dodać krótki komentarz.',
        details: [['Kiedy', when]],
        button: 'Oceń rozmowę',
        footer: 'Dostajesz tę wiadomość, bo ta rozmowa miała Cię wśród uczestników.',
      },
    });
    sent++;
  }
  return sent;
}

/**
 * Open candidates whose last e-mail (of the last LOOK_BACK_DAYS) has no answer for `after` working days: no e-mail from
 * us, no interview set and the to-do not ticked off. `notices` = those about their e-mails, the newest first.
 */
export async function unansweredCards(today: string, now: Date, after = ANSWER_AFTER): Promise<{ card: Row; mail: Row; notices: Row[] }[]> {
  const since = new Date(now.getTime() - LOOK_BACK_DAYS * DAY_MS).toISOString();
  const recent = await rows(db().from('recruitment_messages').select('candidate_id, direction, subject, sent_at, sent_by').gte('sent_at', since).order('sent_at', { ascending: false }).limit(1000));
  const last = new Map<string, Row>();
  for (const m of recent) if (!last.has(String(m.candidate_id))) last.set(String(m.candidate_id), m);
  const waiting = [...last].filter(([, m]) => m.direction === 'in' && workingDaysSince(String(m.sent_at), today) >= after).map(([id]) => id);
  if (!waiting.length) return [];
  const [cards, events, notices] = await Promise.all([
    inChunks(waiting, 100, (part) => rows(db().from('recruitment_candidates').select('id, kind, full_name, email, status').in('id', part))),
    inChunks(waiting, 100, (part) => rows(db().from('recruitment_events').select('candidate_id, created_at').in('candidate_id', part).in('action', ['interview', 'interview_changed']).gte('created_at', since))),
    inChunks(waiting.map(replySubject), 100, (part) => lastNotices(['recruitment.reply', 'recruitment.unanswered'], part)),
  ]);
  const out: { card: Row; mail: Row; notices: Row[] }[] = [];
  for (const id of waiting) {
    const mail = last.get(id)!;
    const card = cards.find((c) => c.id === id);
    if (card?.kind !== 'application' || isClosedStatus(card.status as CandidateStatus)) continue;
    const since = (iso: unknown) => new Date(String(iso)) > new Date(String(mail.sent_at));
    // Answered another way: an interview was set, or someone ticked the to-do off. The reminder takes the place of the
    // to-do about the reply (and closes it), so only the newest kind says whether it was ticked off.
    if (events.some((e) => e.candidate_id === id && since(e.created_at))) continue;
    const own = notices.filter((n) => n.subject === replySubject(id) && since(n.created_at));
    const reminders = own.filter((n) => n.kind === 'recruitment.unanswered');
    if ((reminders.length ? reminders : own).some((n) => n.resolved_at)) continue;
    out.push({ card, mail, notices: own });
  }
  return out;
}

/** A candidate's e-mail nobody answered for ANSWER_AFTER working days: those who wrote to them and the administration, once. */
async function remindAnswers(baseUrl: string, all: ModulePerson[], today: string, now: Date): Promise<number> {
  const due = (await unansweredCards(today, now)).filter((w) => !w.notices.some((n) => n.kind === 'recruitment.unanswered'));
  if (!due.length) return 0;
  const writers = await inChunks(due.map((w) => String(w.card.id)), 100, (part) => rows(db().from('recruitment_messages').select('candidate_id, sent_by').in('candidate_id', part).eq('direction', 'out').not('sent_by', 'is', null)));
  let sent = 0;
  for (const { card, mail } of due) {
    const id = String(card.id);
    const wrote = new Set(writers.filter((w) => w.candidate_id === id).map((w) => String(w.sent_by)));
    const admins = new Set(runners(all).map((p) => p.id));
    const who = nameFrom(card);
    const days = workingDaysSince(String(mail.sent_at), today);
    // It takes the place of the to-do about the reply itself.
    await resolveTodos(replySubject(id), null);
    await notify(baseUrl, {
      module: 'recruitment',
      kind: 'recruitment.unanswered',
      to: all.filter((p) => wrote.has(p.id) || admins.has(p.id)),
      title: `${who} still waits for an answer`,
      body: `Wrote ${days} working days ago: "${String(mail.subject)}".`,
      link: cardLink(id),
      subject: replySubject(id),
      email: {
        module: 'Rekrutacja',
        title: `Kandydat czeka na odpowiedź: ${who}`,
        lead: `Kandydat ${who} napisał na join@ i od ${days} dni roboczych nie ma od nas odpowiedzi.`,
        todo: 'Odpowiedz z karty kandydata. Jeśli odpowiedź poszła inną drogą, odhacz sprawę w dzwonku.',
        details: [['Temat', String(mail.subject)]],
        button: 'Otwórz kartę kandydata',
        footer: FOOTER,
      },
    });
    sent++;
  }
  return sent;
}

/**
 * The daily run on working days (api/_lib/daily.ts). `since` is the start of the last working day and `startOfToday` of
 * this one (timestamps), so Monday's summary has Friday and the weekend. Returns how many notices went out.
 */
export async function remindRecruitment(baseUrl: string, today: string, since: string, startOfToday: string, now = new Date()): Promise<number> {
  const all = await people();
  const steps = [
    await quietly('daily.recruitment.digest', () => sendDigest(baseUrl, all, since, startOfToday), 0),
    await quietly('daily.recruitment.stuck', () => remindStuck(baseUrl, all, today, now), 0),
    await quietly('daily.recruitment.rate', () => remindRatings(baseUrl, all, startOfToday, now), 0),
    await quietly('daily.recruitment.answer', () => remindAnswers(baseUrl, all, today, now), 0),
  ];
  return steps.reduce((a, b) => a + b, 0);
}
