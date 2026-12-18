// Client transfers (/client-transfers): asking to take over a client from HubSpot owner lookup, and the list of requests
// to move clients in HubSpot with the decision (Paweł, 7.12.2026: the same flow as "Ask to take over this client" in a
// contract). Served by api/people.ts with ?resource=client-transfers (12-function limit). Rules: shared/clientTransfers.ts.
//
// Data in the central database (contracts.client_transfers, db/central/client_transfers_owner_lookup.sql). After the
// approval the n8n workflow BmXqu4zvyro0A09a moves the company, its contacts and open tasks in HubSpot (production only).

import { canUse } from '../../shared/access.js';
import {
  canDecideTransfer,
  cleanHandoverIds,
  cleanReason,
  HANDOVER_LIST,
  hubspotIdOf,
  requestProblem,
  seesTransfer,
  type ClientTransferRequest,
  type ClientTransfersView,
  type HandoverResult,
  type MyCompaniesView,
  type TransferCompany,
  type TransferViewer,
} from '../../shared/clientTransfers.js';
import type { ClientTransfer } from '../../shared/contractsApi.js';
import { requireUser } from './auth.js';
import { centralDb } from './central.js';
import { members, uses, type Member } from './contracts.js';
import { appUrl, handle, HttpError, json, readJson } from './http.js';
import { logError } from './monitoring.js';
import { notify, resolveTodos } from './notifications.js';

export const isClientTransfersRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'client-transfers';

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await centralDb().schema('contracts_api').rpc(fn, args);
  if (!error) return data as T;
  if (error.code === 'P0001') throw new HttpError(409, error.message);
  logError(`clientTransfers.${fn}`, new Error(`contracts_api.${fn} failed (${error.code ?? 'unknown'})`), { code: error.code });
  throw new HttpError(
    error.code?.startsWith('PGRST') ? 503 : 500,
    error.code?.startsWith('PGRST')
      ? 'The central database is not ready for client transfers yet. Tell your administrator.'
      : 'The central database did not answer. Try again in a moment.',
  );
}

async function signedIn(request: Request): Promise<{ me: Member; people: Member[] }> {
  const profile = await requireUser(request);
  const people = await members();
  const me = people.find((p) => p.id === profile.id);
  if (!me) throw new HttpError(403, 'Your account is not active.');
  return { me, people };
}

const viewerOf = (me: Member, people: Member[]): TransferViewer => ({
  email: me.email,
  isAdmin: me.isAdmin,
  isContractAdmin: uses(me, 'contracts-admin'),
  manages: people.filter((p) => p.managerId === me.id).map((p) => p.email),
});

/** Traders ask from HubSpot owner lookup: they need it (or the Contract generator). */
const mayAsk = (me: Member) => canUse({ role: me.isAdmin ? 'admin' : 'user', apps: me.apps }, 'owner-lookup') || uses(me, 'contracts');

/** Hands over their own clients without approval (Paweł, 17.12.2026: Michał Roman). Administrators have it too. */
const mayHandOver = (me: Member) => canUse({ role: me.isAdmin ? 'admin' : 'user', apps: me.apps }, 'client-handover');

/** Who can be the new owner: active people with an owner account in HubSpot (n8n needs it), without the giver. */
async function newOwners(me: Member, people: Member[]): Promise<Member[]> {
  const hubspot = new Set(((await call<string[] | null>('transfer_owner_emails', {})) ?? []).map((e) => e.toLowerCase()));
  return people.filter((p) => p.id !== me.id && hubspot.has(p.email.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
}

const recipient = (p: Member) => ({ id: p.id, email: p.email, name: p.name });
const LINK = '/client-transfers';

export function clientTransfersGet(request: Request): Promise<Response> {
  return handle(async () => {
    const { me, people } = await signedIn(request);
    const viewer = viewerOf(me, people);
    const params = new URL(request.url).searchParams;
    const mine = params.get('mine');
    if (mine !== null) {
      if (!mayHandOver(me)) throw new HttpError(403, 'You cannot hand over clients. Ask your administrator.');
      const found = await call<{ total: number; companies: TransferCompany[] } | null>('transfer_my_companies', {
        p_email: me.email, p_query: mine.trim().slice(0, 100), p_limit: HANDOVER_LIST,
      });
      const view: MyCompaniesView = {
        total: found?.total ?? 0,
        companies: (found?.companies ?? []).map((c) => ({ ...c, ownerName: me.name })),
        owners: (await newOwners(me, people)).map((p) => ({ email: p.email, name: p.name })),
      };
      return json(view);
    }
    const company = params.get('company');
    if (company !== null) {
      const id = hubspotIdOf(company);
      if (id === null) throw new HttpError(400, 'The company link is not valid.');
      const found = await call<TransferCompany | null>('transfer_company', { p_hubspot_company_id: id });
      const problem = mayAsk(me) ? requestProblem(found, me, mayHandOver(me)) : "You don't have access to HubSpot owner lookup. Ask your administrator.";
      return json({ company: found, problem });
    }
    const all = (await call<ClientTransfer[] | null>('transfer_list', {})) ?? [];
    const view: ClientTransfersView = {
      transfers: all.filter((t) => seesTransfer(t, viewer)).map((t) => ({ ...t, canDecide: canDecideTransfer(t, viewer) })),
      decider: viewer.isAdmin || viewer.isContractAdmin || viewer.manages.length > 0,
      canHandover: mayHandOver(me),
    };
    return json(view);
  });
}

export function clientTransfersPost(request: Request): Promise<Response> {
  return handle(async () => {
    const { me, people } = await signedIn(request);
    const body = await readJson<ClientTransferRequest>(request);
    const viewer = viewerOf(me, people);
    const actor = { email: me.email, name: me.name };
    const byEmail = (email: string) => people.find((p) => p.email === email.toLowerCase());
    const managesNew = (p: Member, newOwnerEmail: string) => people.some((x) => x.email === newOwnerEmail.toLowerCase() && x.managerId === p.id);
    // The same people decide as in a contract: administrators, contract administration and the new owner's manager.
    const deciders = (newOwnerEmail: string) => people.filter((p) => p.email !== newOwnerEmail.toLowerCase()
      && (p.isAdmin || uses(p, 'contracts-admin') || managesNew(p, newOwnerEmail)));
    const base = appUrl(request);

    if (body?.action === 'request') {
      if (!mayAsk(me)) throw new HttpError(403, "You don't have access to HubSpot owner lookup. Ask your administrator.");
      const id = hubspotIdOf(body.hubspotCompanyId);
      if (id === null) throw new HttpError(400, 'The company link is not valid.');
      const reason = cleanReason(body.reason);
      if ('error' in reason) throw new HttpError(400, reason.error);
      const env = process.env.VERCEL_ENV === 'production' ? 'production' : 'preview';
      const t = await call<ClientTransfer>('transfer_request_company', { p_hubspot_company_id: id, p_actor: actor, p_reason: reason.reason, p_env: env });
      const from = t.fromEmail ? byEmail(t.fromEmail) : undefined;
      const details: [string, string][] = [['Firma', t.companyName], ['Obecny opiekun', t.fromName], ['Nowy opiekun', t.toName], ['Skąd', 'HubSpot owner lookup']];
      await notify(base, {
        module: 'contracts', kind: 'contracts.transfer_requested', to: deciders(t.toEmail).map(recipient), actorId: me.id, subject: `transfer:${t.id}`, link: LINK,
        title: `${t.toName} asks to take over ${t.companyName} from ${t.fromName}`,
        body: `Reason: ${t.reason}`,
        email: {
          module: 'Klienci', title: `Wniosek o przepisanie klienta: ${t.companyName}`,
          lead: `${me.name} prosi o przepisanie na siebie klienta ${t.companyName} (obecny opiekun: ${t.fromName}). Wniosek złożono w HubSpot owner lookup. Zatwierdź albo odrzuć go w Intranecie. Po zatwierdzeniu klient zmieni opiekuna w HubSpot w ciągu 15 minut w dni robocze 7–19.`,
          comment: `Powód podany przez tradera: ${t.reason}`,
          details, button: 'Otwórz wnioski',
          footer: 'Dostajesz tę wiadomość, bo zatwierdzasz przepisania klientów (administrator, administracja kontraktów albo przełożony tradera).',
        },
      });
      if (from) {
        await notify(base, {
          module: 'contracts', kind: 'contracts.transfer_requested_owner', to: [recipient(from)], actorId: me.id, subject: `transfer:${t.id}`, link: LINK,
          title: `${t.toName} asks to take over your client ${t.companyName}`,
          body: 'Administration or the trader\'s manager decides.',
          email: {
            module: 'Klienci', title: `Wniosek o przejęcie Twojego klienta: ${t.companyName}`,
            lead: `${t.toName} prosi o przepisanie na siebie klienta ${t.companyName}, którego jesteś opiekunem w HubSpot. Decyzję podejmie administrator, administracja kontraktów albo przełożony tradera.`,
            comment: `Powód podany przez tradera: ${t.reason}`,
            details, button: 'Otwórz wnioski',
            footer: 'Jeśli się z tym nie zgadzasz, porozmawiaj z administratorem, zanim zatwierdzi wniosek.',
          },
        });
      }
      return json({ transfer: t });
    }

    if (body?.action === 'handover') {
      if (!mayHandOver(me)) throw new HttpError(403, 'You cannot hand over clients. Ask your administrator.');
      const ids = cleanHandoverIds(body.hubspotCompanyIds);
      if ('error' in ids) throw new HttpError(400, ids.error);
      const toEmail = typeof body.toEmail === 'string' ? body.toEmail.trim().toLowerCase() : '';
      const to = (await newOwners(me, people)).find((p) => p.email.toLowerCase() === toEmail);
      if (!to) throw new HttpError(400, 'Choose the new owner from the list.');
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 1000) : '';
      const env = process.env.VERCEL_ENV === 'production' ? 'production' : 'preview';
      const result: HandoverResult = { moved: [], skipped: [] };
      for (const id of ids.ids) {
        try {
          result.moved.push(await call<ClientTransfer>('transfer_handover_company', {
            p_hubspot_company_id: id, p_actor: actor, p_to: { email: to.email, name: to.name }, p_reason: reason, p_env: env,
          }));
        } catch (e) {
          if (!(e instanceof HttpError) || e.status !== 409) throw e;
          result.skipped.push({ hubspotCompanyId: id, error: e.message });
        }
      }
      if (result.moved.length) {
        const names = result.moved.map((t) => t.companyName);
        const shown = names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
        await notify(base, {
          module: 'contracts', kind: 'contracts.transfer_handed_over', to: [recipient(to)], actorId: me.id, subject: `handover:${result.moved[0].id}`, link: LINK,
          title: `${me.name} gave you ${names.length === 1 ? 'a client' : `${names.length} clients`}: ${shown}`,
          body: reason ? `Note: ${reason}` : 'The companies, their contacts and open tasks move to you in HubSpot within 15 minutes.',
          email: {
            module: 'Klienci', title: names.length === 1 ? `Nowy klient od ${me.name}: ${names[0]}` : `${names.length} nowych klientów od ${me.name}`,
            lead: `${me.name} przekazał(a) Ci ${names.length === 1 ? 'klienta' : 'klientów'} w HubSpot. Zostaniesz opiekunem ${names.length === 1 ? 'firmy' : 'firm'}, ${names.length === 1 ? 'jej' : 'ich'} kontaktów i otwartych zadań (w ciągu 15 minut w dni robocze 7–19).`,
            comment: reason ? `Notatka: ${reason}` : undefined,
            details: [['Firmy', names.join(', ')], ['Poprzedni opiekun', me.name]],
            button: 'Otwórz Client transfers',
            footer: 'Dostajesz tę wiadomość, bo zostajesz opiekunem tych klientów w HubSpot.',
          },
        });
      }
      return json(result);
    }

    if (body?.action === 'decide') {
      const current = typeof body.id === 'string' && /^[0-9a-f-]{36}$/i.test(body.id) ? await call<ClientTransfer | null>('transfer_get', { p_id: body.id }) : null;
      if (!current) throw new HttpError(404, 'This request does not exist.');
      if (!canDecideTransfer(current, viewer)) throw new HttpError(403, 'Only administration or the trader\'s manager can decide on this request.');
      const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, 1000) : '';
      const t = await call<ClientTransfer>('transfer_decide', { p_id: current.id, p_approve: Boolean(body.approve), p_actor: actor, p_comment: comment || null });
      // The other deciders' to-do is done: "Done by …" (9.12.2026).
      await resolveTodos(`transfer:${t.id}`, { name: me.name });
      const approved = t.status === 'approved';
      const to = [byEmail(t.toEmail), ...(approved && t.fromEmail ? [byEmail(t.fromEmail)] : [])].filter((p): p is Member => Boolean(p) && p!.id !== me.id);
      const link = t.contractId ? `/contracts/${encodeURIComponent(t.contractId)}` : LINK;
      if (to.length) {
        await notify(base, {
          module: 'contracts', kind: approved ? 'contracts.transfer_approved' : 'contracts.transfer_rejected', to: to.map(recipient), actorId: me.id, subject: `transfer:${t.id}`, link,
          title: approved ? `${t.companyName} moves from ${t.fromName} to ${t.toName}` : `The request to take over ${t.companyName} was rejected`,
          body: `${me.name}${comment ? `: ${comment}` : ''}`,
          email: {
            module: 'Klienci',
            title: approved ? `Klient przepisany: ${t.companyName}` : `Wniosek odrzucony: ${t.companyName}`,
            lead: approved
              ? `${me.name} zatwierdził(a) przepisanie klienta ${t.companyName} z ${t.fromName} na ${t.toName}. W HubSpot zmieni się opiekun firmy, jej kontaktów i otwartych zadań (w ciągu 15 minut w dni robocze 7–19).`
              : `${me.name} odrzucił(a) wniosek o przepisanie klienta ${t.companyName} na ${t.toName}. Opiekunem zostaje ${t.fromName}.`,
            comment: comment ? `Komentarz: ${comment}` : undefined,
            details: [['Firma', t.companyName], ...(t.contractId ? ([['Kontrakt', t.contractId]] as [string, string][]) : [])],
            button: t.contractId ? 'Otwórz kontrakt' : 'Otwórz wnioski',
            footer: 'Dostajesz tę wiadomość, bo dotyczy Twojego klienta albo Twojego wniosku.',
          },
        });
      }
      return json({ transfer: t });
    }

    throw new HttpError(400, 'Unknown action.');
  });
}

/**
 * For the AI Assistant (client_transfers, 17.12.2026, Paweł: the assistant knows about moving clients too): the
 * requests this person sees on Client transfers, what they may decide, and for "Hand over own clients" how many of
 * their own clients there are. The same rules as the page.
 */
export async function transfersFor(email: string, limit = 20): Promise<Record<string, unknown>> {
  const people = await members();
  const me = people.find((p) => p.email === email.toLowerCase());
  if (!me) return { error: 'This person has no active account.' };
  const viewer = viewerOf(me, people);
  const all = (await call<ClientTransfer[] | null>('transfer_list', {})) ?? [];
  const seen = all.filter((t) => seesTransfer(t, viewer));
  const handOver = mayHandOver(me);
  const own = handOver ? await call<{ total: number } | null>('transfer_my_companies', { p_email: me.email, p_query: '', p_limit: 1 }) : null;
  return {
    page: 'Intranet → Client transfers (/client-transfers)',
    canHandOverOwnClients: handOver,
    ...(handOver ? { ownClientsInHubSpot: own?.total ?? 0 } : {}),
    decidesRequests: viewer.isAdmin || viewer.isContractAdmin || viewer.manages.length > 0,
    transfers: seen.slice(0, Math.min(Math.max(limit, 1), 50)).map((t) => ({
      company: t.companyName,
      from: t.fromName,
      to: t.toName,
      how: t.source === 'handover' ? 'handed over by the owner' : t.contractId ? `asked in contract ${t.contractId}` : 'asked in HubSpot owner lookup',
      status: t.status,
      requestedBy: t.requestedByName,
      requestedAt: t.requestedAt,
      ...(t.reason ? { reason: t.reason } : {}),
      ...(t.decidedByName ? { decidedBy: t.decidedByName, decidedAt: t.decidedAt } : {}),
      ...(t.error ? { error: t.error } : {}),
      waitsForThisPerson: canDecideTransfer(t, viewer),
    })),
    statuses: 'pending = waits for a decision; approved = HubSpot changes within 15 minutes (working days 7–19); done = moved in HubSpot; rejected; failed = HubSpot not changed.',
  };
}
