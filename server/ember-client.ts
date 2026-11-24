// Muse Ember client (OpenAI-compatible Responses API). The ONLY AI call path in this product.
// Gate 1: never used. It refuses to construct unless live calls are explicitly enabled in private mode.
import { readFileSync } from "node:fs";
import { EMBER_MODEL } from "./config.ts";
import { Ledger } from "./ledger.ts";
import type { Usage } from "./pricing.ts";

export class LiveCallsDisabledError extends Error {}

export interface EmberRequest {
  feature: string;
  promptFile: string; // prompts/*.md, recorded in the trace
  input: unknown; // Responses API "input" (text, images, audio)
  reasoningEffort: "minimal" | "low" | "medium" | "high" | "max";
  jsonSchema?: { name: string; schema: object };
  estimateUsd: number; // conservative pre-call estimate used by the hard stop
  liveDemo?: boolean;
}

export interface EmberClientOptions {
  mode: "replay" | "private";
  liveEnabled: boolean;
  apiKey?: string;
  apiBase: string;
  ledger: Ledger;
  liveDemoCapUsd?: number;
  fetchImpl?: typeof fetch;
  maxRetries?: number;
}

export class EmberClient {
  private o: EmberClientOptions;
  constructor(o: EmberClientOptions) {
    if (o.mode !== "private") throw new LiveCallsDisabledError("Replay mode: live Muse Ember calls are disabled.");
    if (!o.liveEnabled) throw new LiveCallsDisabledError("EMBER_LIVE_ENABLED is not 'yes'. Live calls are off.");
    if (!o.apiKey) throw new LiveCallsDisabledError("MODEL_API_KEY is not set.");
    this.o = o;
  }

  async respond(req: EmberRequest): Promise<{ id: string; text: string; usage: Usage }> {
    const { ledger } = this.o;
    ledger.assertCanSpend(req.estimateUsd);
    if (req.liveDemo) ledger.assertCanSpend(req.estimateUsd, this.o.liveDemoCapUsd ?? 0.5, (e) => Boolean(e.live_demo));

    const promptText = readFileSync(req.promptFile, "utf8");
    const body: Record<string, unknown> = {
      model: EMBER_MODEL,
      instructions: promptText, // fixed prefix so repeated calls can bill at the cached-input rate
      input: req.input,
      reasoning: { effort: req.reasoningEffort },
    };
    if (req.jsonSchema) body.text = { format: { type: "json_schema", name: req.jsonSchema.name, schema: req.jsonSchema.schema, strict: true } };

    const json = await this.postWithRetry(`${this.o.apiBase}/responses`, body);
    const usage: Usage = {
      input_tokens: json.usage?.input_tokens ?? 0,
      cached_tokens: json.usage?.input_tokens_details?.cached_tokens ?? 0,
      output_tokens: json.usage?.output_tokens ?? 0,
      reasoning_tokens: json.usage?.output_tokens_details?.reasoning_tokens ?? 0,
    };
    ledger.record({ feature: req.feature, reasoning_effort: req.reasoningEffort, usage, prompt_file: req.promptFile, prompt_text: promptText, response_id: json.id ?? "unknown", live_demo: req.liveDemo });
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
