import { afterEach, describe, expect, it } from 'vitest';
import type { Complaint } from '../../shared/complaintsApi.js';
import { isActionKind } from '../../shared/notifications.js';
import { complaintCard } from './apexIntranet.js';
import { MAIL_SCHEMA, hasNumber, mailInput, planMailNotice, readComplaintMails, readMail, type MailCandidate } from './complaintMails.js';

// Made-up people, companies and numbers.
const p = (name: string) => ({ email: `${name.toLowerCase()}@nutripartners.co`, name });
const [HANDLER, TRADER, ADMIN] = ['Hana', 'Tom', 'Ada'].map(p);
const complaint = (patch: Partial<Complaint> = {}): Complaint => ({
  id: 'C-2026-001', status: 'open', type: 'quality', salesContractId: '64-S-TT-2026', purchaseContractId: '', clientName: 'Acme Foods GmbH',
  supplierName: 'Supplier Ltd', productName: 'Whey', handler: HANDLER, createdAt: '2026-11-16T10:00:00Z', updatedAt: '2026-11-16T10:00:00Z',
  description: 'Lumps in two big bags.', trader: TRADER, purchaseOwner: null, createdBy: HANDLER, outcome: null, settlement: null, resolutionNotes: '',
  resolvedAt: null, legacyId: null, batchNumber: '', quantityKg: null, clientResponseDue: null, supplierRef: '', supplierReportedOn: null,
  clientClaimed: null, clientAgreed: null, clientCurrency: 'EUR', supplierClaimed: null, supplierAccepted: null, supplierCurrency: 'EUR', files: [], events: [], ...patch,
});
const candidate = (patch: Partial<MailCandidate> = {}): MailCandidate => ({
  complaintId: 'C-2026-001', messageId: '<1@example.com>', emailId: 1, matchedBy: 'number', party: 'client', from: 'buyer@acme.example', to: [TRADER.email], cc: [],
  subject: 'Re: complaint C-2026-001', body: 'Batch LOT 77-A, 1 250,5 kg. We claim 2.400,00 EUR. Please answer by 27.11.', sentAt: '2026-11-18T10:00:00Z', attachments: ['coa.pdf'], ...patch,
});
const answer = (patch: Record<string, unknown> = {}) => ({
  about: true, summary: 'The client gives the batch.', summary_pl: 'Klient podaje partię.', batchNumber: '', quantityKg: '', clientResponseDue: '', supplierRef: '',
  supplierReportedOn: '', clientClaimed: '', clientAgreed: '', supplierClaimed: '', supplierAccepted: '', clientCurrency: 'none', supplierCurrency: 'none', status: 'none', ...patch,
});

describe('readMail', () => {
  it('keeps the values the e-mail really has', () => {
    const r = readMail(answer({ batchNumber: 'LOT 77-A', quantityKg: '1250.5', clientClaimed: '2400', clientCurrency: 'EUR', clientResponseDue: '2026-11-27', status: 'investigating' }), complaint(), candidate());
    expect(r.found).toEqual({ batchNumber: 'LOT 77-A', quantityKg: 1250.5, clientClaimed: 2400, clientCurrency: 'EUR', clientResponseDue: '2026-11-27' });
    expect(r.suggestedStatus).toBe('investigating');
  });

  it('drops what the e-mail does not say, our own number and impossible dates', () => {
    const r = readMail(
      answer({ batchNumber: 'LOT 99', quantityKg: '800', supplierRef: 'C-2026-001', clientResponseDue: '2026-11-01', supplierReportedOn: '2026-12-24', clientClaimed: '2400', supplierAccepted: 'all', status: 'closed' }),
      complaint(),
      candidate(),
    );
    expect(r.found).toEqual({});
    // Closed cannot be chosen from Open.
    expect(r.suggestedStatus).toBeNull();
  });

  it('survives an answer that is not what was asked for', () => {
    expect(readMail(null, complaint(), candidate())).toMatchObject({ about: false, found: {}, suggestedStatus: null });
  });
});

it('finds a number however it is written', () => {
  for (const s of ['1 250,50', '1,250.50', '1.250,5', '1250.5']) expect(hasNumber(`x ${s} kg`, 1250.5)).toBe(true);
  expect(hasNumber('lot 1795', 795)).toBe(false);
  expect(hasNumber('795kg', 795)).toBe(true);
});

it('gives Claude the card and the e-mail, and asks for every field of the schema', () => {
  const input = mailInput(complaint({ batchNumber: 'LOT-1' }), candidate());
  expect(input).toContain('batchNumber: LOT-1');
  expect(input).toContain('author: the client');
  expect([...MAIL_SCHEMA.required].sort()).toEqual(Object.keys(MAIL_SCHEMA.properties).sort());
});

it('separates the new message from the quoted ones, and takes amounts only from the new one', () => {
  const mail = candidate({ body: 'Ok, send new goods.\n\nOn Mon, Dec 21, 2026 at 10:08 AM Hana <hana@nutripartners.co> wrote:\n\n> LOT 77-A, 795 kg, you claimed 2400 EUR.' });
  expect(mailInput(complaint(), mail)).toMatch(/<newest_message>\nOk, send new goods\.\n<\/newest_message>\n<earlier_correspondence>\nOn Mon/);
  const r = readMail(answer({ batchNumber: 'LOT 77-A', quantityKg: '795', clientClaimed: '2400', clientCurrency: 'EUR' }), complaint(), mail);
  expect(r.found).toEqual({ batchNumber: 'LOT 77-A', quantityKg: 795 });
});

describe('planMailNotice', () => {
  const people = [HANDLER, TRADER, ADMIN].map((x) => ({ id: x.name, ...x, canSee: true }));
  const reading = readMail(answer({ status: 'investigating' }), complaint(), candidate());

  it('gives the handler a to-do, and an e-mail when they did not get the message', () => {
    const n = planMailNotice(complaint(), candidate(), reading, ['batchNumber'], people, [ADMIN.email])!;
    expect(isActionKind(n.kind)).toBe(true);
    expect(n.to.map((x) => x.name)).toEqual(['Hana']);
    expect(n.emailTo).toEqual(['Hana']);
    expect(n.subject).toBe('complaint:C-2026-001');
    expect(n.email?.todo).toContain('Investigating');
    expect(planMailNotice(complaint(), candidate({ cc: [HANDLER.email.toUpperCase()] }), reading, [], people, [])!.emailTo).toEqual([]);
  });

  it('goes to administration when the handler has no access, and to nobody about our own e-mail', () => {
    const without = people.map((x) => ({ ...x, canSee: x.name !== 'Hana' }));
    expect(planMailNotice(complaint(), candidate(), reading, [], without, [ADMIN.email])!.to.map((x) => x.name)).toEqual(['Ada']);
    expect(planMailNotice(complaint(), candidate({ party: 'us' }), reading, [], people, [ADMIN.email])).toBeNull();
  });
});

describe('readComplaintMails', () => {
  const was = process.env.VERCEL_ENV;
  afterEach(() => {
    if (was === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = was;
  });
  it('does nothing outside production', async () => {
    process.env.VERCEL_ENV = 'preview';
    expect(await readComplaintMails('https://example.com')).toMatchObject({ skipped: 'only production', read: 0 });
  });
});

it('tells the assistant about the e-mails without addresses', () => {
  const card = complaintCard(complaint({ quantityKg: 795, events: [{ at: '2026-11-18T10:00:00Z', actorEmail: '', actorName: 'AI', action: 'mail', fromStatus: null, toStatus: null, comment: 'batchNumber' }] }), [
    { id: 1, party: 'client', matchedBy: 'number', fromName: '', subject: 'Re', sentAt: '2026-11-18T10:00:00Z', attachments: [], summary: 'Accepts.', found: {}, filled: [], suggestedStatus: null },
  ]);
  expect(card).toMatchObject({ quantityKg: '795 kg', history: [{ comment: 'Batch number' }], emails: [{ writtenBy: 'Client', summary: 'Accepts.' }] });
});

it('tells the assistant who, when, which files, and when a text is cut', () => {
  const card = complaintCard(
    complaint({
      description: 'x'.repeat(8100),
      purchaseOwner: TRADER,
      status: 'resolved',
      outcome: 'partly_accepted',
      resolvedAt: '2026-11-20T10:00:00Z',
      files: [{ id: 1, category: 'photos', fileName: 'bag.jpg', path: 'secret/path.jpg', uploadedBy: HANDLER, uploadedAt: '2026-11-17T10:00:00Z' }],
    }),
    [{ id: 1, party: 'us', matchedBy: 'number', fromName: 'Hana', subject: 'Re', sentAt: '2026-11-18T10:00:00Z', attachments: ['coa.pdf'], summary: 'Asks.', found: {}, filled: [], suggestedStatus: null }],
  );
  expect(card).toMatchObject({
    registeredBy: HANDLER.name,
    purchaseContractOwner: TRADER.name,
    resolved: '2026-11-20T10:00:00Z',
    outcome: 'Partly accepted',
    files: [{ name: 'bag.jpg', addedBy: HANDLER.name }],
    emails: [{ writtenBy: 'Hana (Nutri Partners)', attachments: ['coa.pdf'] }],
  });
  expect(card.description).toContain('(cut: 100 more characters');
  expect(JSON.stringify(card)).not.toContain('secret/path');
});
