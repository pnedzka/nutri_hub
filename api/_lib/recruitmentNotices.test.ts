import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
interface Sent { kind: string; to: { id: string }[]; actorId?: string; title: string; body?: string | null; subject?: string; email?: Row }
const sent: Sent[] = [];
const mailed: Row[] = [];
const resolved: unknown[][] = [];

/** Just enough of the Supabase client; order() sorts, like the real one. */
function from(table: string) {
  const rows = (tables[table] ??= []);
  const filters: ((r: Row) => boolean)[] = [];
  let act: 'delete' | Row | null = null;
  let sort: [string, boolean] | null = null;
  const t = (v: unknown) => (typeof v === 'number' ? v : new Date(String(v)).getTime());
  const q = {
    select: () => q,
    limit: () => q,
    order: (k: string, o?: { ascending: boolean }) => ((sort = [k, o?.ascending !== false]), q),
    eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
    is: (k: string, v: unknown) => (filters.push((r) => (r[k] ?? null) === v), q),
    in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
    not: (k: string) => (filters.push((r) => r[k] != null), q),
    gte: (k: string, v: unknown) => (filters.push((r) => r[k] != null && t(r[k]) >= t(v)), q),
    lt: (k: string, v: unknown) => (filters.push((r) => t(r[k]) < t(v)), q),
    delete: () => ((act = 'delete'), q),
    update: (v: Row) => ((act = v), q),
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(ok),
  };
  function run() {
    const hit = rows.filter((r) => filters.every((f) => f(r)));
    if (act === 'delete') tables[table] = rows.filter((r) => !hit.includes(r));
    else if (act) hit.forEach((r) => Object.assign(r, act));
    if (sort) hit.sort((a, b) => (t(a[sort![0]]) - t(b[sort![0]])) * (sort![1] ? 1 : -1));
    return hit;
  }
  return q;
}
vi.mock('./supabase.js', () => ({ db: () => ({ from }) }));
vi.mock('./notifications.js', () => ({
  notify: async (_: string, n: Sent) => {
    const to = n.to.filter((p) => p.id !== n.actorId);
    if (to.length) sent.push({ ...n, to });
  },
  mailNotice: async (_: string, n: Row) => void mailed.push(n),
  resolveTodos: async (...a: unknown[]) => void resolved.push(a),
}));
const logError = vi.fn();
vi.mock('./monitoring.js', () => ({ logError: (...a: unknown[]) => logError(...a) }));

const { cardClosed, decisionBefore, digestFor, forgetNotices, moveNotices, planDecision, remindRecruitment, tellDecision, tellNote, unansweredCards } = await import('./recruitmentNotices');

const ADA = { id: 'ada', name: 'Ada Admin' };
const HUB = 'https://hub.test';
const NOW = new Date('2027-01-15T06:00:00Z'); // a Friday
const daily = () => remindRecruitment(HUB, '2027-01-15', '2027-01-13T23:00:00Z', '2027-01-14T23:00:00Z', NOW);
const of = (kind: string) => sent.filter((n) => n.kind === `recruitment.${kind}`).map((n) => ({ to: n.to.map((p) => p.id), title: n.title }));
const card = (id: string, more: Row = {}): Row => ({ id, kind: 'application', full_name: `Kandydat ${id}`, email: null, status: 'screening', rating: null, received_at: '2027-01-04T10:00:00Z', last_received_at: null, ...more });
let eventId = 0;
const event = (candidate_id: string, actor_id: string | null, action: string, created_at: string, details: Row = {}): Row => ({ id: ++eventId, candidate_id, actor_id, action, details, created_at });

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  for (const list of [sent, mailed, resolved]) list.length = 0;
  logError.mockReset();
  tables.profiles = [
    { id: 'ada', email: 'ada@x.test', full_name: 'Ada Admin', role: 'admin', apps: [], deactivated_at: null },
    { id: 'max', email: 'max@x.test', full_name: 'Max Manager', role: 'user', apps: ['recruitment', 'recruitment-admin'], deactivated_at: null },
    { id: 'uma', email: 'uma@x.test', full_name: 'Uma User', role: 'user', apps: ['recruitment'], deactivated_at: null },
    { id: 'tom', email: 'tom@x.test', full_name: 'Tom Trader', role: 'user', apps: ['news'], deactivated_at: null },
    { id: 'old', email: 'old@x.test', full_name: 'Old Left', role: 'user', apps: ['recruitment'], deactivated_at: '2026-01-01' },
  ];
});

describe('decisions', () => {
  const before = { name: 'Jan', application: true, status: 'new' as const, rating: null, by: null };
  it('an acceptance goes to everyone, the rest only to whoever decided before', () => {
    expect(planDecision(before, { rating: 5 }, ADA)).toMatchObject([{ kind: 'recruitment.accepted', to: 'all', title: 'Ada Admin said Yes to Jan' }]);
    expect(planDecision(before, { rating: 1 }, ADA)).toEqual([]);
    expect(planDecision({ ...before, rating: 5, by: 'uma' }, { rating: 1 }, ADA)).toMatchObject([{ kind: 'recruitment.changed', to: 'uma', body: 'It changes your decision: Yes.' }]);
    expect(planDecision({ ...before, status: 'rejected', by: 'uma' }, { status: 'interview' }, ADA)).toMatchObject([{ kind: 'recruitment.changed', to: 'uma' }, { kind: 'recruitment.accepted', not: 'uma' }]);
  });
  it('says nothing when nothing changed, about own decisions and about other mail', () => {
    expect(planDecision({ ...before, rating: 4, by: 'uma' }, { rating: 5 }, ADA)).toEqual([]);
    expect(planDecision({ ...before, rating: 3, by: 'ada' }, { rating: 1 }, ADA)).toEqual([]);
    expect(planDecision({ ...before, application: false }, { rating: 5 }, ADA)).toEqual([]);
  });
  it('after a merge, the decision belongs to whoever set the value the card has', async () => {
    tables.recruitment_candidates = [card('c1', { rating: 5 })];
    tables.recruitment_events = [event('c1', 'uma', 'rating', '2027-01-05T10:00:00Z', { rating: 5 }), event('c1', 'max', 'rating', '2027-01-06T10:00:00Z', { rating: 1 })];
    expect((await decisionBefore('c1', 'rating'))?.by).toBe('uma');
  });
  it('closing a card ends the to-dos about answers and ratings', async () => {
    tables.recruitment_interviews = [{ id: 'i1', candidate_id: 'c1' }];
    await cardClosed('c1', ADA);
    expect(resolved.map((r) => r[0])).toEqual(['recruitment-reply:c1', 'recruitment-rate:i1']);
  });
  it('reaches active people with the module, without the author', async () => {
    tables.recruitment_candidates = [card('c1')];
    const read = await decisionBefore('c1', 'rating');
    await tellDecision(HUB, 'c1', read, { rating: 5 }, ADA, ['max']);
    expect(of('accepted')).toEqual([{ to: ['uma'], title: 'Ada Admin said Yes to Kandydat c1' }]);
  });
});

describe('notes', () => {
  it('asks the mentioned person and tells the others who worked on the card, never with the text', async () => {
    tables.recruitment_candidates = [card('c1')];
    tables.recruitment_events = [event('c1', 'uma', 'rating', '2027-01-05T10:00:00Z'), event('c1', 'max', 'file_opened', '2027-01-05T10:00:00Z'), event('c1', 'tom', 'interview_rated', '2027-01-05T10:00:00Z')];
    await tellNote(HUB, 'c1', '@Max sekretna treść', ADA);
    expect(of('mention').map((n) => n.to)).toEqual([['max']]);
    expect(of('note').map((n) => n.to)).toEqual([['uma']]);
    expect(JSON.stringify(sent)).not.toContain('sekretna');
  });
});

describe('the daily run', () => {
  it('sums up what the others did, once a day', async () => {
    tables.recruitment_events = [
      event('c1', 'uma', 'rating', '2027-01-14T10:00:00Z', { rating: 1 }),
      event('c1', 'uma', 'rating', '2027-01-14T10:01:00Z', { rating: 5 }),
      event('c2', 'uma', 'rating', '2027-01-14T10:02:00Z', { rating: 1 }),
      event('c2', 'uma', 'status', '2027-01-14T10:03:00Z', { to: 'rejected' }),
      event('c1', 'uma', 'status', '2027-01-14T10:04:00Z', { to: 'screening', byRating: true }),
      event('c3', 'uma', 'note', '2027-01-13T10:00:00Z'),
    ];
    await daily();
    expect(sent.map((n) => [n.to[0].id, n.title, n.body])).toEqual(['ada', 'max'].map((id) => [id, 'Uma User worked on 2 candidates', '2 rated (1 Yes, 1 No), status: 1 Rejected']));
    tables.notifications = [{ id: 1, module: 'recruitment', kind: 'recruitment.digest', created_at: '2027-01-15T06:00:00Z' }];
    sent.length = 0;
    await daily();
    expect(sent).toEqual([]);
  });
  it('names each person when several worked, and leaves out the reader', () => {
    const events = [{ candidateId: 'c1', actorId: 'ada', action: 'note', details: {} }, { candidateId: 'c1', actorId: 'max', action: 'position', details: {} }];
    const names = new Map([['ada', 'Ada'], ['max', 'Max']]);
    expect(digestFor('uma', events, names)).toEqual({ title: 'The team worked on 1 candidate', body: 'Ada: 1 note. Max: position set for 1' });
    expect(digestFor('ada', events, names)?.title).toBe('Max worked on 1 candidate');
    expect(digestFor('ada', events.slice(0, 1), names)).toBeNull();
  });
  it('an accepted candidate nobody moves on: once, until something happens', async () => {
    tables.recruitment_candidates = [card('quiet', { rating: 5 }), card('fresh', { rating: 5 }), card('ahead', { rating: 5 }), card('closed', { rating: 5, status: 'rejected' }), card('maybe', { rating: 3 })];
    tables.recruitment_events = [event('quiet', 'uma', 'rating', '2027-01-12T10:00:00Z'), event('quiet', 'uma', 'file_opened', '2027-01-14T10:00:00Z'), event('fresh', 'uma', 'note', '2027-01-13T10:00:00Z')];
    tables.recruitment_interviews = [{ id: 'i', candidate_id: 'ahead', status: 'scheduled', starts_at: '2027-01-20T10:00:00Z', ends_at: '2027-01-20T11:00:00Z' }];
    await daily();
    expect(of('stuck')).toEqual([{ to: ['max'], title: 'Kandydat quiet is accepted, but nothing happens' }]);
    expect(mailed).toHaveLength(1);
    sent.length = 0;
    tables.notifications = [{ module: 'recruitment', kind: 'recruitment.stuck', subject: 'recruitment-stuck:quiet', created_at: '2027-01-14T06:00:00Z' }];
    await daily();
    expect(of('stuck')).toEqual([]);
  });
  it('an interview without a rating: the participants with Recruitment, once', async () => {
    tables.recruitment_candidates = [card('c1', { status: 'interview' })];
    tables.recruitment_interviews = [
      { id: 'i1', candidate_id: 'c1', status: 'scheduled', starts_at: '2027-01-14T10:00:00Z', ends_at: '2027-01-14T11:00:00Z' },
      { id: 'i2', candidate_id: 'c1', status: 'cancelled', starts_at: '2027-01-14T10:00:00Z', ends_at: '2027-01-14T11:00:00Z' },
    ];
    tables.recruitment_interview_people = [{ interview_id: 'i1', user_id: 'uma', rated_at: null }, { interview_id: 'i1', user_id: 'ada', rated_at: '2027-01-14T12:00:00Z' }, { interview_id: 'i1', user_id: 'tom', rated_at: null }, { interview_id: 'i2', user_id: 'max', rated_at: null }];
    await daily();
    expect(of('rate')).toEqual([{ to: ['uma'], title: 'Rate the interview with Kandydat c1' }]);
    sent.length = 0;
    tables.notifications = [{ module: 'recruitment', kind: 'recruitment.rate', subject: 'recruitment-rate:i1', created_at: '2027-01-15T06:00:00Z' }];
    await daily();
    expect(of('rate')).toEqual([]);
  });
  it('an e-mail without an answer: whoever wrote to them and the administration', async () => {
    tables.recruitment_candidates = [card('waits'), card('answered'), card('ticked'), card('invited'), card('offer', { kind: 'other' })];
    const mail = (candidate_id: string, direction: string, sent_at: string, sent_by: string | null = null) => ({ candidate_id, direction, sent_at, sent_by, subject: 'Pytanie' });
    tables.recruitment_messages = ['waits', 'answered', 'ticked', 'invited', 'offer'].flatMap((id) => [mail(id, 'out', '2027-01-11T10:00:00Z', 'uma'), mail(id, 'in', '2027-01-13T10:00:00Z')]);
    tables.recruitment_messages.push(mail('answered', 'out', '2027-01-14T10:00:00Z', 'uma'));
    tables.recruitment_events = [event('invited', 'uma', 'interview', '2027-01-13T12:00:00Z')];
    tables.notifications = [
      { module: 'recruitment', kind: 'recruitment.reply', subject: 'recruitment-reply:ticked', created_at: '2027-01-13T10:05:00Z', resolved_at: '2027-01-13T11:00:00Z' },
      { module: 'recruitment', kind: 'recruitment.reply', subject: 'recruitment-reply:waits', created_at: '2027-01-13T10:05:00Z', resolved_at: null },
    ];
    await daily();
    expect(of('unanswered')).toEqual([{ to: ['max', 'uma'], title: 'Kandydat waits still waits for an answer' }]);
    expect(resolved).toContainEqual(['recruitment-reply:waits', null]);
  });
  it('AI Assistant still sees who waits after the reminder went out, until someone ticks it off', async () => {
    tables.recruitment_candidates = [card('waits')];
    tables.recruitment_messages = [{ candidate_id: 'waits', direction: 'in', sent_at: '2027-01-13T10:00:00Z', sent_by: null, subject: 'Pytanie' }];
    const reminder: Row = { module: 'recruitment', kind: 'recruitment.unanswered', subject: 'recruitment-reply:waits', created_at: '2027-01-15T06:00:00Z', resolved_at: null };
    tables.notifications = [{ module: 'recruitment', kind: 'recruitment.reply', subject: 'recruitment-reply:waits', created_at: '2027-01-13T10:05:00Z', resolved_at: '2027-01-15T06:00:00Z' }, reminder];
    expect((await unansweredCards('2027-01-15', NOW, 0)).map((w) => w.card.id)).toEqual(['waits']);
    await daily();
    expect(of('unanswered')).toEqual([]);
    reminder.resolved_at = '2027-01-15T09:00:00Z';
    expect(await unansweredCards('2027-01-15', NOW, 0)).toEqual([]);
  });
  it('one step that fails does not stop the others, and the log has no names', async () => {
    tables.recruitment_events = [event('c1', 'uma', 'rating', 'not a date', { rating: 5 })];
    tables.recruitment_candidates = [card('Jan', { rating: 5, received_at: 'broken' })];
    await daily();
    expect(JSON.stringify(logError.mock.calls)).not.toContain('Jan');
  });
});

it('notices follow a merged card and disappear with a deleted one', async () => {
  tables.notifications = [{ id: 1, module: 'recruitment', link: '/recruitment/a', subject: 'recruitment-reply:a' }, { id: 2, module: 'news', link: '/news/a', subject: null }];
  await moveNotices('a', 'b');
  expect(tables.notifications[0]).toMatchObject({ link: '/recruitment/b', subject: 'recruitment-reply:b' });
  tables.notifications.push({ id: '3', module: 'recruitment', kind: 'recruitment.retention', link: '/recruitment', body: 'Jan Testowy, Ewa Próbna. The time' }, { id: '4', module: 'recruitment', kind: 'recruitment.retention', link: '/recruitment', body: 'Ewa Próbna. The time' });
  await forgetNotices('b', 'Jan Testowy');
  expect(tables.notifications.map((n) => n.id)).toEqual([2, '4']);
});
