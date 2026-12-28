// Onboarding (/onboarding, Paweł 27.12.2026): preparing the phone, laptop and accounts of a new person as a list of tasks
// with instructions, who does them and by when, the register of company equipment, and the handover card. Rules shared by
// the pages, the server (api/_lib/onboarding.ts) and the tests. Onboarding is in Polish, the register of equipment in
// English like the rest of the Intranet (Paweł 28.12.2026). README "Onboarding i sprzęt".

import { canUse, type Role } from './access.js';
import { isWorkingDay, parseDate, toIso } from './leave.js';

/** Input that cannot be saved, with a message for the person. */
export class OnboardingError extends Error {}

/**
 * Who opens the module: administrators, "Onboarding", and people who create user accounts, because the
 * list starts with the account they make.
 */
export const seesOnboarding = (person: { role: Role; apps: readonly string[] }) =>
  canUse(person, 'onboarding');

/** Who opens the register of equipment (/equipment): its own permission, and everyone who opens Onboarding. */
export const seesEquipment = (person: { role: Role; apps: readonly string[] }) => seesOnboarding(person) || canUse(person, 'equipment');

// ─── Equipment ────────────────────────────────────────────────────────────

export const EQUIPMENT_TYPES = ['laptop', 'phone', 'monitor', 'docking', 'keyboard', 'mouse', 'headphones', 'charger', 'pc', 'other'] as const;
export type EquipmentType = (typeof EQUIPMENT_TYPES)[number];
export const TYPE_NAMES: Record<EquipmentType, string> = {
  laptop: 'Laptop', phone: 'Phone', monitor: 'Monitor', docking: 'Docking station', keyboard: 'Keyboard', mouse: 'Mouse', headphones: 'Headphones', charger: 'Charger', pc: 'PC', other: 'Other',
};
/** For the handover card, which is in Polish. */
export const TYPE_NAMES_PL: Record<EquipmentType, string> = {
  laptop: 'Laptop', phone: 'Telefon', monitor: 'Monitor', docking: 'Stacja dokująca', keyboard: 'Klawiatura', mouse: 'Mysz', headphones: 'Słuchawki', charger: 'Ładowarka', pc: 'Komputer stacjonarny', other: 'Inne',
};

/** `reserved`: set aside for a new person whose list is open; `assigned`: handed over. */
export const EQUIPMENT_STATUSES = ['available', 'reserved', 'assigned', 'repair', 'retired'] as const;
export type EquipmentStatus = (typeof EQUIPMENT_STATUSES)[number];
export const EQUIPMENT_STATUS_NAMES: Record<EquipmentStatus, string> = {
  available: 'Available', reserved: 'Reserved', assigned: 'In use', repair: 'In repair', retired: 'Retired',
};

export interface EquipmentInput {
  type: EquipmentType;
  model: string;
  /** The code on our sticker, e.g. "MM_001"; no two devices share one. */
  code: string | null;
  /** The manufacturer's serial number. */
  serial: string | null;
  notes: string | null;
}

export interface Equipment extends EquipmentInput {
  id: string;
  status: EquipmentStatus;
  holderId: string | null;
  /** Kept also for someone who has no account here (any more). */
  holderName: string | null;
  /** In use by someone without an active account: it should come back. */
  holderLeft: boolean;
  /** The new person's list that reserved it. */
  onboardingId: string | null;
}

/** What a person sees of a device they have; the notes are for the people who keep the register. */
export type HeldDevice = Pick<Equipment, 'id' | 'type' | 'model' | 'code' | 'serial'>;

export interface EquipmentEvent {
  id: string;
  action: string;
  person: string | null;
  actor: string | null;
  createdAt: string;
}

export const EQUIPMENT_EVENT_NAMES: Record<string, string> = {
  added: 'Added', imported: 'Added from the equipment list', edited: 'Details changed', reserved: 'Reserved for', released: 'Reservation cancelled',
  assigned: 'Handed over to', returned: 'Returned by', repair: 'Sent to repair', retired: 'Retired', available: 'Available again',
};

/** The statuses one may set by hand (handing over, reserving and returning are steps of their own). */
export function manualStatuses(status: EquipmentStatus): EquipmentStatus[] {
  if (status === 'available') return ['repair', 'retired'];
  if (status === 'repair') return ['available', 'retired'];
  if (status === 'retired') return ['available'];
  return [];
}

/** `problem`: the message for a text that is too long (the register is in English, onboardings in Polish). */
function text(value: unknown, max: number, problem: string): string {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (clean.length > max) throw new OnboardingError(problem);
  return clean;
}

export function cleanEquipment(value: unknown): EquipmentInput {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  if (!(EQUIPMENT_TYPES as readonly unknown[]).includes(v.type)) throw new OnboardingError('Choose what it is.');
  const model = text(v.model, 120, 'The model can have at most 120 characters.');
  if (!model) throw new OnboardingError('Enter the model.');
  return { type: v.type as EquipmentType, model, code: text(v.code, 60, 'The sticker code can have at most 60 characters.') || null, serial: text(v.serial, 80, 'The serial number can have at most 80 characters.') || null, notes: text(v.notes, 500, 'The notes can have at most 500 characters.') || null };
}

const fold = (value: string) => value.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Whether a device matches the search: every word in its type, model, codes, notes or person. */
export function matchesEquipment(item: Equipment, query: string): boolean {
  const haystack = fold([TYPE_NAMES[item.type], item.model, item.code, item.serial, item.notes, item.holderName].filter(Boolean).join(' '));
  return fold(query).split(/\s+/).filter(Boolean).every((word) => haystack.includes(word));
}

/** What to look for when the register is checked against the office. */
export const EQUIPMENT_CHECKS = ['note', 'no-code', 'no-serial'] as const;
export type EquipmentCheck = (typeof EQUIPMENT_CHECKS)[number];
export const EQUIPMENT_CHECK_NAMES: Record<EquipmentCheck, string> = { note: 'With a note', 'no-code': 'Without a sticker code', 'no-serial': 'Without a serial number' };

/** Who has the device, as a key: the account, or the name of someone without one; '' = nobody. */
export const holderKey = (e: Pick<Equipment, 'holderId' | 'holderName'>) => e.holderId ?? e.holderName ?? '';
export const NOBODY = 'nobody';

export interface EquipmentFilter {
  query: string;
  /** 'left': with someone who has no active account. */
  status: EquipmentStatus | 'left' | null;
  type: EquipmentType | null;
  /** holderKey, or NOBODY. */
  person: string | null;
  check: EquipmentCheck | null;
}

export function filterEquipment(items: readonly Equipment[], f: EquipmentFilter): Equipment[] {
  return items.filter((e) =>
    (!f.status || (f.status === 'left' ? e.holderLeft : e.status === f.status)) &&
    (!f.type || e.type === f.type) &&
    (!f.person || (holderKey(e) || NOBODY) === f.person) &&
    (!f.check || (f.check === 'note' ? Boolean(e.notes) : f.check === 'no-code' ? !e.code : !e.serial)) &&
    matchesEquipment(e, f.query));
}

export const EQUIPMENT_GROUPINGS = ['type', 'person', 'status', 'none'] as const;
export type EquipmentGrouping = (typeof EQUIPMENT_GROUPINGS)[number];
export const EQUIPMENT_GROUPING_NAMES: Record<EquipmentGrouping, string> = { type: 'Type', person: 'Person', status: 'Status', none: 'No groups' };
export const EQUIPMENT_SORTS = ['code', 'model', 'person'] as const;
export type EquipmentSort = (typeof EQUIPMENT_SORTS)[number];
export const EQUIPMENT_SORT_NAMES: Record<EquipmentSort, string> = { code: 'Sticker code', model: 'Model', person: 'Person' };

/** By the chosen detail, devices without it last. */
export function sortEquipment(items: readonly Equipment[], sort: EquipmentSort): Equipment[] {
  const compare = (a: string | null, b: string | null) => (a && b ? a.localeCompare(b, 'pl', { numeric: true }) : a ? -1 : b ? 1 : 0);
  const of = (e: Equipment) => (sort === 'code' ? e.code : sort === 'model' ? e.model : e.holderName);
  return [...items].sort((a, b) => compare(of(a), of(b)) || compare(a.model, b.model) || compare(a.code, b.code));
}

/** The groups in a fixed order (types and statuses as listed above, people by name, nobody last), without empty ones. */
export function groupEquipment(items: readonly Equipment[], by: EquipmentGrouping): { key: string; title: string; items: Equipment[] }[] {
  if (by === 'type') return EQUIPMENT_TYPES.map((t) => ({ key: t, title: TYPE_NAMES[t], items: items.filter((e) => e.type === t) })).filter((g) => g.items.length);
  if (by === 'status') return EQUIPMENT_STATUSES.map((s) => ({ key: s, title: EQUIPMENT_STATUS_NAMES[s], items: items.filter((e) => e.status === s) })).filter((g) => g.items.length);
  if (by === 'none') return items.length ? [{ key: 'all', title: '', items: [...items] }] : [];
  const groups = new Map<string, { key: string; title: string; items: Equipment[] }>();
  for (const e of items) {
    const key = holderKey(e) || NOBODY;
    const group = groups.get(key) ?? { key, title: e.holderName ?? 'Nobody', items: [] };
    group.items.push(e);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => Number(a.key === NOBODY) - Number(b.key === NOBODY) || a.title.localeCompare(b.title, 'pl'));
}

// ─── Tasks ────────────────────────────────────────────────────────────────

/** The order of the work (the plan of 27.12.2026): the phone works before the account, so the text message arrives. */
export const STAGES = ['equipment', 'phone', 'account', 'phone-finish', 'laptop', 'tools', 'handover'] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_NAMES: Record<Stage, string> = {
  equipment: 'Sprzęt', phone: 'iPhone: pierwsze uruchomienie', account: 'Konta', 'phone-finish': 'iPhone: poczta, konto Apple, aplikacje', laptop: 'Laptop', tools: 'Dostęp do narzędzi', handover: 'Przekazanie',
};

/** Under the circles of the wizard. */
export const STAGE_SHORT: Record<Stage, string> = {
  equipment: 'Sprzęt', phone: 'iPhone', account: 'Konta', 'phone-finish': 'Aplikacje', laptop: 'Laptop', tools: 'Narzędzia', handover: 'Przekazanie',
};

/** The step the wizard opens on: where work waits, for a helper (`helperId`) the first step with a task of their own. */
export function startStage(items: readonly Pick<OnboardingItem, 'stage' | 'status' | 'assigneeId'>[], helperId: string | null): Stage {
  const open = STAGES.flatMap((stage) => items.filter((i) => i.stage === stage && i.status === 'open'));
  return ((helperId && open.find((i) => i.assigneeId === helperId)) || open[0])?.stage ?? items.find((i) => i.stage === 'handover')?.stage ?? STAGES.find((s) => items.some((i) => i.stage === s)) ?? 'account';
}

/** What the new person gets; decides which tasks their list has. No Windows laptops any more (Paweł 27.12.2026). */
export const LAPTOPS = ['mac', 'none'] as const;
export type Laptop = (typeof LAPTOPS)[number];
export const LAPTOP_NAMES: Record<Laptop, string> = { mac: 'iPhone and MacBook', none: 'No company equipment' };
export const LAPTOP_NAMES_PL: Record<Laptop, string> = { mac: 'iPhone i MacBook', none: 'Bez sprzętu firmowego' };
export const isLaptop = (value: unknown): value is Laptop => (LAPTOPS as readonly unknown[]).includes(value);

/** Whom a task is for: everyone, or people with company equipment. */
export const SCOPES = ['any', 'equipment'] as const;
export type Scope = (typeof SCOPES)[number];
export const SCOPE_NAMES: Record<Scope, string> = { any: 'Wszyscy', equipment: 'Osoby ze sprzętem firmowym' };

/** Tasks the Intranet ticks itself when the thing is done. */
export const AUTOS = ['account', 'mailbox', 'microsoft', 'hubspot', 'handover'] as const;
export type Auto = (typeof AUTOS)[number];

export interface TaskInput {
  stage: Stage;
  title: string;
  instructions: string;
  scope: Scope;
  /** Departments that get the task; empty = every department. */
  departments: string[];
  /** Working days from the start date: -2 = two working days before, 0 = the first day. */
  offsetDays: number;
  /** Always done by this person; null = whoever leads the onboarding. */
  assigneeId: string | null;
}

/** A task of the template (tab Task list). */
export interface TemplateTask extends TaskInput {
  id: string;
  auto: Auto | null;
}

export const OFFSET_MIN = -30;
export const OFFSET_MAX = 90;

export function cleanTask(value: unknown): TaskInput {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const title = text(v.title, 160, 'Zadanie może mieć najwyżej 160 znaków.');
  if (!title) throw new OnboardingError('Wpisz zadanie.');
  if (!(STAGES as readonly unknown[]).includes(v.stage)) throw new OnboardingError('Wybierz etap.');
  if (!(SCOPES as readonly unknown[]).includes(v.scope)) throw new OnboardingError('Wybierz, dla kogo jest zadanie.');
  const offsetDays = Number(v.offsetDays);
  if (v.offsetDays === '' || v.offsetDays === null || !Number.isInteger(offsetDays) || offsetDays < OFFSET_MIN || offsetDays > OFFSET_MAX) {
    throw new OnboardingError(`Termin musi być liczbą całkowitą od ${OFFSET_MIN} do ${OFFSET_MAX}.`);
  }
  const departments = [...new Set((Array.isArray(v.departments) ? v.departments : []).map((d) => text(d, 80, 'Nazwa działu może mieć najwyżej 80 znaków.')).filter(Boolean))].slice(0, 20);
  return {
    stage: v.stage as Stage, title, instructions: text(v.instructions, 4000, 'Instrukcja może mieć najwyżej 4000 znaków.'), scope: v.scope as Scope, departments, offsetDays,
    assigneeId: typeof v.assigneeId === 'string' && v.assigneeId ? v.assigneeId : null,
  };
}

/** Whether a new person's list gets this task. */
export function taskApplies(task: Pick<TaskInput, 'scope' | 'departments'>, person: { laptop: Laptop; department: string | null }): boolean {
  const kit = task.scope === 'any' || person.laptop !== 'none';
  const own = (person.department ?? '').trim().toLowerCase();
  return kit && (!task.departments.length || task.departments.some((d) => d.trim().toLowerCase() === own));
}

/** The day `offset` working days from the start date (weekends and holidays skipped); 0 = the start date itself. */
export function dueOn(startDate: string | null, offset: number): string | null {
  const day = startDate ? parseDate(startDate) : null;
  if (!day) return null;
  for (let left = Math.abs(offset); left > 0; ) {
    day.setUTCDate(day.getUTCDate() + Math.sign(offset));
    if (isWorkingDay(day)) left--;
  }
  return toIso(day);
}

/** "2 dni robocze przed startem", for the template. */
export function offsetLabel(offset: number): string {
  if (offset === 0) return 'W dniu startu';
  const n = Math.abs(offset);
  // 1 dzień, 2–4 dni robocze (also 22, 33), 5+ and 12–14 dni roboczych.
  const few = n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14);
  return `${n} ${n === 1 ? 'dzień roboczy' : few ? 'dni robocze' : 'dni roboczych'} ${offset < 0 ? 'przed startem' : 'po starcie'}`;
}

// ─── A new person's list ──────────────────────────────────────────────────

/** `skipped`: not needed for this person. */
export const ITEM_STATUSES = ['open', 'done', 'skipped'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export interface OnboardingItem {
  id: string;
  stage: Stage;
  title: string;
  instructions: string;
  auto: Auto | null;
  dueOn: string | null;
  /** Who does it: the task's own person, otherwise who leads the onboarding. */
  assigneeId: string | null;
  assigneeName: string | null;
  status: ItemStatus;
  doneAt: string | null;
  /** null with a status other than open: ticked by the Intranet. */
  doneBy: string | null;
}

export interface OnboardingInput {
  fullName: string;
  jobTitle: string | null;
  department: string | null;
  startDate: string | null;
  laptop: Laptop;
}

export interface OnboardingSummary extends OnboardingInput {
  id: string;
  /** The account, once Add user has made it. */
  userId: string | null;
  leadId: string | null;
  leadName: string | null;
  closedAt: string | null;
  done: number;
  total: number;
  overdue: number;
}

export interface OnboardingDetail extends OnboardingSummary {
  items: OnboardingItem[];
  equipment: Equipment[];
  /** Devices free to reserve. */
  free: Equipment[];
  accessories: string;
  remarks: string;
  handedOverOn: string | null;
}

export interface Helper {
  id: string;
  name: string;
}

export function cleanOnboarding(value: unknown): OnboardingInput {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const fullName = text(v.fullName, 200, 'Imię i nazwisko może mieć najwyżej 200 znaków.');
  if (!fullName) throw new OnboardingError('Wpisz imię i nazwisko.');
  if (!isLaptop(v.laptop)) throw new OnboardingError('Wybierz sprzęt.');
  const startDate = v.startDate === null || v.startDate === undefined || v.startDate === '' ? null : String(v.startDate);
  if (startDate && !parseDate(startDate)) throw new OnboardingError('Data startu: wybierz dzień z kalendarza.');
  return { fullName, jobTitle: text(v.jobTitle, 120, 'Stanowisko może mieć najwyżej 120 znaków.') || null, department: text(v.department, 80, 'Dział może mieć najwyżej 80 znaków.') || null, startDate, laptop: v.laptop };
}

/** What is handed over but not in the register (cable, case); chargers, mice and the like are devices (Paweł 28.12.2026). */
export const ACCESSORIES_MAX = 500;
export const REMARKS_MAX = 1000;
export function cleanCard(value: unknown): { accessories: string; remarks: string } {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return { accessories: text(v.accessories, ACCESSORIES_MAX, `Rzeczy spoza bazy: najwyżej ${ACCESSORIES_MAX} znaków.`), remarks: text(v.remarks, REMARKS_MAX, `Uwagi mogą mieć najwyżej ${REMARKS_MAX} znaków.`) };
}

export const isOverdue = (item: Pick<OnboardingItem, 'status' | 'dueOn'>, today: string) => item.status === 'open' && item.dueOn !== null && item.dueOn < today;

export const progress = (items: readonly Pick<OnboardingItem, 'status' | 'dueOn'>[], today: string) => ({
  done: items.filter((i) => i.status !== 'open').length,
  total: items.length,
  overdue: items.filter((i) => isOverdue(i, today)).length,
});
