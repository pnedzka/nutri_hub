// Quarterly commissions (/sales/commissions, Paweł 30.12.2026, README "Prowizje kwartalne"; rules shared/commissions.ts).
// Served by api/admin/users.ts with ?resource=commissions, because all functions of the plan are used.
//
//   GET  ?resource=commissions[&quarter=YYYY-MM-01]                 → CommissionQuarter
//   GET  ?resource=commissions&quarter=…&trader=<NutriFlow id>      → CommissionTrader
//   POST ?resource=commissions { quarter, action, traderId?, … }    → { ok, warning? }
//
// Readers: administrators and people with "Commission settlements" ('commissions', administration). Only
// administrators approve, return and ask; administration answers. The data and the checks of every step are in the
// central database (db/central/sales_commissions.sql), shared by dev and production. Amounts of pay and clients never go
// to the logs or Sentry; a trader gets only their own amounts (myCommission, api/_lib/myResults.ts).

import { canUse } from '../../shared/access.js';
import {
  COMMISSION_ACTIONS,
  FIRST_COMMISSION_QUARTER,
  FIRST_TRIAL_QUARTER,
  adminAction,
  commissionQuarter,
  type CommissionAction,
  type CommissionQuarter,
  type CommissionTrader,
  type MyCommission,
} from '../../shared/commissions.js';
import { isUuid } from '../../shared/profile.js';
import { quarterLabel, todayInPoland } from '../../shared/salesApi.js';
import { requireUser } from './auth.js';
import { HttpError, appUrl, handle, json, readJson } from './http.js';
import { notify, resolveTodos, type Recipient } from './notifications.js';
import { appPeople } from './people.js';
import { call, missingCosts, salesAvailable } from './sales.js';

export const isCommissionsRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'commissions';

const production = () => process.env.VERCEL_ENV === 'production';

/** On production from Q1 2027; elsewhere also the last quarters of 2026, to try the screens on real transactions. */
export const firstQuarter = () => (production() ? FIRST_COMMISSION_QUARTER : FIRST_TRIAL_QUARTER);

async function requireReader(request: Request) {
  if (!salesAvailable()) throw new HttpError(404, 'Commissions are not available yet.');
  const person = await requireUser(request);
  if (!canUse(person, 'commissions')) throw new HttpError(403, "You don't have access to commissions. Ask your administrator.");
  return person;
}

async function quarterData(quarter: string): Promise<CommissionQuarter> {
  const data = await call<CommissionQuarter>('commission_quarter', { p_quarter: quarter });
  const missing = await missingCosts({ p_from: data.quarter, p_to: data.to });
  const byId = new Map((missing?.traders ?? []).map((t) => [Number(t.employeeId), t.invoices]));
  return { ...data, first: firstQuarter(), readOnly: !production(), lines: data.lines.map((l) => ({ ...l, missingCosts: l.employeeId == null ? 0 : (byId.get(Number(l.employeeId)) ?? 0) })) };
}

export function commissionsGet(request: Request): Promise<Response> {
  return handle(async () => {
    await requireReader(request);
    const params = new URL(request.url).searchParams;
    const quarter = commissionQuarter(params.get('quarter'), todayInPoland(), firstQuarter());
    const trader = params.get('trader');
    if (!trader) return json(await quarterData(quarter));
    if (!isUuid(trader)) throw new HttpError(400, 'Unknown trader.');
    const [{ lines, ...head }, details] = await Promise.all([
      quarterData(quarter),
      call<Pick<CommissionTrader, 'transactions' | 'questions' | 'events'>>('commission_trader', { p_quarter: quarter, p_trader: trader }),
    ]);
    const line = lines.find((l) => l.traderId === trader);
    if (!line) throw new HttpError(404, 'This person has no commission in this quarter.');
    return json({ quarter: head, line, ...details } satisfies CommissionTrader);
  });
}

interface Acted {
  quarterApproved: boolean;
  traderName: string | null;
  questionId: number | null;
  invoiceNumber: string | null;
  askedBy: string | null;
}

export function commissionsPost(request: Request): Promise<Response> {
  return handle(async () => {
    const user = await requireReader(request);
    const body = await readJson<{ quarter?: unknown; action?: unknown; traderId?: unknown; key?: unknown; id?: unknown; body?: unknown; closedAt?: unknown }>(request);
    const action = COMMISSION_ACTIONS.find((a) => a === body.action) as CommissionAction | undefined;
    const quarter = typeof body.quarter === 'string' ? body.quarter : '';
    if (!action || commissionQuarter(quarter, todayInPoland(), FIRST_COMMISSION_QUARTER) !== quarter) throw new HttpError(400, 'Nothing to save.');
    // One central database for dev and production: an approval on dev would release the real quarter for payment.
    if (!production()) throw new HttpError(403, 'On the test version commissions are only for viewing.');
    if (adminAction(action) && user.role !== 'admin') throw new HttpError(403, 'Only administrators can do this.');
    const traderId = typeof body.traderId === 'string' && isUuid(body.traderId) ? body.traderId : null;
    if (['approve', 'unapprove', 'ask'].includes(action) && !traderId) throw new HttpError(400, 'Unknown trader.');
    if (['answer', 'resolve'].includes(action) && !Number.isSafeInteger(body.id)) throw new HttpError(400, 'Unknown question.');
    if (action === 'approve' && (typeof body.closedAt !== 'string' || Number.isNaN(Date.parse(body.closedAt)))) throw new HttpError(400, 'Reload the page and try again.');

    const people = await appPeople('commissions');
    const me = people.find((p) => p.id === user.id);
    const name = me?.name ?? user.email;
    const text = typeof body.body === 'string' ? body.body.trim() : '';
    const done = await call<Acted>('commission_act', {
      p_quarter: quarter,
      p_action: action,
      p_trader: traderId,
      p_data: { body: text, key: typeof body.key === 'string' ? body.key : null, id: body.id ?? null, closedAt: body.closedAt ?? null },
      p_actor_email: user.email,
      p_actor_name: name,
    });

    // Administration = the people who hold the permission themselves; administrators have it anyway.
    const administration: Recipient[] = people.filter((p) => !p.isAdmin && p.apps.includes('commissions'));
    const url = appUrl(request);
    const label = quarterLabel(quarter);
    const subject = done.questionId ? `commission-question:${done.questionId}` : `commission:${quarter}`;
    const link = `/sales/commissions${traderId ? `/${traderId}` : ''}?quarter=${quarter}`;
    const about = [done.traderName, done.invoiceNumber].filter(Boolean).join(', ');
    let warning: string | undefined;
    if (action === 'ask' || (action === 'answer' && user.role === 'admin')) {
      if (!administration.length) warning = 'Saved, but nobody has the permission “Commission settlements”, so no one was told. Give it in User management.';
      await notify(url, {
        module: 'sales', kind: 'sales.commission-question.turn', to: administration, actorId: user.id, subject, link,
        title: `Commission question, ${label}: ${about}`,
        body: text,
        email: { module: 'Prowizje', title: `Pytanie o prowizję za ${label}`, lead: `${name} pyta o transakcję: ${about}.`, comment: text, todo: 'Sprawdź transakcję w NutriFlow i odpowiedz w Intranecie.', button: 'Odpowiedz' },
      });
    } else if (action === 'answer') {
      await resolveTodos(subject, { name });
      const asker = people.filter((p) => p.email.toLowerCase() === done.askedBy?.toLowerCase());
      await notify(url, {
        module: 'sales', kind: 'sales.commission-answer.turn', to: asker, actorId: user.id, subject, link,
        title: `Answer about the commission, ${label}: ${about}`,
        body: text,
        email: { module: 'Prowizje', title: `Odpowiedź w sprawie prowizji za ${label}`, lead: `${name} odpowiada na Twoje pytanie: ${about}.`, comment: text, todo: 'Oznacz pytanie jako rozwiązane albo dopytaj.', button: 'Zobacz odpowiedź' },
      });
    } else if (action === 'resolve') {
      await resolveTodos(subject, { name });
    } else if (action === 'return') {
      await resolveTodos(subject, { name });
      await notify(url, {
        module: 'sales', kind: 'sales.commission-returned.turn', to: administration, actorId: user.id, subject, link: `/sales/commissions?quarter=${quarter}`,
        title: `Commissions for ${label} were returned for correction`,
        body: text,
        email: { module: 'Prowizje', title: `Prowizje za ${label} wróciły do poprawy`, lead: `${name} zwraca zamknięty kwartał.`, comment: text, todo: 'Popraw dane w NutriFlow i zamknij kwartał ponownie. Otworzy się w ciągu około godziny.', button: 'Zobacz kwartał' },
      });
    } else if (done.quarterApproved) {
      await resolveTodos(subject, { name });
      await notify(url, {
        module: 'sales', kind: 'sales.commission-approved', to: administration, actorId: user.id, subject, link: `/sales/commissions?quarter=${quarter}`,
        title: `Commissions for ${label} are approved`,
        body: 'Every trader is checked. The amounts can be paid.',
        email: { module: 'Prowizje', title: `Prowizje za ${label} zatwierdzone`, lead: `${name} zatwierdza prowizje wszystkich osób. Kwoty można wypłacić.`, button: 'Zobacz kwoty' },
      });
    }
    return json({ ok: true, ...(warning ? { warning } : {}) });
  });
}

/** The daily run: a quarter closed in NutriFlow waits for an administrator; once for every closing. */
export async function commissionNotices(baseUrl: string): Promise<number> {
  if (!salesAvailable() || !production()) return 0;
  const quarters = await call<string[]>('commission_new_closures', {});
  if (!quarters.length) return 0;
  const admins = (await appPeople('commissions')).filter((p) => p.isAdmin);
  for (const quarter of quarters) {
    const label = quarterLabel(quarter);
    await resolveTodos(`commission:${quarter}`, null);
    await notify(baseUrl, {
      module: 'sales', kind: 'sales.commission-review.turn', to: admins, subject: `commission:${quarter}`, link: `/sales/commissions?quarter=${quarter}`,
      title: `Commissions for ${label} wait for your check`,
      body: 'Administration closed the quarter in NutriFlow. Look through the transactions of every trader and approve.',
      email: { module: 'Prowizje', title: `Prowizje za ${label} do sprawdzenia`, lead: 'Administracja zamknęła kwartał w NutriFlow.', todo: 'Przejrzyj transakcje każdej osoby, zadaj pytania i zatwierdź kwoty.', button: 'Sprawdź prowizje' },
    });
  }
  return quarters.length;
}

/** The trader's own commission, or null before Q1 2027 and for people without a plan (e.g. the board). */
export async function myCommission(who: { email: string | null; employeeId: number | null }, quarter: string): Promise<MyCommission | null> {
  if (quarter < firstQuarter()) return null;
  const data = await call<CommissionQuarter>('commission_quarter', { p_quarter: quarter, p_email: who.employeeId ? null : (who.email ?? ''), p_employee_id: who.employeeId }, true);
  const line = data.lines[0];
  return line ? { status: data.status, approvedAt: data.status === 'approved' ? data.decidedAt : null, amounts: line.amounts } : null;
}
