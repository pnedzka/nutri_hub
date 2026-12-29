// HubSpot accounts of new people (owner's decisions of 26.12.2026): someone makes them in HubSpot, because its API cannot
// set permissions on the company's plan. "Needs a HubSpot account" in Add user gives a to-do and an e-mail to the
// administrators and to people with "Create HubSpot accounts" (hubspot-accounts); the daily run closes the to-do once
// the address is among HubSpot's owners, which n8n copies to nutri-central-db every morning at 6:00. The open to-dos are
// the queue, there is no table. README "Uprawnienia".

import { canUse, toApps } from '../../shared/access.js';
import { centralDb } from './central.js';
import { logError } from './monitoring.js';
import { notify, resolveTodos, type Recipient } from './notifications.js';
import { hubspotReady } from './onboarding.js';
import { logProfileEvent } from './profiles.js';
import { db } from './supabase.js';

const USERS_PAGE = 'https://app-eu1.hubspot.com/settings/48701706/users';
const KIND = 'account.hubspot';
const PREFIX = 'hubspot-account:';

/** Addresses (lower case) of the people who have an account in HubSpot, as of this morning. */
async function hubspotEmails(): Promise<Set<string>> {
  const { data, error } = await centralDb().schema('contracts_api').rpc('transfer_owner_emails', {});
  if (error) throw error;
  return new Set(((data ?? []) as string[]).map((e) => e.toLowerCase()));
}

export interface NewPerson {
  id: string;
  name: string;
  email: string;
  jobTitle?: string | null;
  department?: string | null;
}

/** Asks the people who create HubSpot accounts, unless the person already has one. A failure never undoes the new account. */
export async function requestHubSpotAccount(baseUrl: string, person: NewPerson, asker: { id: string; name: string }): Promise<'requested' | 'exists' | 'failed'> {
  try {
    // When the central database does not answer, asking once too often is better than not at all.
    const known = await hubspotEmails().catch((error) => (logError('hubspotAccounts.emails', error), new Set<string>()));
    if (known.has(person.email.toLowerCase())) {
      await logProfileEvent(person.id, asker.id, 'hubspot', { status: 'exists' });
      return 'exists';
    }
    const { data: people, error } = await db().from('profiles').select('id, email, full_name, role, apps').is('deactivated_at', null);
    if (error) throw error;
    const role = [person.jobTitle, person.department].filter(Boolean).join(', ');
    await notify(baseUrl, {
      module: 'account',
      kind: KIND,
      to: (people ?? [])
        .filter((p) => canUse({ role: p.role === 'admin' ? 'admin' : 'user', apps: toApps(p.apps) }, 'hubspot-accounts'))
        .map((p): Recipient => ({ id: String(p.id), email: String(p.email ?? ''), name: String(p.full_name || p.email || '') })),
      // Also to the one who made the account: someone still has to do it in HubSpot.
      actorId: null,
      title: `Create a HubSpot account for ${person.name}`,
      body: `${person.email}${role ? ` (${role})` : ''}. Add the person in HubSpot → Settings → Users & Teams and set their permissions. This closes by itself the morning after.`,
      // Straight to HubSpot: that is where the work is, and not everyone asked may open the person's account here.
      link: USERS_PAGE,
      subject: PREFIX + person.id,
      email: {
        module: 'HubSpot',
        title: `Potrzebne konto HubSpot dla ${person.name}`,
        lead: `${asker.name} zakłada konto w Intranecie dla ${person.name}. Ta osoba potrzebuje też konta w HubSpocie.`,
        todo: 'Dodaj tę osobę w HubSpocie i ustaw jej uprawnienia. Zadanie w Intranecie zamknie się samo następnego ranka, gdy konto będzie już widoczne.',
        details: [
          ['Imię i nazwisko', person.name],
          ['E-mail', person.email],
          ...(person.jobTitle ? [['Stanowisko', person.jobTitle] as [string, string]] : []),
          ...(person.department ? [['Dział', person.department] as [string, string]] : []),
        ],
        button: 'Dodaj w HubSpocie',
      },
    });
    await logProfileEvent(person.id, asker.id, 'hubspot', { status: 'requested' });
    return 'requested';
  } catch (error) {
    logError('hubspotAccounts.request', error);
    return 'failed';
  }
}

/** The account is not needed after all, or someone ticked it on the onboarding list: nobody has to make it any more. */
export const dropHubSpotRequest = (userId: string, by: { name: string }): Promise<void> => resolveTodos(PREFIX + userId, by);

/** Closes the to-dos of people who have their HubSpot account by now, or who left. Returns how many people. */
export async function closeHubSpotTodos(): Promise<number> {
  const { data, error } = await db().from('notifications').select('subject').eq('kind', KIND).is('resolved_at', null);
  if (error) throw error;
  const ids = [...new Set((data ?? []).map((n) => String(n.subject ?? '')).filter((s) => s.startsWith(PREFIX)).map((s) => s.slice(PREFIX.length)))];
  if (!ids.length) return 0;
  const { data: people, error: peopleError } = await db().from('profiles').select('id, email, deactivated_at').in('id', ids);
  if (peopleError) throw peopleError;
  const active = new Map((people ?? []).filter((p) => !p.deactivated_at).map((p) => [String(p.id), String(p.email ?? '').toLowerCase()]));
  const known = active.size ? await hubspotEmails() : new Set<string>();
  let closed = 0;
  for (const id of ids) {
    const email = active.get(id);
    const ready = email !== undefined && known.has(email);
    if (email !== undefined && !ready) continue;
    await resolveTodos(PREFIX + id, null);
    if (ready) {
      await logProfileEvent(id, null, 'hubspot', { status: 'ready' });
      // The task on the person's onboarding list.
      await hubspotReady(id).catch((e) => logError('onboarding.hubspot', e));
    }
    closed++;
  }
  return closed;
}
