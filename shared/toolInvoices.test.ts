import { describe, expect, it } from 'vitest';
import { cleanIds, cleanInvoice, cleanPdf, cleanTool, downloadName, isMonth, openingMonth, parseAmount, shiftMonth, toolState, totals } from './toolInvoices';

const tool = { name: 'Acme', account: '', cycle: 'monthly', words: ['Acme ', 'acme', 'billing@acme.test'], active: true };

describe('cleanTool', () => {
  it('keeps the words once, in lower case', () => {
    expect(cleanTool(tool).words).toEqual(['acme', 'billing@acme.test']);
  });
  it('refuses links that are not https, short words and a wrong address', () => {
    expect(() => cleanTool({ ...tool, billingUrl: 'javascript:alert(1)' })).toThrow('https://');
    expect(() => cleanTool({ ...tool, linkPrefix: 'http://pay.test/' })).toThrow('https://');
    expect(() => cleanTool({ ...tool, words: ['ab'] })).toThrow('3 characters');
    for (const word of ['pdf', 'Invoice', 'faktura', 'sp. z o.o.', 'stripe']) expect(() => cleanTool({ ...tool, words: [word] })).toThrow('too many e-mails');
    expect(() => cleanTool({ ...tool, mailTo: 'someone' })).toThrow('e-mail address');
    expect(() => cleanTool({ ...tool, name: ' ' })).toThrow('name');
  });
});

describe('cleanInvoice', () => {
  const invoice = { toolId: 1, month: '2026-12', issuedOn: '', number: ' 12 ', amount: '1 249,50', currency: 'EUR' };
  it('reads the fields', () => {
    expect(cleanInvoice(invoice)).toEqual({ toolId: 1, month: '2026-12', issuedOn: null, number: '12', amount: 1249.5, currency: 'EUR' });
    expect(cleanInvoice({ ...invoice, amount: '', currency: 'EUR' })).toMatchObject({ amount: null, currency: null });
  });
  it('refuses a wrong month, date, amount or currency', () => {
    expect(() => cleanInvoice({ ...invoice, month: '2026-13' })).toThrow('month');
    expect(() => cleanInvoice({ ...invoice, issuedOn: '2026-02-30' })).toThrow('date');
    expect(() => cleanInvoice({ ...invoice, amount: 'free' })).toThrow('amount');
    expect(() => cleanInvoice({ ...invoice, currency: '' })).toThrow('currency');
  });
});

describe('parseAmount', () => {
  it('understands Polish and English notation', () => {
    expect(['49', '49,5', '1,249.50', '1.249,50', '1 249,00'].map(parseAmount)).toEqual([49, 49.5, 1249.5, 1249.5, 1249]);
    expect(parseAmount('')).toBeNull();
  });
});

describe('cleanPdf', () => {
  const pdf = Buffer.from('%PDF-1.4 test').toString('base64');
  it('takes a PDF only, up to 3 MB', () => {
    expect(cleanPdf(`data:application/pdf;base64,${pdf}`)).toBe(pdf);
    expect(() => cleanPdf(Buffer.from('<html>').toString('base64'))).toThrow('PDF');
    expect(() => cleanPdf(`${pdf.slice(0, 8)}${'A'.repeat(4.2 * 1024 * 1024)}`)).toThrow('3 MB');
  });
});

describe('a month', () => {
  it('moves over the year', () => {
    expect([shiftMonth('2026-12', 1), shiftMonth('2027-01', -1)]).toEqual(['2027-01', '2026-12']);
    expect([isMonth('2026-12'), isMonth('2026-00'), isMonth(null)]).toEqual([true, false, false]);
  });
  it('opens on the month before until the 10th', () => {
    expect(['2027-01-04', '2027-01-10', '2027-01-11'].map(openingMonth)).toEqual(['2026-12', '2026-12', '2027-01']);
  });
  it('takes a list of ids', () => {
    expect(cleanIds([3, 1, 3])).toEqual([3, 1]);
    for (const bad of [[], [0], ['1'], null, Array.from({ length: 501 }, (_, i) => i + 1)]) expect(() => cleanIds(bad)).toThrow('invalid');
  });
  it('says how a tool stands', () => {
    const file = { hasFile: true, link: null };
    const state = (cycle: 'monthly' | 'yearly', invoices: { hasFile: boolean; link: string | null }[], month = '2026-12') => toolState({ cycle }, invoices, month, '2026-12');
    expect(state('monthly', [file])).toBe('ready');
    expect(state('monthly', [{ hasFile: false, link: 'https://pay.test/1' }])).toBe('ready');
    expect(state('monthly', [file, { hasFile: false, link: null }])).toBe('file-missing');
    expect(state('monthly', [])).toBe('waiting');
    expect(state('monthly', [], '2026-11')).toBe('missing');
    expect(state('yearly', [], '2026-11')).toBe('not-due');
  });
  it('adds up invoices by currency', () => {
    expect(totals([
      { amount: 0.1, currency: 'EUR' },
      { amount: 0.2, currency: 'EUR' },
      { amount: 5, currency: 'PLN' },
      { amount: null, currency: null },
    ])).toEqual([{ currency: 'EUR', amount: 0.3 }, { currency: 'PLN', amount: 5 }]);
  });
});

describe('downloadName', () => {
  it('is safe and different within a ZIP', () => {
    const taken = new Set<string>();
    const invoice = { month: '2026-12', number: 'A/1', id: 7 };
    expect(downloadName(invoice, { name: 'Acme', account: 'PN' }, taken)).toBe('2026-12 Acme PN invoice A-1.pdf');
    expect(downloadName({ ...invoice, id: 8 }, { name: 'Acme', account: 'PN' }, taken)).toBe('2026-12 Acme PN invoice A-1 (8).pdf');
  });
});
