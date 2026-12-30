import { describe, expect, it } from 'vitest';
import { aiCostsForChat, archiveContractDetails, archiveDetails, calendarArgs, cardForChat, compactItem, contractScope, contractStatuses, deliveryScope, generatorDetails, generatorMatches, intranetToolAllowed, OPEN_CONTRACT_STATUSES, ownTotals, type IntranetPerson } from './apexIntranet';
import type { AiCostsData } from '../../shared/aiCosts';
import type { DeliveryItem } from '../../shared/deliveries';
import type { ArchiveContract } from '../../shared/contractsArchive';
import type { Contract } from '../../shared/contractsApi';

const person = (role: 'admin' | 'user', apps: string[], department: string | null = 'Trade'): IntranetPerson => ({ id: 'p', name: 'Tom', email: 'tom@example.com', role, apps, department });

describe('AI Assistant: Leave and the company calendar', () => {
  it('uses the rules of Leave and the Calendar widget', () => {
    const trader = person('user', ['apex-chat', 'leave']);
    expect(intranetToolAllowed('my_leave', trader, true)).toBe(true);
    expect(intranetToolAllowed('company_calendar', trader, true)).toBe(true);
    // Leave not released here, or no Leave: no leave tool and no calendar (unless "Full calendar").
    expect(intranetToolAllowed('my_leave', trader, false)).toBe(false);
    expect(intranetToolAllowed('company_calendar', person('user', ['apex-chat']), true)).toBe(false);
    expect(intranetToolAllowed('company_calendar', person('user', ['apex-chat', 'calendar-all']), false)).toBe(true);
    expect(intranetToolAllowed('my_leave', person('admin', []), true)).toBe(true);
    // No account (e.g. "Ask as" an unknown e-mail) and unknown tools: nothing.
    expect(intranetToolAllowed('my_leave', null, true)).toBe(false);
    expect(intranetToolAllowed('drop_tables', person('admin', []), true)).toBe(false);
  });

  it('checks the days asked for', () => {
    expect(calendarArgs({}, '2026-12-14')).toEqual({ from: '2026-12-14', days: 7 });
    expect(calendarArgs({ from: '2026-12-21', days: 3 }, '2026-12-14')).toEqual({ from: '2026-12-21', days: 3 });
    expect(calendarArgs({ from: 'next week', days: 500 }, '2026-12-14')).toEqual({ from: '2026-12-14', days: 42 });
    expect(calendarArgs({ days: 0 }, '2026-12-14')).toEqual({ from: '2026-12-14', days: 1 });
  });

  it('gives the model what and when, with the last day of all-day entries', () => {
    const away = compactItem({ id: 'leave-1', kind: 'absence', title: 'Ann', detail: 'Absent', start: '2026-12-21', end: '2026-12-24', allDay: true, location: null, canDelete: true });
    expect(away).toEqual({ kind: 'absence', title: 'Ann', detail: 'Absent', firstDay: '2026-12-21', lastDay: '2026-12-23' });
    const meeting = compactItem({ id: 'event-x', kind: 'event', title: 'Board', detail: null, start: '2026-12-15T09:00:00+01:00', end: '2026-12-15T10:00:00+01:00', allDay: false, location: 'Rzeszów', myResponse: 'going' });
    expect(meeting).toEqual({ kind: 'event', title: 'Board', start: '2026-12-15T09:00:00+01:00', end: '2026-12-15T10:00:00+01:00', location: 'Rzeszów', myInvitation: 'going' });
  });
});

describe('AI Assistant: contract statuses', () => {
  it('sees the same contracts as the Contracts module', () => {
    const on = process.env.VITE_HUB_MODULES;
    process.env.VITE_HUB_MODULES = 'contracts';
    try {
      expect(intranetToolAllowed('my_contracts', person('user', ['apex-chat', 'contracts']))).toBe(true);
      expect(intranetToolAllowed('my_contracts', person('user', ['apex-chat', 'contracts-view']))).toBe(true);
      expect(intranetToolAllowed('my_contracts', person('user', ['apex-chat', 'leave']))).toBe(false);
      process.env.VITE_HUB_MODULES = 'leave';
      expect(intranetToolAllowed('my_contracts', person('admin', []))).toBe(false);
    } finally {
      process.env.VITE_HUB_MODULES = on;
    }
    // Client transfers (17.12.2026): people of Contracts, owner lookup or "Hand over own clients".
    expect(intranetToolAllowed('client_transfers', person('user', ['apex-chat', 'contracts-view']))).toBe(true);
    expect(intranetToolAllowed('client_transfers', person('user', ['apex-chat', 'owner-lookup']))).toBe(true);
    expect(intranetToolAllowed('client_transfers', person('user', ['apex-chat', 'client-handover']))).toBe(true);
    expect(intranetToolAllowed('client_transfers', person('user', ['apex-chat', 'leave']))).toBe(false);
    // A trader sees only their own; administration, signers, View contracts and admins see all.
    expect(contractScope(person('user', ['contracts'])).all).toBe(false);
    expect(contractScope(person('user', ['contracts', 'contracts-for-others'])).createdBy).toBe(true);
    expect(contractScope(person('user', ['contracts-admin'])).all).toBe(true);
    expect(contractScope(person('user', ['contracts-view'])).all).toBe(true);
    expect(contractScope(person('admin', [])).all).toBe(true);
  });

  it('knows what waits for whom', () => {
    expect(contractScope(person('user', ['contracts'])).waiting).toEqual([]);
    expect(contractScope(person('user', ['contracts-admin'])).waiting).toEqual(['admin_review']);
    expect(contractScope(person('admin', [], 'Board')).waiting).toEqual(['admin_review', 'signature', 'board']);
    expect(contractScope(person('admin', [], 'Trade')).waiting).toEqual(['admin_review', 'signature']);
    expect(contractStatuses('open', [])).toEqual(OPEN_CONTRACT_STATUSES);
    expect(contractStatuses('waiting_for_me', ['signature'])).toEqual(['signature']);
    expect(contractStatuses('returned', [])).toEqual(['returned']);
    expect(contractStatuses('anything', [])).toBeNull();
    expect(contractStatuses(undefined, [])).toBeNull();
  });
});

describe('AI Assistant: deliveries, complaints, news and results', () => {
  it('follows the modules and widgets', () => {
    const on = process.env.VITE_HUB_MODULES;
    process.env.VITE_HUB_MODULES = 'contracts,complaints,news';
    try {
      const trader = person('user', ['apex-chat', 'contracts', 'complaints', 'news']);
      for (const tool of ['deliveries', 'complaints', 'complaint_details', 'complaint_stats', 'company_news', 'sales_results']) expect(intranetToolAllowed(tool, trader)).toBe(true);
      const basic = person('user', ['apex-chat', 'leave'], 'Finances');
      for (const tool of ['deliveries', 'complaints', 'complaint_details', 'complaint_stats', 'company_news', 'sales_results']) expect(intranetToolAllowed(tool, basic)).toBe(false);
      expect(intranetToolAllowed('company_news', person('user', ['news'], 'Finances'))).toBe(true);
      expect(intranetToolAllowed('deliveries', person('user', ['contracts-view'], 'Logistics'))).toBe(true);
      process.env.VITE_HUB_MODULES = 'leave';
      expect(intranetToolAllowed('complaints', trader)).toBe(false);
      expect(intranetToolAllowed('company_news', trader)).toBe(false);
    } finally {
      process.env.VITE_HUB_MODULES = on;
    }
  });

  it('shows traders only the deliveries of their own contracts', () => {
    expect(deliveryScope(person('user', ['contracts']))).toBe('own');
    expect(deliveryScope(person('user', ['contracts', 'contracts-for-others']))).toBe('own');
    expect(deliveryScope(person('user', ['contracts-view']))).toBe('all');
    expect(deliveryScope(person('user', ['contracts-sign']))).toBe('all');
    expect(deliveryScope(person('admin', []))).toBe('all');
  });

  it("counts only the person's own contracts", () => {
    const rows = [
      { contract_id: 'S1', contract_type: 'S', status: 'signed', owner_name: 'Tom  Smith', created_at: '2026-12-01', value_eur: '1000.4' },
      { contract_id: 'S2', contract_type: 'S', status: 'signed', owner_name: 'Ann Lee', created_at: '2026-12-02', value_eur: 5000 },
      { contract_id: 'P1', contract_type: 'P', status: 'signed', owner_name: 'tom smith', created_at: '2026-12-03', value_eur: null },
    ];
    expect(ownTotals(rows, 'Tom Smith')).toEqual({ sales: { contracts: 1, eur: 1000 }, purchases: { contracts: 1, eur: 0 } });
  });
});

describe('AI Assistant: delivery details (logistics, 16.12.2026)', () => {
  const item: DeliveryItem = {
    id: '3-S-AB-2026',
    type: 'S',
    status: 'signed',
    ownerName: 'Anna Trader',
    companyName: 'Example Foods',
    submissionDate: '2026-12-02',
    enovaOrder: 'ZK/1/2026',
    delivery: { incoterm: 'DDP', city: 'Milan', country: 'IT', dateFrom: '2026-12-10', dateTo: '2026-12-20' },
    party: { city: 'Milan', country: 'IT' },
    products: [{ name: 'Whey protein', quantity: 1000, unit: 'KG' }],
    packingLists: [],
    shipping: { trackingNumber: 'TRK1', trackingLink: '', notes: '', updatedBy: null, updatedAt: null },
  };

  it('is there for everyone who sees Deliveries', () => {
    const on = process.env.VITE_HUB_MODULES;
    process.env.VITE_HUB_MODULES = 'contracts';
    try {
      expect(intranetToolAllowed('delivery_details', person('user', ['contracts-view'], 'Logistics'))).toBe(true);
      expect(intranetToolAllowed('delivery_details', person('user', ['contracts']))).toBe(true);
      expect(intranetToolAllowed('delivery_details', person('user', ['leave'], 'Finances'))).toBe(false);
    } finally {
      process.env.VITE_HUB_MODULES = on;
    }
  });

  it('finds a contract by its number however it is typed, or by the client', () => {
    expect(generatorMatches(item, '3-S-AB')).toBe(true);
    expect(generatorMatches(item, '3 s ab 2026')).toBe(true);
    expect(generatorMatches(item, 'example')).toBe(true);
    expect(generatorMatches(item, '9-S-AB')).toBe(false);
  });

  it('gives the full delivery of a generator contract, with the trader only for people who see every contract', () => {
    const contract = {
      data: {
        delivery: {
          incoterm: 'DDP', byAir: false, street: 'Via Roma 1', postalCode: '20100', city: 'Milan', country: 'IT',
          dateFrom: '2026-12-10', dateTo: '2026-12-20', instructions: 'Call before', contactName: 'Mario', contactEmail: '', contactPhone: '123',
        },
      },
    } as unknown as Contract;
    const all = generatorDetails(item, contract, true);
    expect(all).toMatchObject({ contract: '3-S-AB-2026', trader: 'Anna Trader', address: 'Via Roma 1, 20100, Milan, IT', instructions: 'Call before', deliveryContact: 'Mario, 123', tracking: 'TRK1', enovaOrder: 'ZK/1/2026' });
    expect(generatorDetails(item, contract, false)).not.toHaveProperty('trader');
  });

  it('reads an old intranet contract, without the "-" the intranet left in empty fields', () => {
    const old = {
      id: '34-S-XY-2026', type: 'S', status: 'Approved', archived: false, ownerName: 'Anna Trader', companyName: 'Example Foods',
      lines: [{ productName: 'Creatine', quantity: '500', unit: 'KG' }],
      delivery: { street: 'Main 1', postalCode: '00-001', city: 'Warsaw', countryCode: 'PL', deliveryBasis: 'DDP', dateFrom: '2026-12-05', dateTo: '2026-12-17', instructions: '-', contactPersonFirstName: '-', contactPersonLastName: '-', contactPersonPhone: '600' },
      shipmentDate: null, proformaInvoiceNumber: null, vatInvoiceNumber: '-',
    } as unknown as ArchiveContract;
    const d = archiveDetails(old, true);
    expect(d).toMatchObject({ contract: '34-S-XY-2026', source: 'old intranet archive', incoterm: 'DDP', address: 'Main 1, 00-001, Warsaw, PL', window: '2026-12-05 – 2026-12-17', deliveryContact: '600', goods: ['Creatine 500 KG'] });
    expect(d).not.toHaveProperty('instructions');
    expect(d).not.toHaveProperty('vatInvoice');
    expect(archiveDetails(old, false)).not.toHaveProperty('trader');
  });
});

describe('AI Assistant: old intranet archive (16.12.2026)', () => {
  it('is there for everyone who uses Contracts', () => {
    const on = process.env.VITE_HUB_MODULES;
    process.env.VITE_HUB_MODULES = 'contracts';
    try {
      expect(intranetToolAllowed('contract_archive', person('user', ['contracts']))).toBe(true);
      expect(intranetToolAllowed('contract_archive', person('user', ['contracts-view'], 'Logistics'))).toBe(true);
      expect(intranetToolAllowed('contract_archive', person('user', ['leave'], 'Finances'))).toBe(false);
      process.env.VITE_HUB_MODULES = 'leave';
      expect(intranetToolAllowed('contract_archive', person('user', ['contracts']))).toBe(false);
    } finally {
      process.env.VITE_HUB_MODULES = on;
    }
  });

  it('gives goods with prices, payment and invoices, and the trader only to people who see the whole archive', () => {
    const old = {
      id: '14-S-XY-2026', type: 'S', status: 'Approved', archived: false, ownerName: 'Anna Trader', companyName: 'Example Foods',
      submissionDate: '2026-09-08', currency: 'EUR', amount: 5000, products: 'Creatine',
      lines: [{ productName: 'Creatine', productGrade: '-', quantity: '1', unit: 'MT', unitPrice: '5', priceUnit: 'KG', currency: 'EUR' }],
      delivery: { city: 'Warsaw', countryCode: 'PL', deliveryBasis: 'FCA' },
      paymentTerms: { paymentType: 'Deferred', deferredPaymentDetails: { daysFromInvoiceDate: 30 } },
      requiredDocuments: ['COA', '-'], shipmentDate: null, proformaInvoiceNumber: null, vatInvoiceNumber: 'FV/1', linkedContractId: null,
    } as unknown as ArchiveContract;
    const d = archiveContractDetails(old, true);
    expect(d).toMatchObject({ contract: '14-S-XY-2026', trader: 'Anna Trader', value: '5000 EUR net', goods: ['Creatine, 1 MT, 5 EUR/KG, = 5000 EUR'], payment: 'Deferred; 30 days from the invoice', documents: ['COA'], vatInvoice: 'FV/1' });
    expect(archiveContractDetails(old, false)).not.toHaveProperty('trader');
  });
});

describe('AI Assistant: tool invoices (22.12.2026)', () => {
  it('are only for people with Tool invoices, when the module is on', () => {
    const on = process.env.VITE_HUB_MODULES;
    process.env.VITE_HUB_MODULES = 'tool-invoices';
    try {
      expect(intranetToolAllowed('ai_costs', person('admin', []))).toBe(false); // not among the enabled modules here
      expect(intranetToolAllowed('tool_invoices', person('user', ['apex-chat', 'tool-invoices']))).toBe(true);
      expect(intranetToolAllowed('tool_invoices', person('admin', []))).toBe(true);
      expect(intranetToolAllowed('tool_invoices', person('user', ['apex-chat', 'contracts-admin']))).toBe(false);
      process.env.VITE_HUB_MODULES = 'contracts';
      expect(intranetToolAllowed('tool_invoices', person('admin', []))).toBe(false);
    } finally {
      process.env.VITE_HUB_MODULES = on;
    }
  });
});

describe('AI Assistant: the product card (17.12.2026)', () => {
  it('is there for everyone who sees Regulatory status, when the module is on', () => {
    const on = process.env.VITE_HUB_MODULES;
    process.env.VITE_HUB_MODULES = 'regulatory';
    try {
      expect(intranetToolAllowed('product_card', person('user', ['apex-chat', 'contracts']))).toBe(true);
      expect(intranetToolAllowed('product_card', person('user', ['apex-chat', 'purchase']))).toBe(true);
      expect(intranetToolAllowed('product_card', person('admin', []))).toBe(true);
      expect(intranetToolAllowed('product_card', person('user', ['apex-chat', 'leave', 'news']))).toBe(false);
      expect(intranetToolAllowed('law_changes', person('user', ['apex-chat', 'contracts']))).toBe(true);
      expect(intranetToolAllowed('law_changes', person('user', ['apex-chat', 'leave', 'news']))).toBe(false);
      process.env.VITE_HUB_MODULES = 'contracts';
      expect(intranetToolAllowed('product_card', person('admin', []))).toBe(false);
    } finally {
      process.env.VITE_HUB_MODULES = on;
    }
  });

  it('passes the card on with links and keeps hidden tickets hidden', () => {
    const out = cardForChat({
      productId: 11, product: 'NMN', category: 'Supplements', enovaCode: null, cnCode: null, status: 'forbidden', note: null, checkedAt: '2026-12-11',
      items: [{ id: 1, substance: 'NMN', part: '', status: 'forbidden', note: null, source: 'eu_catalogue', legalBasis: null, url: null, reason: 'Same substance' }],
      contracts: [{ id: '12-S-MK-2026', inHub: false, type: 'S', status: 'signed', date: '2026-03-01', quantityKg: 25, company: 'Acme', trader: 'Tom' }],
      otherContracts: 2, reasons: [], history: [], tickets: null,
    });
    expect(out.link).toBe('/regulatory/products/11');
    expect(out.contractsOfOtherTraders).toBe(2);
    expect((out.contracts as { link: string }[])[0].link).toBe('/contracts/archive/12-S-MK-2026');
    expect((out.sources as { part: string | null }[])[0].part).toBeNull();
    expect(out.openTickets).toBe('not shown to this person');
  });
});

describe('AI Assistant: AI costs by month and by day (24.12.2026)', () => {
  const today = '2027-03-17';
  const row = (day: string, cost: number) => ({ day, ref: 'k1', model: 'claude-sonnet-5-6', input: 100, cacheWrite: 0, cacheRead: 0, output: 10, requests: 2, cost });
  const data: AiCostsData = {
    usage: [row('2027-03-15', 1), row('2027-03-16', 4), row(today, 0.5)],
    calls: [],
    sources: [{ source: 'anthropic', ref: 'k1', name: 'Key one', area: 'automations', manual: true }],
    budgets: {},
    alerts: [],
    sync: [{ source: 'anthropic', attemptedAt: null, syncedAt: `${today}T10:00:00Z`, dataUntil: `${today}T06:00:00Z`, error: null }],
    tools: [{ id: 1, name: 'Tool A', account: '', cycle: 'monthly', active: true, group: 'ai' }],
    invoices: [{ toolId: 1, month: '2027-03', issuedOn: '2027-03-15', amount: 30, currency: 'USD', usd: 30, credits: false }],
  };
  it('lists the days of the month up to today', () => {
    const answer = aiCostsForChat(data, {}, today);
    const days = answer.days as { day: string }[];
    expect(answer).toMatchObject({ month: '2027-03', spent: 35.5 });
    expect(days).toHaveLength(17);
    expect(days.slice(-3)).toEqual([{ day: '2027-03-15', claudeApi: 1, invoices: 30 }, { day: '2027-03-16', claudeApi: 4 }, { day: today, claudeApi: 0.5 }]);
  });
  it('gives the details of one day', () => {
    const answer = aiCostsForChat(data, { day: '2027-03-16' }, today);
    expect(answer).toMatchObject({ day: '2027-03-16', spent: 4, claudeApi: 4, invoices: 0, areas: [{ spent: 4, items: [{ name: 'Key one', usd: 4, tokens: 110, calls: 2 }] }], models: [{ usd: 4 }] });
    expect(answer).not.toHaveProperty('note');
    expect(aiCostsForChat(data, { day: today }, today)).toHaveProperty('note');
  });
  it('does not guess a day it has no data for', () => {
    for (const day of ['yesterday', '2027-03-18', '2025-01-01', '2027-02-99']) expect(aiCostsForChat(data, { day }, today)).toHaveProperty('error');
  });
});

describe('AI Assistant: onboarding and equipment (27.12.2026)', () => {
  it('as the page: Onboarding, people who create user accounts and administrators, when the module is on', () => {
    const on = process.env.VITE_HUB_MODULES;
    process.env.VITE_HUB_MODULES = 'onboarding';
    try {
      expect(intranetToolAllowed('onboarding', person('user', ['apex-chat', 'onboarding']))).toBe(true);
      expect(intranetToolAllowed('onboarding', person('user', ['apex-chat', 'create-users']))).toBe(true);
      expect(intranetToolAllowed('onboarding', person('user', ['apex-chat', 'equipment']))).toBe(true);
      expect(intranetToolAllowed('onboarding', person('admin', []))).toBe(true);
      expect(intranetToolAllowed('onboarding', person('user', ['apex-chat', 'contracts-admin']))).toBe(false);
      expect(intranetToolAllowed('my_equipment', person('user', ['apex-chat']))).toBe(true);
      // Downloads are for everyone (28.12.2026).
      expect(intranetToolAllowed('company_files', person('user', ['apex-chat']))).toBe(true);
      process.env.VITE_HUB_MODULES = 'contracts';
      expect(intranetToolAllowed('onboarding', person('admin', []))).toBe(false);
    } finally {
      process.env.VITE_HUB_MODULES = on;
    }
  });
});

describe('AI Assistant: employee files (29.12.2026)', () => {
  it('answers only people with the permission and administrators', () => {
    expect(intranetToolAllowed('employee_files', person('user', ['apex-chat', 'employee-files']))).toBe(true);
    expect(intranetToolAllowed('employee_files', person('admin', []))).toBe(true);
    expect(intranetToolAllowed('employee_files', person('user', ['apex-chat', 'onboarding', 'create-users', 'edit-users']))).toBe(false);
  });
});
