// Muse Ember client (OpenAI-compatible Responses API). The ONLY AI call path in this product.
// Gate 1: never used. It refuses to construct unless live calls are explicitly enabled in private or live-demo mode.
import { readFileSync } from "node:fs";
import { EMBER_MODEL, LIVE_DEMO_CAP_USD, MAX_OUTPUT_TOKENS_LIMIT, type AppMode } from "./config.ts";
import { Ledger, BudgetExceededError } from "./ledger.ts";
import { estimateInputTokens, worstCaseUsd, type Usage } from "./pricing.ts";

export class LiveCallsDisabledError extends Error {}

export interface EmberRequest {
  feature: string;
  promptFile: string; // prompts/*.md, recorded in the trace
  input: unknown; // Responses API "input" (text, images, audio)
  reasoningEffort: "minimal" | "low" | "medium" | "high" | "max";
  jsonSchema?: { name: string; schema: object };
  maxOutputTokens: number; // sent as max_output_tokens on every request; caps output (and reasoning) tokens
}

export interface EmberClientOptions {
  mode: AppMode; // live-demo mode tags every call and applies the $0.50 cap; it is not a per-request choice
  liveEnabled: boolean;
  hasPasscode?: boolean;
  apiKey?: string;
  apiBase: string;
  ledger: Ledger;
  fetchImpl?: typeof fetch;
  maxRetries?: number;
}

export class EmberClient {
  private o: EmberClientOptions;
  constructor(o: EmberClientOptions) {
    if (o.mode !== "private" && o.mode !== "live-demo") throw new LiveCallsDisabledError("Replay mode: live Muse Ember calls are disabled.");
    if (o.mode === "live-demo" && !o.hasPasscode) throw new LiveCallsDisabledError("Live-demo mode needs LIVE_PASSCODE.");
    if (o.mode === "live-demo" && o.ledger.liveDemoCapUsd > LIVE_DEMO_CAP_USD) throw new LiveCallsDisabledError("Live-demo cap may not exceed $0.50.");
    if (!o.liveEnabled) throw new LiveCallsDisabledError("EMBER_LIVE_ENABLED is not 'yes'. Live calls are off.");
    if (!o.apiKey) throw new LiveCallsDisabledError("MODEL_API_KEY is not set.");
    this.o = o;
  }

  async respond(req: EmberRequest): Promise<{ id: string; text: string; usage: Usage }> {
    const { ledger } = this.o;
    const liveDemo = this.o.mode === "live-demo";
    if (!Number.isInteger(req.maxOutputTokens) || req.maxOutputTokens <= 0 || req.maxOutputTokens > MAX_OUTPUT_TOKENS_LIMIT) {
      throw new BudgetExceededError(`Refused: maxOutputTokens must be an integer from 1 to ${MAX_OUTPUT_TOKENS_LIMIT} (got ${req.maxOutputTokens}). No call made.`);
    }
    const promptText = readFileSync(req.promptFile, "utf8");
    // Worst case from the estimated input tokens and the hard output limit. Reserved before the request is sent.
    const worst = worstCaseUsd(estimateInputTokens(promptText, req.input), req.maxOutputTokens);
    const reservation = ledger.reserve(worst, liveDemo);

    const body: Record<string, unknown> = {
      model: EMBER_MODEL,
      instructions: promptText, // fixed prefix so repeated calls can bill at the cached-input rate
      input: req.input,
      reasoning: { effort: req.reasoningEffort },
      max_output_tokens: req.maxOutputTokens,
    };
    if (req.jsonSchema) body.text = { format: { type: "json_schema", name: req.jsonSchema.name, schema: req.jsonSchema.schema, strict: true } };

    let json: any;
    try {
      json = await this.postWithRetry(`${this.o.apiBase}/responses`, body);
    } catch (e) {
      ledger.release(reservation); // no response came back, so nothing to record
      throw e;
    }
    const usage: Usage = {
      input_tokens: json.usage?.input_tokens ?? 0,
      cached_tokens: json.usage?.input_tokens_details?.cached_tokens ?? 0,
      output_tokens: json.usage?.output_tokens ?? 0,
      reasoning_tokens: json.usage?.output_tokens_details?.reasoning_tokens ?? 0,
    };
    ledger.record({ feature: req.feature, reasoning_effort: req.reasoningEffort, usage, prompt_file: req.promptFile, prompt_text: promptText, response_id: json.id ?? "unknown", live_demo: liveDemo, max_output_tokens: req.maxOutputTokens, reservation });
    return { id: json.id, text: extractText(json), usage };
  }

  // Retry 429 with exponential backoff and jitter, honoring Retry-After (Meta rate-limit guidance).
  private async postWithRetry(url: string, body: unknown): Promise<any> {
    const f = this.o.fetchImpl ?? fetch;
    const max = this.o.maxRetries ?? 5;
    let delay = 500;
    for (let attempt = 0; ; attempt++) {
      const res = await f(url, { method: "POST", headers: { Authorization: `Bearer ${this.o.apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (res.status !== 429 || attempt >= max) {
        if (!res.ok) throw new Error(`Muse Ember request failed: HTTP ${res.status}`);
        return res.json();
      }
      const retryAfter = Number(res.headers.get("retry-after")) * 1000 || 0;
      await new Promise((r) => setTimeout(r, Math.max(retryAfter, delay + Math.random() * delay)));
      delay *= 2;
    }
  }
}

function extractText(json: any): string {
  if (typeof json.output_text === "string") return json.output_text;
  const parts: string[] = [];
  for (const o of json.output ?? []) for (const c of o.content ?? []) if (typeof c.text === "string") parts.push(c.text);
  return parts.join("");
}
