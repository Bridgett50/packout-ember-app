// Muse Ember client (OpenAI-compatible Responses API). The ONLY AI call path in this product.
// Gate 1: never used. It refuses to construct unless live calls are explicitly enabled in private or live-demo mode.
import { readFileSync } from "node:fs";
import { EMBER_MODEL, HARD_STOP_USD, LIVE_DEMO_CAP_USD, MAX_OUTPUT_TOKENS_LIMIT, type AppMode } from "./config.ts";
import { Ledger, BudgetExceededError, flushLedgerSpend } from "./ledger.ts";
import { estimateInputTokens, worstCaseUsd, rebuildInput, sanitizeImages, assertJsonSchemaSize, costUsd, USAGE_SUSPECT_INPUT_FACTOR, type Usage } from "./pricing.ts";
import { isTruncatedResponse } from "./pack-turn.ts";

export class LiveCallsDisabledError extends Error {}

export interface EmberRequest {
  feature: string;
  promptFile: string; // prompts/*.md, recorded in the trace
  input: unknown; // Responses API "input" (text and <= 512 px data-URL images)
  reasoningEffort: "minimal" | "low" | "medium" | "high" | "max";
  jsonSchema?: { name: string; schema: object };
  maxOutputTokens: number; // sent as max_output_tokens on every request; caps output (and reasoning) tokens
  tools?: { type: "function"; name: string; description: string; parameters: object }[];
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
  /** Charge this call against LIVE_DEMO_CAP_USD even when mode is private. Photo describe sets this so it cannot skip the $0.50 cap. */
  enforceLiveDemoCap?: boolean;
}

const isFiniteNonNeg = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

export class EmberClient {
  private o: EmberClientOptions;
  constructor(o: EmberClientOptions) {
    if (o.mode !== "private" && o.mode !== "live-demo") throw new LiveCallsDisabledError("Replay mode: live Muse Ember calls are disabled.");
    if (o.ledger.hardStopUsd > HARD_STOP_USD || o.ledger.hardStopUsd <= 0) {
      throw new LiveCallsDisabledError(`Hard stop may not exceed $${HARD_STOP_USD.toFixed(2)}.`);
    }
    if (o.ledger.liveDemoCapUsd > LIVE_DEMO_CAP_USD || o.ledger.liveDemoCapUsd <= 0) {
      throw new LiveCallsDisabledError(`Live-demo cap may not exceed $${LIVE_DEMO_CAP_USD.toFixed(2)}.`);
    }
    if (o.mode === "live-demo" && !o.hasPasscode) throw new LiveCallsDisabledError("Live-demo mode needs LIVE_PASSCODE.");
    if (!o.liveEnabled) throw new LiveCallsDisabledError("EMBER_LIVE_ENABLED is not 'yes'. Live calls are off.");
    if (!o.apiKey) throw new LiveCallsDisabledError("MODEL_API_KEY is not set.");
    this.o = o;
  }

  async respond(req: EmberRequest): Promise<{ id: string; text: string; usage: Usage; raw: unknown; truncated: boolean }> {
    const { ledger } = this.o;
    const liveDemo = this.o.mode === "live-demo" || this.o.enforceLiveDemoCap === true;
    if (!Number.isInteger(req.maxOutputTokens) || req.maxOutputTokens <= 0 || req.maxOutputTokens > MAX_OUTPUT_TOKENS_LIMIT) {
      throw new BudgetExceededError(`Refused: maxOutputTokens must be an integer from 1 to ${MAX_OUTPUT_TOKENS_LIMIT} (got ${req.maxOutputTokens}). No call made.`);
    }
    const promptText = readFileSync(req.promptFile, "utf8");
    // Schema size check, rebuild, and sharp re-encode all happen BEFORE reserve/send.
    // Only the re-encoded data URLs are estimated and sent; raw client image bytes never leave this process.
    if (req.jsonSchema) assertJsonSchemaSize(req.jsonSchema);
    const input = await sanitizeImages(rebuildInput(req.input));
    const estimatedInput = estimateInputTokens(promptText, input, req.jsonSchema);
    const worst = worstCaseUsd(estimatedInput, req.maxOutputTokens);
    const reservation = ledger.reserve(worst, liveDemo);

    const body: Record<string, unknown> = {
      model: EMBER_MODEL,
      instructions: promptText, // stable prompt-file prefix; claim a cache hit only when usage.cached_tokens is measured
      input, // rebuilt object only, never the original
      reasoning: { effort: req.reasoningEffort },
      max_output_tokens: req.maxOutputTokens,
    };
    if (req.jsonSchema) body.text = { format: { type: "json_schema", name: req.jsonSchema.name, schema: req.jsonSchema.schema, strict: false } };
    if (req.tools && req.tools.length) body.tools = req.tools;

    let sent = false;
    let json: any;
    try {
      const payload = JSON.stringify(body);
      json = await this.postWithRetry(`${this.o.apiBase}/responses`, payload, () => { sent = true; });
    } catch (e) {
      if (!sent) {
        ledger.release(reservation); // failed before any HTTP request was sent
      } else {
        // Once a request has been sent, any failure (5xx, network drop, non-JSON 200) must charge worst-case cost.
        ledger.record({
          feature: req.feature,
          reasoning_effort: req.reasoningEffort,
          usage: { input_tokens: 0, cached_tokens: 0, output_tokens: 0, reasoning_tokens: 0 },
          prompt_file: req.promptFile,
          prompt_text: promptText,
          response_id: "failed",
          live_demo: liveDemo,
          max_output_tokens: req.maxOutputTokens,
          reservation,
          cost_usd_override: reservation.usd,
          send_failed: true,
          error: redactSecret(e instanceof Error ? e.message : String(e), this.o.apiKey),
        });
        await flushLedgerSpend();
      }
      throw e;
    }

    const raw = json && typeof json === "object" ? (json as any).usage : null;
    const cachedRaw = raw?.input_tokens_details?.cached_tokens;
    const reasoningRaw = raw?.output_tokens_details?.reasoning_tokens;
    const usageValid =
      Boolean(raw) &&
      isFiniteNonNeg(raw.input_tokens) &&
      isFiniteNonNeg(raw.output_tokens) &&
      (cachedRaw === undefined || isFiniteNonNeg(cachedRaw)) &&
      (reasoningRaw === undefined || isFiniteNonNeg(reasoningRaw));

    const usage: Usage = usageValid
      ? {
          input_tokens: raw.input_tokens,
          cached_tokens: cachedRaw ?? 0,
          output_tokens: raw.output_tokens,
          reasoning_tokens: reasoningRaw ?? 0,
        }
      : { input_tokens: 0, cached_tokens: 0, output_tokens: 0, reasoning_tokens: 0 };

    const computed = usageValid ? costUsd(usage) : reservation.usd;
    // Always record the greater of the reservation and the computed cost (a usage-floor).
    // Flag usage_suspect when reported usage is implausibly low (0 or 1 input tokens) or exceeds limits.
    const usageSuspect = usageValid && (
      (usage.input_tokens === 0 && usage.output_tokens === 0) ||
      usage.input_tokens <= 1 ||
      usage.output_tokens > req.maxOutputTokens ||
      usage.input_tokens > estimatedInput * USAGE_SUSPECT_INPUT_FACTOR
    );
    const charge = Math.max(reservation.usd, computed);
    ledger.record({
      feature: req.feature,
      reasoning_effort: req.reasoningEffort,
      usage,
      prompt_file: req.promptFile,
      prompt_text: promptText,
      response_id: typeof json?.id === "string" ? json.id : "unknown",
      live_demo: liveDemo,
      max_output_tokens: req.maxOutputTokens,
      reservation,
      cost_usd_override: charge,
      ...(usageValid ? {} : { usage_missing: true }),
      ...(usageSuspect ? { usage_suspect: true } : {}),
    });
    await flushLedgerSpend();
    return { id: json?.id ?? "unknown", text: extractText(json), usage, raw: json, truncated: isTruncatedResponse(json) };
  }

  // Retry 429 with exponential backoff and jitter, honoring Retry-After (Meta rate-limit guidance).
  private async postWithRetry(url: string, payload: string, onBeforeSend: () => void): Promise<any> {
    const f = this.o.fetchImpl ?? fetch;
    const max = this.o.maxRetries ?? 5;
    let delay = 500;
    for (let attempt = 0; ; attempt++) {
      onBeforeSend();
      const res = await f(url, { method: "POST", headers: { Authorization: `Bearer ${this.o.apiKey}`, "Content-Type": "application/json" }, body: payload });
      if (res.status !== 429 || attempt >= max) {
        if (!res.ok) {
          const raw = await res.text().catch(() => "");
          const snippet = redactSecret(raw, this.o.apiKey).slice(0, 2000);
          throw new Error(`Muse Ember request failed: HTTP ${res.status}${snippet ? `: ${snippet}` : ""}`);
        }
        return await res.json();
      }
      const retryAfter = Number(res.headers.get("retry-after")) * 1000 || 0;
      await new Promise((r) => setTimeout(r, Math.max(retryAfter, delay + Math.random() * delay)));
      delay *= 2;
    }
  }
}

function redactSecret(s: string, key?: string): string {
  let out = s.replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]");
  if (key) out = out.split(key).join("[REDACTED]");
  return out;
}

function extractText(json: any): string {
  if (!json || typeof json !== "object") return "";
  if (typeof json.output_text === "string") return json.output_text;
  const parts: string[] = [];
  for (const o of json.output ?? []) for (const c of o.content ?? []) if (typeof c.text === "string") parts.push(c.text);
  return parts.join("");
}
