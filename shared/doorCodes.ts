// Door codes of the offices (3.12.2026, owner's request): the PINs of the electric locks, shown on the home page after
// confirming with Face ID / fingerprint (a passkey). A code is either shared (everyone active sees it) or personal
// (one employee's own PIN, seen only by them; owner's decision of 3.12.2026). Administrators and people with "Manage
// door codes" enter them. Rules and types only; the server is api/_lib/doorCodes.ts, the widget
// src/pages/home/DoorCodesWidget.tsx. README "Kody do drzwi".

import { canUse, type AppId, type Role } from './access.js';

/** How long revealed codes stay on the screen. */
export const REVEAL_SECONDS = 30;
/** Codes of one office (Rzeszów has two doors). */
export const MAX_CODES_PER_OFFICE = 4;
export const LABEL_MAX = 40;
/** What a keypad has: digits, A–D, * and #. */
export const CODE_PATTERN = /^[0-9A-D*#]{2,16}$/;

export interface DoorCode {
  id: string;
  label: string;
  /** The person's own code (personal); otherwise shared by everyone. */
  personal: boolean;
  /** Only in the answer after a confirmed passkey; never in the list. */
  code?: string;
}

export interface OfficeDoors {
  officeId: string;
  office: string;
  /** The person's own office (profiles.office_id): shown first. */
  mine: boolean;
  codes: DoorCode[];
  updatedAt: string | null;
}

/** GET /api/people?resource=door-codes: the offices with the labels of the codes the person sees (shared and their
 * own), without the codes. */
export interface DoorCodesState {
  offices: OfficeDoors[];
  /** Whether the person has set up Face ID / fingerprint here already. */
  hasPasskey: boolean;
  canManage: boolean;
  isAdmin: boolean;
}

/** For "Edit door codes" (GET …&action=holders, managers): every account with the labels of its personal codes,
 * never the codes. Deactivated accounts are listed only while they still have codes (to remove them from the lock). */
export interface DoorCodeHolder {
  id: string;
  name: string;
  deactivated: boolean;
  codes: { id: string; officeId: string; label: string }[];
}

export interface DoorCodeEvent {
  at: string;
  person: string;
  action: 'viewed' | 'changed';
  office: string | null;
  /** Whose personal codes were changed; null for shared codes and views. */
  holder?: string | null;
}

export class DoorCodeError extends Error {}

export function canManageDoorCodes(person: { role: Role; apps: readonly AppId[] | readonly string[] }): boolean {
  return canUse(person as { role: Role; apps: readonly string[] }, 'door-codes-admin');
}

/** The offices in the order of the widget: the person's own first, then by name. */
export function sortOffices<T extends { mine: boolean; office: string }>(offices: readonly T[]): T[] {
  return [...offices].sort((a, b) => Number(b.mine) - Number(a.mine) || a.office.localeCompare(b.office, 'pl'));
}

/** A row of the "Edit door codes" form, checked: a code of null keeps the saved code of that row (`id`). */
export interface DoorCodeInput {
  id: string | null;
  label: string;
  code: string | null;
}

/**
 * The codes of one office from the "Edit door codes" form, checked; empty rows are left out. A saved row (with `id`)
 * may leave the code empty to keep it: whoever edits does not have to see the old codes.
 */
export function cleanDoorCodes(input: unknown): DoorCodeInput[] {
  if (!Array.isArray(input)) throw new DoorCodeError('Invalid door codes.');
  const rows = input
    .map((row) => {
      const r = (row ?? {}) as { id?: unknown; label?: unknown; code?: unknown };
      const code = String(r.code ?? '').replace(/\s+/g, '').toUpperCase();
      return { id: typeof r.id === 'string' && r.id ? r.id : null, label: String(r.label ?? '').replace(/\s+/g, ' ').trim(), code: code || null };
    })
    .filter((row) => row.label || row.code || row.id);
  if (rows.length > MAX_CODES_PER_OFFICE) throw new DoorCodeError(`An office can have at most ${MAX_CODES_PER_OFFICE} door codes.`);
  for (const row of rows) {
    if (!row.label) throw new DoorCodeError('Give every code the name of its door (e.g. "Downstairs door").');
    if (row.label.length > LABEL_MAX) throw new DoorCodeError(`The name of a door can have at most ${LABEL_MAX} characters.`);
    if (row.code === null && !row.id) throw new DoorCodeError(`Enter the code for "${row.label}".`);
    if (row.code !== null && !CODE_PATTERN.test(row.code)) throw new DoorCodeError(`The code for "${row.label}" should have 2–16 digits (also *, # or A–D).`);
  }
  const labels = rows.map((r) => r.label.toLowerCase());
  if (new Set(labels).size !== labels.length) throw new DoorCodeError('Two codes of one office have the same name.');
  return rows;
}

/** The codes to save: kept codes (null) taken from the saved rows by id. Throws when a kept row no longer exists. */
export function resolveDoorCodes(rows: readonly DoorCodeInput[], saved: readonly { id: string; code: string }[]): { label: string; code: string }[] {
  return rows.map((row) => {
    if (row.code !== null) return { label: row.label, code: row.code };
    const found = saved.find((s) => s.id === row.id);
    if (!found) throw new DoorCodeError(`The code for "${row.label}" was changed by someone else meanwhile. Enter it again.`);
    return { label: row.label, code: found.code };
  });
}

/** "3 Dec, 12:31" in Polish time, for the "Changed" line and Activity. */
export function shortWhen(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Warsaw' });
}
