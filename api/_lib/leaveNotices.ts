// Notifications of the Leave module at every step of a request (README "Powiadomienia", L1–L8, L11). Pure: they
// plan who gets what (tested in leaveNotices.test.ts); api/leave/* passes the result to notify().
// The bell is in English like the hub; the e-mails are in Polish like every Nutri APEX e-mail.

import { DEDUCTED, formatRange, isWorkingType, type LeaveType } from '../../shared/leave.js';
import type { Notice, Recipient } from './notifications.js';

export const LEAVE_TYPE_PL: Record<LeaveType, string> = {
  vacation: 'urlop wypoczynkowy',
  on_demand: 'urlop na żądanie',
  occasional: 'urlop okolicznościowy',
  childcare: 'opieka nad dzieckiem',
  unpaid: 'urlop bezpłatny',
  sick: 'zwolnienie lekarskie (L4)',
  business_trip: 'delegacja',
  remote_work: 'praca zdalna',
};

const PL_DATE = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const plDate = (iso: string) => PL_DATE.format(new Date(`${iso}T00:00:00Z`));

/** "24 listopada 2026 (pół dnia)", "24 – 28 listopada 2026" style ranges, in Polish. */
export function plRange(start: string, end: string, halfDay = false): string {
  if (start === end) return `${plDate(start)}${halfDay ? ' (pół dnia)' : ''}`;
  return `${plDate(start)} – ${plDate(end)}`;
}

/** "1 dzień", "0,5 dnia", "1,5 dnia", "3 dni". */
export function plDays(days: number): string {
  if (days === 1) return '1 dzień';
  const value = Number.isInteger(days) ? String(days) : days.toFixed(1).replace('.', ',');
  return Number.isInteger(days) ? `${value} dni` : `${value} dnia`;
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export interface LeaveFacts {
  type: LeaveType;
  start: string;
  end: string;
  halfDay: boolean;
  days: number;
  note?: string | null;
}

const details = (r: LeaveFacts, owner?: Recipient): [string, string][] => [
  ...(owner ? ([['Pracownik', owner.name]] as [string, string][]) : []),
  ['Rodzaj', cap(LEAVE_TYPE_PL[r.type])],
  ['Termin', plRange(r.start, r.end, r.halfDay)],
  ['Dni robocze', plDays(r.days)],
  ...(r.note ? ([['Uwagi pracownika', r.note]] as [string, string][]) : []),
];

const range = (r: LeaveFacts) => formatRange(r.start, r.end, r.halfDay);

/** The thing asked for in the bell (English): "remote work" is not leave (9.12.2026). */
const thing = (type: LeaveType) => (type === 'remote_work' ? 'remote work' : 'leave');
/** "is away" or, for remote work, "works remotely". */
const awayWords = (type: LeaveType) => (isWorkingType(type) ? 'works remotely' : 'is away');

/**
 * Words that depend on the type (25.11.2026): a business trip or sick leave is not "urlop", and only annual leave
 * comes back to the balance when cancelled.
 */
export function wordsFor(type: LeaveType) {
  const trip = type === 'business_trip';
  const sick = type === 'sick';
  const remote = type === 'remote_work';
  return {
    /** "o urlop", "o delegację", "o pracę zdalną" */
    askFor: trip ? 'o delegację' : remote ? 'o pracę zdalną' : 'o urlop',
    /** subject of an approved one */
    approved: trip ? 'Twoja delegacja jest zatwierdzona' : sick ? 'Twoje zwolnienie jest zatwierdzone' : remote ? 'Twoja praca zdalna jest zatwierdzona' : 'Twój urlop jest zatwierdzony',
    request: trip ? 'wniosek o delegację' : remote ? 'wniosek o pracę zdalną' : 'wniosek urlopowy',
    approvedThing: trip ? 'Twoją zatwierdzoną delegację' : sick ? 'Twoje zatwierdzone zwolnienie' : remote ? 'Twoją zatwierdzoną pracę zdalną' : 'Twój zatwierdzony urlop',
    cancelledTitle: trip ? 'Twoja delegacja została anulowana' : sick ? 'Twoje zwolnienie zostało anulowane' : remote ? 'Twoja praca zdalna została anulowana' : 'Twój urlop został anulowany',
    wish: trip ? ' Udanego wyjazdu!' : type === 'vacation' || type === 'on_demand' || type === 'occasional' ? ' Udanego wypoczynku!' : '',
    backToBalance: DEDUCTED.includes(type) ? ' Dni wróciły do salda.' : '',
    decider: trip ? 'Decyzja przełożonego lub zatwierdzającego delegacje' : 'Decyzja przełożonego',
    done: trip ? 'Delegacja zatwierdzona' : remote ? 'Praca zdalna zatwierdzona' : 'Urlop zatwierdzony',
    balanceNote: DEDUCTED.includes(type) ? ' Wniosek widzi też saldo urlopu pracownika.' : '',
  };
}

type Steps = NonNullable<NonNullable<Notice['email']>['steps']>;
const steps = (state: 'pending' | 'approved', type: LeaveType): Steps => [
  { label: 'Wniosek złożony', state: 'done' },
  { label: wordsFor(type).decider, state: state === 'pending' ? 'now' : 'done' },
  { label: wordsFor(type).done, state: state === 'pending' ? 'next' : 'done' },
];

/** L1 + L2: a person asked for leave. */
/** `emailTo`: who of the approvers gets the e-mail (mailedApprovers in leave.ts); the others get only the bell. */
export function requestSubmitted(r: LeaveFacts, owner: Recipient, approvers: Recipient[], emailTo?: readonly string[]): Notice[] {
  return [
    {
      module: 'leave',
      kind: 'leave.submitted',
      to: approvers,
      actorId: owner.id,
      title: `${owner.name} asked for ${thing(r.type)}: ${range(r)}`,
      body: `${cap(LEAVE_TYPE_PL[r.type])}, ${plDays(r.days)}. Approve or reject the request.`,
      link: '/leave/approvals',
      emailTo,
      email: {
        module: 'Urlopy',
        title: `${owner.name} prosi ${wordsFor(r.type).askFor}`,
        lead: `${owner.name} złożył(a) wniosek: ${LEAVE_TYPE_PL[r.type]}, ${plRange(r.start, r.end, r.halfDay)}.`,
        todo: `Zatwierdź albo odrzuć wniosek w module Leave (możesz dopisać komentarz).${wordsFor(r.type).balanceNote}`,
        details: details(r, owner),
        steps: steps('pending', r.type),
        button: 'Rozpatrz wniosek',
      },
    },
    {
      module: 'leave',
      kind: 'leave.sent',
      to: [owner],
      title: `Your ${thing(r.type)} request was sent: ${range(r)}`,
      body: approvers.length ? `Waiting for ${approvers.length === 1 ? approvers[0].name : 'your manager or an administrator'}.` : 'Waiting for a decision.',
      link: '/leave',
    },
  ];
}

/** L3 + L4 + L5: the manager or an administrator decided. */
export function requestDecided(r: LeaveFacts, decision: 'approved' | 'rejected', owner: Recipient, decider: Recipient, otherApprovers: Recipient[], comment: string | null): Notice[] {
  const ok = decision === 'approved';
  return [
    {
      module: 'leave',
      kind: `leave.${decision}`,
      to: [owner],
      actorId: decider.id,
      title: `Your ${thing(r.type)} was ${decision}: ${range(r)}`,
      body: comment ? `${decider.name}: “${comment}”` : `By ${decider.name}.`,
      link: '/leave',
      email: {
        module: 'Urlopy',
        title: ok ? wordsFor(r.type).approved : `Twój ${wordsFor(r.type).request} został odrzucony`,
        lead: ok
          ? `${decider.name} zatwierdził(a) Twój wniosek: ${LEAVE_TYPE_PL[r.type]}, ${plRange(r.start, r.end, r.halfDay)}.${wordsFor(r.type).wish}`
          : `${decider.name} odrzucił(a) Twój wniosek: ${LEAVE_TYPE_PL[r.type]}, ${plRange(r.start, r.end, r.halfDay)}.`,
        todo: ok ? null : 'Jeśli chcesz, złóż nowy wniosek z innym terminem albo porozmawiaj z przełożonym.',
        comment,
        details: details(r),
        steps: ok ? steps('approved', r.type) : null,
        button: 'Otwórz moje urlopy',
      },
    },
    {
      module: 'leave',
      kind: 'leave.decided_by_other',
      to: otherApprovers.filter((p) => p.id !== owner.id),
      actorId: decider.id,
      title: `${decider.name} ${decision} ${owner.name}'s ${thing(r.type)}: ${range(r)}`,
      body: 'Nothing to do: the request is closed.',
      link: '/leave/approvals',
    },
  ];
}

/** L6: the person withdrew a pending request. */
export function requestWithdrawn(r: LeaveFacts, owner: Recipient, approvers: Recipient[], emailTo?: readonly string[]): Notice[] {
  return [
    {
      module: 'leave',
      kind: 'leave.withdrawn',
      to: approvers,
      actorId: owner.id,
      title: `${owner.name} withdrew a ${thing(r.type)} request: ${range(r)}`,
      body: 'Nothing to decide any more.',
      link: '/leave/approvals',
      emailTo,
      email: {
        module: 'Urlopy',
        title: `${owner.name} wycofał(a) ${wordsFor(r.type).request}`,
        lead: `${owner.name} wycofał(a) wniosek: ${LEAVE_TYPE_PL[r.type]}, ${plRange(r.start, r.end, r.halfDay)}. Nie trzeba już nic robić.`,
        details: details(r, owner),
        button: 'Otwórz wnioski',
      },
    },
  ];
}

/** L7: an administrator cancelled a pending request or approved leave. */
export function leaveCancelled(r: LeaveFacts, wasApproved: boolean, owner: Recipient, admin: Recipient, manager: Recipient | null, comment: string | null): Notice[] {
  const words = wordsFor(r.type);
  const what = wasApproved ? words.approvedThing : `Twój ${words.request}`;
  return [
    {
      module: 'leave',
      kind: 'leave.cancelled',
      to: [owner],
      actorId: admin.id,
      title: `Your ${wasApproved ? `approved ${thing(r.type)}` : `${thing(r.type)} request`} was cancelled: ${range(r)}`,
      body: comment ? `${admin.name}: “${comment}”` : `By ${admin.name}.`,
      link: '/leave',
      email: {
        module: 'Urlopy',
        title: wasApproved ? words.cancelledTitle : `Twój ${words.request} został anulowany`,
        lead: `${admin.name} anulował(a) ${what}: ${LEAVE_TYPE_PL[r.type]}, ${plRange(r.start, r.end, r.halfDay)}.${words.backToBalance}`,
        comment,
        details: details(r),
        button: 'Otwórz moje urlopy',
      },
    },
    ...(manager && wasApproved
      ? [
          {
            module: 'leave' as const,
            kind: 'leave.cancelled_team',
            to: [manager].filter((m) => m.id !== owner.id),
            actorId: admin.id,
            title: `${admin.name} cancelled ${owner.name}'s ${thing(r.type)}: ${range(r)}`,
            link: '/leave/calendar',
          },
        ]
      : []),
  ];
}

/** L8: an administrator entered (approved) leave or sick leave for the person. */
export function leaveEntered(r: LeaveFacts, owner: Recipient, admin: Recipient, manager: Recipient | null): Notice[] {
  return [
    {
      module: 'leave',
      kind: 'leave.entered',
      to: [owner],
      actorId: admin.id,
      title: `${admin.name} entered your ${thing(r.type)}: ${range(r)}`,
      body: `${cap(LEAVE_TYPE_PL[r.type])}, ${plDays(r.days)}.`,
      link: '/leave',
      email: {
        module: 'Urlopy',
        title: r.type === 'sick' ? 'Wpisano Twoje zwolnienie lekarskie' : r.type === 'business_trip' ? 'Wpisano Twoją delegację' : r.type === 'remote_work' ? 'Wpisano Twoją pracę zdalną' : 'Wpisano Twój urlop',
        lead: `${admin.name} wpisał(a) za Ciebie: ${LEAVE_TYPE_PL[r.type]}, ${plRange(r.start, r.end, r.halfDay)}. Wpis jest już zatwierdzony${DEDUCTED.includes(r.type) ? '' : ' i nie zmniejsza salda urlopu'}.`,
        details: details(r),
        button: 'Otwórz moje urlopy',
      },
    },
    ...(manager
      ? [
          {
            module: 'leave' as const,
            kind: 'leave.entered_team',
            to: [manager].filter((m) => m.id !== owner.id),
            actorId: admin.id,
            title: `${owner.name} ${awayWords(r.type)}: ${range(r)}`,
            body: `Entered by ${admin.name}.`,
            link: '/leave/calendar',
          },
        ]
      : []),
  ];
}

/**
 * L12: someone with "Leave without approval" (e.g. the CEO, 9.12.2026) saved their own leave, approved at once. Nobody
 * has to decide, so no e-mail: only the manager, if the person has one, gets the bell.
 */
export function leaveSelfApproved(r: LeaveFacts, owner: Recipient, manager: Recipient | null): Notice[] {
  if (!manager || manager.id === owner.id) return [];
  return [
    {
      module: 'leave',
      kind: 'leave.self_approved',
      to: [manager],
      actorId: owner.id,
      title: `${owner.name} ${awayWords(r.type)}: ${range(r)}`,
      body: `${cap(LEAVE_TYPE_PL[r.type])}, ${plDays(r.days)}. Approved without a request (leave without approval).`,
      link: '/leave/calendar',
    },
  ];
}

/** L11: an administrator changed the person's manager, yearly days or balance. */
export function settingsChanged(owner: Recipient, admin: Recipient, changes: string[]): Notice[] {
  if (!changes.length) return [];
  return [
    {
      module: 'leave',
      kind: 'leave.settings',
      to: [owner],
      actorId: admin.id,
      title: 'Your leave settings changed',
      body: `${changes.join('; ')}. By ${admin.name}.`,
      link: '/leave',
    },
  ];
}

/** L9: a request has waited for a decision for 2 working days. */
export function requestWaiting(r: LeaveFacts, owner: Recipient, approvers: Recipient[], emailTo?: readonly string[]): Notice {
  return {
    module: 'leave',
    kind: 'leave.reminder',
    to: approvers,
    title: `Still waiting: ${owner.name}'s ${thing(r.type)} request (${range(r)})`,
    body: 'Sent 2 working days ago. Approve or reject it.',
    link: '/leave/approvals',
    emailTo,
    email: {
      module: 'Urlopy',
      title: `Wniosek ${owner.name} czeka na decyzję`,
      lead: `Wniosek ${owner.name} (${LEAVE_TYPE_PL[r.type]}, ${plRange(r.start, r.end, r.halfDay)}) czeka na decyzję od 2 dni roboczych.`,
      todo: 'Zatwierdź albo odrzuć wniosek w module Leave, żeby pracownik mógł zaplanować wolne.',
      details: details(r, owner),
      steps: steps('pending', r.type),
      button: 'Rozpatrz wniosek',
    },
  };
}

/** L10: people of the manager's team who start leave on the next working day (one notification per manager). */
export function teamAwayNext(manager: Recipient, away: { name: string; range: string }[], day: string): Notice | null {
  if (!away.length) return null;
  return {
    module: 'leave',
    kind: 'leave.team_away',
    to: [manager],
    title: away.length === 1 ? `${away[0].name} is away from ${formatRange(day, day)}` : `${away.length} people from your team are away from ${formatRange(day, day)}`,
    body: away.map((a) => `${a.name}: ${a.range}`).join('; ').slice(0, 1000),
    link: '/leave/calendar',
  };
}

/**
 * U1 (9.12.2026): Leave administration entered a request for someone and the manager decided: the person who entered
 * it hears the decision (bell only). Nothing when they decided it themselves or entered their own request.
 */
export function enteredRequestDecided(r: LeaveFacts, decision: 'approved' | 'rejected', owner: Recipient, decider: Recipient, enteredBy: Recipient | null): Notice[] {
  if (!enteredBy || enteredBy.id === owner.id || enteredBy.id === decider.id) return [];
  return [
    {
      module: 'leave',
      kind: `leave.entered_${decision}`,
      to: [enteredBy],
      actorId: decider.id,
      title: `${decider.name} ${decision} ${owner.name}'s ${thing(r.type)}: ${range(r)}`,
      body: 'You entered this request.',
      link: '/leave/approvals',
    },
  ];
}

/** What Leave administration (the HR side, leave-admin) is told about: U2, 9.12.2026. */
export type HrEvent = 'sick' | 'cancelled' | 'self_approved';

/**
 * U2 (9.12.2026): Leave administration hears, as a bell, about sick leave entered by an administrator, cancelled
 * approved leave and leave saved without approval: things that change the records but never reached them.
 */
export function forLeaveAdministration(r: LeaveFacts, event: HrEvent, owner: Recipient, actor: Recipient, hr: Recipient[]): Notice[] {
  const to = hr.filter((p) => p.id !== owner.id);
  if (!to.length) return [];
  const title =
    event === 'sick' ? `Sick leave entered for ${owner.name}: ${range(r)}`
    : event === 'cancelled' ? `${owner.name}'s approved ${thing(r.type)} was cancelled: ${range(r)}`
    : `${owner.name} ${awayWords(r.type)}: ${range(r)}`;
  const body =
    event === 'self_approved' ? `${cap(LEAVE_TYPE_PL[r.type])}, ${plDays(r.days)}. Approved without a request (leave without approval).`
    : `${cap(LEAVE_TYPE_PL[r.type])}, ${plDays(r.days)}. By ${actor.name}.`;
  return [{ module: 'leave', kind: `leave.hr_${event}`, to, actorId: actor.id, title, body, link: '/leave/calendar' }];
}

/**
 * L13 (13.12.2026): approved leave of someone who chose this colleague to take over their e-mails (shared/awayMail.ts).
 * Bell and e-mail to the colleague; cancelling approved leave tells them too (`cancelled`).
 */
export function delegateChosen(r: LeaveFacts, owner: Recipient, delegate: Recipient, actorId: string, opts: { autoReply: boolean; forwarding?: boolean; cancelled?: boolean }): Notice[] {
  const cancelled = opts.cancelled === true;
  if (delegate.id === owner.id) return [];
  if (cancelled) {
    return [
      {
        module: 'leave',
        kind: 'leave.delegate_cancelled',
        to: [delegate],
        actorId,
        title: `${owner.name}'s leave was cancelled: no need to take over their e-mails (${range(r)})`,
        link: '/leave/calendar',
      },
    ];
  }
  return [
    {
      module: 'leave',
      kind: 'leave.delegate',
      to: [delegate],
      actorId,
      title: `You take over ${owner.name}'s e-mails: ${range(r)}`,
      body: `${owner.name} is away and chose you for anything urgent.${opts.forwarding ? ' You get a copy of every new e-mail to them from apex@.' : ''}${opts.autoReply ? ' Their out-of-office reply gives your address.' : ''}`,
      link: '/leave/calendar',
      email: {
        module: 'Urlopy',
        title: 'Przejmujesz sprawy na czas urlopu',
        lead: `${owner.name} będzie nieobecny(-a) w terminie ${plRange(r.start, r.end, r.halfDay)} i wybrał(a) Ciebie do pilnych spraw w tym czasie.`,
        todo: [
          opts.forwarding ? `Kopie nowych maili do ${owner.name} przyjdą do Ciebie z apex@nutripartners.co. Odpowiedz bezpośrednio nadawcy (przycisk Odpowiedz trafi do niego).` : null,
          opts.autoReply ? `Osoby, które napiszą do ${owner.name}, dostaną automatyczną odpowiedź z Twoim adresem.` : null,
          'Zajmij się pilnymi sprawami w tym czasie.',
        ].filter(Boolean).join(' '),
        details: [['Pracownik', owner.name], ['Adres', owner.email], ['Termin', plRange(r.start, r.end, r.halfDay)]],
        button: 'Otwórz kalendarz urlopów',
      },
    },
  ];
}

/**
 * L14 (31.12.2026, owner's request): the company mail refused the out-of-office reply. The person gets the bell and an
 * e-mail (they can set it in the webmail themselves), the administrators the bell. Sent once per leave, not every morning.
 */
export function awayReplyFailed(r: { start: string; end: string }, owner: Recipient, admins: Recipient[]): Notice[] {
  const when = formatRange(r.start, r.end, false);
  return [
    {
      module: 'leave',
      kind: 'leave.reply_failed',
      to: [owner],
      title: `Your out-of-office reply could not be set (${when})`,
      body: 'The company mail refused it. Try again in Leave, or set it in the webmail yourself.',
      link: '/leave',
      email: {
        module: 'Urlopy',
        title: 'Autoresponder nie został ustawiony',
        lead: `Poczta firmowa nie przyjęła automatycznej odpowiedzi na Twoją nieobecność w terminie ${plRange(r.start, r.end)}. Osoby, które do Ciebie napiszą, jej nie dostaną.`,
        todo: 'Kliknij „Try again” przy wniosku w Leave albo ustaw odpowiedź samodzielnie w poczcie. Intranet spróbuje też ponownie rano.',
        details: [['Termin', plRange(r.start, r.end)]],
        button: 'Otwórz Leave',
      },
    },
    {
      module: 'leave',
      kind: 'leave.reply_failed',
      to: admins.filter((a) => a.id !== owner.id),
      title: `${owner.name}'s out-of-office reply could not be set (${when})`,
      body: 'The company mail (dhosting) refused it. The Intranet tries again every morning.',
      link: '/leave/calendar',
    },
  ];
}
