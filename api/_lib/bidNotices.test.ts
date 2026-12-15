import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
const notify = vi.fn();
const sendPrepared = vi.fn(async (mails: unknown[]) => mails.length);
const people = vi.fn();

vi.mock('./central.js', () => ({ centralDb: () => ({ schema: () => ({ rpc }) }) }));
vi.mock('./notifications.js', () => ({ notify: (...a: unknown[]) => notify(...a) }));
vi.mock('./notify.js', () => ({ sendPrepared: (m: unknown[]) => sendPrepared(m) }));
vi.mock('./people.js', () => ({ appPeople: () => people() }));
vi.mock('./monitoring.js', () => ({ logError: vi.fn() }));

const { checkBidSecret, notifyBoardChange, runBidNotices } = await import('./bidNotices');

const MICHAL = { id: 'm', email: 'pm@example.com', name: 'Pat Manager', isAdmin: false, apps: ['purchase'] };
const ADMIN = { id: 'a', email: 'admin@example.com', name: 'Ada Admin', isAdmin: true, apps: [] };
const card = { id: 5, ticket: 'BID-0005', stage: 'new', product: 'Taurine', trader: 'Tom', stageChangedAt: '2026-12-15T08:00:00Z', openUntil: null };

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('BID_NOTICES_SECRET', 'secret-1');
  people.mockResolvedValue([ADMIN, MICHAL]);
  rpc.mockReset();
  notify.mockReset();
  sendPrepared.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

const answer = (news: unknown, digest: unknown = null, weekly: unknown = null) =>
  rpc.mockImplementation(async (fn: string, args: { p_kind?: string }) => ({
    data: fn === 'bid_board_news' ? news : args.p_kind === 'weekly' ? weekly : digest,
    error: null,
  }));

describe('POST /api/bid-notices', () => {
  it('only with the secret', () => {
    const req = (auth?: string) => new Request('https://x/api/bid-notices', { method: 'POST', headers: auth ? { authorization: auth } : {} });
    expect(() => checkBidSecret(req())).toThrow('Not allowed.');
    expect(() => checkBidSecret(req('Bearer nope'))).toThrow('Not allowed.');
    expect(() => checkBidSecret(req('Bearer secret-1'))).not.toThrow();
  });

  it('does nothing outside production (the central base is shared with dev)', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    const result = await runBidNotices('https://hub');
    expect(result.skipped).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rings the owner of the queue at once and e-mails the hourly news; no digest before 8:00', async () => {
    answer({ bell: [{ ...card, kind: 'B1', offers: 2 }], mail: [{ ...card, kind: 'B1', offers: 2 }] });
    const result = await runBidNotices('https://hub', new Date('2026-12-15T06:30:00Z'));
    expect(result).toEqual({ bells: 1, mailed: 1, morning: false, weekly: false });
    expect(notify).toHaveBeenCalledWith('https://hub', expect.objectContaining({ module: 'purchase', kind: 'purchase.bid.new', link: '/purchase?card=BID-0005', to: [{ id: 'm', email: 'pm@example.com', name: 'Pat Manager' }] }));
    const [mails] = sendPrepared.mock.calls[0] as unknown as [{ to: string; subject: string; html: string }[]];
    expect(mails.map((m) => m.to)).toEqual(['pm@example.com']);
    expect(mails[0].subject).toBe('Nutri APEX – Purchase: Nowości na tablicy BID BUY');
    expect(mails[0].html).toContain('https://hub/purchase?card=BID-0005');
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('from 8:00 on a working day the morning review; on Monday the summary goes to administrators', async () => {
    answer({ bell: [], mail: [] }, { overdue: [{ ...card, stage: 'sourcing', hours: 60 }], expiring: [] }, { days: 7, openNow: {}, overdueNow: 1, won: 0, lostByReason: {}, medianHoursInColumn: null, moves: 0 });
    const result = await runBidNotices('https://hub', new Date('2026-12-14T07:07:00Z')); // Monday 8:07 in Warsaw
    expect(result).toEqual({ bells: 0, mailed: 2, morning: true, weekly: true });
    expect(rpc).toHaveBeenCalledWith('bid_board_digest', { p_kind: 'morning', p_day: '2026-12-14' });
    const recipients = sendPrepared.mock.calls.map((c) => (c[0] as { to: string }[]).map((m) => m.to));
    expect(recipients).toEqual([['pm@example.com'], ['admin@example.com']]);
  });

  it('no morning review on a holiday', async () => {
    answer({ bell: [], mail: [] }, { overdue: [{ ...card, hours: 60 }], expiring: [] });
    const result = await runBidNotices('https://hub', new Date('2026-12-25T09:00:00Z'));
    expect(result.morning).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('a move by an administrator rings the owner; the owner moving their own card does not (B7)', async () => {
    await notifyBoardChange('https://hub', { id: 'a', name: 'Ada Admin', email: 'admin@example.com' }, { ticket: 'BID-0005', to: 'sourcing' });
    expect(notify).toHaveBeenCalledWith('https://hub', expect.objectContaining({ actorId: 'a', title: 'Ada Admin moved BID-0005 to Sourcing', to: [expect.objectContaining({ id: 'm' })] }));
  });
});
