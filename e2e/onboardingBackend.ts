import type { Request } from '@playwright/test';
import {
  cleanCard, cleanEquipment, cleanOnboarding, cleanTask, dueOn, OnboardingError, progress, seesEquipment, seesOnboarding, STAGES, taskApplies,
  type Equipment, type EquipmentEvent, type Laptop, type OnboardingDetail, type OnboardingInput, type OnboardingItem, type TemplateTask,
} from '../shared/onboarding.ts';

// Onboarding (api/_lib/onboarding.ts) in memory, with the server's rules (shared/onboarding.ts). Every person and device
// is made up.

type List = Omit<OnboardingDetail, 'items' | 'equipment' | 'free' | 'done' | 'total' | 'overdue' | 'leadName'> & { items: (OnboardingItem & { offset: number })[] };
export interface OnboardingFake {
  tasks: TemplateTask[];
  equipment: Equipment[];
  events: (EquipmentEvent & { equipmentId: string })[];
  lists: List[];
}
interface Me { id: string; name: string; role: string; apps: string[] }

const id = (n: number) => `00000000-0000-4000-8000-0000000f${String(n).padStart(4, '0')}`;
let next = 100;
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });

export function onboardingFake(): OnboardingFake {
  const task = (n: number, stage: TemplateTask['stage'], title: string, rest: Partial<TemplateTask> = {}): TemplateTask => ({
    id: id(n), stage, title, instructions: '', scope: 'any', departments: [], offsetDays: 0, auto: null, assigneeId: null, ...rest,
  });
  const device = (n: number, type: Equipment['type'], model: string, code: string, rest: Partial<Equipment> = {}): Equipment => ({
    id: id(n), type, model, code, serial: null, notes: null, status: 'available', holderId: null, holderName: null, holderLeft: false, onboardingId: null, ...rest,
  });
  return {
    tasks: [
      task(1, 'equipment', 'Set aside a phone and a laptop', { scope: 'equipment', offsetDays: -5, instructions: 'Choose them on the right.\nCheck the stickers.' }),
      task(2, 'account', 'Create the Intranet account', { auto: 'account', offsetDays: -3, instructions: 'Add user, step by step.' }),
      task(3, 'laptop', 'Set up the MacBook', { scope: 'equipment', offsetDays: -1 }),
      task(5, 'tools', 'Synology account', { departments: ['Trade'] }),
      task(6, 'handover', 'Hand over the equipment', { auto: 'handover', scope: 'equipment' }),
    ],
    equipment: [
      device(21, 'laptop', 'TestBook Air', 'TB_001', { serial: 'SERIAL-1' }),
      device(22, 'monitor', 'Test Monitor 27', 'TM_001', { status: 'assigned', holderName: 'Gone Person', holderLeft: true }),
      device(23, 'mouse', 'Test Mouse', 'TX_001'),
    ],
    events: [{ id: '1', equipmentId: id(21), action: 'imported', person: null, actor: null, createdAt: '2026-12-27T10:00:00Z' }],
    lists: [],
  };
}

const itemsFor = (fake: OnboardingFake, person: { laptop: Laptop; department: string | null }): List['items'] =>
  fake.tasks.filter((t) => taskApplies(t, person)).map((t) => ({
    id: id(next++), stage: t.stage, title: t.title, instructions: t.instructions, auto: t.auto, offset: t.offsetDays, dueOn: null, assigneeId: null, assigneeName: null, status: 'open', doneAt: null, doneBy: null,
  }));

function newList(fake: OnboardingFake, input: OnboardingInput, me: Me, userId: string | null): List {
  const list: List = { ...input, id: id(next++), userId, leadId: me.id, closedAt: null, accessories: '', remarks: '', handedOverOn: null, items: itemsFor(fake, input) };
  fake.lists.push(list);
  return list;
}

/** What POST /api/admin/users does for the person's list. */
export function onboardingAccount(fake: OnboardingFake, body: Record<string, unknown>, me: Me, userId: string): string | null {
  const profile = (body.profile ?? {}) as { department?: string; jobTitle?: string };
  let list = fake.lists.find((l) => l.id === body.onboardingId);
  if (!list && body.laptop) list = newList(fake, cleanOnboarding({ ...profile, fullName: body.fullName, startDate: body.startDate, laptop: body.laptop }), me, userId);
  if (!list) return null;
  list.userId = userId;
  for (const i of list.items) if (i.auto === 'account') Object.assign(i, { status: 'done', doneAt: new Date().toISOString() });
  return list.id;
}

export function onboardingAnswer(fake: OnboardingFake, request: Request, url: URL, me: Me, people: { id: string; name: string }[]): { body: unknown; status?: number } {
  const who = { role: me.role === 'admin' ? 'admin' as const : 'user' as const, apps: me.apps };
  if (url.searchParams.get('view') === 'held') {
    const asked = url.searchParams.get('user') ?? me.id;
    if (asked !== me.id && !seesEquipment(who)) return { status: 403, body: { error: 'You can only see your own equipment.' } };
    return { body: { equipment: fake.equipment.filter((e) => e.holderId === asked && e.status === 'assigned').map(({ id, type, model, code, serial }) => ({ id, type, model, code, serial })) } };
  }
  const register = request.method() === 'GET' ? url.searchParams.get('view')?.startsWith('equipment') : String((request.postDataJSON() as { action?: unknown }).action).startsWith('equipment');
  if (!(register ? seesEquipment(who) : seesOnboarding(who))) return { status: 403, body: { error: "You don't have access to Onboarding." } };
  const helpers = [{ id: me.id, name: me.name }, ...people.filter((p) => p.id !== me.id).slice(0, 1)];
  const nameOf = (person: string | null) => people.find((p) => p.id === person)?.name ?? (person === me.id ? me.name : null);
  const view = (l: List): OnboardingDetail => {
    const items = l.items.map((i) => ({ ...i, dueOn: dueOn(l.startDate, i.offset), assigneeId: l.leadId, assigneeName: nameOf(l.leadId) })).sort((a, b) => STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage));
    return { ...l, leadName: nameOf(l.leadId), items, ...progress(items, today()), equipment: fake.equipment.filter((e) => e.onboardingId === l.id), free: fake.equipment.filter((e) => e.status === 'available') };
  };
  const log = (equipmentId: string, action: string, person: string | null) => fake.events.unshift({ id: String(next++), equipmentId, action, person, actor: me.name, createdAt: new Date().toISOString() });

  if (request.method() === 'GET') {
    const wanted = url.searchParams.get('id');
    switch (url.searchParams.get('view')) {
      case 'one': {
        const list = fake.lists.find((l) => l.id === wanted);
        return list ? { body: { onboarding: view(list), helpers } } : { status: 404, body: { error: 'This onboarding no longer exists.' } };
      }
      case 'equipment': return { body: { equipment: fake.equipment } };
      case 'equipment-history': return { body: { events: fake.events.filter((e) => e.equipmentId === wanted) } };
      case 'tasks': return { body: { tasks: fake.tasks, helpers } };
      default: return { body: { onboardings: fake.lists.map(view), helpers } };
    }
  }

  const body = request.postDataJSON() as Record<string, unknown>;
  const list = fake.lists.find((l) => l.id === body.id)!;
  const device = fake.equipment.find((e) => e.id === body.equipmentId)!;
  const answer = () => {
    list.closedAt = list.items.every((i) => i.status !== 'open') ? new Date().toISOString() : null;
    return { body: { onboarding: view(list), helpers } };
  };
  const free = { status: 'available' as const, holderId: null, holderName: null, holderLeft: false, onboardingId: null };
  const conflict = { status: 409, body: { error: 'Someone has just changed this device. Refresh the page.' } };
  try {
    switch (body.action) {
      case 'start': return { status: 201, body: { id: newList(fake, cleanOnboarding(body.onboarding), me, null).id } };
      case 'edit': {
        const input = cleanOnboarding(body.onboarding);
        const wanted = itemsFor(fake, input);
        list.items = wanted.map((w) => list.items.find((i) => i.title === w.title) ?? w);
        Object.assign(list, input);
        return answer();
      }
      case 'lead': list.leadId = String(body.userId); return answer();
      case 'item': {
        const open = body.status === 'open';
        Object.assign(list.items.find((i) => i.id === (body.task as { id: string }).id)!, { status: body.status, doneAt: open ? null : new Date().toISOString(), doneBy: open ? null : me.name });
        return answer();
      }
      case 'reserve':
        if (device.status !== 'available') return conflict;
        Object.assign(device, { status: 'reserved', holderName: list.fullName, onboardingId: list.id });
        log(device.id, 'reserved', list.fullName);
        return answer();
      case 'release': Object.assign(device, free); log(device.id, 'released', list.fullName); return answer();
      case 'card': Object.assign(list, cleanCard(body.card)); return answer();
      case 'handover':
        for (const e of fake.equipment.filter((x) => x.onboardingId === list.id)) { Object.assign(e, { status: 'assigned', holderId: list.userId }); log(e.id, 'assigned', list.fullName); }
        list.handedOverOn = today();
        for (const i of list.items) if (i.auto === 'handover') Object.assign(i, { status: 'done', doneAt: new Date().toISOString(), doneBy: me.name });
        return answer();
      case 'remove':
        for (const e of fake.equipment.filter((x) => x.onboardingId === list.id && x.status === 'reserved')) Object.assign(e, free);
        fake.lists = fake.lists.filter((l) => l !== list);
        return { body: { ok: true } };
      case 'equipmentSave': {
        const input = cleanEquipment(body.equipment);
        if (input.code && fake.equipment.some((e) => e !== device && e.code?.toLowerCase() === input.code!.toLowerCase())) return { status: 400, body: { error: `Another device already has the code ${input.code}.` } };
        if (device) Object.assign(device, input);
        else fake.equipment.push({ ...input, ...free, id: id(next++) });
        return { body: { ok: true } };
      }
      case 'equipmentAssign':
        if (device.status !== 'available' && device.status !== 'assigned') return conflict;
        if (device.status === 'assigned') log(device.id, 'returned', device.holderName);
        Object.assign(device, { status: 'assigned', holderLeft: false, holderId: body.userId, holderName: nameOf(String(body.userId)) });
        log(device.id, 'assigned', device.holderName);
        return { body: { ok: true } };
      case 'equipmentReturn': log(device.id, 'returned', device.holderName); Object.assign(device, free); return { body: { ok: true } };
      case 'equipmentStatus': Object.assign(device, free, { status: body.status }); log(device.id, String(body.status), null); return { body: { ok: true } };
      case 'taskSave': {
        const known = fake.tasks.find((t) => t.id === body.id);
        if (known) Object.assign(known, cleanTask(body.task));
        else fake.tasks.push({ ...cleanTask(body.task), id: id(next++), auto: null });
        return { body: { ok: true } };
      }
      case 'taskRemove': fake.tasks = fake.tasks.filter((t) => t.id !== body.id); return { body: { ok: true } };
      default: return { status: 400, body: { error: 'Unknown action.' } };
    }
  } catch (error) {
    if (error instanceof OnboardingError) return { status: 400, body: { error: error.message } };
    throw error;
  }
}
