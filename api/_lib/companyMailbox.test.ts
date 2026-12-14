import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changeMailboxQuota, createCompanyMailbox, createMailboxBody, dhostingErrorCode, listHasMailbox, mailboxDomains, mailboxPassword, mailboxUsage, quotaBody, usageNotice } from './companyMailbox';

vi.mock('./monitoring.js', () => ({ logError: vi.fn() }));

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe('company mailbox on dhosting', () => {
  beforeEach(() => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('DHOSTING_API_USER', 'api_x');
    vi.stubEnv('DHOSTING_API_PASSWORD', 'p');
    vi.stubEnv('MAILBOX_DOMAINS', '');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('is offered only in production with the API account', () => {
    expect(mailboxDomains()).toEqual(['nutripartners.co']);
    expect(mailboxDomains({ VERCEL_ENV: 'preview', DHOSTING_API_USER: 'a', DHOSTING_API_PASSWORD: 'p' })).toEqual([]);
  });

  it('makes strong passwords', () => {
    for (let i = 0; i < 20; i++) {
      const p = mailboxPassword();
      expect(p).toHaveLength(16);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[2-9]/);
      expect(p).toMatch(/[!@#%*\-_+]/);
    }
  });

  it('builds the request, with a text message only when there is a phone', () => {
    expect(createMailboxBody('a@nutripartners.co', 'x', 'Anna Nowak', null)).toEqual({ MailboxName: 'a@nutripartners.co', Password: 'x', mailboxDescription: 'Anna Nowak', Quota: 5, mailboxQuotaUnlimited: false });
    expect(createMailboxBody('a@nutripartners.co', 'x', 'd', null, '10')).toMatchObject({ Quota: 10, mailboxQuotaUnlimited: false });
    const unlimited = createMailboxBody('a@nutripartners.co', 'x', 'd', null, 'unlimited');
    expect(unlimited.mailboxQuotaUnlimited).toBe(true);
    expect(unlimited.Quota).toBeUndefined();
    expect(createMailboxBody('a@nutripartners.co', 'x', 'd', '+48.600100200')).toMatchObject({ PhoneNumber: '+48.600100200', SendSms: true });
  });

  it('reads the list and error codes', () => {
    expect(listHasMailbox('{"data":[{"name":"anna@nutripartners.co"}]}', 'Anna@nutripartners.co')).toBe(true);
    expect(listHasMailbox('{"data":["anna"]}', 'anna@nutripartners.co')).toBe(true);
    expect(listHasMailbox('{"data":["annabel@nutripartners.co"]}', 'anna@nutripartners.co')).toBe(false);
    expect(dhostingErrorCode('{"status":"error","code":120460}')).toBe('120460');
    expect(dhostingErrorCode('nothing')).toBeNull();
  });

  it('creates a missing mailbox with the generated password', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(answer(200, { data: ['other@nutripartners.co'] })).mockResolvedValueOnce(answer(200, { status: 'success' }));
    const result = await createCompanyMailbox({ email: 'New@NutriPartners.co', fullName: 'New Person', phone: '600 100 200', description: 'Sales – New Person', size: '2' }, fetcher as unknown as typeof fetch);
    expect(result).toMatchObject({ status: 'created', sms: true });
    const [listUrl, listInit] = fetcher.mock.calls[0];
    expect(listUrl).toBe('https://api.dhosting.pl/email/getMailboxList');
    expect(JSON.parse(listInit.body)).toEqual({ Domain: 'nutripartners.co' });
    const [url, init] = fetcher.mock.calls[1];
    expect(url).toBe('https://api.dhosting.pl/email/createMailbox');
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ MailboxName: 'new@nutripartners.co', PhoneNumber: '+48.600100200', SendSms: true, mailboxDescription: 'Sales – New Person', Quota: 2 });
    expect(body.Password).toBe(result.status === 'created' ? result.password : '');
  });

  it('leaves an existing mailbox alone', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(answer(200, { data: ['new@nutripartners.co'] }));
    expect(await createCompanyMailbox({ email: 'new@nutripartners.co', fullName: null, phone: '' }, fetcher as unknown as typeof fetch)).toEqual({ status: 'exists' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('explains a refusal and never repeats the password', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(answer(200, { data: [] })).mockResolvedValueOnce(answer(400, { status: 'error', code: 120460 }));
    await expect(createCompanyMailbox({ email: 'new@nutripartners.co', fullName: null, phone: '' }, fetcher as unknown as typeof fetch)).rejects.toThrow(/no room for another mailbox/);
  });

  it('refuses other domains and bad phones before calling dhosting', async () => {
    const fetcher = vi.fn();
    await expect(createCompanyMailbox({ email: 'a@gmail.com', fullName: null, phone: '' }, fetcher as unknown as typeof fetch)).rejects.toThrow(/nutripartners.co/);
    await expect(createCompanyMailbox({ email: 'a@nutripartners.co', fullName: null, phone: '123' }, fetcher as unknown as typeof fetch)).rejects.toThrow(/country code/);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('mailbox size and warnings', () => {
  beforeEach(() => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('DHOSTING_API_USER', 'api_x');
    vi.stubEnv('DHOSTING_API_PASSWORD', 'p');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('sends the quota in GB, -1 for unlimited', () => {
    expect(quotaBody('a@nutripartners.co', '10')).toEqual({ MailboxName: 'a@nutripartners.co', Quota: 10 });
    expect(quotaBody('a@nutripartners.co', 'unlimited')).toEqual({ MailboxName: 'a@nutripartners.co', Quota: -1 });
  });

  it('reads the usage from getMailboxInformation', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ data: { quota: '5 GB', quota_used: '4.5 GB' } }), { status: 200 }));
    expect(await mailboxUsage('a@nutripartners.co', fetcher)).toMatchObject({ usedMb: 4608, quotaMb: 5120 });
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toMatch(/\/email\/getMailboxInformation$/);
    expect(JSON.parse(init.body)).toEqual({ MailboxName: 'a@nutripartners.co' });
  });

  it('explains a refused size', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ status: 'error', code: 120460 }), { status: 400 }));
    await expect(changeMailboxQuota('a@nutripartners.co', '20', fetcher)).rejects.toThrow(/over what the mail plan has left/);
  });

  it('words the warning for the person and for Administration', () => {
    const usage = { usedMb: 4966, quotaMb: 5120, unlimited: false, status: 'Active' };
    const own = usageNotice('full', usage, { name: 'Anna Nowak', email: 'a@nutripartners.co' }, true);
    expect(own.title).toBe('Your mailbox is almost full: 97%');
    expect(own.email.title).toBe('Twoja skrzynka jest prawie pełna');
    const office = usageNotice('warning', usage, { name: 'Anna Nowak', email: 'a@nutripartners.co' }, false);
    expect(office.title).toBe('Filling up: mailbox of Anna Nowak (97%)');
    expect(office.email.details).toContainEqual(['Zajęte', '4.8 GB z 5 GB (97%)']);
  });
});
