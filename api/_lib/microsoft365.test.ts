import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultLicense, microsoftLogin, seatFor, skuName, toLicenses } from '../../shared/microsoft365';
import { assignWaiting, microsoftDomains, microsoftLicenses, microsoftUserBody, prepareMicrosoftAccount } from './microsoft365';
import { logError } from './monitoring';

vi.mock('./monitoring.js', () => ({ logError: vi.fn() }));
vi.mock('./supabase.js', () => ({ db: vi.fn() }));

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const SKUS = [
  { skuId: 'free', skuPartNumber: 'FLOW_FREE', capabilityStatus: 'Enabled', appliesTo: 'User', consumedUnits: 1, prepaidUnits: { enabled: 10000 } },
  { skuId: 'basic', skuPartNumber: 'O365_BUSINESS_ESSENTIALS', capabilityStatus: 'Enabled', appliesTo: 'User', consumedUnits: 5, prepaidUnits: { enabled: 5 } },
  { skuId: 'std', skuPartNumber: 'O365_BUSINESS_PREMIUM', capabilityStatus: 'Enabled', appliesTo: 'User', consumedUnits: 8, prepaidUnits: { enabled: 10 } },
  { skuId: 'old', skuPartNumber: 'SPB', capabilityStatus: 'Suspended', appliesTo: 'User', consumedUnits: 0, prepaidUnits: { enabled: 3 } },
];
const request = new Request('https://intranet.example/api/admin/users', { headers: { 'x-vercel-oidc-token': 'signed-by-vercel' } });
const token = () => answer(200, { access_token: 'graph-token' });
const pause = () => Promise.resolve();
const queue = vi.fn(() => Promise.resolve());
const anna = { email: 'anna.nowak@nutripartners.co', fullName: 'Anna Nowak', department: 'Trade' };
type Fetch = typeof fetch;

describe('Microsoft 365 accounts', () => {
  beforeEach(() => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('MS365_TENANT_ID', 'tenant');
    vi.stubEnv('MS365_CLIENT_ID', 'client');
    vi.stubEnv('MS365_DOMAINS', '');
    vi.stubEnv('MS365_ACCOUNT_DOMAIN', 'company.onmicrosoft.com');
    vi.mocked(logError).mockClear();
    queue.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('are offered only in production with the Entra app', () => {
    expect(microsoftDomains()).toEqual(['nutripartners.co']);
    expect(microsoftDomains({ VERCEL_ENV: 'preview', MS365_TENANT_ID: 't', MS365_CLIENT_ID: 'c' })).toEqual([]);
    expect(microsoftDomains({ VERCEL_ENV: 'production' })).toEqual([]);
  });

  it('offers the bought, active licences, those with a free seat first', () => {
    expect(toLicenses(SKUS)).toEqual([
      { id: 'std', name: 'Microsoft 365 Business Standard', total: 10, free: 2 },
      { id: 'basic', name: 'Microsoft 365 Business Basic', total: 5, free: 0 },
    ]);
  });

  it('names the plan without Teams under both part numbers Microsoft uses', () => {
    for (const part of ['Microsoft_365_Business_Standard_EEA_(no_Teams)', 'Office_365_w/o_Teams_Bundle_Business_Standard'])
      expect(skuName(part)).toBe('Microsoft 365 Business Standard (no Teams)');
  });

  it('signs in with the token from Vercel, without a secret', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(token()).mockResolvedValueOnce(answer(200, { value: SKUS }));
    expect(await microsoftLicenses(request, fetcher as unknown as Fetch)).toHaveLength(2);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://login.microsoftonline.com/tenant/oauth2/v2.0/token');
    expect(Object.fromEntries(init.body)).toMatchObject({ grant_type: 'client_credentials', client_id: 'client', client_assertion: 'signed-by-vercel' });
    expect(fetcher.mock.calls[1][1].headers.authorization).toBe('Bearer graph-token');
  });

  it('creates the account and gives the licence, again when Microsoft does not see the account yet', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(answer(200, { value: SKUS }))
      .mockResolvedValueOnce(answer(201, { id: 'new-id' }))
      .mockResolvedValueOnce(answer(404, { error: { code: 'Request_ResourceNotFound' } }))
      .mockResolvedValueOnce(answer(200, {}));
    const create = await prepareMicrosoftAccount(request, { email: anna.email, license: 'std' }, fetcher as unknown as Fetch, pause);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const result = await create(anna, queue);
    expect(result).toMatchObject({ status: 'created', login: 'anna.nowak@company.onmicrosoft.com', license: 'Microsoft 365 Business Standard', warning: null });
    const body = JSON.parse(fetcher.mock.calls[2][1].body);
    expect(body).toMatchObject({ userPrincipalName: 'anna.nowak@company.onmicrosoft.com', mailNickname: 'anna.nowak', givenName: 'Anna', surname: 'Nowak', usageLocation: 'PL', passwordProfile: { forceChangePasswordNextSignIn: true } });
    expect(body.passwordProfile.password).toBe(result.status === 'created' ? result.password : '');
    expect(fetcher.mock.calls[4][0]).toBe('https://graph.microsoft.com/v1.0/users/new-id/assignLicense');
    expect(JSON.parse(fetcher.mock.calls[4][1].body)).toEqual({ addLicenses: [{ skuId: 'std' }], removeLicenses: [] });
  });

  it('stops before anything is created: unknown licence, other domain, no access', async () => {
    const fetcher = () => vi.fn().mockResolvedValueOnce(token()).mockResolvedValueOnce(answer(200, { value: SKUS })) as unknown as Fetch;
    await expect(prepareMicrosoftAccount(request, { email: anna.email, license: 'x' }, fetcher())).rejects.toThrow(/from the list/);
    await expect(prepareMicrosoftAccount(request, { email: 'a@gmail.com', license: '' }, fetcher())).rejects.toThrow(/nutripartners.co/);
    const refused = vi.fn().mockResolvedValueOnce(answer(401, { error: 'invalid_client', error_codes: [700213] })) as unknown as Fetch;
    await expect(prepareMicrosoftAccount(request, { email: anna.email, license: '' }, refused)).rejects.toThrow(/Nutri Intranet/);
  });

  it('leaves an existing account alone and reports a refusal without the details of the person', async () => {
    const run = async (...answers: Response[]) => {
      const fetcher = vi.fn().mockResolvedValueOnce(token());
      answers.forEach((a) => fetcher.mockResolvedValueOnce(a));
      return (await prepareMicrosoftAccount(request, { email: anna.email, license: '' }, fetcher as unknown as Fetch, pause))(anna, queue);
    };
    expect(await run(answer(400, { error: { code: 'Request_BadRequest', message: 'Another object with the same value for property userPrincipalName already exists.' } }))).toEqual({ status: 'exists', login: 'anna.nowak@company.onmicrosoft.com' });
    expect(await run(answer(201, { id: 'x' }))).toMatchObject({ status: 'created', license: null });
    expect(logError).not.toHaveBeenCalled();
    expect(await run(answer(403, { error: { code: 'Authorization_RequestDenied', message: `no ${anna.email}` } }))).toMatchObject({ status: 'failed' });
    expect(String(vi.mocked(logError).mock.calls[0][1])).not.toContain('anna');
  });

  it('keeps an account whose licence was refused, with what to do', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(token()).mockResolvedValueOnce(answer(200, { value: SKUS })).mockResolvedValueOnce(answer(201, { id: 'x' }));
    for (let i = 0; i < 4; i++) fetcher.mockResolvedValueOnce(answer(400, { error: { code: 'Request_BadRequest' } }));
    const result = await (await prepareMicrosoftAccount(request, { email: anna.email, license: 'std' }, fetcher as unknown as Fetch, pause))(anna, queue);
    expect(result).toMatchObject({ status: 'created', license: null, warning: expect.stringContaining('was not assigned') });
  });

  it('creates the account without a free seat and puts it in the queue for a licence', async () => {
    const run = async (license: string, ...answers: Response[]) => {
      const fetcher = vi.fn().mockResolvedValueOnce(token()).mockResolvedValueOnce(answer(200, { value: SKUS })).mockResolvedValueOnce(answer(201, { id: 'new-id' }));
      answers.forEach((a) => fetcher.mockResolvedValueOnce(a));
      const result = await (await prepareMicrosoftAccount(request, { email: anna.email, license }, fetcher as unknown as Fetch, pause))(anna, queue);
      expect(fetcher).toHaveBeenCalledTimes(3 + answers.length);
      return result;
    };
    expect(await run('basic')).toMatchObject({ status: 'created', license: null, waiting: 'Microsoft 365 Business Basic', warning: null });
    expect(queue).toHaveBeenLastCalledWith({ accountId: 'new-id', login: 'anna.nowak@company.onmicrosoft.com', skuId: 'basic', name: 'Microsoft 365 Business Basic' });
    // The last free seat was taken in the meantime.
    expect(await run('std', answer(400, { error: { code: 'Request_BadRequest', message: 'Subscription with SKU std does not have any available licenses.' } }))).toMatchObject({ waiting: 'Microsoft 365 Business Standard' });
    queue.mockRejectedValueOnce(new Error('database'));
    expect(await run('basic')).toMatchObject({ status: 'created', license: null, warning: expect.stringContaining('was not assigned') });
  });

  it('gives bought seats in the order of waiting, also in the same plan without Teams', async () => {
    const eea = { skuId: 'eea', skuPartNumber: 'Office_365_w/o_Teams_Bundle_Business_Standard', capabilityStatus: 'Enabled', appliesTo: 'User', consumedUnits: 14, prepaidUnits: { enabled: 16 } };
    const wants = (accountId: string, name = 'Microsoft 365 Business Standard') => ({ accountId, skuId: 'std', name });
    const fetcher = vi.fn()
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(answer(200, { value: [eea] }))
      .mockResolvedValueOnce(answer(200, {}))
      .mockResolvedValueOnce(answer(404, { error: { code: 'Request_ResourceNotFound' } }))
      .mockResolvedValueOnce(answer(200, {}));
    const people = [wants('a'), wants('x', 'Microsoft 365 Business Basic'), wants('left'), wants('b'), wants('c')];
    const given = { license: 'Microsoft 365 Business Standard (no Teams)' };
    expect(await assignWaiting(request, people, fetcher as unknown as Fetch)).toEqual([given, null, 'gone', given, null]);
    expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({ addLicenses: [{ skuId: 'eea' }], removeLicenses: [] });
  });

  it('chooses a licence with a free seat, or the one the company has most of', () => {
    const l = (id: string, total: number, free: number) => ({ id, name: id, total, free });
    expect(defaultLicense([l('a', 1, 0), l('b', 15, 0)])?.id).toBe('b');
    expect(defaultLicense([l('b', 15, 0), l('a', 1, 1)])?.id).toBe('a');
    expect(defaultLicense([])).toBeNull();
    expect(seatFor({ skuId: 'a', name: 'a' }, [l('a', 1, 0), l('b', 2, 1)])).toBeNull();
  });

  it('makes the login in the domain Microsoft knows, or keeps the company address', () => {
    expect(microsoftLogin(' Anna.Nowak@nutripartners.co ', 'company.onmicrosoft.com')).toBe('anna.nowak@company.onmicrosoft.com');
    expect(microsoftLogin('anna.nowak@nutripartners.co', null)).toBe('anna.nowak@nutripartners.co');
  });

  it('uses one-word names only as the display name', () => {
    expect(microsoftUserBody({ email: 'office@nutripartners.co', fullName: 'Office' }, 'p')).not.toHaveProperty('surname');
  });
});
