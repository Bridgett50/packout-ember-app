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

// Worst-case cost of one request BEFORE it is sent: every input token billed uncached, and the full
// max_output_tokens billed as output, at the tier the input size selects. Used by the hard stop.
export function worstCaseUsd(estimatedInputTokens: number, maxOutputTokens: number): number {
  if (!Number.isFinite(estimatedInputTokens) || estimatedInputTokens <= 0) throw new RangeError("estimated input tokens must be a positive number");
  if (!Number.isInteger(maxOutputTokens) || maxOutputTokens <= 0) throw new RangeError("max_output_tokens must be a positive integer");
  const tier = estimatedInputTokens > LONG_CONTEXT_THRESHOLD ? PRICES.longContext : PRICES.standard;
  return Math.ceil(((estimatedInputTokens * tier.input + maxOutputTokens * tier.output) / 1_000_000) * 1e9) / 1e9;
}

// Conservative input-token estimate for a request. ASSUMPTION to confirm on the first live call:
// about 1 token per 3 characters of text, and at most IMAGE_TOKENS_MAX per 512 px image, times SAFETY_FACTOR.
export const IMAGE_TOKENS_MAX = 2_000;
export const SAFETY_FACTOR = 1.5;
export function estimateInputTokens(instructions: string, input: unknown): number {
  let chars = instructions.length;
  let images = 0;
  const walk = (v: unknown) => {
    if (typeof v === "string") { chars += v.length; return; }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (o.type === "input_image") { images++; return; } // image data is billed as image tokens, not text
      Object.values(o).forEach(walk);
    }
  };
  walk(input);
  return Math.ceil((chars / 3 + images * IMAGE_TOKENS_MAX) * SAFETY_FACTOR) + 1;
}
