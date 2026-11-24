// Muse Ember Standard-mode prices, USD per 1M tokens (Meta pricing page, opened Nov 24, 2026).
// The input tokens of a request (cached included) set the tier; over 200K bills the whole request at long-context rates.
export const PRICES = {
  standard: { input: 0.10, cached: 0.004, output: 0.50 },
  longContext: { input: 0.30, cached: 0.012, output: 1.50 },
} as const;
export const LONG_CONTEXT_THRESHOLD = 200_000;

export interface Usage {
  input_tokens: number; // includes cached tokens (OpenAI Responses shape; confirm on first live call)
  cached_tokens: number;
  output_tokens: number; // includes reasoning tokens (same assumption)
  reasoning_tokens: number;
}

export function costUsd(u: Usage): number {
  const tier = u.input_tokens > LONG_CONTEXT_THRESHOLD ? PRICES.longContext : PRICES.standard;
  const cached = Math.min(u.cached_tokens, u.input_tokens);
  const uncached = u.input_tokens - cached;
  const usd = (uncached * tier.input + cached * tier.cached + u.output_tokens * tier.output) / 1_000_000;
  return Math.round(usd * 1e9) / 1e9;
}
