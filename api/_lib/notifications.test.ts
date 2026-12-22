import { describe, expect, it } from 'vitest';
import { safeLink, timeAgo } from '../../shared/notifications';
import { accessChanges } from './accountNotices';
import { renderApexMail } from './apexMail';
import { contestAnnounced, contestFinished } from './contestNotices';
import { dayInPoland, nextWorkingDay, workingDaysBefore } from './daily';
import { leaveCancelled, leaveEntered, leaveSelfApproved, plDays, plRange, requestDecided, requestSubmitted, requestWaiting, requestWithdrawn, settingsChanged, teamAwayNext, type LeaveFacts } from './leaveNotices';
import { recipientsOf } from './notifications';

const anna = { id: 'a', email: 'anna@np.co', name: 'Anna Kowalska' };
const boss = { id: 'b', email: 'boss@np.co', name: 'Marek Nowak' };
const admin = { id: 'c', email: 'admin@np.co', name: 'Paweł Admin' };
const leave: LeaveFacts = { type: 'vacation', start: '2026-12-01', end: '2026-12-04', halfDay: false, days: 4, note: 'Wyjazd' };

describe('recipientsOf', () => {
  it('drops the actor and duplicates', () => {
    expect(recipientsOf({ to: [anna, boss, anna, admin], actorId: 'c' }).map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('Polish leave wording', () => {
  it('formats days and ranges', () => {
    expect(plDays(1)).toBe('1 dzień');
    expect(plDays(0.5)).toBe('0,5 dnia');
    expect(plDays(3)).toBe('3 dni');
    expect(plRange('2026-12-01', '2026-12-01', true)).toBe('1 grudnia 2026 (pół dnia)');
    expect(plRange('2026-12-01', '2026-12-04')).toBe('1 grudnia 2026 – 4 grudnia 2026');
  });
});

describe('leave notices', () => {
  it('L1 + L2: approvers act (e-mail), the employee gets a confirmation (bell)', () => {
    const [toApprovers, toOwner] = requestSubmitted(leave, anna, [boss, admin]);
    expect(toApprovers.to).toEqual([boss, admin]);
    expect(toApprovers.actorId).toBe('a');
    expect(toApprovers.email?.todo).toMatch(/Zatwierdź/);
    expect(toApprovers.link).toBe('/leave/approvals');
    expect(toOwner.to).toEqual([anna]);
    expect(toOwner.email).toBeUndefined();
  });

  it('L3–L5: the employee gets the decision, the other approvers only the bell', () => {
    const [toOwner, toOthers] = requestDecided(leave, 'rejected', anna, boss, [admin], 'Za dużo osób na urlopie');
    expect(toOwner.kind).toBe('leave.rejected');
    expect(toOwner.email?.comment).toBe('Za dużo osób na urlopie');
    expect(toOthers.to).toEqual([admin]);
    expect(toOthers.email).toBeUndefined();
  });

  it('L6: a withdrawn request tells the approvers', () => {
    const [n] = requestWithdrawn(leave, anna, [boss]);
    expect(n.to).toEqual([boss]);
    expect(n.email?.title).toMatch(/wycofał/);
  });

  it('L7: cancelled approved leave tells the employee and the manager', () => {
    const notices = leaveCancelled(leave, true, anna, admin, boss, null);
    expect(notices.map((n) => n.to[0].id)).toEqual(['a', 'b']);
    expect(leaveCancelled(leave, false, anna, admin, boss, null)).toHaveLength(1);
  });

  it('L8: leave entered by an administrator', () => {
    const [toOwner, toManager] = leaveEntered({ ...leave, type: 'sick' }, anna, admin, boss);
    expect(toOwner.email?.lead).toMatch(/nie zmniejsza salda/);
    expect(toManager.to).toEqual([boss]);
  });

  it('L9–L11', () => {
    expect(requestWaiting(leave, anna, [boss]).email?.todo).toBeTruthy();
    expect(teamAwayNext(boss, [], '2026-12-01')).toBeNull();
    expect(teamAwayNext(boss, [{ name: 'Anna', range: 'x' }, { name: 'Ola', range: 'y' }], '2026-12-01')?.title).toMatch(/^2 people/);
    expect(settingsChanged(anna, admin, [])).toEqual([]);
    expect(settingsChanged(anna, admin, ['Manager: Marek Nowak'])[0].body).toMatch(/Paweł Admin/);
  });
});

describe('renderApexMail', () => {
  it('greets by first name, escapes and has the cards', () => {
    const mail = renderApexMail({
      module: 'Urlopy',
      title: 'Test <b>',
      name: 'Anna Kowalska',
      lead: 'Coś się stało.',
      todo: 'Zrób to',
      details: [['Rodzaj', 'Urlop']],
      button: { label: 'Otwórz', url: 'https://example.com/leave' },
    });
    expect(mail.subject).toBe('Nutri APEX – Urlopy: Test <b>');
    expect(mail.html).toContain('Cześć Anna,');
    expect(mail.html).toContain('Test &lt;b&gt;');
    expect(mail.html).toContain('Twoja kolej');
    expect(mail.text).toContain('Otwórz: https://example.com/leave');
  });
});

describe('account notices', () => {
  it('names new apps and role changes only', () => {
    expect(accessChanges({ role: 'user', apps: ['news'] }, { role: 'user', apps: ['news', 'leave'] }, 'leave')).toEqual(['New: Leave']);
    // A module not released here is not mentioned.
    expect(accessChanges({ role: 'user', apps: ['news'] }, { role: 'user', apps: ['news', 'leave'] }, '')).toEqual([]);
    expect(accessChanges({ role: 'user', apps: ['news', 'leave'] }, { role: 'user', apps: ['news'] }, '')).toEqual([]);
    expect(accessChanges({ role: 'user', apps: [] }, { role: 'admin', apps: [] }, '')[0]).toMatch(/administrator/);
  });
});

describe('daily run dates', () => {
  it('skips weekends and Polish holidays', () => {
    expect(nextWorkingDay('2026-11-27')).toBe('2026-11-30'); // Friday → Monday
    expect(nextWorkingDay('2026-12-23')).toBe('2026-12-28'); // 24–26 Dec are holidays, 27 is Sunday
    expect(workingDaysBefore('2026-11-25', 2)).toBe('2026-11-23');
    expect(workingDaysBefore('2026-11-24', 2)).toBe('2026-11-20');
    expect(dayInPoland('2026-11-23T23:30:00Z')).toBe('2026-11-24');
  });
});

describe('shared helpers', () => {
  it('allows hub paths and https links only', () => {
    expect(safeLink('/leave')).toEqual({ internal: true, href: '/leave' });
    expect(safeLink('//evil.com')).toBeNull();
    expect(safeLink('javascript:alert(1)')).toBeNull();
    expect(safeLink('https://example.com/x')?.internal).toBe(false);
  });
  it('says how long ago', () => {
    const now = new Date('2026-11-23T12:00:00Z');
    expect(timeAgo('2026-11-23T11:55:00Z', now)).toBe('5 min ago');
    expect(timeAgo('2026-11-22T10:00:00Z', now)).toBe('yesterday');
  });
});

describe('contest notices', () => {
  const contest = { id: 'k1', name: 'Grudzień', startsOn: '2026-12-01', endsOn: '2026-12-31', weightCount: 70, prize: 'Weekend w SPA', participantIds: ['a', 'b'], createdAt: '' };
  const entry = (p: typeof anna, contracts: number, score: number) => ({ ...p, avatarUrl: null, contracts, eur: null, score });

  it('C1 tells the participants how the contest counts, in Polish by e-mail', () => {
    const n = contestAnnounced(contest, [anna, boss], admin)!;
    expect(n.to).toEqual([anna, boss]);
    expect(n.link).toBe('/?contest=k1');
    expect(n.email?.details).toContainEqual(['Co się liczy', '70% liczba kontraktów sprzedaży, 30% ich wartość w EUR']);
    expect(contestAnnounced(contest, [], admin)).toBeNull();
  });

  it('C4 gives each participant their place and the administrators the winner', () => {
    const result = { contest, status: 'finished' as const, daysLeft: null, entries: [entry(boss, 3, 100), entry(anna, 1, 40)], leader: { contracts: 3, eur: 0 } };
    const notices = contestFinished(result, [anna, boss], [admin, boss]);
    expect(notices.map((n) => [n.to.map((r) => r.id), n.title])).toEqual([
      [['a'], 'Grudzień has ended: you placed 2 of 2'],
      [['b'], 'You won the contest Grudzień!'],
      [['c'], 'The contest Grudzień has ended'],
    ]);
    expect(notices[0].body).toBe('Winner: Marek Nowak (3 contracts).');
    expect(notices.every((n) => !n.email)).toBe(true);
  });

  it('C4 names no winner when nobody had contracts', () => {
    const result = { contest, status: 'finished' as const, daysLeft: null, entries: [entry(anna, 0, 0)], leader: null };
    const [notice] = contestFinished(result, [anna], []);
    expect(notice.title).toBe('The contest Grudzień has ended');
    expect(notice.body).toBe('Nobody had contracts in it.');
  });
});

describe('leave e-mails by type (25.11.2026)', () => {
  const owner = { id: 'a', email: 'a@example.com', name: 'Anna' };
  const boss = { id: 'b', email: 'b@example.com', name: 'Boss' };
  const trip = { type: 'business_trip' as const, start: '2026-12-01', end: '2026-12-02', halfDay: false, days: 2 };
  const vacation = { ...trip, type: 'vacation' as const };

  it('a business trip is not called leave', () => {
    const [submitted] = requestSubmitted(trip, owner, [boss]);
    expect(submitted.email?.title).toBe('Anna prosi o delegację');
    expect(submitted.email?.todo).not.toContain('saldo');
    const [decided] = requestDecided(trip, 'approved', owner, boss, [], null);
    expect(decided.email?.title).toBe('Twoja delegacja jest zatwierdzona');
    expect(decided.email?.lead).toContain('Udanego wyjazdu!');
    const [cancelled] = leaveCancelled(trip, true, owner, boss, null, null);
    expect(cancelled.email?.lead).toContain('Twoją zatwierdzoną delegację');
    expect(cancelled.email?.lead).not.toContain('salda');
  });

  it('annual leave keeps its words', () => {
    expect(requestSubmitted(vacation, owner, [boss])[0].email?.title).toBe('Anna prosi o urlop');
    expect(requestDecided(vacation, 'approved', owner, boss, [], null)[0].email?.lead).toContain('Udanego wypoczynku!');
    expect(leaveCancelled(vacation, true, owner, boss, null, null)[0].email?.lead).toContain('Dni wróciły do salda.');
  });
});

describe('leave without approval (L12, 9.12.2026)', () => {
  it('tells only the manager, in the bell, and nobody when there is no manager', () => {
    const [notice, ...rest] = leaveSelfApproved(leave, anna, boss);
    expect(rest).toEqual([]);
    expect(notice.to).toEqual([boss]);
    expect(notice.email).toBeUndefined();
    expect(notice.title).toContain('Anna Kowalska is away');
    expect(leaveSelfApproved(leave, anna, null)).toEqual([]);
  });
});

describe('remote work (9.12.2026)', () => {
  const remote: LeaveFacts = { type: 'remote_work', start: '2026-12-14', end: '2026-12-15', halfDay: false, days: 2 };

  it('is asked for and approved like leave, in its own words', () => {
    const [submitted, sent] = requestSubmitted(remote, anna, [boss, admin], ['b']);
    expect(submitted.title).toBe('Anna Kowalska asked for remote work: 14 Dec 2026 – 15 Dec 2026');
    expect(submitted.emailTo).toEqual(['b']);
    expect(submitted.email?.title).toBe('Anna Kowalska prosi o pracę zdalną');
    expect(submitted.email?.lead).toContain('praca zdalna');
    expect(submitted.email?.todo).not.toContain('saldo');
    expect(sent.title).toBe('Your remote work request was sent: 14 Dec 2026 – 15 Dec 2026');
    const [decided] = requestDecided(remote, 'approved', anna, boss, [], null);
    expect(decided.email?.title).toBe('Twoja praca zdalna jest zatwierdzona');
    expect(decided.email?.steps?.[2].label).toBe('Praca zdalna zatwierdzona');
    expect(requestDecided(remote, 'rejected', anna, boss, [], null)[0].email?.title).toBe('Twój wniosek o pracę zdalną został odrzucony');
    expect(requestWithdrawn(remote, anna, [boss])[0].email?.title).toBe('Anna Kowalska wycofał(a) wniosek o pracę zdalną');
    expect(requestWaiting(remote, anna, [boss]).title).toBe("Still waiting: Anna Kowalska's remote work request (14 Dec 2026 – 15 Dec 2026)");
  });

  it('is not an absence and uses no days of leave', () => {
    expect(leaveSelfApproved(remote, anna, boss)[0].title).toBe('Anna Kowalska works remotely: 14 Dec 2026 – 15 Dec 2026');
    const [entered, team] = leaveEntered(remote, anna, admin, boss);
    expect(entered.email?.title).toBe('Wpisano Twoją pracę zdalną');
    expect(entered.email?.lead).toContain('nie zmniejsza salda');
    expect(team.title).toContain('works remotely');
    expect(leaveCancelled(remote, true, anna, admin, null, null)[0].email?.lead).not.toContain('salda');
  });
});

describe('Leave administration (U1, U2)', () => {
  it('U1: whoever entered the request hears the decision', async () => {
    const { enteredRequestDecided } = await import('./leaveNotices');
    const hr = { id: 'h', email: 'hr@np.co', name: 'Klaudia' };
    const [n] = enteredRequestDecided(leave, 'approved', anna, boss, hr);
    expect(n.to).toEqual([hr]);
    expect(n.title).toMatch(/approved Anna Kowalska/);
    expect(enteredRequestDecided(leave, 'approved', anna, boss, null)).toEqual([]);
    expect(enteredRequestDecided(leave, 'approved', anna, hr, hr)).toEqual([]);
  });

  it('U2: sick leave, cancelled leave and leave without approval reach Leave administration', async () => {
    const { forLeaveAdministration } = await import('./leaveNotices');
    const hr = { id: 'h', email: 'hr@np.co', name: 'Klaudia' };
    expect(forLeaveAdministration({ ...leave, type: 'sick' }, 'sick', anna, admin, [hr])[0].title).toMatch(/^Sick leave entered for Anna/);
    expect(forLeaveAdministration(leave, 'cancelled', anna, admin, [hr])[0].kind).toBe('leave.hr_cancelled');
    expect(forLeaveAdministration(leave, 'self_approved', anna, anna, [hr])[0].body).toMatch(/without approval/);
    expect(forLeaveAdministration(leave, 'self_approved', hr, hr, [hr])).toEqual([]);
  });
});
