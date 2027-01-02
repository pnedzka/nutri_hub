import { describe, expect, it } from 'vitest';
import { answerShape, formatMb, parseMailboxInfo, readSize, sizeOfQuota, usageLevel, usedPercent } from './companyMailbox';

// The answer of /email/getMailboxInformation has no example in the documentation: the parser reads common shapes.
describe('how full a company mailbox is', () => {
  it('reads sizes with units and bare numbers', () => {
    expect(readSize('4.5 GB')).toBe(4608);
    expect(readSize('740MB')).toBe(740);
    expect(readSize('1,5 GB')).toBe(1536);
    expect(readSize(2048, 'used_kb')).toBe(2);
    expect(readSize(5, 'quota')).toBe(5120);
    expect(readSize(5120, 'quota')).toBe(5120);
    expect(readSize(1073741824, 'used')).toBe(1024);
    expect(readSize('a lot')).toBeNull();
  });

  it('reads the used size and the quota from a nested answer', () => {
    const usage = parseMailboxInfo(JSON.stringify({ status: 'success', data: { email_status: 'Active', quota: '5 GB', quota_used: '4.6 GB', status_smtp: 'Active' } }));
    expect(usage).toEqual({ usedMb: 4710.4, quotaMb: 5120, unlimited: false, status: 'Active' });
    expect(usedPercent(usage)).toBe(92);
    expect(usageLevel(usage)).toBe('warning');
  });

  it('puts two bare numbers in the same unit', () => {
    const usage = parseMailboxInfo(JSON.stringify({ quota: 5, used: 4.9 }));
    expect(usage?.quotaMb).toBe(5120);
    expect(usage?.usedMb).toBeCloseTo(5017.6);
    expect(usageLevel(usage)).toBe('full');
  });

  it('knows an unlimited mailbox and has no share for it', () => {
    const usage = parseMailboxInfo(JSON.stringify({ quota: -1, used: '300 MB' }));
    expect(usage).toMatchObject({ unlimited: true, quotaMb: null, usedMb: 300 });
    expect(usageLevel(usage)).toBeNull();
    expect(sizeOfQuota(usage)).toBe('unlimited');
  });

  it('works out the quota from a share', () => {
    const usage = parseMailboxInfo(JSON.stringify({ used: '1 GB', used_percent: 50 }));
    expect(usage?.quotaMb).toBe(2048);
    expect(usageLevel(usage)).toBe('ok');
  });

  it('returns null without anything about the size', () => {
    expect(parseMailboxInfo('not json')).toBeNull();
    expect(parseMailboxInfo(JSON.stringify({ ok: true }))).toBeNull();
    expect(parseMailboxInfo(JSON.stringify({ email_status: 'Active' }))).toEqual({ usedMb: null, quotaMb: null, unlimited: false, status: 'Active' });
  });

  it('formats sizes and preselects the size', () => {
    expect(formatMb(740)).toBe('740 MB');
    expect(formatMb(4608)).toBe('4.5 GB');
    expect(formatMb(20480)).toBe('20 GB');
    expect(sizeOfQuota({ usedMb: 1, quotaMb: 10240, unlimited: false, status: null })).toBe('10');
    expect(sizeOfQuota({ usedMb: 1, quotaMb: 3000, unlimited: false, status: null })).toBeNull();
  });
});

describe('who changes mailbox sizes', () => {
  it('lets Administration set up to 10 GB and administrators any size', async () => {
    const { needsAdminConsent, sizeChanger } = await import('./companyMailbox');
    expect(sizeChanger({ role: 'admin', apps: [], department: null })).toBe('admin');
    expect(sizeChanger({ role: 'user', apps: ['edit-users'], department: 'Administration' })).toBe('administration');
    expect(sizeChanger({ role: 'user', apps: [], department: 'Administration' })).toBeNull();
    expect(sizeChanger({ role: 'user', apps: ['edit-users'], department: 'Trade' })).toBeNull();
    expect(needsAdminConsent('10')).toBe(false);
    expect(needsAdminConsent('20')).toBe(true);
    expect(needsAdminConsent('unlimited')).toBe(true);
  });
});

describe('the answer of dhosting: Status, Code, Data, Message (31.12.2026)', () => {
  const answer = (Data: unknown) => JSON.stringify({ Status: 'success', Code: 200, Data, Message: 'OK' });
  it('reads the real answer of dhosting (fields seen on 2.01.2027)', () => {
    const data = (used: string, limit: number) => ({
      quota: { wielkosc_skrzynki_mb: used, wielkosc_skrzynki_format: `${used} MB`, limit_skrzynki_mb: limit, limit_skrzynki_format: '5 GB' },
      liczba_wiadomosci: { liczba_wiadomosci: 12345 },
      ostatnie_logowania: { imap: '2027-01-02 07:00', pop3: false, smtp: '2027-01-01 10:00' },
      email_status: 'Active',
      status_smtp: 'Active',
      opis: 'Biuro',
    });
    const usage = parseMailboxInfo(answer(data('4608', 5120)));
    expect(usage).toEqual({ usedMb: 4608, quotaMb: 5120, unlimited: false, status: 'Active' });
    expect(usageLevel(usage)).toBe('warning');
    // A nearly empty mailbox stays in MB, and an empty one is 0, not unknown.
    expect(parseMailboxInfo(answer(data('12', 5120)))).toMatchObject({ usedMb: 12 });
    expect(parseMailboxInfo(answer(data('0', 5120)))).toMatchObject({ usedMb: 0 });
  });
  it('reads the size from a list, from text inside the answer and from "used / quota"', () => {
    expect(parseMailboxInfo(answer([{ email_status: 'Active', quota: '5 GB', quota_used: '4.6 GB' }]))).toMatchObject({ quotaMb: 5120, usedMb: 4.6 * 1024, status: 'Active' });
    expect(parseMailboxInfo(answer('{"Quota":"5 GB","Used":"1 GB"}'))).toMatchObject({ quotaMb: 5120, usedMb: 1024 });
    expect(parseMailboxInfo(answer({ quota: '740 / 5120 MB' }))).toMatchObject({ quotaMb: 5120, usedMb: 740 });
  });
  it('names the fields and the kinds of values for the log, never the values', () => {
    const shape = answerShape(answer([{ name: 'anna@x.co', 'anna@x.co': 'Anna', quota: '4.6 GB', port: 993, note: null }]));
    expect(shape).toBe('Status: text; Code: number 999; Data[].name: text; Data[].*: text; Data[].quota: "9.9 GB"; Data[].port: number 999; Data[].note: null; Message: text');
    expect(answerShape('<html>')).toBe('not JSON');
  });
});
