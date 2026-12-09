// Logistics in Contracts (9.12.2026): the people who plan deliveries (View contracts, contracts-view) and prepare
// packing lists (contracts-packing) hear about the steps that change the delivery plan, as a bell only:
// a new signed contract, a signed contract that was changed or cancelled. Pure, tested in logisticsNotices.test.ts.

import type { ContractStatus } from '../../shared/contractsApi.js';
import type { ContractStep } from './contractMails.js';

/** A contract that was already signed: it is in the delivery plan. */
const SIGNED: readonly ContractStatus[] = ['signed', 'client_signed'];

export interface LogisticsNotice {
  kind: string;
  title: string;
  body: string;
}

/**
 * What logistics hears after a step, or null. `before` = the status before the step (null for a new contract).
 * A purchase contract goes only to View contracts (packing lists are for sales contracts).
 */
export function logisticsNotice(
  contract: { id: string; type: 'S' | 'P'; companyName: string },
  step: ContractStep,
  before: ContractStatus | null,
): LogisticsNotice | null {
  const what = contract.type === 'S' ? 'delivery' : 'incoming delivery';
  if (step === 'sign') {
    return { kind: 'contracts.logistics.signed', title: `New ${what} to plan: ${contract.id}`, body: `${contract.companyName} · the contract is signed` };
  }
  if (!before || !SIGNED.includes(before)) return null;
  if (step === 'cancel') {
    return { kind: 'contracts.logistics.cancelled', title: `Cancelled after signing: ${contract.id}`, body: `${contract.companyName} · take it out of the delivery plan` };
  }
  if (step === 'reopen' || step === 'edit_other') {
    return { kind: 'contracts.logistics.changed', title: `Changed after signing: ${contract.id}`, body: `${contract.companyName} · check dates, quantities and the address` };
  }
  return null;
}
