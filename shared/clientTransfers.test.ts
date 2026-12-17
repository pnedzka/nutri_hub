import { describe, expect, it } from 'vitest';
import { canDecideTransfer, cleanHandoverIds, cleanReason, HANDOVER_MAX, hubspotIdOf, requestProblem, seesTransfer, type TransferCompany } from './clientTransfers';
import type { ClientTransfer } from './contractsApi';

const viewer = (patch: Partial<Parameters<typeof canDecideTransfer>[1]> = {}) => ({ email: 'x@np.co', isAdmin: false, isContractAdmin: false, manages: [], ...patch });
const t = (patch: Partial<ClientTransfer> = {}) => ({ status: 'pending', toEmail: 'tom@np.co', fromEmail: 'ann@np.co', ...patch }) as ClientTransfer;

describe('canDecideTransfer', () => {
  it('lets administrators, contract administration and the new owner\'s manager decide', () => {
    expect(canDecideTransfer(t(), viewer({ isAdmin: true }))).toBe(true);
    expect(canDecideTransfer(t(), viewer({ isContractAdmin: true }))).toBe(true);
    expect(canDecideTransfer(t(), viewer({ manages: ['TOM@np.co'] }))).toBe(true);
    expect(canDecideTransfer(t(), viewer())).toBe(false);
  });
  it('never lets the new owner decide, even as an administrator', () => {
    expect(canDecideTransfer(t(), viewer({ email: 'Tom@np.co', isAdmin: true }))).toBe(false);
  });
  it('only while waiting, or again after HubSpot failed', () => {
    expect(canDecideTransfer(t({ status: 'failed' }), viewer({ isAdmin: true }))).toBe(true);
    for (const status of ['approved', 'rejected', 'done'] as const) expect(canDecideTransfer(t({ status }), viewer({ isAdmin: true }))).toBe(false);
  });
});

describe('seesTransfer', () => {
  it('shows a request to deciders and to the people it is about', () => {
    expect(seesTransfer(t(), viewer({ isContractAdmin: true }))).toBe(true);
    expect(seesTransfer(t(), viewer({ email: 'ann@np.co' }))).toBe(true);
    expect(seesTransfer(t(), viewer({ email: 'tom@np.co' }))).toBe(true);
    expect(seesTransfer(t(), viewer({ email: 'kim@np.co' }), 'kim@np.co')).toBe(true);
    expect(seesTransfer(t(), viewer())).toBe(false);
  });
});

describe('requestProblem', () => {
  const company: TransferCompany = { companyId: 1, hubspotCompanyId: 77, companyName: 'Acme', country: 'DE', ownerEmail: 'ann@np.co', ownerName: 'Ann', open: null };
  it('allows a company of another trader or without an owner', () => {
    expect(requestProblem(company, { email: 'tom@np.co' })).toBeNull();
    expect(requestProblem({ ...company, ownerEmail: null, ownerName: null }, { email: 'tom@np.co' })).toBeNull();
  });
  it('explains why not', () => {
    expect(requestProblem(null, { email: 'tom@np.co' })).toMatch(/not in the central database/);
    expect(requestProblem(company, { email: 'ANN@np.co' })).toMatch(/already the owner/);
    expect(requestProblem({ ...company, open: t({ toName: 'Tia' }) }, { email: 'tom@np.co' })).toMatch(/Tia already asked/);
  });
  it('sends the owner who may hand over clients to "Hand over your clients"', () => {
    expect(requestProblem(company, { email: 'ann@np.co' }, true)).toMatch(/This is your client.*Hand over your clients/);
  });
});

describe('cleanReason and hubspotIdOf', () => {
  it('needs a reason', () => {
    expect(cleanReason('  ')).toEqual({ error: 'Write why you should take over this client.' });
    expect(cleanReason(' Their buyer moved to me ')).toEqual({ reason: 'Their buyer moved to me' });
    expect((cleanReason('x'.repeat(2000)) as { reason: string }).reason).toHaveLength(1000);
  });
  it('reads HubSpot ids only', () => {
    expect(hubspotIdOf('123456789')).toBe(123456789);
    expect(hubspotIdOf(42)).toBe(42);
    for (const bad of ['', '0', '12a', '-5', null, '1'.repeat(19)]) expect(hubspotIdOf(bad)).toBeNull();
  });
});

describe('cleanHandoverIds (Hand over own clients, 17.12.2026)', () => {
  it('takes valid HubSpot ids once each', () => {
    expect(cleanHandoverIds([77, '77', '88'])).toEqual({ ids: [77, 88] });
  });
  it('refuses nothing, bad ids and too many at once', () => {
    expect(cleanHandoverIds([])).toEqual({ error: 'Choose at least one client.' });
    expect(cleanHandoverIds('77')).toEqual({ error: 'Choose at least one client.' });
    expect(cleanHandoverIds([77, 'x'])).toEqual({ error: 'The company link is not valid.' });
    expect(cleanHandoverIds(Array.from({ length: HANDOVER_MAX + 1 }, (_, i) => i + 1))).toEqual({ error: `Hand over at most ${HANDOVER_MAX} clients at once.` });
  });
});
