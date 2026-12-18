import { describe, expect, it } from 'vitest';
import {
  contractFilesHidden,
  cleanShipping,
  editsShipping,
  trackingChanged,
  searchNorm,
  similarContract,
  type Contract,
  searchSnippet,
  searchWords,
  transferActions,
  monthListLink,
  otherTradersClient,
  allowedActions,
  approvalPath,
  contractChanges,
  editStarts,
  isAuthor,
  cleanContract,
  contractTotal,
  formatCn,
  initialsOf,
  lineTotal,
  money,
  paymentText,
  prefillFromCompany,
  todoStatuses,
  usesContracts,
  type CompanyHit,
  type Viewer,
} from './contractsApi';

const valid = () => ({
  type: 'S',
  submissionDate: '2026-11-20',
  ownerEmail: 'm.swidnik@nutripartners.co',
  companyId: 7,
  party: {
    companyName: 'Example GmbH', vatId: 'de 123 456 789', contactFirstName: 'Anna', contactLastName: 'Muster', contactPosition: '',
    email: 'Anna@Example.com', phone: '+49 1', street: 'Hauptstr. 1', postalCode: '10115', city: 'Berlin', country: 'de',
  },
  currency: 'EUR',
  products: [{ name: 'Whey protein 80', productId: 3, quantity: '2', unit: 'MT', unitPrice: '4.5', priceUnit: 'KG' }],
  delivery: {
    incoterm: 'DAP', byAir: true, street: 'Lager 2', postalCode: '10115', city: 'Berlin', country: 'DE', dateFrom: '2026-12-01', dateTo: '2026-12-05',
    instructions: '', contactName: '', contactEmail: '', contactPhone: '',
  },
  payment: { prepaymentPercent: 30, days: 14, from: 'delivery', factoring: true, notes: '' },
  documents: ['COA', 'Invoice', 'Nonsense'],
});

describe('amounts', () => {
  it('converts weights and pieces', () => {
    expect(lineTotal({ quantity: 2, unit: 'MT', unitPrice: 4.5, priceUnit: 'KG' })).toBe(9000);
    expect(lineTotal({ quantity: 500, unit: 'KG', unitPrice: 3000, priceUnit: 'MT' })).toBe(1500);
    expect(lineTotal({ quantity: 2500, unit: 'PCS', unitPrice: 12, priceUnit: '1000PCS' })).toBe(30);
    expect(lineTotal({ quantity: 10, unit: 'PCS', unitPrice: 1, priceUnit: 'KG' })).toBeNull();
    expect(lineTotal({ quantity: 10, unit: 'KG', unitPrice: 1, priceUnit: 'PCS' })).toBeNull();
    expect(contractTotal([{ quantity: 1, unit: 'KG', unitPrice: 0.1, priceUnit: 'KG' }, { quantity: 1, unit: 'KG', unitPrice: 0.2, priceUnit: 'KG' }] as never)).toBe(0.3);
  });

  it('formats money with spaces', () => {
    expect(money(123456.5, 'EUR')).toBe('123 456.50 EUR');
  });

  it('writes the payment terms', () => {
    expect(paymentText({ prepaymentPercent: 100, days: 0, from: 'delivery' })).toBe('100% prepayment before shipment.');
    expect(paymentText({ prepaymentPercent: 0, days: 30, from: 'invoice' })).toBe('100% of the order value within 30 days from the invoice date.');
    expect(paymentText({ prepaymentPercent: 30, days: 14, from: 'delivery' })).toBe('30% prepayment before shipment, 70% within 14 days after delivery.');
  });
});

describe('initialsOf', () => {
  it('takes the first and last name without Polish letters', () => {
    expect(initialsOf('Mateusz Świdnik')).toBe('MS');
    expect(initialsOf('Łukasz Jan Żak')).toBe('LZ');
    expect(initialsOf('  Ola  ')).toBe('O');
  });
});

describe('cleanContract', () => {
  it('accepts and normalises a valid contract', () => {
    const { contract, problems } = cleanContract(valid(), '2026-11-23');
    expect(problems).toEqual([]);
    expect(contract.party.vatId).toBe('DE123456789');
    expect(contract.party.country).toBe('DE');
    expect(contract.party.email).toBe('anna@example.com');
    expect(contract.products[0]).toMatchObject({ quantity: 2, unitPrice: 4.5 });
    expect(contract.delivery.byAir).toBe(false); // only with CIP
    expect(contract.documents).toEqual(['Invoice', 'COA']);
  });

  it('finds the problems', () => {
    const raw = valid();
    raw.party.vatId = '';
    raw.submissionDate = '2026-12-24';
    raw.delivery.dateTo = '2026-11-30';
    raw.products[0].unit = 'PCS';
    raw.documents = [];
    const fields = cleanContract(raw, '2026-11-23').problems.map((p) => p.field);
    expect(fields).toEqual(expect.arrayContaining(['party.vatId', 'submissionDate', 'delivery.dateTo', 'products.0.priceUnit', 'documents']));
  });

  it('does not need a VAT ID outside the EU and zeroes days with full prepayment', () => {
    const raw = valid();
    raw.party.vatId = '';
    raw.party.country = 'US';
    raw.payment = { ...raw.payment, prepaymentPercent: 100, days: 999 };
    const { contract, problems } = cleanContract(raw, '2026-11-23');
    expect(problems).toEqual([]);
    expect(contract.payment.days).toBe(0);
  });
});

describe('who may do what', () => {
  const trader: Viewer = { email: 'trader@np.co', isContractAdmin: false, canSign: false, isBoard: false };
  const jadwiga: Viewer = { email: 'j@np.co', isContractAdmin: true, canSign: false, isBoard: false };
  const marcin: Viewer = { email: 'm@np.co', isContractAdmin: false, canSign: true, isBoard: false };
  const board: Viewer = { email: 'b@np.co', isContractAdmin: true, canSign: true, isBoard: true };
  const c = (status: string, boardRequired = false) => ({ status, ownerEmail: 'trader@np.co', boardRequired }) as never;

  it('follows the flow', () => {
    expect(allowedActions(c('admin_review'), jadwiga)).toEqual(['accept', 'return', 'edit', 'cancel']);
    expect(allowedActions(c('admin_review'), trader)).toEqual(['edit', 'cancel']);
    expect(allowedActions(c('admin_review'), marcin)).toEqual(['edit']);
    expect(allowedActions(c('signature'), marcin)).toEqual(['sign', 'return', 'edit']);
    expect(allowedActions(c('signature', true), marcin)).toEqual(['approve', 'return', 'edit']);
    expect(allowedActions(c('board', true), marcin)).toEqual(['edit']);
    expect(allowedActions(c('board', true), board)).toEqual(['sign', 'return', 'edit', 'cancel', 'order_number']);
    expect(allowedActions(c('signed'), jadwiga)).toEqual(['client_scan', 'edit', 'order_number']);
    expect(allowedActions(c('admin_review'), jadwiga)).not.toContain('order_number');
    expect(allowedActions(c('signed'), trader)).toEqual(['client_scan', 'edit']);
    expect(allowedActions(c('client_signed'), trader)).toEqual(['client_scan', 'edit']);
    expect(allowedActions(c('returned'), trader)).toEqual(['edit', 'cancel']);
    expect(allowedActions(c('cancelled'), board)).toEqual([]);
  });

  it('whoever created the contract for a trader handles it like the trader, but does not accept it', () => {
    const klaudia: Viewer = { email: 'k@np.co', isContractAdmin: false, canSign: false, isBoard: false };
    const made = (status: string) => ({ status, ownerEmail: 'trader@np.co', createdByEmail: 'K@np.co', boardRequired: false }) as never;
    expect(allowedActions(made('admin_review'), klaudia)).toEqual(['edit', 'cancel']);
    expect(allowedActions(made('returned'), klaudia)).toEqual(['edit', 'cancel']);
    expect(allowedActions(made('signed'), klaudia)).toEqual(['client_scan', 'edit']);
    expect(allowedActions(made('signature'), klaudia)).toEqual(['edit', 'cancel']);
    expect(allowedActions(c('returned'), klaudia)).toEqual([]);
  });

  it('an edit by the author goes to administration again, an edit by anyone else back to the author', () => {
    const made = { ownerEmail: 'trader@np.co', createdByEmail: 'k@np.co' } as never;
    expect(editStarts(made, 'Trader@np.co')).toBe('admin_review');
    expect(editStarts(made, 'k@np.co')).toBe('admin_review');
    expect(editStarts(made, 'j@np.co')).toBe('returned');
    expect(isAuthor(made, 'j@np.co')).toBe(false);
  });

  it('lists what waits for each person', () => {
    expect(todoStatuses(trader)).toEqual([]);
    expect(todoStatuses(jadwiga)).toEqual(['admin_review']);
    expect(todoStatuses(board)).toEqual(['admin_review', 'signature', 'board']);
  });

  it('opens the module with any of its permissions', () => {
    expect(usesContracts({ role: 'user', apps: ['contracts-sign'] })).toBe(true);
    expect(usesContracts({ role: 'user', apps: ['news'] })).toBe(false);
    expect(usesContracts({ role: 'admin', apps: [] })).toBe(true);
  });
});

describe('prefillFromCompany', () => {
  const hit = (over: Partial<CompanyHit>): CompanyHit => ({ companyId: 1, name: 'ACME', vatId: 'PL1', country: 'PL', intranet: null, last: null, ...over });

  it('uses the intranet client card and skips its placeholders', () => {
    const { party, delivery } = prefillFromCompany(hit({
      intranet: {
        companyName: 'ACME Sp. z o.o.', vatId: 'PL 111', street: 'Polna 1', postalCode: '00-001', city: 'Warszawa', countryCode: 'pl',
        contactPersonFirstName: 'Jan', contactPersonLastName: 'Nowak', contactPersonPosition: '-', email: 'JAN@ACME.PL', phone: '1',
        savedAddresses: [{ street: 'Magazynowa 2', city: 'Łódź', postalCode: '90-001', countryCode: 'PL', deliveryBasis: 'fca', instructions: 'x', contactPersonFirstName: 'Ewa' }],
      },
    }));
    expect(party).toMatchObject({ companyName: 'ACME Sp. z o.o.', vatId: 'PL111', country: 'PL', contactPosition: '', email: 'jan@acme.pl' });
    expect(delivery).toMatchObject({ incoterm: 'FCA', street: 'Magazynowa 2', instructions: '', contactName: 'Ewa' });
  });

  it('prefers the last contract and leaves its dates out', () => {
    const last = { party: { companyName: 'From contract' }, delivery: { incoterm: 'EXW', dateFrom: '2026-01-01', dateTo: '2026-01-02' } } as never;
    const { party, delivery } = prefillFromCompany(hit({ last }));
    expect(party.companyName).toBe('From contract');
    expect(delivery).toMatchObject({ incoterm: 'EXW', dateFrom: '', dateTo: '' });
  });

  it('falls back to the name only', () => {
    expect(prefillFromCompany(hit({})).delivery).toBeNull();
    expect(prefillFromCompany(hit({})).party.companyName).toBe('ACME');
  });
});

describe('CN codes', () => {
  it('formats codes the way the nomenclature prints them', () => {
    expect(formatCn('21069098')).toBe('2106 90 98');
    expect(formatCn('350220')).toBe('3502 20');
    expect(formatCn('0404')).toBe('0404');
  });

  it('keeps only digits and accepts an empty code', () => {
    const withCode = valid();
    withCode.products[0] = { ...withCode.products[0], cnCode: '0404 10 48' } as (typeof withCode.products)[0];
    const { contract, problems } = cleanContract(withCode, '2026-11-23');
    expect(problems).toEqual([]);
    expect(contract.products[0].cnCode).toBe('04041048');
    expect(cleanContract(valid(), '2026-11-23').contract.products[0].cnCode).toBe('');
  });

  it('rejects a code that is too short', () => {
    const bad = valid();
    bad.products[0] = { ...bad.products[0], cnCode: '04' } as (typeof bad.products)[0];
    expect(cleanContract(bad, '2026-11-23').problems.map((p) => p.field)).toContain('products.0.cnCode');
  });
});

describe('product notes', () => {
  it('keeps a trimmed note per product, at most 500 characters', () => {
    const c = valid();
    c.products[0] = { ...c.products[0], notes: '  Bags 25 kg  ' } as (typeof c.products)[0];
    expect(cleanContract(c, '2026-11-24').contract.products[0].notes).toBe('Bags 25 kg');
    c.products[0] = { ...c.products[0], notes: 'x'.repeat(900) } as (typeof c.products)[0];
    expect(cleanContract(c, '2026-11-24').contract.products[0].notes).toHaveLength(500);
    expect(cleanContract(valid(), '2026-11-24').contract.products[0].notes).toBe('');
  });
});

describe('otherTradersClient (a client of another trader, 1.12.2026)', () => {
  const found = { companyId: 7, companyName: 'Acme', ownerEmail: 'Mia@example.com', ownerName: 'Mia (HubSpot)' };
  const active = [{ email: 'mia@example.com', name: 'Mia Owner' }, { email: 'tom@example.com', name: 'Tom' }];
  it('warns about a sales contract for a company another active person owns', () => {
    expect(otherTradersClient('S', found, 'tom@example.com', active)).toEqual({ email: 'mia@example.com', name: 'Mia Owner', companyId: 7, companyName: 'Acme' });
  });
  it('stays quiet for own clients, purchase contracts, unknown companies and owners who left', () => {
    expect(otherTradersClient('S', found, 'MIA@example.com', active)).toBeNull();
    expect(otherTradersClient('P', found, 'tom@example.com', active)).toBeNull();
    expect(otherTradersClient('S', null, 'tom@example.com', active)).toBeNull();
    expect(otherTradersClient('S', { ...found, ownerEmail: null }, 'tom@example.com', active)).toBeNull();
    expect(otherTradersClient('S', found, 'tom@example.com', [active[1]])).toBeNull();
  });
  it('keeps the reason from the form, trimmed and limited', () => {
    expect(cleanContract({ clientOwnerReason: `  ${'x'.repeat(600)} ` }).contract.clientOwnerReason).toHaveLength(500);
  });
});

describe('monthListLink', () => {
  it('opens one month of all contracts, of one type or both', () => {
    expect(monthListLink('2026-12', 'S')).toBe('/contracts/all?month=2026-12&type=S');
    expect(monthListLink('2026-11')).toBe('/contracts/all?month=2026-11');
  });
});

describe('what changed between two versions', () => {
  const base = {
    party: { companyName: 'Acme', vatId: 'DE1', street: 'A 1', postalCode: '1', city: 'Berlin', country: 'DE', contactFirstName: 'Anna', contactLastName: 'S', contactPosition: '', email: 'a@x.de', phone: '' },
    products: [{ name: 'Whey 80', productId: 1, cnCode: '', notes: '', quantity: 1000, unit: 'KG', unitPrice: 4.25, priceUnit: 'KG' }],
    delivery: { incoterm: 'DAP', byAir: false, street: '', postalCode: '', city: 'Berlin', country: 'DE', dateFrom: '2026-12-01', dateTo: '2026-12-15', instructions: '', contactName: '', contactEmail: '', contactPhone: '' },
    payment: { prepaymentPercent: 30, days: 30, from: 'delivery', factoring: false, notes: '' },
    documents: ['Invoice'],
  } as never as Parameters<typeof contractChanges>[0] & object;

  it('lists only the fields that differ, old and new value', () => {
    const next = JSON.parse(JSON.stringify(base));
    next.products[0].quantity = 1200;
    next.payment.factoring = true;
    next.documents = ['Invoice', 'COA'];
    expect(contractChanges(base, next)).toEqual([
      { field: 'Product 1', before: 'Whey 80 · 1000 KG · 4.25 per KG', after: 'Whey 80 · 1200 KG · 4.25 per KG' },
      { field: 'Factoring', before: 'No', after: 'Yes' },
      { field: 'Documents', before: 'Invoice', after: 'Invoice, COA' },
    ]);
  });

  it('shows added and removed products, and nothing without both versions', () => {
    const next = JSON.parse(JSON.stringify(base));
    next.products.push({ ...next.products[0], name: 'Casein' });
    expect(contractChanges(base, next)).toEqual([{ field: 'Product 2', before: '', after: 'Casein · 1000 KG · 4.25 per KG' }]);
    expect(contractChanges(next, base)[0]).toMatchObject({ field: 'Product 2', after: '' });
    expect(contractChanges(null, base)).toEqual([]);
    expect(contractChanges(base, JSON.parse(JSON.stringify(base)))).toEqual([]);
  });
});

describe('approvalPath', () => {
  const people = { administration: ['Jadwiga Woźny'], signers: ['Marcin Niećko'], board: ['Paweł Nędzka', 'Kacper Rudolf'] };
  const base = { ownerName: 'Tom Trader', boardRequired: false, acceptedBy: null, approvedBy: null, signedBy: null, clientScan: null };
  const stamp = (name: string) => ({ email: 'x@example.com', name, at: '2026-12-02T10:00:00Z' });

  it('waiting for administration: the signer is next', () => {
    const path = approvalPath({ ...base, status: 'admin_review' }, people);
    expect(path.map((s) => [s.key, s.state, s.who])).toEqual([
      ['trader', 'done', 'Tom Trader'],
      ['accept', 'current', 'Jadwiga Woźny'],
      ['sign', 'next', 'Marcin Niećko'],
      ['client', 'next', 'Tom Trader'],
    ]);
  });

  it('above the threshold: approval and the board, either board member', () => {
    const path = approvalPath({ ...base, status: 'board', boardRequired: true, acceptedBy: stamp('Jadwiga Woźny'), approvedBy: stamp('Marcin Niećko') }, people);
    expect(path.map((s) => [s.key, s.state])).toEqual([['trader', 'done'], ['accept', 'done'], ['approve', 'done'], ['board', 'current'], ['client', 'next']]);
    expect(path[3].who).toBe('Paweł Nędzka or Kacper Rudolf');
    expect(path[2].by).toBe('Marcin Niećko');
  });

  it('returned: the trader corrects it and nothing after counts', () => {
    const path = approvalPath({ ...base, status: 'returned' }, people);
    expect(path[0]).toMatchObject({ state: 'current', label: 'Corrects and sends again' });
    expect(path.slice(1).every((s) => s.state === 'next')).toBe(true);
  });

  it('created by administration for a trader: the first step names who sent it', () => {
    const event = (actorEmail: string, actorName: string, action: string, at: string) =>
      ({ at, actorEmail, actorName, action, fromStatus: null, toStatus: 'admin_review' as const, comment: null });
    const created = event('jadwiga@x.pl', 'Jadwiga Woźny', 'created', '2026-12-11T11:06:04Z');
    const path = approvalPath({ ...base, ownerEmail: 'tom@x.pl', status: 'signature', acceptedBy: stamp('Jadwiga Woźny'), events: [created] }, people);
    expect(path[0]).toMatchObject({ state: 'done', who: 'Jadwiga Woźny', by: 'Jadwiga Woźny', label: 'Sends the contract for Tom Trader', at: created.at });
    expect(path[3]).toMatchObject({ key: 'client', who: 'Tom Trader' });
    // The trader edits it later: the trader sent it last.
    const edited = event('TOM@x.pl', 'Tom Trader', 'edited', '2026-12-11T12:00:00Z');
    expect(approvalPath({ ...base, ownerEmail: 'tom@x.pl', status: 'admin_review', events: [created, edited] }, people)[0]).toMatchObject({
      who: 'Tom Trader',
      label: 'Sends the contract',
      at: edited.at,
    });
  });

  it('signed by the client: all done; cancelled: no path', () => {
    const scan = { path: 'p', fileName: 'f.pdf', email: 'x@example.com', at: '2026-12-03T10:00:00Z' };
    const path = approvalPath({ ...base, status: 'client_signed', acceptedBy: stamp('A'), signedBy: { ...stamp('M'), title: 'CEO' }, clientScan: scan }, people);
    expect(path.every((s) => s.state === 'done')).toBe(true);
    expect(approvalPath({ ...base, status: 'cancelled' }, people)).toEqual([]);
  });
});

describe('transferActions', () => {
  const contract = (over: Record<string, unknown> = {}) => ({
    type: 'S' as const, status: 'admin_review' as const, ownerEmail: 'tom@x.pl', createdByEmail: 'tom@x.pl',
    data: { clientOwner: { email: 'mia@x.pl', name: 'Mia', companyId: 1, companyName: 'Acme', reason: 'r' } }, ...over,
  });
  const trader = { email: 'tom@x.pl', isAdmin: false, isContractAdmin: false };
  const admin = { email: 'bo@x.pl', isAdmin: true, isContractAdmin: true };
  const t = (status: 'pending' | 'approved' | 'rejected' | 'done' | 'failed') => ({ status, contractId: 'c', toEmail: 'tom@x.pl' });

  it('lets the author ask once, while nothing is open', () => {
    expect(transferActions(contract(), null, trader)).toEqual({ request: true, decide: false });
    expect(transferActions(contract(), t('pending'), trader).request).toBe(false);
    expect(transferActions(contract(), t('approved'), trader).request).toBe(false);
    expect(transferActions(contract(), t('done'), trader).request).toBe(false);
    expect(transferActions(contract(), t('rejected'), trader).request).toBe(true);
  });

  it('only for sales contracts of another trader\'s client, not cancelled, not for other people', () => {
    expect(transferActions(contract({ data: { clientOwner: null } }), null, trader).request).toBe(false);
    expect(transferActions(contract({ type: 'P' }), null, trader).request).toBe(false);
    expect(transferActions(contract({ status: 'cancelled' }), null, trader).request).toBe(false);
    expect(transferActions(contract(), null, { ...trader, email: 'eve@x.pl' }).request).toBe(false);
  });

  it('lets administrators decide on pending requests and approve failed ones again', () => {
    expect(transferActions(contract(), t('pending'), admin).decide).toBe(true);
    expect(transferActions(contract(), t('failed'), admin).decide).toBe(true);
    expect(transferActions(contract(), t('approved'), admin).decide).toBe(false);
    expect(transferActions(contract(), t('pending'), trader).decide).toBe(false);
  });

  it('lets contract administration and the new owner\'s manager decide, never the new owner', () => {
    const jadwiga = { email: 'jw@x.pl', isAdmin: false, isContractAdmin: true };
    const manager = { email: 'boss@x.pl', isAdmin: false, isContractAdmin: false, managesNewOwner: true };
    expect(transferActions(contract(), t('pending'), jadwiga).decide).toBe(true);
    expect(transferActions(contract(), t('pending'), manager).decide).toBe(true);
    expect(transferActions(contract(), t('pending'), { ...trader, isContractAdmin: true, isAdmin: true }).decide).toBe(false);
  });
});

describe('search (3.12.2026)', () => {
  it('ignores case and Polish characters, like contracts_api.search_norm', () => {
    expect(searchNorm('Marcin NIEĆKO, Łódź')).toBe('marcin niecko, lodz');
    expect(searchNorm('Mäkinen')).toBe('makinen');
    expect(searchNorm('Żółć').length).toBe(4);
  });

  it('splits the query into words', () => {
    expect(searchWords('  whey   Puls ')).toEqual(['whey', 'puls']);
    expect(searchWords('   ')).toEqual([]);
  });

  it('highlights every searched word in the matched value', () => {
    expect(searchSnippet('Whey protein 80, instant', 'instant whey')).toEqual([
      { text: 'Whey', hit: true },
      { text: ' protein 80, ', hit: false },
      { text: 'instant', hit: true },
    ]);
    expect(searchSnippet('Jussi Mäkinen', 'makinen')).toEqual([
      { text: 'Jussi ', hit: false },
      { text: 'Mäkinen', hit: true },
    ]);
  });

  it('cuts a long value around the first word', () => {
    const long = `${'a'.repeat(200)} drums ${'b'.repeat(200)}`;
    const parts = searchSnippet(long, 'drums');
    expect(parts[0]).toEqual({ text: '…', hit: false });
    expect(parts.at(-1)).toEqual({ text: '…', hit: false });
    expect(parts.find((p) => p.hit)?.text).toBe('drums');
    expect(parts.map((p) => p.text).join('').length).toBeLessThan(160);
  });
});

describe('similarContract (Create similar, 9.12.2026)', () => {
  const source = {
    id: '12-S-MS-2026', type: 'S', status: 'client_signed', ownerEmail: 'm.swidnik@nutripartners.co', ownerName: 'M S',
    createdByEmail: 'k.adamek@nutripartners.co', submissionDate: '2026-11-02', companyId: 7, companyName: 'Example GmbH',
    currency: 'USD', amountNet: 9000, fxEurPerUnit: 0.9, amountEur: 8100, boardRequired: false, factoring: true, version: 3,
    enovaOrder: 'ZO/1/2026', acceptedBy: { email: 'a', name: 'A', at: 'x' }, approvedBy: null, signedBy: { email: 'b', name: 'B', at: 'x', title: 'CEO' },
    clientScan: { path: 'p', fileName: 'f.pdf', email: 'e', at: 'x' }, returnComment: 'old', createdAt: 'x', updatedAt: 'x',
    data: {
      ...(() => { const v = valid(); return { party: { ...v.party }, delivery: v.delivery, payment: { ...v.payment, notes: 'Bank X' }, documents: ['COA', 'Invoice'] }; })(),
      products: [{ name: 'Whey protein 80', productId: 3, cnCode: '04041002', notes: 'Big bags', quantity: 2, unit: 'MT', unitPrice: 4.5, priceUnit: 'KG' }],
      clientOwner: { email: 'mia@x.pl', name: 'Mia', companyId: 7, companyName: 'Example GmbH', reason: 'Asked me' },
    },
  } as unknown as Contract;
  const owners = [{ email: 'm.swidnik@nutripartners.co' }, { email: 'tom@x.pl' }];

  it('copies the client, goods, terms and documents', () => {
    const f = similarContract(source, owners, 'tom@x.pl', '2026-12-09');
    expect(f).toMatchObject({ type: 'S', companyId: 7, currency: 'USD', documents: ['COA', 'Invoice'] });
    expect(f.party.companyName).toBe('Example GmbH');
    expect(f.products).toEqual(source.data.products);
    expect(f.delivery).toMatchObject({ incoterm: 'DAP', byAir: true, street: 'Lager 2', city: 'Berlin' });
    expect(f.payment).toEqual({ prepaymentPercent: 30, days: 14, from: 'delivery', factoring: true, notes: 'Bank X' });
  });

  it('takes today as the contract date, leaves out delivery dates, reason, number and approvals', () => {
    const f = similarContract(source, owners, 'tom@x.pl', '2026-12-09');
    expect(f.submissionDate).toBe('2026-12-09');
    expect(f.delivery.dateFrom).toBe('');
    expect(f.delivery.dateTo).toBe('');
    expect(f.clientOwnerReason).toBeUndefined();
    expect(Object.keys(f)).not.toEqual(expect.arrayContaining(['id', 'enovaOrder', 'acceptedBy', 'signedBy', 'clientScan', 'events']));
  });

  it('keeps the owner only when the person may pick them', () => {
    expect(similarContract(source, owners, 'tom@x.pl', '2026-12-09').ownerEmail).toBe('m.swidnik@nutripartners.co');
    expect(similarContract(source, [{ email: 'tom@x.pl' }], 'tom@x.pl', '2026-12-09').ownerEmail).toBe('tom@x.pl');
  });

  it('does not share arrays with the source', () => {
    const f = similarContract(source, owners, 'tom@x.pl', '2026-12-09');
    f.products[0].name = 'Changed';
    f.documents.push('Packing list');
    expect(source.data.products[0].name).toBe('Whey protein 80');
    expect(source.data.documents).toEqual(['COA', 'Invoice']);
  });
});

describe('shipping details', () => {
  it('trims the fields, adds https to www links and refuses other links', () => {
    expect(cleanShipping({ trackingNumber: ' 1Z9 ', trackingLink: 'www.dhl.com/x', notes: ' Ramp 3 ' })).toEqual({
      shipping: { trackingNumber: '1Z9', trackingLink: 'https://www.dhl.com/x', notes: 'Ramp 3', customerPickup: false }, problem: null,
    });
    expect(cleanShipping({ trackingLink: 'dhl.com/x' }).problem).toMatch(/web address/);
    expect(cleanShipping({ trackingLink: 'javascript:alert(1)' }).problem).toMatch(/web address/);
    expect(cleanShipping(null)).toEqual({ shipping: { trackingNumber: '', trackingLink: '', notes: '', customerPickup: false }, problem: null });
    expect(cleanShipping({ customerPickup: true }).shipping.customerPickup).toBe(true);
    expect(cleanShipping({ customerPickup: 'yes' }).shipping.customerPickup).toBe(false);
  });
  it('is filled in by logistics, contract administration, packing, admins and the author, not on cancelled contracts', () => {
    const signed = { status: 'signed' as const, ownerEmail: 'tom@x.com', createdByEmail: 'kim@x.com' };
    expect(editsShipping({ role: 'user', apps: ['contracts-view'] }, signed)).toBe(true);
    expect(editsShipping({ role: 'user', apps: ['contracts-admin'] }, signed)).toBe(true);
    expect(editsShipping({ role: 'user', apps: ['contracts-packing'] }, signed)).toBe(true);
    expect(editsShipping({ role: 'admin', apps: [] }, signed)).toBe(true);
    expect(editsShipping({ role: 'user', apps: ['contracts'], email: 'ann@x.com' }, signed)).toBe(false);
    // The author too (9.12.2026): the trader of the contract or who made it.
    expect(editsShipping({ role: 'user', apps: ['contracts'], email: 'Tom@x.com' }, signed)).toBe(true);
    expect(editsShipping({ role: 'user', apps: ['contracts-for-others'], email: 'kim@x.com' }, signed)).toBe(true);
    expect(editsShipping({ role: 'admin', apps: [] }, { ...signed, status: 'cancelled' })).toBe(false);
  });
  it('tells the trader by e-mail only when the tracking changes', () => {
    const before = { trackingNumber: 'A', trackingLink: '', notes: '' };
    expect(trackingChanged(null, { trackingNumber: 'A', trackingLink: '', notes: '' })).toBe(true);
    expect(trackingChanged(before, { ...before, notes: 'x' })).toBe(false);
    expect(trackingChanged(before, { ...before, trackingLink: 'https://x' })).toBe(true);
  });
});

describe('contractFilesHidden (logistics preparing packing lists, 18.12.2026)', () => {
  const user = (apps: string[]) => ({ role: 'user' as const, apps });
  it('hides the files from View contracts, also with Prepare packing lists', () => {
    expect(contractFilesHidden(user(['contracts-view']))).toBe(true);
    expect(contractFilesHidden(user(['contracts-view', 'contracts-packing']))).toBe(true);
    expect(contractFilesHidden(user(['contracts-view', 'contracts-packing', 'contracts-archive']))).toBe(true);
  });
  it('shows them to traders, administration, signers and admins', () => {
    expect(contractFilesHidden(user(['contracts', 'contracts-view', 'contracts-archive']))).toBe(false);
    expect(contractFilesHidden(user(['contracts-view', 'contracts-admin']))).toBe(false);
    expect(contractFilesHidden(user(['contracts-view', 'contracts-packing-sign']))).toBe(false);
    expect(contractFilesHidden(user(['contracts', 'contracts-packing']))).toBe(false);
    expect(contractFilesHidden({ role: 'admin', apps: ['contracts-view'] })).toBe(false);
  });
});
