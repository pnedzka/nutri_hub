// Prices of the Claude API (USD per million tokens, first-party rates, checked 23.12.2026) and the cost of one call.
// Used by the AI Assistant's limits and by AI costs (/ai-costs) for calls the Claude Console does not itemise.

export interface TokenUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

interface Price {
  input: number;
  output: number;
  cacheRead: number;
}

/** The first pattern that fits the model id wins. Writing to the cache costs 1.25 × the input price. */
const PRICES: [RegExp, Price][] = [
  [/^claude-(fable|mythos)-5-2/, { input: 8, output: 40, cacheRead: 0.2 }],
  [/^claude-(fable|mythos)-5/, { input: 10, output: 50, cacheRead: 1 }],
  [/^claude-opus-5-[56]/, { input: 4, output: 20, cacheRead: 0.2 }],
  [/^claude-opus-/, { input: 5, output: 25, cacheRead: 0.5 }],
  [/^claude-sonnet-5-[56]/, { input: 2, output: 10, cacheRead: 0.1 }],
  [/^claude-sonnet-5/, { input: 2, output: 10, cacheRead: 0.2 }],
  [/^claude-sonnet-/, { input: 3, output: 15, cacheRead: 0.3 }],
  [/^claude-haiku-5-5/, { input: 0.1, output: 0.5, cacheRead: 0.01 }],
  [/^claude-haiku-/, { input: 1, output: 5, cacheRead: 0.1 }],
];
/** Unknown models count as the current Sonnet. */
const DEFAULT_PRICE: Price = { input: 2, output: 10, cacheRead: 0.1 };

const n = (value: number | null | undefined) => (typeof value === 'number' && value > 0 ? value : 0);

/** The cost in USD of tokens at the model's normal price (also for a sum over several calls). */
export function usageCost(model: string, usage: TokenUsage): number {
  const price = PRICES.find(([pattern]) => pattern.test(model))?.[1] ?? DEFAULT_PRICE;
  return (
    (n(usage.input_tokens) * price.input +
      n(usage.output_tokens) * price.output +
      n(usage.cache_read_input_tokens) * price.cacheRead +
      n(usage.cache_creation_input_tokens) * price.input * 1.25) /
    1_000_000
  );
}

/** The cost of exactly one call: Haiku 5.5 charges five times more for a prompt over 100,000 tokens. */
export function callCost(model: string, usage: TokenUsage): number {
  const prompt = n(usage.input_tokens) + n(usage.cache_read_input_tokens) + n(usage.cache_creation_input_tokens);
  return usageCost(model, usage) * (/^claude-haiku-5-5/.test(model) && prompt > 100_000 ? 5 : 1);
}
