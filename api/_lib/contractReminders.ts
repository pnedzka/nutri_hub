// K8/K9 (9.12.2026): reminders about contracts that wait. Every working day the daily run looks at the open contracts;
// one that has waited at the same step for a few working days reminds the people whose turn it is (bell + e-mail),
// and again every 3 working days. A step closes the reminder like any to-do. Pure, tested in contractReminders.test.ts.

import type { ContractStatus } from '../../shared/contractsApi.js';
import { isWorkingDay, parseDate, toIso } from '../../shared/leave.js';

export type ReminderTarget = 'administration' | 'signers' | 'board' | 'trader';

export interface ContractReminder {
  target: ReminderTarget;
  /** The bell (English). */
  title: string;
  /** The e-mail (Polish). */
  mailTitle: string;
  todo: string;
}

/** After how many working days at a step the first reminder comes; then every REPEAT working days. */
export const FIRST_AFTER: Partial<Record<ContractStatus, number>> = { admin_review: 2, signature: 2, board: 2, returned: 3, signed: 5 };
export const REPEAT = 3;

const POLAND = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' });

/** Working days from the day of `since` (a timestamp) to `today` (YYYY-MM-DD), not counting that first day. */
export function workingDaysSince(since: string, today: string): number {
  const date = parseDate(POLAND.format(new Date(since)))!;
  let days = 0;
  while (toIso(date) < today) {
    date.setUTCDate(date.getUTCDate() + 1);
    if (isWorkingDay(date)) days++;
  }
  return days;
}

/** The reminder for a contract that has waited `waited` working days at its step, or null (not yet, or not today). */
export function contractReminder(
  contract: { id: string; status: ContractStatus; boardRequired: boolean; companyName: string },
  waited: number,
): ContractReminder | null {
  const first = FIRST_AFTER[contract.status];
  if (first === undefined || waited < first || (waited - first) % REPEAT !== 0) return null;
  const since = `${waited} working days`;
  const c = `${contract.id} (${contract.companyName})`;
  switch (contract.status) {
    case 'admin_review':
      return { target: 'administration', title: `Still waiting for acceptance: ${contract.id} (${since})`, mailTitle: `Kontrakt ${contract.id} wciąż czeka na akceptację`, todo: `Kontrakt ${c} czeka na akceptację od ${waited} dni roboczych. Wprowadź zamówienie w enova i zaakceptuj kontrakt albo zwróć go do poprawki.` };
    case 'signature':
      return contract.boardRequired
        ? { target: 'signers', title: `Still waiting for your approval: ${contract.id} (${since})`, mailTitle: `Kontrakt ${contract.id} wciąż czeka na zatwierdzenie`, todo: `Kontrakt ${c} czeka na Twoje zatwierdzenie od ${waited} dni roboczych. Zatwierdź go albo zwróć do poprawki.` }
        : { target: 'signers', title: `Still waiting for your signature: ${contract.id} (${since})`, mailTitle: `Kontrakt ${contract.id} wciąż czeka na podpis`, todo: `Kontrakt ${c} czeka na Twój podpis od ${waited} dni roboczych. Podpisz go albo zwróć do poprawki.` };
    case 'board':
      return { target: 'board', title: `Still waiting for the board's signature: ${contract.id} (${since})`, mailTitle: `Kontrakt ${contract.id} wciąż czeka na podpis zarządu`, todo: `Kontrakt ${c} czeka na podpis zarządu od ${waited} dni roboczych.` };
    case 'returned':
      return { target: 'trader', title: `Still waiting for your correction: ${contract.id} (${since})`, mailTitle: `Kontrakt ${contract.id} wciąż czeka na poprawkę`, todo: `Kontrakt ${c} wrócił do poprawki ${waited} dni roboczych temu. Popraw go i wyślij ponownie albo anuluj.` };
    case 'signed':
      return { target: 'trader', title: `Upload the client's signed copy: ${contract.id} (${since})`, mailTitle: `Kontrakt ${contract.id}: brak skanu od klienta`, todo: `Kontrakt ${c} jest podpisany od ${waited} dni roboczych, a w Intranecie nie ma jeszcze skanu podpisanego przez klienta. Wgraj go w kontrakcie.` };
    default:
      return null;
  }
}
