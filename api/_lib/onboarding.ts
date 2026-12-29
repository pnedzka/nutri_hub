// Onboarding (/onboarding, 27.12.2026): the list of tasks for each new person, the register of company equipment and the
// handover card. Served by api/people.ts with ?resource=onboarding (12-function limit). Shapes and rules:
// shared/onboarding.ts; tables in the Intranet's own database (db/schema.sql). README "Onboarding i sprzęt".
//
// A list may start before the account (the phone has to work first) and Add user then links the account to it
// (accountCreated); an account made without a list gets one. The Intranet ticks what it knows itself (account, mailbox,
// Microsoft 365, HubSpot, handover). No passwords are kept here.
//
// Onboarding is in Polish (Paweł 28.12.2026), also its notifications. Errors are in English like everywhere on the
// server, because the register and reservations share them; the pages translate them (shared/polish.ts).
//
//   GET ?view=board             → { onboardings: OnboardingSummary[], helpers: Helper[] }
//   GET ?view=one&id=           → { onboarding: OnboardingDetail, helpers }
//   GET ?view=held[&user=]      → { equipment: HeldDevice[] }: one's own (everyone); another person's (as the module)
//   GET ?view=equipment         → { equipment: Equipment[] }
//   GET ?view=equipment-history&id= → { events: EquipmentEvent[] }
//   GET ?view=tasks             → { tasks: TemplateTask[], helpers }
//   POST { action, … }          → start, edit, lead, item, reserve, release, card, handover, remove, equipmentSave,
//                                 equipmentAssign, equipmentReturn, equipmentStatus, taskSave, taskMove, taskRemove

import { isAvailable, toApps, type Role } from '../../shared/access.js';
import {
  cleanCard, cleanEquipment, cleanOnboarding, cleanTask, dueOn, EQUIPMENT_STATUS_NAMES, EQUIPMENT_TYPES, ITEM_STATUSES, isLaptop, isOverdue, LAPTOP_NAMES, manualStatuses,
  OnboardingError, progress, seesEquipment, seesOnboarding, STAGE_NAMES, STAGES, taskApplies, TYPE_NAMES,
  type Auto, type Equipment, type EquipmentEvent, type EquipmentStatus, type EquipmentType, type HeldDevice, type Helper, type ItemStatus, type Laptop,
  type OnboardingDetail, type OnboardingInput, type OnboardingItem, type OnboardingSummary, type Scope, type Stage, type TemplateTask,
} from '../../shared/onboarding.js';
import { isUuid } from '../../shared/profile.js';
import { requireUser, type Profile } from './auth.js';
import { appUrl, handle, HttpError, json, readJson } from './http.js';
import { dropHubSpotRequest, requestHubSpotAccount } from './hubspotAccounts.js';
import { todayInPoland } from './leave.js';
import { logError } from './monitoring.js';
import { notify, resolveTodos, type Recipient } from './notifications.js';
import { db } from './supabase.js';

export const isOnboardingRequest = (request: Request) => new URL(request.url).searchParams.get('resource') === 'onboarding';
export const onboardingOn = () => isAvailable('onboarding', process.env.VITE_HUB_MODULES);

const OVERDUE = 'onboarding.overdue';
const subjectOf = (id: string) => `onboarding:${id}`;

type Row = Record<string, unknown>;
const str = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

async function requireOnboarding(request: Request): Promise<Profile> {
  if (!onboardingOn()) throw new HttpError(404, 'Onboarding is not available yet.');
  const person = await requireUser(request);
  if (!seesOnboarding(person)) throw new HttpError(403, "You don't have access to Onboarding. Ask your administrator.");
  return person;
}

/** The register opens also with "Equipment" alone (28.12.2026). */
async function requireEquipment(request: Request): Promise<Profile> {
  if (!onboardingOn()) throw new HttpError(404, 'Equipment is not available yet.');
  const person = await requireUser(request);
  if (!seesEquipment(person)) throw new HttpError(403, "You don't have access to Equipment. Ask your administrator.");
  return person;
}

const REGISTER_VIEWS = ['equipment', 'equipment-history'];
const REGISTER_ACTIONS = ['equipmentSave', 'equipmentAssign', 'equipmentReturn', 'equipmentStatus'];

function idOf(value: unknown, what: string): string {
  if (typeof value !== 'string' || !isUuid(value)) throw new HttpError(400, `${what} is invalid.`);
  return value;
}

/** The shared rules' messages as 400. */
function checked<T>(clean: () => T): T {
  try {
    return clean();
  } catch (error) {
    if (error instanceof OnboardingError) throw new HttpError(400, error.message);
    throw error;
  }
}

interface Account extends Recipient {
  active: boolean;
  isAdmin: boolean;
  /** Opens the module, so may lead an onboarding and get tasks. */
  helps: boolean;
  startDate: string | null;
}

async function accounts(): Promise<Map<string, Account>> {
  const { data, error } = await db().from('profiles').select('id, email, full_name, role, apps, deactivated_at, start_date');
  if (error) throw error;
  return new Map(
    ((data ?? []) as Row[]).map((r) => {
      const role = r.role === 'admin' ? 'admin' : 'user';
      const active = !r.deactivated_at;
      return [String(r.id), { id: String(r.id), email: String(r.email ?? ''), name: str(r.full_name)?.trim() || String(r.email ?? ''), active, isAdmin: role === 'admin', helps: active && seesOnboarding({ role, apps: toApps(r.apps) }), startDate: str(r.start_date) }];
    }),
  );
}

const helpersOf = (people: Map<string, Account>): Helper[] =>
  [...people.values()].filter((p) => p.helps).map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'pl'));

const byStage = (a: { stage: Stage; position: number }, b: { stage: Stage; position: number }) => STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage) || a.position - b.position;

/** The person's first day: from the account once there is one (it is changed in User management). */
const startOf = (row: Row, people: Map<string, Account>) => (row.user_id ? (people.get(String(row.user_id))?.startDate ?? null) : str(row.start_date));

type Item = OnboardingItem & { position: number };
function itemOf(row: Row, onboarding: Row, people: Map<string, Account>): Item {
  const own = people.get(String(row.assignee_id ?? ''));
  const assignee = own?.active ? own : people.get(String(onboarding.lead_id ?? ''));
  return {
    id: String(row.id), stage: row.stage as Stage, title: String(row.title), instructions: String(row.instructions ?? ''), auto: (str(row.auto) as Auto | null) ?? null,
    dueOn: dueOn(startOf(onboarding, people), Number(row.offset_days)), assigneeId: assignee?.id ?? null, assigneeName: assignee?.name ?? null,
    status: row.status as ItemStatus, doneAt: str(row.done_at), doneBy: row.done_by ? (people.get(String(row.done_by))?.name ?? 'Były użytkownik') : null, position: Number(row.position),
  };
}

function summaryOf(row: Row, items: Item[], people: Map<string, Account>, today: string): OnboardingSummary {
  const leadId = str(row.lead_id);
  return {
    id: String(row.id), userId: str(row.user_id), fullName: String(row.full_name), jobTitle: str(row.job_title), department: str(row.department), startDate: startOf(row, people),
    laptop: row.laptop as Laptop, leadId, leadName: leadId ? (people.get(leadId)?.name ?? null) : null, closedAt: str(row.closed_at), ...progress(items, today),
  };
}

const EQUIPMENT_COLUMNS = 'id, type, model, code, serial, notes, status, holder_id, holder_name, onboarding_id';
function equipmentOf(row: Row, people: Map<string, Account>): Equipment {
  const holder = row.holder_id ? people.get(String(row.holder_id)) : undefined;
  return {
    id: String(row.id), type: row.type as EquipmentType, model: String(row.model), code: str(row.code), serial: str(row.serial), notes: str(row.notes), status: row.status as EquipmentStatus,
    holderId: str(row.holder_id), holderName: holder?.name ?? str(row.holder_name), holderLeft: row.status === 'assigned' && !holder?.active, onboardingId: str(row.onboarding_id),
  };
}

async function equipmentList(people: Map<string, Account>): Promise<Equipment[]> {
  const { data, error } = await db().from('equipment').select(EQUIPMENT_COLUMNS);
  if (error) throw error;
  return ((data ?? []) as Row[]).map((r) => equipmentOf(r, people)).sort((a, b) => TYPE_NAMES[a.type].localeCompare(TYPE_NAMES[b.type]) || (a.code ?? a.model).localeCompare(b.code ?? b.model, 'pl', { numeric: true }));
}

/** What the person has now, without the register's notes. */
export async function heldBy(userId: string): Promise<HeldDevice[]> {
  const { data, error } = await db().from('equipment').select('id, type, model, code, serial').eq('holder_id', userId).eq('status', 'assigned');
  if (error) throw error;
  return ((data ?? []) as Row[])
    .map((r) => ({ id: String(r.id), type: r.type as EquipmentType, model: String(r.model), code: str(r.code), serial: str(r.serial) }))
    .sort((a, b) => EQUIPMENT_TYPES.indexOf(a.type) - EQUIPMENT_TYPES.indexOf(b.type) || a.model.localeCompare(b.model, 'pl'));
}

/** Every list with its tasks, the open ones first, by start date. */
async function lists(people: Map<string, Account>, today: string, onlyId?: string): Promise<{ row: Row; items: Item[]; summary: OnboardingSummary }[]> {
  const rowsQuery = db().from('onboardings').select('*');
  const itemsQuery = db().from('onboarding_items').select('*');
  const [{ data: rows, error }, { data: items, error: itemsError }] = await Promise.all([
    onlyId ? rowsQuery.eq('id', onlyId) : rowsQuery.order('created_at', { ascending: false }).limit(200),
    onlyId ? itemsQuery.eq('onboarding_id', onlyId) : itemsQuery.order('id').limit(10_000),
  ]);
  if (error) throw error;
  if (itemsError) throw itemsError;
  return ((rows ?? []) as Row[])
    .map((row) => {
      const own = ((items ?? []) as Row[]).filter((i) => i.onboarding_id === row.id).map((i) => itemOf(i, row, people)).sort(byStage);
      return { row, items: own, summary: summaryOf(row, own, people, today) };
    })
    .sort((a, b) => Number(Boolean(a.summary.closedAt)) - Number(Boolean(b.summary.closedAt)) || (a.summary.startDate ?? '9999').localeCompare(b.summary.startDate ?? '9999'));
}

async function one(id: string, people?: Map<string, Account>) {
  const known = people ?? (await accounts());
  const [found] = await lists(known, todayInPoland(), id);
  if (!found) throw new HttpError(404, 'This onboarding no longer exists.');
  return { ...found, people: known };
}

async function detail(id: string): Promise<{ onboarding: OnboardingDetail; helpers: Helper[] }> {
  const { row, items, summary, people } = await one(id);
  const all = await equipmentList(people);
  return {
    onboarding: {
      ...summary,
      items,
      equipment: all.filter((e) => e.onboardingId === id && (e.status === 'reserved' || e.status === 'assigned')),
      free: all.filter((e) => e.status === 'available'),
      accessories: String(row.accessories ?? ''),
      remarks: String(row.remarks ?? ''),
      handedOverOn: str(row.handed_over_on),
    },
    helpers: helpersOf(people),
  };
}

async function templateTasks(): Promise<(TemplateTask & { position: number })[]> {
  const { data, error } = await db().from('onboarding_tasks').select('*');
  if (error) throw error;
  return ((data ?? []) as Row[])
    .map((r) => ({
      id: String(r.id), stage: r.stage as Stage, title: String(r.title), instructions: String(r.instructions ?? ''), scope: r.scope as Scope, departments: (r.departments as string[] | null) ?? [],
      offsetDays: Number(r.offset_days), auto: (str(r.auto) as Auto | null) ?? null, assigneeId: str(r.assignee_id), position: Number(r.position),
    }))
    .sort(byStage);
}

/**
 * Makes the list fit the person: adds the tasks of the template it lacks, and takes away open ones that no longer apply
 * (another laptop or department). What is already done or marked as not needed stays.
 */
async function fillTasks(id: string, person: { laptop: Laptop; department: string | null }): Promise<void> {
  const [template, { data, error }] = await Promise.all([templateTasks(), db().from('onboarding_items').select('id, task_id, status').eq('onboarding_id', id)]);
  if (error) throw error;
  const have = (data ?? []) as Row[];
  const missing = template.filter((t) => taskApplies(t, person) && !have.some((i) => i.task_id === t.id));
  const surplus = have.filter((i) => i.status === 'open' && template.some((t) => t.id === i.task_id && !taskApplies(t, person)));
  if (missing.length) {
    const { error: addError } = await db().from('onboarding_items').insert(
      missing.map((t) => ({ onboarding_id: id, task_id: t.id, stage: t.stage, title: t.title, instructions: t.instructions, auto: t.auto, offset_days: t.offsetDays, assignee_id: t.assigneeId, position: t.position })),
    );
    if (addError) throw addError;
  }
  if (surplus.length) {
    const { error: removeError } = await db().from('onboarding_items').delete().in('id', surplus.map((i) => String(i.id)));
    if (removeError) throw removeError;
  }
}

/** Closes the list when nothing is open, opens it again otherwise, and closes the to-dos of people with nothing late. */
async function settle(id: string, by: { name: string } | null): Promise<void> {
  const { items, summary, people } = await one(id);
  const closed = items.length > 0 && items.every((i) => i.status !== 'open');
  if (closed !== Boolean(summary.closedAt)) {
    const { error } = await db().from('onboardings').update({ closed_at: closed ? new Date().toISOString() : null }).eq('id', id);
    if (error) throw error;
  }
  const { data, error } = await db().from('notifications').select('user_id').eq('kind', OVERDUE).eq('subject', subjectOf(id)).is('resolved_at', null);
  if (error) throw error;
  const late = lateBy(items, people, todayInPoland());
  const settled = [...new Set(((data ?? []) as Row[]).map((n) => String(n.user_id)))].filter((userId) => !late.has(userId));
  if (settled.length) await resolveTodos(subjectOf(id), by, settled);
}

/** Late tasks by the person who does them; those of nobody go to the administrators. */
function lateBy(items: Item[], people: Map<string, Account>, today: string): Map<string, Item[]> {
  const late = new Map<string, Item[]>();
  for (const item of items.filter((i) => isOverdue(i, today))) {
    const assignee = item.assigneeId ? people.get(item.assigneeId) : undefined;
    const to = assignee?.helps ? [assignee] : [...people.values()].filter((p) => p.active && p.isAdmin);
    for (const person of to) late.set(person.id, [...(late.get(person.id) ?? []), item]);
  }
  return late;
}

async function createList(input: OnboardingInput, creatorId: string, userId: string | null): Promise<string> {
  const { data, error } = await db()
    .from('onboardings')
    .insert({ user_id: userId, full_name: input.fullName, job_title: input.jobTitle, department: input.department, start_date: input.startDate, laptop: input.laptop, lead_id: creatorId, created_by: creatorId })
    .select('id')
    .single();
  if (error) throw error;
  const id = String(data.id);
  try {
    await fillTasks(id, input);
  } catch (e) {
    // A list without tasks would look finished.
    await db().from('onboardings').delete().eq('id', id);
    throw e;
  }
  return id;
}

/** Tells the people with tasks of their own (e.g. the network administrator) that a list has started. */
async function announce(baseUrl: string, id: string, actor: Profile): Promise<void> {
  const { items, summary, people } = await one(id);
  const own = new Map<string, Item[]>();
  for (const item of items) if (item.status === 'open' && item.assigneeId && item.assigneeId !== summary.leadId) own.set(item.assigneeId, [...(own.get(item.assigneeId) ?? []), item]);
  for (const [userId, tasks] of own) {
    const person = people.get(userId);
    if (!person?.helps) continue;
    await notify(baseUrl, {
      module: 'onboarding', kind: 'onboarding.started', to: [person], actorId: actor.id, subject: subjectOf(id), link: `/onboarding/${id}`,
      title: `Masz zadania przy wdrożeniu: ${summary.fullName} (${tasks.length})`,
      body: tasks.map((t) => t.title).join(', '),
      email: {
        module: 'Wdrożenie', title: `Zadania przy wdrożeniu: ${summary.fullName}`, lead: `${actor.full_name || actor.email} przygotowuje sprzęt i konta dla nowej osoby. Część zadań jest Twoja.`,
        todo: 'Zrób swoje zadania i odhacz je na liście w Intranecie.', details: taskLines(tasks), button: 'Otwórz listę',
      },
    });
  }
}

const taskLines = (tasks: Item[]): [string, string][] => tasks.slice(0, 15).map((t) => [t.dueOn ? `Do ${t.dueOn.split('-').reverse().join('.')}` : 'Bez terminu', t.title]);

async function log(equipmentIds: string[], action: string, person: string | null, actorId: string): Promise<void> {
  if (!equipmentIds.length) return;
  const { error } = await db().from('equipment_events').insert(equipmentIds.map((id) => ({ equipment_id: id, action, person, actor_id: actorId })));
  if (error) logError('onboarding.equipmentEvent', error, { action });
}

/** Changes a device only if it is still in the state the person saw; otherwise says so. */
async function moveEquipment(id: string, from: readonly EquipmentStatus[], change: Row): Promise<void> {
  const { data, error } = await db().from('equipment').update({ ...change, updated_at: new Date().toISOString() }).eq('id', id).in('status', [...from]).select('id');
  if (error) throw error;
  if (!data?.length) throw new HttpError(409, 'Someone has just changed this device. Refresh the page.');
}

const FREE = { status: 'available', holder_id: null, holder_name: null, onboarding_id: null };

// ─── From Add user and the daily run ──────────────────────────────────────

export interface AccountOutcome {
  /** The list Add user was opened from. */
  onboardingId: unknown;
  /** 'mac' | 'none' for a new list; anything else = no list. */
  laptop: unknown;
  jobTitle: string | null;
  department: string | null;
  startDate: string | null;
  /** What became of each part; undefined = still open. */
  mailbox?: ItemStatus;
  microsoft?: ItemStatus;
  hubspot?: ItemStatus;
}

/**
 * After Add user made an account: links it to the person's list (the one Add user was opened from, or an open one with the
 * same name and no account yet) or starts a new list, and ticks what is done. Returns the list's id. A failure never
 * undoes the account.
 */
export async function accountCreated(baseUrl: string, creator: Profile, person: { id: string; name: string }, outcome: AccountOutcome): Promise<string | null | 'failed'> {
  if (!onboardingOn()) return null;
  try {
    const { data, error } = await db().from('onboardings').select('id, full_name, laptop').is('user_id', null).is('closed_at', null);
    if (error) throw error;
    const waiting = (data ?? []) as Row[];
    const sameName = waiting.filter((o) => String(o.full_name).trim().toLowerCase() === person.name.trim().toLowerCase());
    const found = waiting.find((o) => o.id === outcome.onboardingId) ?? (sameName.length === 1 ? sameName[0] : undefined);
    const details = { jobTitle: outcome.jobTitle, department: outcome.department, startDate: outcome.startDate };
    let id: string;
    if (found) {
      id = String(found.id);
      const { error: linkError } = await db().from('onboardings').update({ user_id: person.id, full_name: person.name, job_title: details.jobTitle, department: details.department, start_date: details.startDate }).eq('id', id);
      if (linkError) throw linkError;
      await fillTasks(id, { laptop: found.laptop as Laptop, department: details.department });
    } else if (isLaptop(outcome.laptop)) {
      id = await createList({ fullName: person.name, ...details, laptop: outcome.laptop }, creator.id, person.id);
      await announce(baseUrl, id, creator);
    } else return null;
    await tick(id, { account: 'done', mailbox: outcome.mailbox, microsoft: outcome.microsoft, hubspot: outcome.hubspot });
    await settle(id, null);
    return id;
  } catch (error) {
    logError('onboarding.accountCreated', error);
    return 'failed';
  }
}

/** Ticks open tasks the Intranet knows about. */
async function tick(id: string, results: Partial<Record<Auto, ItemStatus>>, actorId: string | null = null): Promise<void> {
  for (const [auto, status] of Object.entries(results)) {
    if (!status || status === 'open') continue;
    const { error } = await db().from('onboarding_items').update({ status, done_at: new Date().toISOString(), done_by: actorId }).eq('onboarding_id', id).eq('auto', auto).eq('status', 'open');
    if (error) throw error;
  }
}

/** The person's HubSpot account is there (api/_lib/hubspotAccounts.ts, the daily run). */
export async function hubspotReady(userId: string): Promise<void> {
  if (!onboardingOn()) return;
  const { data, error } = await db().from('onboardings').select('id').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (!data) return;
  await tick(String(data.id), { hubspot: 'done' });
  await settle(String(data.id), null);
}

/** Working days, every morning: a to-do and an e-mail for each person with late tasks, once until they are done. */
export async function remindOnboarding(baseUrl: string, today: string): Promise<number> {
  if (!onboardingOn()) return 0;
  const people = await accounts();
  const { data, error } = await db().from('notifications').select('user_id, subject').eq('kind', OVERDUE).is('resolved_at', null);
  if (error) throw error;
  const told = new Set(((data ?? []) as Row[]).map((n) => `${String(n.subject)}|${String(n.user_id)}`));
  let sent = 0;
  for (const { items, summary } of await lists(people, today)) {
    if (summary.closedAt) continue;
    for (const [userId, tasks] of lateBy(items, people, today)) {
      if (told.has(`${subjectOf(summary.id)}|${userId}`)) continue;
      await notify(baseUrl, {
        module: 'onboarding', kind: OVERDUE, to: [people.get(userId)!], actorId: null, subject: subjectOf(summary.id), link: `/onboarding/${summary.id}`,
        title: `Zaległe zadania przy wdrożeniu: ${summary.fullName} (${tasks.length})`,
        body: tasks.map((t) => t.title).join(', '),
        email: {
          module: 'Wdrożenie', title: `Zaległe zadania: ${summary.fullName}`, lead: `Na liście wdrożenia tej osoby minął termin zadań: ${tasks.length}.`,
          todo: 'Zrób je i odhacz albo oznacz jako niepotrzebne. Zadanie w Intranecie zamknie się samo.', details: taskLines(tasks), button: 'Otwórz listę',
        },
      });
      sent++;
    }
  }
  return sent;
}

/** For the AI Assistant: open lists with what is left, and the register, as the pages show them; `lists` only for people who open Onboarding. */
export async function onboardingForChat(person: { role: Role; apps: readonly string[] }) {
  const people = await accounts();
  const today = todayInPoland();
  const [all, equipment] = await Promise.all([seesOnboarding(person) ? lists(people, today) : null, equipmentList(people)]);
  return {
    page: all ? '/onboarding' : '/equipment',
    equipmentPage: '/equipment',
    onboardings: all?.slice(0, 20).map(({ summary: s, items }) => ({
      person: s.fullName, department: s.department, firstDay: s.startDate, equipment: LAPTOP_NAMES[s.laptop], ledBy: s.leadName, finished: Boolean(s.closedAt), done: s.done, tasks: s.total, page: `/onboarding/${s.id}`,
      open: items.filter((i) => i.status === 'open').map((i) => ({ task: i.title, stage: STAGE_NAMES[i.stage], due: i.dueOn, who: i.assigneeName, ...(isOverdue(i, today) ? { late: true } : {}) })),
    })),
    equipment: equipment.map((e) => ({ type: TYPE_NAMES[e.type], model: e.model, stickerCode: e.code, serial: e.serial, status: EQUIPMENT_STATUS_NAMES[e.status], person: e.holderName, ...(e.holderLeft ? { personLeft: true } : {}) })),
  };
}

// ─── The API of the pages ─────────────────────────────────────────────────

export function onboardingGet(request: Request): Promise<Response> {
  return handle(async () => {
    const params = new URL(request.url).searchParams;
    if (params.get('view') === 'held') {
      if (!onboardingOn()) throw new HttpError(404, 'Onboarding is not available yet.');
      const me = await requireUser(request);
      const asked = params.get('user');
      const userId = asked === null ? me.id : idOf(asked, 'The person');
      if (userId !== me.id && !seesEquipment(me)) throw new HttpError(403, 'You can only see your own equipment.');
      return json({ equipment: await heldBy(userId) });
    }
    await (REGISTER_VIEWS.includes(params.get('view') ?? '') ? requireEquipment(request) : requireOnboarding(request));
    switch (params.get('view')) {
      case 'one':
        return json(await detail(idOf(params.get('id'), 'The onboarding')));
      case 'equipment':
        return json({ equipment: await equipmentList(await accounts()) });
      case 'equipment-history': {
        const { data, error } = await db().from('equipment_events').select('id, action, person, actor_id, created_at').eq('equipment_id', idOf(params.get('id'), 'The device')).order('id', { ascending: false }).limit(100);
        if (error) throw error;
        const people = await accounts();
        const events: EquipmentEvent[] = ((data ?? []) as Row[]).map((e) => ({ id: String(e.id), action: String(e.action), person: str(e.person), actor: e.actor_id ? (people.get(String(e.actor_id))?.name ?? null) : null, createdAt: String(e.created_at) }));
        return json({ events });
      }
      case 'tasks': {
        const [tasks, people] = await Promise.all([templateTasks(), accounts()]);
        return json({ tasks, helpers: helpersOf(people) });
      }
      default: {
        const people = await accounts();
        return json({ onboardings: (await lists(people, todayInPoland())).map((l) => l.summary), helpers: helpersOf(people) });
      }
    }
  });
}

interface Body {
  action?: unknown;
  id?: unknown;
  onboarding?: unknown;
  equipment?: unknown;
  equipmentId?: unknown;
  task?: unknown;
  status?: unknown;
  userId?: unknown;
  card?: unknown;
  up?: unknown;
}

export function onboardingPost(request: Request): Promise<Response> {
  return handle(async () => {
    const me = await requireEquipment(request);
    const by = { name: me.full_name || me.email };
    const body = await readJson<Body>(request);
    // Everything but the register belongs to Onboarding.
    if (!REGISTER_ACTIONS.includes(String(body.action)) && !seesOnboarding(me)) throw new HttpError(403, "You don't have access to Onboarding. Ask your administrator.");
    const listId = () => idOf(body.id, 'The onboarding');
    const deviceId = () => idOf(body.equipmentId, 'The device');

    switch (body.action) {
      case 'start': {
        const id = await createList(checked(() => cleanOnboarding(body.onboarding)), me.id, null);
        await announce(appUrl(request), id, me).catch((error) => logError('onboarding.announce', error));
        return json({ id }, 201);
      }
      case 'edit': {
        const { row } = await one(listId());
        const input = checked(() => cleanOnboarding(body.onboarding));
        // Once there is an account, its start date is the one in User management.
        const { error } = await db().from('onboardings').update({ full_name: input.fullName, job_title: input.jobTitle, department: input.department, laptop: input.laptop, ...(row.user_id ? {} : { start_date: input.startDate }) }).eq('id', listId());
        if (error) throw error;
        await fillTasks(listId(), input);
        await settle(listId(), by);
        return json(await detail(listId()));
      }
      case 'lead': {
        const { people, summary } = await one(listId());
        const lead = people.get(idOf(body.userId, 'The person'));
        if (!lead?.helps) throw new HttpError(400, 'Choose someone who has access to Onboarding.');
        const { error } = await db().from('onboardings').update({ lead_id: lead.id }).eq('id', listId());
        if (error) throw error;
        await settle(listId(), by);
        await notify(appUrl(request), { module: 'onboarding', kind: 'onboarding.lead', to: [lead], actorId: me.id, subject: subjectOf(listId()), link: `/onboarding/${listId()}`, title: `Prowadzisz wdrożenie: ${summary.fullName}`, body: 'Otwórz listę zadań.' });
        return json(await detail(listId()));
      }
      case 'item': {
        const itemId = idOf((body.task as Row | undefined)?.id, 'The task');
        if (!(ITEM_STATUSES as readonly unknown[]).includes(body.status)) throw new HttpError(400, 'Unknown status.');
        const open = body.status === 'open';
        const { items, summary, people } = await one(listId());
        const before = items.find((i) => i.id === itemId);
        const { data, error } = await db()
          .from('onboarding_items')
          .update({ status: body.status, done_at: open ? null : new Date().toISOString(), done_by: open ? null : me.id })
          .eq('id', itemId)
          .eq('onboarding_id', listId())
          .select('id');
        if (error) throw error;
        if (!data?.length) throw new HttpError(404, 'This task no longer exists. Refresh the page.');
        // With the account made, HubSpot has a to-do of its own with the people who create those accounts: it goes with
        // the task, and comes back when the task crossed out is needed after all.
        const person = before?.auto === 'hubspot' && summary.userId ? people.get(summary.userId) : undefined;
        if (person && !open) await dropHubSpotRequest(person.id, by);
        if (person && open && before?.status === 'skipped') await requestHubSpotAccount(appUrl(request), { ...person, jobTitle: summary.jobTitle, department: summary.department }, { id: me.id, name: by.name });
        await settle(listId(), by);
        return json(await detail(listId()));
      }
      case 'reserve': {
        const { summary } = await one(listId());
        await moveEquipment(deviceId(), ['available'], { status: 'reserved', holder_id: summary.userId, holder_name: summary.fullName, onboarding_id: listId() });
        await log([deviceId()], 'reserved', summary.fullName, me.id);
        return json(await detail(listId()));
      }
      case 'release': {
        const { summary } = await one(listId());
        const { data, error } = await db().from('equipment').update({ ...FREE, updated_at: new Date().toISOString() }).eq('id', deviceId()).eq('onboarding_id', listId()).eq('status', 'reserved').select('id');
        if (error) throw error;
        if (!data?.length) throw new HttpError(409, 'Someone has just changed this device. Refresh the page.');
        await log([deviceId()], 'released', summary.fullName, me.id);
        return json(await detail(listId()));
      }
      case 'card': {
        const { error } = await db().from('onboardings').update(checked(() => cleanCard(body.card))).eq('id', listId());
        if (error) throw error;
        return json(await detail(listId()));
      }
      case 'handover': {
        const { summary } = await one(listId());
        if (!summary.userId) throw new HttpError(400, 'Create the account first: the equipment is then in use by that person.');
        const { data, error } = await db().from('equipment').update({ status: 'assigned', holder_id: summary.userId, holder_name: summary.fullName, updated_at: new Date().toISOString() }).eq('onboarding_id', listId()).eq('status', 'reserved').select('id');
        if (error) throw error;
        if (!data?.length) throw new HttpError(400, 'Reserve the equipment first.');
        await log((data as Row[]).map((r) => String(r.id)), 'assigned', summary.fullName, me.id);
        const { error: dateError } = await db().from('onboardings').update({ handed_over_on: todayInPoland() }).eq('id', listId());
        if (dateError) throw dateError;
        await tick(listId(), { handover: 'done' }, me.id);
        await settle(listId(), by);
        return json(await detail(listId()));
      }
      case 'remove': {
        const { summary } = await one(listId());
        const { data, error } = await db().from('equipment').update({ ...FREE, updated_at: new Date().toISOString() }).eq('onboarding_id', listId()).eq('status', 'reserved').select('id');
        if (error) throw error;
        await log(((data ?? []) as Row[]).map((r) => String(r.id)), 'released', summary.fullName, me.id);
        const { error: removeError } = await db().from('onboardings').delete().eq('id', listId());
        if (removeError) throw removeError;
        await resolveTodos(subjectOf(listId()), by);
        return json({ ok: true });
      }

      case 'equipmentSave': {
        const input = checked(() => cleanEquipment(body.equipment));
        const known = body.equipmentId === undefined ? null : deviceId();
        const { data, error } = known
          ? await db().from('equipment').update({ ...input, updated_at: new Date().toISOString() }).eq('id', known).select('id')
          : await db().from('equipment').insert(input).select('id');
        if (error?.code === '23505') throw new HttpError(400, `Another device already has the code ${input.code}.`);
        if (error) throw error;
        if (!data?.length) throw new HttpError(404, 'This device no longer exists.');
        await log([String(data[0].id)], known ? 'edited' : 'added', null, me.id);
        return json({ id: String(data[0].id) });
      }
      case 'equipmentAssign': {
        const person = (await accounts()).get(idOf(body.userId, 'The person'));
        if (!person?.active) throw new HttpError(400, 'Choose someone with an active account.');
        // Also straight from someone else: the register is corrected in one step, and the history shows both.
        const before = (await equipmentList(await accounts())).find((e) => e.id === deviceId());
        if (before?.status === 'assigned' && before.holderId === person.id) throw new HttpError(400, `${person.name} already has this device.`);
        await moveEquipment(deviceId(), ['available', 'assigned'], { status: 'assigned', holder_id: person.id, holder_name: person.name, onboarding_id: null });
        if (before?.status === 'assigned') await log([deviceId()], 'returned', before.holderName, me.id);
        await log([deviceId()], 'assigned', person.name, me.id);
        return json({ ok: true });
      }
      case 'equipmentReturn': {
        const device = (await equipmentList(await accounts())).find((e) => e.id === deviceId());
        await moveEquipment(deviceId(), ['assigned'], FREE);
        await log([deviceId()], 'returned', device?.holderName ?? null, me.id);
        return json({ ok: true });
      }
      case 'equipmentStatus': {
        const status = body.status as EquipmentStatus;
        const from = (['available', 'repair', 'retired'] as const).filter((s) => manualStatuses(s).includes(status));
        if (!from.length) throw new HttpError(400, 'Unknown status.');
        await moveEquipment(deviceId(), from, { ...FREE, status });
        await log([deviceId()], status, null, me.id);
        return json({ ok: true });
      }

      case 'taskSave': {
        const input = checked(() => cleanTask(body.task));
        if (input.assigneeId && !(await accounts()).get(input.assigneeId)?.helps) throw new HttpError(400, 'Choose someone who has access to Onboarding.');
        const row = { stage: input.stage, title: input.title, instructions: input.instructions, scope: input.scope, departments: input.departments, offset_days: input.offsetDays, assignee_id: input.assigneeId };
        const query = body.id === undefined
          ? db().from('onboarding_tasks').insert({ ...row, position: Math.max(0, ...(await templateTasks()).map((t) => t.position)) + 10 })
          : db().from('onboarding_tasks').update(row).eq('id', idOf(body.id, 'The task'));
        const { error } = await query;
        if (error) throw error;
        return json({ ok: true });
      }
      case 'taskMove': {
        const tasks = await templateTasks();
        const at = tasks.findIndex((t) => t.id === body.id);
        const other = tasks[at + (body.up === true ? -1 : 1)];
        if (at < 0 || !other || other.stage !== tasks[at].stage) return json({ ok: true });
        // Fresh numbers for the stage, so two tasks with the same number also change places.
        const stage = tasks.filter((t) => t.stage === other.stage);
        const i = stage.findIndex((t) => t.id === body.id);
        const j = stage.indexOf(other);
        [stage[i], stage[j]] = [stage[j], stage[i]];
        for (const [n, t] of stage.entries()) {
          const { error } = await db().from('onboarding_tasks').update({ position: (n + 1) * 10 }).eq('id', t.id);
          if (error) throw error;
        }
        return json({ ok: true });
      }
      case 'taskRemove': {
        const { error } = await db().from('onboarding_tasks').delete().eq('id', idOf(body.id, 'The task')).is('auto', null);
        if (error) throw error;
        return json({ ok: true });
      }
      default:
        throw new HttpError(400, 'Unknown action.');
    }
  });
}
