// Claude calls in the data of an n8n execution: which model answered and how many tokens it used. Two shapes:
// an HTTP Request to the Messages API (the node's output is Claude's message, with `usage`), and the Anthropic model
// under an AI node (`tokenUsage`, the model's name is in the input). Nothing else of the execution is read or kept.

import { callCost } from '../../shared/aiPrices.js';
import type { Tokens } from '../../shared/aiCosts.js';

/** One call as mailbox_api.ai_calls_save takes it. */
export interface AiCall extends Tokens {
  id: string;
  source: 'n8n' | 'intranet';
  ref: string;
  at: string;
  model: string;
  cost: number;
}

const obj = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const count = (value: unknown) => (typeof value === 'number' && value > 0 ? Math.round(value) : 0);

/** A call from Claude's own usage block. */
export function aiCall(source: AiCall['source'], ref: string, id: string, at: string, model: string, usage: Record<string, unknown>): AiCall {
  const tokens = {
    input_tokens: count(usage.input_tokens),
    cache_creation_input_tokens: count(usage.cache_creation_input_tokens),
    cache_read_input_tokens: count(usage.cache_read_input_tokens),
    output_tokens: count(usage.output_tokens),
  };
  return {
    id,
    source,
    ref,
    at,
    model,
    input: tokens.input_tokens,
    cacheWrite: tokens.cache_creation_input_tokens,
    cacheRead: tokens.cache_read_input_tokens,
    output: tokens.output_tokens,
    cost: callCost(model, tokens),
  };
}

export function callsOfExecution(execution: unknown): AiCall[] {
  const e = obj(execution);
  const ref = String(e.workflowId ?? '');
  const started = typeof e.startedAt === 'string' ? e.startedAt : new Date().toISOString();
  const runData = obj(obj(obj(e.data).resultData).runData);
  // By Claude's message id: a node that passes the message on does not make it a second call.
  const calls = new Map<string, AiCall>();
  for (const [node, runs] of Object.entries(runData)) {
    list(runs).forEach((value, run) => {
      const r = obj(value);
      const at = typeof r.startTime === 'number' ? new Date(r.startTime).toISOString() : started;
      const outputs = obj(r.data);
      for (const item of list(outputs.main).flatMap(list)) {
        const json = obj(obj(item).json);
        for (const message of [json, obj(json.body)]) {
          const usage = obj(message.usage);
          if (typeof message.id !== 'string' || !message.id.startsWith('msg_') || typeof message.model !== 'string' || usage.output_tokens === undefined) continue;
          if (!calls.has(message.id)) calls.set(message.id, aiCall('n8n', ref, message.id, at, message.model, usage));
        }
      }
      list(outputs.ai_languageModel).flatMap(list).forEach((item, index) => {
        const used = obj(obj(obj(item).json).tokenUsage);
        const input = obj(obj(list(obj(r.inputOverride).ai_languageModel).flatMap(list)[index]).json);
        const model = obj(input.options).model;
        if (typeof model !== 'string' || !model.startsWith('claude-')) return;
        const id = `n8n:${String(e.id)}:${node}:${run}:${index}`;
        calls.set(id, aiCall('n8n', ref, id, at, model, { input_tokens: used.promptTokens, output_tokens: used.completionTokens }));
      });
    });
  }
  return [...calls.values()];
}

/** Whether a workflow can call Claude: an Anthropic credential on a node, or a request to its API. */
export function usesClaude(workflow: unknown): boolean {
  return list(obj(workflow).nodes).some((value) => {
    const node = obj(value);
    return 'anthropicApi' in obj(node.credentials) || String(obj(node.parameters).url ?? '').includes('api.anthropic.com');
  });
}
