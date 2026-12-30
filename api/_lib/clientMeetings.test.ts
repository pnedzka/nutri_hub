import { describe, expect, it } from 'vitest';
import type { ClientMeeting } from '../../shared/clientMeetings.js';
import { blockOf } from './clientMeetings.js';
import { resultOf } from './myResults.js';

const m = (extra: Partial<ClientMeeting> = {}): ClientMeeting => ({ id: '1', client: 'Acme Foods GmbH', clientPeople: 'Jane', mode: 'in_person', place: 'Vienna', startsAt: '2027-01-11T09:00:00Z', endsAt: '2027-01-11T10:00:00Z', note: null, traders: [{ id: 'tia', name: 'Tia Trade' }], createdBy: 'tia', heldAt: null, addedLater: false, ...extra });

describe('a meeting that cannot be added', () => {
  it('nothing at this time: free', () => expect(blockOf({ client: 'Acme' }, ['tom'], 'tom', [])).toBeNull());
  it('another trader already has it: says who and what to do', () => {
    expect(blockOf({ client: 'ACME Foods' }, ['tom'], 'tom', [m()])).toMatch(/Tia Trade already has a meeting with this client.*10:00–11:00.*ask to be added/);
  });
  it('the other trader has already put me on it', () => {
    expect(blockOf({ client: 'Acme Foods' }, ['tom'], 'tom', [m({ traders: [{ id: 'tia', name: 'Tia Trade' }, { id: 'tom', name: 'Tom' }] })])).toMatch(/Tia Trade has already added this meeting.*counts for both/);
  });
  it('the added trader is busy, without the name of the other client', () => {
    const text = blockOf({ client: 'Other Client' }, ['tom', 'tia'], 'tom', [m()])!;
    expect(text).toMatch(/Tia Trade already has a meeting with a client/);
    expect(text).not.toContain('Acme');
  });
  it('someone else’s meeting with another client does not matter', () => expect(blockOf({ client: 'Other Client' }, ['tom'], 'tom', [m()])).toBeNull());
});

describe('the trader’s own result', () => {
  it('has only the counted part of purchases and no margin outside NutriFlow', () => {
    const margin = { eur: 1, prevEur: 2, purchaseEur: 999, purchaseCountedEur: 200, purchaseWeightPct: 20, transactions: 3, breakEvenEur: 4, targetEur: 5, syncedAt: null };
    const row = { employeeId: 1, fullName: 'T', email: null, position: null, kpis: null, inNutriflow: true, place: 1, placeOf: 7, missingCosts: 2, missingUnlinked: 0, margin };
    expect(JSON.stringify(resultOf(row))).not.toContain('999');
    expect(resultOf(row)).toMatchObject({ margin: { eur: 1, purchaseCountedEur: 200, purchaseWeightPct: 20 }, missingCosts: 2, place: 1 });
    expect(resultOf({ ...row, inNutriflow: false }).margin).toBeNull();
    expect(resultOf(row).margin).not.toHaveProperty('salesWeightPct');
  });
  it('of a Purchase Manager has the counted part of sales, not the whole of it', () => {
    const margin = { eur: 1, prevEur: 2, purchaseEur: 1, purchaseCountedEur: 1, purchaseWeightPct: 100, weightedSalesEur: 999, salesCountedEur: 200, salesWeightPct: 20, transactions: 3, breakEvenEur: 4, targetEur: 5, syncedAt: null };
    const r = resultOf({ employeeId: 1, fullName: 'P', email: null, position: 'Purchase Manager', kpis: null, inNutriflow: true, place: null, placeOf: 7, missingCosts: 0, missingUnlinked: 0, margin });
    expect(r).toMatchObject({ margin: { salesCountedEur: 200, salesWeightPct: 20 }, place: null });
    expect(JSON.stringify(r)).not.toContain('999');
  });
});
