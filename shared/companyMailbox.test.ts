import { describe, expect, it } from 'vitest';
import { dhostingPhone, inCompanyDomain, mailboxErrorText, mailboxSize } from './companyMailbox';

describe('company mailbox', () => {
  it('knows the company domains', () => {
    expect(inCompanyDomain('Anna.Nowak@NutriPartners.co ', ['nutripartners.co'])).toBe(true);
    expect(inCompanyDomain('anna@gmail.com', ['nutripartners.co'])).toBe(false);
    expect(inCompanyDomain('anna', ['nutripartners.co'])).toBe(false);
  });

  it('writes phone numbers the way dhosting wants them', () => {
    expect(dhostingPhone('600 100 200')).toBe('+48.600100200');
    expect(dhostingPhone('+48 600-100-200')).toBe('+48.600100200');
    expect(dhostingPhone('0048600100200')).toBe('+48.600100200');
    expect(dhostingPhone('48600100200')).toBe('+48.600100200');
    expect(dhostingPhone('+420 601 222 333')).toBe('+420.601222333');
    expect(dhostingPhone('')).toBeNull();
    expect(dhostingPhone('12345')).toBeNull();
    expect(dhostingPhone('600100')).toBeNull();
  });

  it('takes a known size or 5 GB', () => {
    expect(mailboxSize('10')).toBe('10');
    expect(mailboxSize('unlimited')).toBe('unlimited');
    expect(mailboxSize('999')).toBe('5');
    expect(mailboxSize(undefined)).toBe('5');
  });

  it('explains dhosting errors', () => {
    expect(mailboxErrorText('120460')).toMatch(/limit/);
    expect(mailboxErrorText(null)).toBe('dhosting could not create the mailbox.');
  });
});
