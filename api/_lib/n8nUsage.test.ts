import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { usageRows, alertLine, refusedKey, reportQuery } from './aiCosts';
import { callsOfExecution, usesClaude } from './n8nUsage';

const message = (id: string) => ({ id, model: 'claude-sonnet-5-6', type: 'message', content: [], usage: { input_tokens: 1000, cache_read_input_tokens: 200, output_tokens: 50 } });
const run = (json: unknown) => [{ startTime: Date.parse('2027-03-01T10:00:00Z'), data: { main: [[{ json }]] } }];
const execution = (runData: unknown) => ({ id: '7', workflowId: 'wf', startedAt: '2027-03-01T09:59:00Z', data: { resultData: { runData } } });

describe('callsOfExecution', () => {
  it('reads a call to the Messages API once, also when a later node passes it on', () => {
    const calls = callsOfExecution(execution({ Claude: run(message('msg_1')), Next: run(message('msg_1')), Full: run({ statusCode: 200, body: message('msg_2') }), Other: run({ usage: { output_tokens: 4 } }) }));
    expect(calls.map((c) => c.id)).toEqual(['msg_1', 'msg_2']);
    expect(calls[0]).toMatchObject({ source: 'n8n', ref: 'wf', at: '2027-03-01T10:00:00.000Z', input: 1000, cacheRead: 200, output: 50 });
    expect(calls[0].cost).toBeCloseTo(0.00252);
  });
  it('reads the model under an AI node', () => {
    const node = [{ startTime: 0, data: { ai_languageModel: [[{ json: { tokenUsage: { promptTokens: 100, completionTokens: 10 } } }]] }, inputOverride: { ai_languageModel: [[{ json: { options: { model: 'claude-haiku-5-5' } } }]] } }];
    expect(callsOfExecution(execution({ Model: node }))).toMatchObject([{ id: 'n8n:7:Model:0:0', model: 'claude-haiku-5-5', input: 100, output: 10 }]);
  });
  it('survives an execution without data', () => {
    expect(callsOfExecution(null)).toEqual([]);
    expect(callsOfExecution({ id: 1, data: {} })).toEqual([]);
  });
});

it('finds the workflows that can call Claude', () => {
  expect(usesClaude({ nodes: [{ credentials: { anthropicApi: { id: '1' } } }] })).toBe(true);
  expect(usesClaude({ nodes: [{ parameters: { url: 'https://api.anthropic.com/v1/messages' } }] })).toBe(true);
  expect(usesClaude({ nodes: [{ parameters: { url: 'https://example.com' } }] })).toBe(false);
});

it('joins usage and cost of the Console per day, key and model (cents to dollars)', () => {
  const group = { model: 'claude-sonnet-5-6', api_key_id: 'apikey_1', actor: null };
  const keyless = { model: 'claude-sonnet-5-6', api_key_id: null, actor: { type: 'service_account_actor', service_account_id: 'svac_1' } };
  const at = '2027-03-01T00:00:00Z';
  const rows = usageRows(
    [{ starting_at: at, group, usage: { uncached_input_tokens: 10, cache_creation: { ephemeral_1h_input_tokens: 1, ephemeral_5m_input_tokens: 2 }, cache_read_input_tokens: 5, output_tokens: 7, requests: 3 } }],
    [{ starting_at: at, group, cost: { amount: '250.5' } }, { starting_at: at, group: keyless, cost: { amount: '100' } }],
  );
  expect(rows).toEqual([
    { day: '2027-03-01', ref: 'apikey_1', model: 'claude-sonnet-5-6', input: 10, cacheWrite: 3, cacheRead: 5, output: 7, requests: 3, cost: 2.505 },
    { day: '2027-03-01', ref: 'svac_1', model: 'claude-sonnet-5-6', input: 0, cacheWrite: 0, cacheRead: 0, output: 0, requests: 0, cost: 1 },
  ]);
});

it('writes the alert for the e-mail in Polish', () => {
  expect(alertLine({ key: '', kind: 'spent', area: 'total', title: '', body: '', facts: { spent: 81, limit: 100, forecast: 120, share: 80 } })[1]).toContain('ponad 80%');
});

describe('refusedKey', () => {
  it('says what is wrong with the key without repeating it', () => {
    expect(refusedKey(401, 'WKLEJ_TUTAJ')).toContain('does not hold a Claude key');
    expect(refusedKey(401, 'sk-ant-api03-test')).toContain('ordinary API key');
    expect(refusedKey(401, 'sk-ant-admin01-te st')).toContain('space');
    expect(refusedKey(401, 'sk-ant-admin01-test')).toContain('401');
    expect(refusedKey(403, 'sk-ant-admin01-test')).toContain('403');
    for (const key of ['sk-ant-api03-secret', 'sk-ant-admin01-secret']) expect(refusedKey(401, key)).not.toContain('secret');
  });
});

describe('reportQuery', () => {
  it('asks the Console for the model, the key and the person', () => {
    const url = new URL(new Anthropic({ apiKey: 'test' }).buildURL('/v1/organizations/analytics/cost', reportQuery('2026-12-01', '2026-12-25', 'page_2')));
    expect(url.searchParams.getAll('group_by[]')).toEqual(['model', 'api_key_id', 'actor']);
    expect(url.searchParams.get('starting_at')).toBe('2026-12-01T00:00:00Z');
    expect(url.searchParams.get('page')).toBe('page_2');
  });
});
