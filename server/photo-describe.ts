// Scanlily-style live step: a photo is uploaded, Muse Ember describes it, the description is saved on a new
// inventory line, and the existing description-based store lookup runs on that line.
//
// The Muse call is the same one the offline run script (scripts/run-live.ts, draftBatch) makes: the same prompt file
// (prompts/item-draft.md), the same JSON schema, the same request text, 512 px JPEG, reasoning "minimal", one photo.
// Caps live here, in code: at most 30 describes and $0.25 a day (env can only lower them), a sticky stop on any
// billing error, and a polite message past either cap. The daily count is rebuilt from the saved spend log on the
// first call of a day, so a restart does not reset it when a database is attached.
import sharp from "sharp";
import { itemDraftSchema } from "./item-schema.ts";
import { attachDraftValidation } from "./draft-validate.ts";
import { PHOTO_MAX_PX, DEFAULT_API_BASE, EMBER_MODEL, type AppMode } from "./config.ts";
import { costUsd, type Usage } from "./pricing.ts";
import type { EmberRequest } from "./ember-client.ts";
import type { ProductMatch, ProductMatchItem } from "./product-match.ts";

export const DESCRIBE_FEATURE = "photo_describe";
export const DESCRIBE_PROMPT = "prompts/item-draft.md";
export const DEFAULT_DAILY_DESCRIBE_CAP = 30;
export const DEFAULT_DAILY_DESCRIBE_USD = 0.25;
export const DESCRIBE_MAX_OUTPUT_TOKENS = 1000;

export function photoDescribeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env.PHOTO_DESCRIBE ?? "").trim().toLowerCase() === "muse"
    && (Boolean(env.MODEL_API_KEY) || museRelay(env) !== null)
    && (env.MODEL_API_BASE || DEFAULT_API_BASE) === DEFAULT_API_BASE;
}

/** Optional relay (a Cloudflare Worker, relay code in cf-relay/): Meta answers 404 model_not_found to this key from the
 * judge host's network, so the same request can go through the relay. URL and secret come from env only. */
export function museRelay(env: NodeJS.ProcessEnv = process.env): { apiBase: string; secret: string } | null {
  const url = String(env.MUSE_RELAY_URL ?? "").trim().replace(/\/+$/, "");
  const secret = String(env.MUSE_RELAY_SECRET ?? "").trim();
  if (!/^https:\/\/[^/]+/.test(url) || secret.length < 24) return null;
  return { apiBase: url.endsWith("/v1") ? url : `${url}/v1`, secret };
}

/** Photo describe may run while APP_MODE is replay, but only when live calls are on, and every call is under the $0.50 cap. */
export function photoDescribeClientPlan(settings: { mode: AppMode; liveEnabled: boolean; hasPasscode?: boolean }): {
  mode: "private" | "live-demo";
  liveEnabled: true;
  hasPasscode: boolean;
  enforceLiveDemoCap: true;
} | null {
  if (!settings.liveEnabled) return null;
  return {
    mode: settings.mode === "live-demo" ? "live-demo" : "private",
    liveEnabled: true,
    hasPasscode: Boolean(settings.hasPasscode),
    enforceLiveDemoCap: true,
  };
}

/** A relay HTTP 429 or daily-cap error must stop. Do not fall through to the direct Meta key. */
export function isRelayStopError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b429\b|rate_limit_exceeded|relay daily cap|daily cap reached/i.test(msg);
}

/** Try the relay first, then the direct call. A billing error, HTTP 429, or relay cap error is not retried on the direct key. */
export function withFallback(primary: DescribeClient, fallback: DescribeClient | null): DescribeClient {
  return {
    async respond(req) {
      try {
        return await primary.respond(req);
      } catch (e) {
        if (!fallback || isBillingError(e) || isRelayStopError(e)) throw e;
        return fallback.respond(req);
      }
    },
  };
}

function chicagoDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Env can only lower a cap, never raise it above the published default. */
function lowered(raw: string | undefined, fallback: number): number {
  const n = Number.parseFloat((raw ?? "").trim());
  return Number.isFinite(n) && n >= 0 ? Math.min(n, fallback) : fallback;
}

export function dailyDescribeCap(env: NodeJS.ProcessEnv = process.env): number {
  return Math.floor(lowered(env.PHOTO_DESCRIBE_DAILY_CAP, DEFAULT_DAILY_DESCRIBE_CAP));
}
export function dailyDescribeUsd(env: NodeJS.ProcessEnv = process.env): number {
  return lowered(env.PHOTO_DESCRIBE_DAILY_USD, DEFAULT_DAILY_DESCRIBE_USD);
}

type DayUsage = { day: string; count: number; usd: number; seeded: boolean };
let usage: DayUsage = { day: "", count: 0, usd: 0, seeded: false };
let billingHalt: string | null = null;

export type SpendRow = { feature: string; recorded_at: string; cost_usd: number };

export function describeUsageToday(now: Date = new Date()): { count: number; usd: number; halted: string | null } {
  const day = chicagoDay(now);
  return usage.day === day ? { count: usage.count, usd: usage.usd, halted: billingHalt } : { count: 0, usd: 0, halted: billingHalt };
}

export function resetDescribeCapsForTests(): void {
  usage = { day: "", count: 0, usd: 0, seeded: false };
  billingHalt = null;
}

export type DescribeGate = { ok: true } | { ok: false; reason: "daily" | "usd" | "billing"; error: string };

/** Reserve one describe. `loadSpend` (optional) rebuilds today's count from the saved spend log once per day. */
export async function reserveDescribe(
  loadSpend?: () => Promise<SpendRow[]>,
  env: NodeJS.ProcessEnv = process.env,
  now: Date = new Date(),
): Promise<DescribeGate> {
  if (billingHalt) {
    return { ok: false, reason: "billing", error: "Photo descriptions are paused because of a billing problem. Your photo is saved, and you can add the line yourself." };
  }
  const day = chicagoDay(now);
  if (usage.day !== day) usage = { day, count: 0, usd: 0, seeded: false };
  if (!usage.seeded && loadSpend) {
    usage.seeded = true;
    try {
      const rows = (await loadSpend()).filter((r) => r.feature === DESCRIBE_FEATURE && chicagoDay(new Date(r.recorded_at)) === day);
      usage.count = Math.max(usage.count, rows.length);
      usage.usd = Math.max(usage.usd, rows.reduce((s, r) => s + Number(r.cost_usd || 0), 0));
    } catch {
      // keep the in-memory count if the spend log cannot be read
    }
  }
  if (usage.count >= dailyDescribeCap(env)) {
    return { ok: false, reason: "daily", error: "The photo description limit for today was reached. Your photo is saved, and you can add the line yourself or try again tomorrow." };
  }
  if (usage.usd >= dailyDescribeUsd(env)) {
    return { ok: false, reason: "usd", error: "The photo description spending limit for today was reached. Your photo is saved, and you can add the line yourself or try again tomorrow." };
  }
  usage.count += 1;
  return { ok: true };
}

export function recordDescribeCost(usd: number, now: Date = new Date()): void {
  const day = chicagoDay(now);
  if (usage.day !== day) usage = { day, count: 0, usd: 0, seeded: false };
  usage.usd += Number.isFinite(usd) && usd > 0 ? usd : 0;
}

export function isBillingError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b401\b|\b402\b|billing|payment|quota|insufficient/i.test(msg);
}

export function haltDescribeForBilling(message: string): void {
  billingHalt = message.slice(0, 200) || "billing error";
}

export function parseJsonObject(text: string): any {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
    throw new Error("response was not valid JSON");
  }
}

export async function photoBytesToDataUrl(bytes: Uint8Array): Promise<string> {
  const buf = await sharp(Buffer.from(bytes))
    .rotate()
    .resize({ width: PHOTO_MAX_PX, height: PHOTO_MAX_PX, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
  return `data:image/jpeg;base64,${buf.toString("base64")}`;
}

/** The same request scripts/run-live.ts draftBatch builds, for a batch of one photo. */
export function buildDescribeRequest(photoId: string, dataUrl: string): EmberRequest {
  const list = `0: ${photoId} (uploaded photo)`;
  return {
    feature: DESCRIBE_FEATURE,
    promptFile: DESCRIBE_PROMPT,
    input: [
      {
        role: "user",
        content: [
          { type: "input_text", text: `Draft one inventory line per photo. photo_index is the 0-based order below.\nPhotos:\n${list}` },
          { type: "input_image", image_url: dataUrl },
        ],
      },
    ],
    reasoningEffort: "minimal",
    jsonSchema: itemDraftSchema as unknown as { name: string; schema: object },
    maxOutputTokens: DESCRIBE_MAX_OUTPUT_TOKENS,
  };
}

export interface DescribeClient {
  respond(req: EmberRequest): Promise<{ id: string; text: string; usage: Usage }>;
}

export interface InventoryLine {
  id: string;
  [k: string]: unknown;
}

export type DescribeOutcome =
  | { status: "described"; line: InventoryLine; cost_usd: number; usage: Usage; response_id: string; message: string }
  | { status: "limit" | "billing" | "error" | "off"; message: string };

export interface DescribeDeps {
  client: DescribeClient | null;
  loadSpend?: () => Promise<SpendRow[]>;
  /** Runs the existing description-based store lookup for the new line; returns null when lookup is off or capped. */
  lookup?: (item: ProductMatchItem) => Promise<ProductMatch | null>;
  nextLineId: () => string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export function lineFromDraft(draft: Record<string, any>, ctx: { id: string; photoId: string; room: string }): InventoryLine {
  const checked = attachDraftValidation({ ...draft }) as Record<string, any>;
  return {
    id: ctx.id,
    photo: ctx.photoId,
    image_id: ctx.photoId,
    room: ctx.room,
    description: String(checked.description ?? "").trim(),
    category: checked.category ?? null,
    brand: checked.brand ?? null,
    model: checked.model ?? null,
    serial_number: checked.serial_number ?? null,
    condition_observed: checked.condition_observed ?? "",
    damage_notes: checked.damage_notes ?? null,
    fragile: Boolean(checked.fragile),
    electronics: Boolean(checked.electronics),
    high_value: Boolean(checked.high_value),
    confidence: typeof checked.confidence === "number" ? checked.confidence : 0,
    needs_review: Boolean(checked.needs_review),
    review_reason: checked.review_reason ?? null,
    status: "draft",
    source: `live: ${EMBER_MODEL} described this uploaded photo`,
  };
}

/** Describe one stored photo, build the line, then run the store lookup on it. Never throws. */
export async function describeUploadedPhoto(
  input: { photoId: string; room: string; bytes: Uint8Array },
  deps: DescribeDeps,
): Promise<DescribeOutcome> {
  const env = deps.env ?? process.env;
  if (!deps.client) return { status: "off", message: "Photo descriptions are off on this server." };
  const gate = await reserveDescribe(deps.loadSpend, env, deps.now);
  if (!gate.ok) return { status: gate.reason === "billing" ? "billing" : "limit", message: gate.error };
  try {
    const dataUrl = await photoBytesToDataUrl(input.bytes);
    const res = await deps.client.respond(buildDescribeRequest(input.photoId, dataUrl));
    const cost = costUsd(res.usage);
    recordDescribeCost(cost, deps.now);
    const parsed = parseJsonObject(res.text);
    const draft = Array.isArray(parsed?.items) ? parsed.items[0] : null;
    if (!draft || typeof draft !== "object" || typeof draft.description !== "string" || !draft.description.trim()) {
      return { status: "error", message: "Muse did not return a usable description for this photo. Your photo is saved, and you can add the line yourself." };
    }
    const line = lineFromDraft(draft, { id: deps.nextLineId(), photoId: input.photoId, room: input.room });
    if (deps.lookup) {
      try {
        const match = await deps.lookup(line as unknown as ProductMatchItem);
        if (match) line.product_match = match;
      } catch {
        // the line keeps no match; the Review screen can look it up
      }
    }
    return { status: "described", line, cost_usd: cost, usage: res.usage, response_id: res.id, message: "Described by Muse Ember." };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Server log only (never sent to the browser). The key is stripped out first.
    const key = process.env.MODEL_API_KEY;
    const relaySecret = process.env.MUSE_RELAY_SECRET;
    let safe = key ? msg.split(key).join("[key]") : msg;
    if (relaySecret) safe = safe.split(relaySecret).join("[relay secret]");
    console.error(`photo describe failed: ${safe.slice(0, 300)}`);
    if (isBillingError(e)) {
      haltDescribeForBilling(msg);
      return { status: "billing", message: "Photo descriptions are paused because of a billing problem. Your photo is saved, and you can add the line yourself." };
    }
    return { status: "error", message: "The photo could not be described right now. Your photo is saved, and you can add the line yourself." };
  }
}

/** For tests and local runs only (PHOTO_DESCRIBE_FAKE=yes): a canned reply, no key, no network, no cost. */
export function fakeDescribeClient(): DescribeClient {
  return {
    async respond() {
      const item = {
        photo_index: 0,
        description: "Black electric guitar with white pickguard and chrome bridge (MOCK, fake Muse)",
        category: "Guitar", brand: null, model: null, serial_number: null,
        condition_observed: "No visible damage", damage_notes: null,
        fragile: true, electronics: false, high_value: false, confidence: 0.9,
      };
      return { id: "fake-describe", text: JSON.stringify({ items: [item] }), usage: { input_tokens: 700, cached_tokens: 0, output_tokens: 90, reasoning_tokens: 0 } };
    },
  };
}
