// People whose Microsoft 365 account was made without a free licence (owner's request of 25.12.2026): Administration
// makes the account in Add user, the administrators get a to-do to buy the licence, and after the purchase Vercel Cron
// (/api/microsoft-licenses, every hour from 9:00 to 17:00, owner's decision of 25.12.2026) gives it to the person. Table microsoft_license_requests, README "Uprawnienia".

import { notify, resolveTodos, type Recipient } from './notifications.js';
import { assignWaiting, microsoftConfig, type WaitingAccount } from './microsoft365.js';
import { logError } from './monitoring.js';
import { logProfileEvent } from './profiles.js';
import { db } from './supabase.js';

const ADMIN_CENTER = 'https://admin.cloud.microsoft/#/subscriptions';
const POLISH_HOUR = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', hour: '2-digit', hourCycle: 'h23' });

/** Bought licences are given every hour, the first time at 9:00 and the last at 17:00 in Poland, in summer and winter time. */
export const isLicenseTime = (now = new Date()): boolean => {
  const hour = Number(POLISH_HOUR.format(now));
  return hour >= 9 && hour <= 17;
};

const subjectOf = (userId: string) => `microsoft-license:${userId}`;

interface Person {
  id: string;
  name: string;
  email: string;
}

/** Saves that the person waits for a licence and asks the administrators to buy it. */
export async function requestLicense(baseUrl: string, person: Person, asker: Person, waiting: WaitingAccount): Promise<void> {
  const { error } = await db().from('microsoft_license_requests').insert({
    user_id: person.id,
    account_id: waiting.accountId,
    login: waiting.login,
    sku_id: waiting.skuId,
    license: waiting.name,
    requested_by: asker.id,
  });
  if (error) throw error;
  // From here on the person is in the queue, whatever happens to the notification.
  try {
    const { data: admins, error: adminError } = await db().from('profiles').select('id, email, full_name').eq('role', 'admin').is('deactivated_at', null);
    if (adminError) throw adminError;
    await notify(baseUrl, {
      module: 'account',
      kind: 'account.microsoft-license',
      to: (admins ?? []).map((a): Recipient => ({ id: String(a.id), email: String(a.email ?? ''), name: String(a.full_name || a.email || '') })),
      // Also to an administrator who made the account: someone still has to buy the licence.
      actorId: null,
      title: `Buy a Microsoft 365 licence for ${person.name}`,
      body: `${asker.name} created the account ${waiting.login}, but there is no free licence: ${waiting.name}. Buy one in the Microsoft admin center; the Intranet assigns it by itself, every hour from 9:00 to 17:00.`,
      link: `/users/${person.id}`,
      subject: subjectOf(person.id),
      email: {
        module: 'Microsoft 365',
        title: `Potrzebna licencja dla ${person.name}`,
        lead: `Powstało konto Microsoft 365 dla ${person.name}, ale nie ma wolnej licencji.`,
        todo: 'Dokup jedną licencję w centrum administracyjnym Microsoft (link pod przyciskiem). Intranet sam przypisze ją tej osobie: sprawdza to co godzinę między 9:00 a 17:00.',
        details: [
          ['Licencja', waiting.name],
          ['Konto założone przez', asker.name],
          ['Login', waiting.login],
        ],
        button: 'Otwórz konto',
        links: [{ label: 'Kup licencję w Microsoft 365', url: ADMIN_CENTER }],
      },
    });
  } catch (error) {
    logError('microsoft365.requestNotice', error);
  }
}

/** Gives bought licences to the people who wait, the longest waiting first. Returns how many got one. */
export async function giveBoughtLicenses(request: Request, baseUrl: string): Promise<number> {
  if (!microsoftConfig()) return 0;
  const { data, error } = await db()
    .from('microsoft_license_requests')
    .select('id, user_id, account_id, login, sku_id, license, requested_by, person:profiles!user_id(full_name, email, deactivated_at)')
    .eq('status', 'waiting')
    .order('created_at');
  if (error) throw error;
  const change = async (ids: string[], fields: Record<string, string>) => {
    const { error: updateError } = await db().from('microsoft_license_requests').update(fields).in('id', ids);
    if (updateError) throw updateError;
  };
  const rows = [];
  for (const row of data ?? []) {
    const person = row.person as unknown as { full_name: string | null; email: string | null; deactivated_at: string | null } | null;
    // Someone who left before the purchase needs no licence.
    if (!person || person.deactivated_at) {
      await change([String(row.id)], { status: 'cancelled', closed_at: new Date().toISOString() });
      await resolveTodos(subjectOf(String(row.user_id)), null);
    } else {
      rows.push({ id: String(row.id), userId: String(row.user_id), requestedBy: row.requested_by ? String(row.requested_by) : null, personName: person.full_name?.trim() || String(person.email ?? ''), accountId: String(row.account_id), login: String(row.login), skuId: String(row.sku_id), name: String(row.license) });
    }
  }
  if (!rows.length) return 0;

  // Whatever fails stays in the queue for the next hour; failed_at only notes when.
  let results: Awaited<ReturnType<typeof assignWaiting>>;
  try {
    results = await assignWaiting(request, rows);
  } catch (e) {
    await change(rows.map((r) => r.id), { failed_at: new Date().toISOString() });
    throw e;
  }
  let given = 0;
  for (const [i, row] of rows.entries()) {
    const result = results[i];
    if (!result) continue;
    const at = new Date().toISOString();
    if (result === 'failed') {
      await change([row.id], { failed_at: at });
      continue;
    }
    await change([row.id], { status: result === 'gone' ? 'cancelled' : 'assigned', closed_at: at });
    await resolveTodos(subjectOf(row.userId), null);
    if (result === 'gone') continue;
    given++;
    await logProfileEvent(row.userId, null, 'microsoft-license', { license: result.license });
    if (!row.requestedBy) continue;
    const { data: asker } = await db().from('profiles').select('id, email, full_name').eq('id', row.requestedBy).is('deactivated_at', null).maybeSingle();
    if (asker)
      await notify(baseUrl, {
        module: 'account',
        kind: 'account.microsoft-license-assigned',
        to: [{ id: String(asker.id), email: String(asker.email ?? ''), name: String(asker.full_name || asker.email || '') }],
        title: `${row.personName} has the Microsoft 365 licence`,
        body: `${result.license} was assigned. Word, Excel and Outlook work after signing in.`,
        link: '/team',
        email: {
          module: 'Microsoft 365',
          title: `Licencja przypisana: ${row.personName}`,
          lead: `${row.personName} ma już licencję Microsoft 365. Konto zostało założone przez Ciebie, gdy brakowało wolnej licencji.`,
          todo: `Przekaż tej osobie, że Word, Excel i Outlook działają w pełni po zalogowaniu na konto Microsoft.`,
          details: [
            ['Licencja', result.license],
            ['Login', row.login],
          ],
          button: 'Otwórz Intranet',
        },
      });
  }
  return given;
}
