import { describe, expect, it, vi } from 'vitest';
import { awayPlan, autoresponderBody, dhostingConfig, isCompanyMailbox, refusal, setAutoresponder } from './awayMail';
import { awayProblem, awayTarget, defaultAwayMessage } from '../../shared/awayMail';

const row = (id: string, start: string, end: string, status = 'approved', state: 'set' | 'failed' | 'off' | null = null) => ({
  id, start, end, status, state, createdAt: `2026-12-01T0${id.length}:00:00Z`, message: `reply ${id}`,
});

describe('out-of-office plan (one reply per mailbox)', () => {
  it('sets the earliest approved leave that has not ended', () => {
    const plan = awayPlan([row('b', '2026-12-28', '2026-12-31'), row('a', '2026-12-20', '2026-12-23'), row('p', '2026-12-15', '2026-12-16', 'pending')], '2026-12-13');
    expect(plan.set?.id).toBe('a');
    expect(plan.switchOff).toBe(false);
  });
  it('does nothing when the right reply is already set', () => {
    expect(awayPlan([row('a', '2026-12-20', '2026-12-23', 'approved', 'set')], '2026-12-13')).toEqual({ set: null, switchOff: false, markOff: [] });
  });
  it('switches off when the approved leave with the reply was cancelled before it ended', () => {
    const plan = awayPlan([row('a', '2026-12-20', '2026-12-23', 'cancelled', 'set')], '2026-12-21');
    expect(plan).toEqual({ set: null, switchOff: true, markOff: ['a'] });
  });
  it('leaves the mailbox alone when the leave ended (the mail server stopped the reply), and moves to the next leave', () => {
    expect(awayPlan([row('a', '2026-12-01', '2026-12-05', 'approved', 'set')], '2026-12-13')).toEqual({ set: null, switchOff: false, markOff: ['a'] });
    const plan = awayPlan([row('a', '2026-12-01', '2026-12-05', 'approved', 'set'), row('bb', '2026-12-20', '2026-12-22')], '2026-12-13');
    expect(plan.set?.id).toBe('bb');
    expect(plan.markOff).toEqual(['a']);
  });
  it('an earlier leave approved later takes the mailbox over; the later one is set again after it', () => {
    const plan = awayPlan([row('late', '2026-12-28', '2026-12-31', 'approved', 'set'), row('soon', '2026-12-15', '2026-12-16')], '2026-12-13');
    expect(plan.set?.id).toBe('soon');
    expect(plan.markOff).toEqual(['late']);
  });
  it('tries a failed reply again', () => {
    expect(awayPlan([row('a', '2026-12-20', '2026-12-23', 'approved', 'failed')], '2026-12-13').set?.id).toBe('a');
  });
  it('awayTarget ignores leave that has ended', () => {
    expect(awayTarget([{ start: '2026-12-01', end: '2026-12-02', createdAt: '' }], '2026-12-13')).toBeNull();
  });
});

describe('dhosting API', () => {
  it('works only in production with the API account', () => {
    expect(dhostingConfig({ DHOSTING_API_USER: 'api_x', DHOSTING_API_PASSWORD: 'p', VERCEL_ENV: 'preview' })).toBeNull();
    expect(dhostingConfig({ DHOSTING_API_USER: 'api_x', VERCEL_ENV: 'production' })).toBeNull();
    expect(dhostingConfig({ DHOSTING_API_USER: 'api_x', DHOSTING_API_PASSWORD: 'p', VERCEL_ENV: 'production' })).toEqual({ url: 'https://api.dhosting.pl', user: 'api_x', password: 'p' });
  });
  it('sends the dates of the leave, the whole days', () => {
    expect(autoresponderBody('a@nutripartners.co', { start: '2026-12-20', end: '2026-12-23', message: 'Hi' })).toEqual({
      MailboxName: 'a@nutripartners.co', Status: true, Subject: 'Out of office / Nieobecność', Content: 'Hi', DateFrom: '2026-12-20 00:00', DateTo: '2026-12-23 23:59',
    });
    expect(autoresponderBody('a@nutripartners.co', null)).toEqual({ MailboxName: 'a@nutripartners.co', Status: false });
  });
  it('calls POST /email/setAutoresponder with Basic auth and fails on an error status', async () => {
    const fetcher = vi.fn(async () => new Response('{}', { status: 200 }));
    await setAutoresponder({ url: 'https://api.dhosting.pl', user: 'u', password: 'p' }, { MailboxName: 'a@x.co', Status: false }, fetcher as unknown as typeof fetch);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.dhosting.pl/email/setAutoresponder');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from('u:p').toString('base64')}`);
    const failing = vi.fn(async () => new Response('no', { status: 401 }));
    await expect(setAutoresponder({ url: 'x', user: 'u', password: 'p' }, { MailboxName: 'a', Status: false }, failing as unknown as typeof fetch)).rejects.toThrow('HTTP 401');
    expect(failing).toHaveBeenCalledTimes(1);
  });
  it('tries PUT when POST is refused as a method, and names both refusals', async () => {
    const config = { url: 'x', user: 'u', password: 'p' };
    const methods: unknown[] = [];
    const putOnly = async (_: string, init: RequestInit) => (methods.push(init.method), new Response('{}', { status: init.method === 'PUT' ? 200 : 405 }));
    await setAutoresponder(config, { MailboxName: 'a', Status: false }, putOnly as unknown as typeof fetch);
    expect(methods).toEqual(['POST', 'PUT']);
    const never = async () => new Response('<html>', { status: 403 });
    await expect(setAutoresponder(config, { MailboxName: 'a', Status: false }, never as unknown as typeof fetch)).rejects.toThrow('POST HTTP 403, not JSON; PUT HTTP 403, not JSON');
  });
  it('logs the error code of dhosting, never its text', () => {
    expect(refusal(400, '{"Code":120450,"Message":"a@x.co"}')).toBe('HTTP 400, code 120450');
  });
  it('only company mailboxes', () => {
    expect(isCompanyMailbox('a.b@nutripartners.co')).toBe(true);
    expect(isCompanyMailbox('a.b@gmail.com')).toBe(false);
  });
});

describe('the reply and its rules', () => {
  it('suggests Polish and English with the colleague', () => {
    const text = defaultAwayMessage({ name: 'Anna Nowak', end: '2026-12-23', delegate: { name: 'Tom Trader', email: 't.trader@nutripartners.co' } });
    expect(text).toContain('do 23 grudnia 2026 włącznie');
    expect(text).toContain('until 23 December 2026');
    expect(text).toContain('Tom Trader, t.trader@nutripartners.co');
    expect(text).toContain('Anna Nowak');
    expect(defaultAwayMessage({ name: 'A', end: '2026-12-23' })).toContain('Odpowiem po powrocie.');
  });
  it('checks the request', () => {
    const ok = { type: 'vacation' as const, autoReply: true, message: 'x', delegateId: 'd', ownerId: 'o' };
    expect(awayProblem(ok)).toBeNull();
    expect(awayProblem({ ...ok, type: 'remote_work' })).toMatch(/Remote work/);
    expect(awayProblem({ ...ok, delegateId: 'o' })).toMatch(/not yourself/);
    expect(awayProblem({ ...ok, message: ' ' })).toMatch(/Write/);
    expect(awayProblem({ ...ok, autoReply: false, message: null, delegateId: null })).toBeNull();
  });
});

import { awayReplyFailed, delegateChosen } from './leaveNotices';

describe('L14: the reply could not be set', () => {
  it('tells the person by e-mail and the other administrators in the bell', () => {
    const owner = { id: 'o', email: 'o@x.co', name: 'Olga Owner' };
    const [own, admins] = awayReplyFailed({ start: '2026-12-28', end: '2026-12-31' }, owner, [owner, { id: 'a', email: 'a@x.co', name: 'Ada Admin' }]);
    expect(own.to).toEqual([owner]);
    expect(own.email?.lead).toContain('28 grudnia 2026 – 31 grudnia 2026');
    expect(admins.to.map((p) => p.id)).toEqual(['a']);
    expect(admins.email).toBeUndefined();
  });
});

describe('L13: the colleague who takes over the e-mails', () => {
  const owner = { id: 'o', email: 'o@nutripartners.co', name: 'Olga Owner' };
  const delegate = { id: 'd', email: 'd@nutripartners.co', name: 'Dan Delegate' };
  const facts = { type: 'vacation' as const, start: '2026-12-20', end: '2026-12-23', halfDay: false, days: 2 };
  it('gets the bell and an e-mail when the leave is approved', () => {
    const [notice] = delegateChosen(facts, owner, delegate, 'm', { autoReply: true });
    expect(notice.to).toEqual([delegate]);
    expect(notice.email?.todo).toContain('automatyczną odpowiedź');
    expect(delegateChosen(facts, owner, delegate, 'm', { autoReply: false })[0].email?.todo).not.toContain('automatyczną');
  });
  it('only the bell when approved leave is cancelled', () => {
    const [notice] = delegateChosen(facts, owner, delegate, 'm', { autoReply: true, cancelled: true });
    expect(notice.kind).toBe('leave.delegate_cancelled');
    expect(notice.email).toBeUndefined();
  });
});

import { forwardRows, writesForwards } from './awayMail';

describe('forwarding to the colleague (n8n, nutri-central-db)', () => {
  const people = new Map([['d', { name: 'Dan Delegate', email: 'd@nutripartners.co' }]]);
  it('only approved leave with a colleague that has not ended', () => {
    const rows = forwardRows({ name: 'Olga' }, [
      { id: '1', status: 'approved', start: '2026-12-20', end: '2026-12-23', delegateId: 'd' },
      { id: '2', status: 'pending', start: '2026-12-27', end: '2026-12-28', delegateId: 'd' },
      { id: '3', status: 'approved', start: '2026-12-01', end: '2026-12-02', delegateId: 'd' },
      { id: '4', status: 'approved', start: '2026-12-29', end: '2026-12-30', delegateId: null },
      { id: '5', status: 'cancelled', start: '2026-12-29', end: '2026-12-30', delegateId: 'd' },
    ], people, '2026-12-13');
    expect(rows).toEqual([{ request_id: '1', owner_name: 'Olga', delegate_email: 'd@nutripartners.co', delegate_name: 'Dan Delegate', start_date: '2026-12-20', end_date: '2026-12-23' }]);
  });
  it('writes only in production (the central database is shared with dev)', () => {
    const db = { CENTRAL_DB_URL: 'u', CENTRAL_DB_SECRET_KEY: 'k' };
    expect(writesForwards({ ...db, VERCEL_ENV: 'preview' })).toBe(false);
    expect(writesForwards({ ...db, VERCEL_ENV: 'production' })).toBe(true);
  });
  it('the colleague hears about the copies only when they will come', () => {
    const owner = { id: 'o', email: 'o@nutripartners.co', name: 'Olga' };
    const d = { id: 'd', email: 'd@nutripartners.co', name: 'Dan' };
    const facts = { type: 'vacation' as const, start: '2026-12-20', end: '2026-12-23', halfDay: false, days: 2 };
    expect(delegateChosen(facts, owner, d, 'm', { autoReply: false, forwarding: true })[0].email?.todo).toContain('Kopie nowych maili');
    expect(delegateChosen(facts, owner, d, 'm', { autoReply: false, forwarding: false })[0].email?.todo).not.toContain('Kopie');
  });
});
