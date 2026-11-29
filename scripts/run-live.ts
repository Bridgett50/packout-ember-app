// Live muse-ember-1.0 runner for calibration, the tune-split 50-photo run, Feature B self-check,
// Feature D pack agent, Feature F ledger summary, and the item-label holdout.
// Never prints secrets. $6 hard stop and $5 spend alert enforced. The scale command runs the 200-photo licensed set.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { EmberClient, LiveCallsDisabledError, type EmberRequest } from "../server/ember-client.ts";
import { Ledger, BudgetExceededError } from "../server/ledger.ts";
import { costUsd, type Usage } from "../server/pricing.ts";
import {
  readSettings,
  EMBER_MODEL,
  DEFAULT_API_BASE,
  HARD_STOP_USD,
  LIVE_DEMO_CAP_USD,
  SPEND_ALERT_USD,
  PHOTO_MAX_PX,
  PHOTOS_PER_REQUEST,
  MAX_OUTPUT_TOKENS_LIMIT,
} from "../server/config.ts";
import { itemDraftSchema, ITEM_CATEGORIES } from "../server/item-schema.ts";
import { roomDamageSchema, DAMAGE_TYPES } from "../server/room-damage-schema.ts";
import { scoreItemLabels, type GoldLabel, type Prediction, type ScoreReport } from "../server/score.ts";
import { attachDraftValidation, isPackableDraft, validateRoomDamageDraft } from "../server/draft-validate.ts";
import { execPackTool, isCartonForbidden, type PackBox } from "../server/pack-tools.ts";
import { PACK_MAX_OUTPUT_TOKENS, PACK_TRUNCATION_MAX_RETRIES, packTurnAction } from "../server/pack-turn.ts";

const ROOT = process.cwd();
const TUNE_FILE = "data/splits/tune.txt";
const HOLDOUT_FILE = "data/splits/holdout.txt";
const MANIFEST = "photos/manifest.csv";
const ITEM_PROMPT = "prompts/item-draft.md";
const PACK_PROMPT = "prompts/pack-agent.md";
const DAMAGE_PROMPT = "prompts/room-damage.md";
const DAMAGE_FILE = "data/splits/room-damage.txt";
const RUNS = "trace/runs";
const EXPORTS = "trace/exports";

function redact(s: string): string {
  const key = process.env.MODEL_API_KEY || "";
  let out = s.replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]");
  if (key) out = out.split(key).join("[REDACTED]");
  return out;
}

function loadIds(file: string): string[] {
  return readFileSync(file, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

type PhotoRow = { image_id: string; file: string; label: string; all_labels: string[] };

function loadManifest(): Map<string, PhotoRow> {
  const lines = readFileSync(MANIFEST, "utf8").trim().split("\n");
  const header = parseCsvLine(lines[0]);
  const iId = header.indexOf("image_id");
  const iFile = header.indexOf("file");
  const iLabel = header.indexOf("label");
  const iAll = header.indexOf("all_labels");
  const map = new Map<string, PhotoRow>();
  for (const line of lines.slice(1)) {
    const r = parseCsvLine(line);
    const all = iAll >= 0 && r[iAll] ? r[iAll].split("|").map((s) => s.trim()).filter(Boolean) : [r[iLabel]];
    map.set(r[iId], { image_id: r[iId], file: r[iFile], label: r[iLabel], all_labels: all });
  }
  return map;
}

function photosFor(ids: string[], manifest: Map<string, PhotoRow>): PhotoRow[] {
  return ids.map((id) => {
    const row = manifest.get(id);
    if (!row) throw new Error(`id ${id} is not in ${MANIFEST}`);
    return row;
  });
}

async function photoToDataUrl(file: string): Promise<string> {
  const buf = await sharp(readFileSync(file))
    .rotate()
    .resize({ width: PHOTO_MAX_PX, height: PHOTO_MAX_PX, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
  return `data:image/jpeg;base64,${buf.toString("base64")}`;
}

function chunks<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

function parseJsonObject(text: string): any {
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

function measuredCost(u: Usage): number {
  return costUsd(u);
}

function writeJson(path: string, value: unknown) {
  mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
}

function usageTotals(usages: Usage[]) {
  return usages.reduce(
    (s, u) => ({
      input_tokens: s.input_tokens + u.input_tokens,
      cached_tokens: s.cached_tokens + u.cached_tokens,
      output_tokens: s.output_tokens + u.output_tokens,
      reasoning_tokens: s.reasoning_tokens + u.reasoning_tokens,
    }),
    { input_tokens: 0, cached_tokens: 0, output_tokens: 0, reasoning_tokens: 0 },
  );
}

type LiveCtx = { client: EmberClient; ledger: Ledger };

function makeClient(): LiveCtx {
  const settings = readSettings();
  if (settings.apiBase !== DEFAULT_API_BASE) {
    throw new Error(`Refused: MODEL_API_BASE must be ${DEFAULT_API_BASE} (got a different base).`);
  }
  if (EMBER_MODEL !== "muse-ember-1.0") throw new Error("Refused: EMBER_MODEL must equal muse-ember-1.0");
  if (settings.mode !== "private") {
    throw new LiveCallsDisabledError(`APP_MODE must be private for owner live runs (got ${settings.mode}).`);
  }
  if (!settings.liveEnabled) throw new LiveCallsDisabledError("EMBER_LIVE_ENABLED is not 'yes'.");
  if (!settings.hasKey) throw new LiveCallsDisabledError("MODEL_API_KEY is not set in the process environment.");
  const ledger = new Ledger(settings.ledgerPath);
  const client = new EmberClient({
    mode: settings.mode,
    liveEnabled: settings.liveEnabled,
    apiKey: process.env.MODEL_API_KEY,
    apiBase: settings.apiBase,
    ledger,
  });
  return { client, ledger };
}

function spendGuard(ledger: Ledger, nextWorst?: number) {
  const spent = ledger.totalUsd();
  const pending = ledger.pendingUsd();
  const total = spent + pending + (nextWorst ?? 0);
  if (total >= HARD_STOP_USD) {
    throw new BudgetExceededError(`Hard stop: ledger $${spent.toFixed(4)} + pending would reach $${HARD_STOP_USD.toFixed(2)}.`);
  }
  if (total >= SPEND_ALERT_USD) {
    throw new BudgetExceededError(`Spend alert: ledger $${spent.toFixed(4)} would reach the $${SPEND_ALERT_USD.toFixed(2)} alert. Stopping planned batches.`);
  }
}

/** Planned cap for the 200-photo scale run (real incremental reservation floor). */
const SCALE_RUN_CAP_USD = 0.50;

function isBillingHalt(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b401\b|\b402\b|billing/i.test(msg);
}

function scaleRunGuard(ledger: Ledger, spentBefore: number) {
  spendGuard(ledger);
  const increment = ledger.totalUsd() + ledger.pendingUsd() - spentBefore;
  if (increment >= SCALE_RUN_CAP_USD) {
    throw new BudgetExceededError(
      `Scale run cap: incremental ledger floor $${increment.toFixed(4)} would reach $${SCALE_RUN_CAP_USD.toFixed(2)}.`,
    );
  }
}

function printSpend(ledger: Ledger, label: string, usages?: Usage[]) {
  const reserved = ledger.totalUsd();
  const measured = usages ? usages.reduce((s, u) => s + measuredCost(u), 0) : undefined;
  const parts = [`${label}: ledger_floor_usd=${reserved.toFixed(6)} (reservation floor, not the video unit cost)`];
  if (measured !== undefined) parts.push(`measured_usd_from_usage=${measured.toFixed(6)} (Meta published rates on returned usage)`);
  if (usages) {
    const t = usageTotals(usages);
    parts.push(`tokens input=${t.input_tokens} cached=${t.cached_tokens} output=${t.output_tokens} reasoning=${t.reasoning_tokens}`);
  }
  console.log(parts.join(" | "));
}

function formatScore(report: ScoreReport): string {
  const per = report.perLabel.map((r) => `${r.label} ${r.correct}/${r.n} (${r.accuracy})`).join("; ");
  return `n=${report.n} correct=${report.correct} overall=${report.overall} macro=${report.macro} anyCorrect=${report.anyCorrect} anyCorrectOverall=${report.anyCorrectOverall} per-label: ${per}`;
}

async function draftBatch(
  ctx: LiveCtx,
  feature: string,
  batch: PhotoRow[],
  maxOutputTokens: number,
): Promise<{ drafts: any[]; usage: Usage; response_id: string; text: string }> {
  spendGuard(ctx.ledger);
  const urls = await Promise.all(batch.map((p) => photoToDataUrl(p.file)));
  const list = batch.map((p, i) => `${i}: ${p.image_id} (${p.file})`).join("\n");
  const input = [
    {
      role: "user",
      content: [
        {
          type: "input_text",
          text: `Draft one inventory line per photo. photo_index is the 0-based order below.\nPhotos:\n${list}`,
        },
        ...urls.map((image_url) => ({ type: "input_image", image_url })),
      ],
    },
  ];
  const req: EmberRequest = {
    feature,
    promptFile: ITEM_PROMPT,
    input,
    reasoningEffort: "minimal",
    jsonSchema: itemDraftSchema as unknown as { name: string; schema: object },
    maxOutputTokens,
  };
  const res = await ctx.client.respond(req);
  const parsed = parseJsonObject(res.text);
  if (!parsed || !Array.isArray(parsed.items)) throw new Error(`${feature}: response JSON missing items array`);
  if (parsed.items.length !== batch.length) {
    console.warn(`${feature}: expected ${batch.length} items, got ${parsed.items.length}`);
  }
  const drafts = parsed.items.map((it: any, i: number) => {
    const photo = batch[typeof it.photo_index === "number" && batch[it.photo_index] ? it.photo_index : i];
    return attachDraftValidation({ ...it, image_id: photo?.image_id, photo: photo?.file, gold_label: photo?.label });
  });
  const invalid = drafts.filter((d: { validation_ok: boolean }) => !d.validation_ok);
  if (invalid.length) {
    console.warn(`${feature}: ${invalid.length} draft(s) failed validation and will be routed to Review`);
  }
  return { drafts, usage: res.usage, response_id: res.id, text: res.text };
}

async function cmdCalibrate() {
  const ctx = makeClient();
  const manifest = loadManifest();
  const tune = photosFor(loadIds(TUNE_FILE), manifest);
  const photo = tune[0];
  if (!photo) throw new Error("tune.txt is empty");
  console.log(`calibrate: model=${EMBER_MODEL} base=${DEFAULT_API_BASE} photo=${photo.file} maxOutputTokens=500 effort=minimal`);
  const start = Date.now();
  const first = await draftBatch(ctx, "calibrate_item_draft", [photo], 500);
  const mid = Date.now();
  const second = await draftBatch(ctx, "calibrate_cache_check", [photo], 500);
  const end = Date.now();
  const usages = [first.usage, second.usage];
  const out = {
    model: EMBER_MODEL,
    api_base: DEFAULT_API_BASE,
    photo: photo.file,
    image_id: photo.image_id,
    gold_label: photo.label,
    call1: {
      response_id: first.response_id,
      usage: first.usage,
      measured_usd: measuredCost(first.usage),
      draft: first.drafts[0] ?? null,
      ms: mid - start,
    },
    call2: {
      response_id: second.response_id,
      usage: second.usage,
      measured_usd: measuredCost(second.usage),
      cached_tokens: second.usage.cached_tokens,
      draft: second.drafts[0] ?? null,
      ms: end - mid,
    },
    usage_missing: false,
    cache_hit: second.usage.cached_tokens > 0,
  };
  writeJson(`${RUNS}/calibrate.json`, out);
  printSpend(ctx.ledger, "calibrate", usages);
  console.log(`calibrate cache_hit=${out.cache_hit} call2_cached_tokens=${second.usage.cached_tokens}`);
  console.log(`calibrate call1 draft category=${first.drafts[0]?.category} gold=${photo.label}`);
}

async function runSplit(kind: "tune" | "holdout", feature: string, idsFile: string, maxOutputTokens: number) {
  const ctx = makeClient();
  const manifest = loadManifest();
  const photos = photosFor(loadIds(idsFile), manifest);
  if (kind === "tune" && photos.length !== 50) console.warn(`tune expected 50 photos, got ${photos.length}`);
  const batches = chunks(photos, PHOTOS_PER_REQUEST);
  console.log(`${kind}: ${photos.length} photos in ${batches.length} batches of up to ${PHOTOS_PER_REQUEST}, maxOutputTokens=${maxOutputTokens}`);
  const drafts: any[] = [];
  const usages: Usage[] = [];
  const started = Date.now();
  for (let i = 0; i < batches.length; i++) {
    spendGuard(ctx.ledger);
    const batch = batches[i];
    console.log(`${kind} batch ${i + 1}/${batches.length} (${batch.length} photos)`);
    const res = await draftBatch(ctx, feature, batch, maxOutputTokens);
    const entries = ctx.ledger.entries();
    const last = entries[entries.length - 1];
    if (last?.usage_missing) throw new Error(`${kind}: usage_missing on batch ${i + 1}; stopping.`);
    if (last?.send_failed) throw new Error(`${kind}: send_failed on batch ${i + 1}; stopping.`);
    drafts.push(...res.drafts);
    usages.push(res.usage);
  }
  const ms = Date.now() - started;
  const gold: GoldLabel[] = photos.map((p) => ({ image_id: p.image_id, label: p.label, all_labels: p.all_labels }));
  const predictions: Prediction[] = drafts
    .filter((d) => d.image_id && d.category)
    .map((d) => ({ image_id: d.image_id, predicted_label: String(d.category) }));
  const report = scoreItemLabels(gold, predictions);
  const measured = usages.reduce((s, u) => s + measuredCost(u), 0);
  const out = {
    kind,
    model: EMBER_MODEL,
    photos: photos.length,
    batches: batches.length,
    maxOutputTokens,
    ms,
    items_per_minute: photos.length / (ms / 60_000),
    usage_totals: usageTotals(usages),
    measured_usd_from_usage: measured,
    ledger_floor_usd: ctx.ledger.totalUsd(),
    score: report,
    drafts,
  };
  writeJson(`${kind === "tune" ? `${RUNS}/tune.json` : `${RUNS}/holdout.json`}`, out);
  printSpend(ctx.ledger, kind, usages);
  console.log(`${kind} score ${formatScore(report)}`);
  console.log(`${kind} misses ${report.misses.length}: ${report.misses.map((m) => `${m.image_id} gold=${m.label} pred=${m.predicted_label}`).join("; ") || "(none)"}`);
  if (report.anyCorrectHits.length) {
    console.log(`${kind} any-correct secondary hits ${report.anyCorrectHits.length}: ${report.anyCorrectHits.map((h) => `${h.image_id} gold=${h.label} pred=${h.predicted_label} all_labels=${h.all_labels.join("|")}`).join("; ")}`);
  }
  return { ctx, drafts, report, usages, photos };
}


async function draftDamageBatch(
  ctx: LiveCtx,
  batch: PhotoRow[],
  maxOutputTokens: number,
): Promise<{ drafts: any[]; usage: Usage; response_id: string }> {
  spendGuard(ctx.ledger);
  const urls = await Promise.all(batch.map((p) => photoToDataUrl(p.file)));
  const list = batch.map((p, i) => `${i}: ${p.image_id} (${p.file})`).join("\n");
  const input = [
    {
      role: "user",
      content: [
        {
          type: "input_text",
          text: `Classify room damage for each photo. photo_index is the 0-based order below. Do not assign a household item type.\nPhotos:\n${list}`,
        },
        ...urls.map((image_url) => ({ type: "input_image", image_url })),
      ],
    },
  ];
  const req: EmberRequest = {
    feature: "room_damage_draft",
    promptFile: DAMAGE_PROMPT,
    input,
    reasoningEffort: "minimal",
    jsonSchema: roomDamageSchema as unknown as { name: string; schema: object },
    maxOutputTokens,
  };
  const res = await ctx.client.respond(req);
  const parsed = parseJsonObject(res.text);
  if (!parsed || !Array.isArray(parsed.rooms)) throw new Error("room_damage_draft: response JSON missing rooms array");
  const drafts = parsed.rooms.map((it: any, i: number) => {
    const photo = batch[typeof it.photo_index === "number" && batch[it.photo_index] ? it.photo_index : i];
    const v = validateRoomDamageDraft(it);
    return {
      ...it,
      image_id: photo?.image_id,
      photo: photo?.file,
      gold_label: photo?.label,
      validation_ok: v.ok,
      validation_errors: v.errors,
      needs_review: v.needs_review,
      review_reason: v.review_reason,
    };
  });
  const invalid = drafts.filter((d: { validation_ok: boolean }) => !d.validation_ok);
  if (invalid.length) console.warn(`room_damage_draft: ${invalid.length} draft(s) failed validation and will be routed to Review`);
  return { drafts, usage: res.usage, response_id: res.id };
}

async function cmdDamage() {
  const settings = readSettings();
  const prior = new Ledger(settings.ledgerPath);
  const spent = prior.totalUsd();
  const measuredPrior = prior.entries().reduce((s, e) => {
    return s + measuredCost({
      input_tokens: e.input_tokens,
      cached_tokens: e.cached_tokens,
      output_tokens: e.output_tokens,
      reasoning_tokens: e.reasoning_tokens,
    });
  }, 0);
  console.log(`damage precheck: ledger_floor_usd=${spent.toFixed(6)} measured_usd_from_usage=${measuredPrior.toFixed(6)}`);
  if (spent >= 1 || measuredPrior >= 1) {
    console.log("damage skipped: spend is not under $1 (tiny-spend gate)");
    return;
  }
  const ctx = makeClient();
  const manifest = loadManifest();
  const photos = photosFor(loadIds(DAMAGE_FILE), manifest);
  const batches = chunks(photos, PHOTOS_PER_REQUEST);
  console.log(`damage: ${photos.length} photos in ${batches.length} batches, allowed types: ${DAMAGE_TYPES.join(", ")}`);
  const drafts: any[] = [];
  const usages: Usage[] = [];
  const started = Date.now();
  for (let i = 0; i < batches.length; i++) {
    spendGuard(ctx.ledger);
    console.log(`damage batch ${i + 1}/${batches.length} (${batches[i].length} photos)`);
    const res = await draftDamageBatch(ctx, batches[i], 1500);
    const last = ctx.ledger.entries().at(-1);
    if (last?.usage_missing) throw new Error(`damage: usage_missing on batch ${i + 1}; stopping.`);
    if (last?.send_failed) throw new Error(`damage: send_failed on batch ${i + 1}; stopping.`);
    drafts.push(...res.drafts);
    usages.push(res.usage);
  }
  const ms = Date.now() - started;
  const gold: GoldLabel[] = photos.map((p) => ({ image_id: p.image_id, label: p.label, all_labels: p.all_labels }));
  const predictions: Prediction[] = drafts
    .filter((d) => d.image_id && d.damage_type)
    .map((d) => ({ image_id: d.image_id, predicted_label: String(d.damage_type) }));
  const report = scoreItemLabels(gold, predictions);
  const measured = usages.reduce((s, u) => s + measuredCost(u), 0);
  const out = {
    kind: "room_damage",
    model: EMBER_MODEL,
    note: "Room-damage-type score on the 32 photos in data/splits/room-damage.txt. This is not item-type accuracy. The schema has no household item category, so a burnt kitchen is not forced into a type such as Oven.",
    photos: photos.length,
    batches: batches.length,
    ms,
    items_per_minute: photos.length / (ms / 60_000),
    usage_totals: usageTotals(usages),
    measured_usd_from_usage: measured,
    ledger_floor_usd: ctx.ledger.totalUsd(),
    score: report,
    drafts,
  };
  writeJson(`${RUNS}/damage.json`, out);
  printSpend(ctx.ledger, "damage", usages);
  console.log(`damage score ${formatScore(report)}`);
  console.log(`damage misses ${report.misses.length}: ${report.misses.map((m) => `${m.image_id} gold=${m.label} pred=${m.predicted_label}`).join("; ") || "(none)"}`);
}

async function cmdTune() {
  await runSplit("tune", "tune_item_draft", TUNE_FILE, 2000);
}

async function cmdHoldout() {
  const settings = readSettings();
  const ledger = new Ledger(settings.ledgerPath);
  const spent = ledger.totalUsd();
  const measuredPrior = ledger.entries().reduce((s, e) => {
    const u = {
      input_tokens: e.input_tokens,
      cached_tokens: e.cached_tokens,
      output_tokens: e.output_tokens,
      reasoning_tokens: e.reasoning_tokens,
    };
    return s + measuredCost(u);
  }, 0);
  console.log(`holdout precheck: ledger_floor_usd=${spent.toFixed(6)} measured_usd_from_usage=${measuredPrior.toFixed(6)}`);
  if (spent >= 3 || measuredPrior >= 3) {
    console.log("holdout skipped: spend is not under $3");
    return;
  }
  await runSplit("holdout", "holdout_item_draft", HOLDOUT_FILE, 2000);
}


async function cmdScale() {
  const settings = readSettings();
  const prior = new Ledger(settings.ledgerPath);
  const spentBefore = prior.totalUsd();
  const measuredBefore = prior.entries().reduce((s, e) => {
    return s + measuredCost({
      input_tokens: e.input_tokens,
      cached_tokens: e.cached_tokens,
      output_tokens: e.output_tokens,
      reasoning_tokens: e.reasoning_tokens,
    });
  }, 0);
  console.log(`scale precheck: ledger_floor_usd=${spentBefore.toFixed(6)} measured_usd_from_usage=${measuredBefore.toFixed(6)} this_run_cap_usd=${SCALE_RUN_CAP_USD.toFixed(2)} hard_stop_usd=${HARD_STOP_USD.toFixed(2)}`);
  if (spentBefore + SCALE_RUN_CAP_USD >= HARD_STOP_USD) {
    throw new BudgetExceededError("Scale run skipped: remaining headroom to the $6 hard stop is under the $0.50 this-run cap.");
  }

  const ctx = makeClient();
  const manifest = loadManifest();
  const itemPhotos = [...manifest.values()].filter((p) => (ITEM_CATEGORIES as readonly string[]).includes(p.label));
  const damagePhotos = photosFor(loadIds(DAMAGE_FILE), manifest);
  if (itemPhotos.length + damagePhotos.length !== 200) {
    throw new Error(`scale expected 200 licensed photos (item + room-damage), got ${itemPhotos.length} item + ${damagePhotos.length} damage`);
  }

  const itemBatches = chunks(itemPhotos, PHOTOS_PER_REQUEST);
  const damageBatches = chunks(damagePhotos, PHOTOS_PER_REQUEST);
  console.log(`scale: ${itemPhotos.length} item photos in ${itemBatches.length} batches, ${damagePhotos.length} room-damage photos in ${damageBatches.length} batches, maxOutputTokens item=2000 damage=1500`);

  const itemDrafts: any[] = [];
  const damageDrafts: any[] = [];
  const itemUsages: Usage[] = [];
  const damageUsages: Usage[] = [];
  const started = Date.now();

  const runItemBatch = async (i: number, batch: typeof itemPhotos) => {
    scaleRunGuard(ctx.ledger, spentBefore);
    console.log(`scale item batch ${i + 1}/${itemBatches.length} (${batch.length} photos)`);
    try {
      const res = await draftBatch(ctx, "scale_item_draft", batch, 2000);
      const last = ctx.ledger.entries().at(-1);
      if (last?.usage_missing) throw new Error(`scale: usage_missing on item batch ${i + 1}; stopping.`);
      if (last?.send_failed) throw new Error(`scale: send_failed on item batch ${i + 1}; stopping.`);
      itemDrafts.push(...res.drafts);
      itemUsages.push(res.usage);
    } catch (e) {
      if (isBillingHalt(e)) {
        throw new Error(`scale stopped on billing/auth error (401, 402, or billing). No further calls.`);
      }
      throw e;
    }
  };

  const runDamageBatch = async (i: number, batch: typeof damagePhotos) => {
    scaleRunGuard(ctx.ledger, spentBefore);
    console.log(`scale damage batch ${i + 1}/${damageBatches.length} (${batch.length} photos)`);
    try {
      const res = await draftDamageBatch(ctx, batch, 1500);
      const last = ctx.ledger.entries().at(-1);
      if (last?.usage_missing) throw new Error(`scale: usage_missing on damage batch ${i + 1}; stopping.`);
      if (last?.send_failed) throw new Error(`scale: send_failed on damage batch ${i + 1}; stopping.`);
      damageDrafts.push(...res.drafts);
      damageUsages.push(res.usage);
    } catch (e) {
      if (isBillingHalt(e)) {
        throw new Error(`scale stopped on billing/auth error (401, 402, or billing). No further calls.`);
      }
      throw e;
    }
  };

  for (let i = 0; i < itemBatches.length; i++) await runItemBatch(i, itemBatches[i]);
  for (let i = 0; i < damageBatches.length; i++) await runDamageBatch(i, damageBatches[i]);

  const ms = Date.now() - started;
  const itemGold: GoldLabel[] = itemPhotos.map((p) => ({ image_id: p.image_id, label: p.label, all_labels: p.all_labels }));
  const itemPredictions: Prediction[] = itemDrafts
    .filter((d) => d.image_id && d.category)
    .map((d) => ({ image_id: d.image_id, predicted_label: String(d.category) }));
  const itemScore = scoreItemLabels(itemGold, itemPredictions);

  const damageGold: GoldLabel[] = damagePhotos.map((p) => ({ image_id: p.image_id, label: p.label, all_labels: p.all_labels }));
  const damagePredictions: Prediction[] = damageDrafts
    .filter((d) => d.image_id && d.damage_type)
    .map((d) => ({ image_id: d.image_id, predicted_label: String(d.damage_type) }));
  const damageScore = scoreItemLabels(damageGold, damagePredictions);

  const itemMeasured = itemUsages.reduce((s, u) => s + measuredCost(u), 0);
  const damageMeasured = damageUsages.reduce((s, u) => s + measuredCost(u), 0);
  const measured = itemMeasured + damageMeasured;
  const allUsages = [...itemUsages, ...damageUsages];
  const spentAfter = ctx.ledger.totalUsd();
  const out = {
    kind: "scale",
    model: EMBER_MODEL,
    note: "200 licensed photos from photos/manifest.csv: 168 Open Images item photos scored with the frozen item-label eval (server/score.ts), plus 32 room-damage photos scored separately against our sourcing labels (not called item-type accuracy). Holdout and tune split files were not changed.",
    photos: itemPhotos.length + damagePhotos.length,
    item_photos: itemPhotos.length,
    damage_photos: damagePhotos.length,
    item_batches: itemBatches.length,
    damage_batches: damageBatches.length,
    maxOutputTokens_item: 2000,
    maxOutputTokens_damage: 1500,
    ms,
    items_per_minute: (itemPhotos.length + damagePhotos.length) / (ms / 60_000),
    usage_totals: usageTotals(allUsages),
    measured_usd_from_usage: measured,
    measured_usd_item: itemMeasured,
    measured_usd_damage: damageMeasured,
    measured_usd_per_item: measured / (itemPhotos.length + damagePhotos.length),
    ledger_floor_usd: spentAfter,
    ledger_floor_usd_before: spentBefore,
    ledger_floor_usd_this_run: spentAfter - spentBefore,
    item_score: itemScore,
    damage_score: damageScore,
    item_drafts: itemDrafts,
    damage_drafts: damageDrafts,
  };
  writeJson(`${RUNS}/scale.json`, out);
  printSpend(ctx.ledger, "scale", allUsages);
  console.log(`scale item score ${formatScore(itemScore)} on ${itemPhotos.length} item photos`);
  console.log(`scale item misses ${itemScore.misses.length}: ${itemScore.misses.map((m) => `${m.image_id} gold=${m.label} pred=${m.predicted_label}`).join("; ") || "(none)"}`);
  if (itemScore.anyCorrectHits.length) {
    console.log(`scale item any-correct secondary hits ${itemScore.anyCorrectHits.length}: ${itemScore.anyCorrectHits.map((h) => `${h.image_id} gold=${h.label} pred=${h.predicted_label}`).join("; ")}`);
  }
  console.log(`scale damage score ${formatScore(damageScore)} on ${damagePhotos.length} room-damage photos (sourcing labels, not item-type accuracy)`);
  console.log(`scale damage misses ${damageScore.misses.length}: ${damageScore.misses.map((m) => `${m.image_id} gold=${m.label} pred=${m.predicted_label}`).join("; ") || "(none)"}`);
  console.log(`scale timing ${out.items_per_minute.toFixed(4)} items/min over ${(ms / 1000).toFixed(1)}s; this_run measured_usd=${measured.toFixed(6)} floor_increment=${(spentAfter - spentBefore).toFixed(6)} usd/item_measured=${out.measured_usd_per_item.toFixed(8)}`);
}

async function cmdSelfcheck() {
  const tunePath = `${RUNS}/tune.json`;
  if (!existsSync(tunePath)) throw new Error("run the tune command first");
  const tune = JSON.parse(readFileSync(tunePath, "utf8"));
  const ctx = makeClient();
  const manifest = loadManifest();
  const flagged = (tune.drafts as any[]).filter(
    (d) => d.confidence < 0.8 || d.high_value === true || d.brand || d.serial_number,
  );
  console.log(`selfcheck: ${flagged.length} of ${tune.drafts.length} tune drafts flagged for Feature B`);
  const usages: Usage[] = [];
  const results: any[] = [];
  for (const draft of flagged) {
    spendGuard(ctx.ledger);
    const row = manifest.get(draft.image_id);
    if (!row) throw new Error(`selfcheck: ${draft.image_id} not in manifest`);
    const res = await draftBatch(ctx, "item_selfcheck", [row], 500);
    const pass2 = res.drafts[0];
    const disagree =
      pass2 &&
      (pass2.category !== draft.category ||
        pass2.brand !== draft.brand ||
        pass2.model !== draft.model ||
        pass2.serial_number !== draft.serial_number);
    results.push({
      image_id: draft.image_id,
      pass1: draft,
      pass2,
      disagree: Boolean(disagree),
      needs_review: true,
      review_reason: disagree
        ? "Pass 1 and Pass 2 disagree; a person must check the photo"
        : draft.high_value
          ? "High-value item: a person confirms every field"
          : draft.confidence < 0.8
            ? "Low confidence"
            : "Brand or serial claimed: a person confirms",
    });
    usages.push(res.usage);
    const last = ctx.ledger.entries().at(-1);
    if (last?.usage_missing || last?.send_failed) throw new Error("selfcheck: usage_missing or send_failed; stopping.");
  }
  writeJson(`${RUNS}/selfcheck.json`, { model: EMBER_MODEL, flagged: flagged.length, results });
  printSpend(ctx.ledger, "selfcheck", usages);
  console.log(`selfcheck disagreements=${results.filter((r) => r.disagree).length} of ${results.length}`);
}

// Feature D: tool-calling pack agent over one living-room-like slice of tune drafts.
const PACK_TOOLS = [
  { type: "function", name: "list_items", description: "List items in a room.", parameters: { type: "object", additionalProperties: false, required: ["room"], properties: { room: { type: "string" } } } },
  { type: "function", name: "create_box", description: "Create a box.", parameters: { type: "object", additionalProperties: false, required: ["box_id", "size", "fragile"], properties: { box_id: { type: "string" }, size: { type: "string", enum: ["small", "medium", "large"] }, fragile: { type: "boolean" } } } },
  { type: "function", name: "assign_item_to_box", description: "Assign one carton-ok item to one box. Do not use for large furniture.", parameters: { type: "object", additionalProperties: false, required: ["item_id", "box_id"], properties: { item_id: { type: "string" }, box_id: { type: "string" } } } },
  { type: "function", name: "pad_wrap_item", description: "Mark large furniture as pad-wrapped and moved, not boxed.", parameters: { type: "object", additionalProperties: false, required: ["item_id"], properties: { item_id: { type: "string" } } } },
  { type: "function", name: "flag_missing_info", description: "Flag a missing field on an item.", parameters: { type: "object", additionalProperties: false, required: ["item_id", "field"], properties: { item_id: { type: "string" }, field: { type: "string" } } } },
  { type: "function", name: "request_photo", description: "Request an additional photo.", parameters: { type: "object", additionalProperties: false, required: ["item_id", "reason"], properties: { item_id: { type: "string" }, reason: { type: "string" } } } },
  { type: "function", name: "write_room_summary", description: "Write the room summary and finish.", parameters: { type: "object", additionalProperties: false, required: ["room", "summary"], properties: { room: { type: "string" }, summary: { type: "string" } } } },
];

type Box = PackBox;

function extractToolCalls(json: any): { call_id: string; name: string; arguments: any }[] {
  const out: { call_id: string; name: string; arguments: any }[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    const typ = node.type;
    if (typ === "function_call" || typ === "tool_call" || typ === "custom_tool_call") {
      const name = node.name || node.function?.name;
      const raw = node.arguments ?? node.function?.arguments ?? "{}";
      let args = raw;
      if (typeof raw === "string") {
        try { args = JSON.parse(raw); } catch { args = {}; }
      }
      out.push({ call_id: String(node.call_id || node.id || `${name}-${out.length}`), name: String(name || ""), arguments: args });
    }
    if (Array.isArray(node)) node.forEach(walk);
    else Object.values(node).forEach(walk);
  };
  walk(json);
  return out;
}

async function cmdPack(scenario: "fresh" | "resume" | "fill-open" | "practice" = "fresh") {
  const tunePath = `${RUNS}/tune.json`;
  if (!existsSync(tunePath)) throw new Error("run the tune command first");
  const tune = JSON.parse(readFileSync(tunePath, "utf8"));
  const selfPath = `${RUNS}/selfcheck.json`;
  const disagreements = new Set(
    existsSync(selfPath)
      ? (JSON.parse(readFileSync(selfPath, "utf8")).results || []).filter((r: any) => r.disagree).map((r: any) => r.image_id)
      : [],
  );
  // Pack only drafts that did not lose a Feature B disagreement. They remain drafts until a person approves.
  const validated = (tune.drafts as any[]).map((d) => attachDraftValidation(d));
  const eligible = validated.filter((d) => !disagreements.has(d.image_id) && isPackableDraft(d));
  let chosen = eligible;
  if (scenario === "practice") {
    // Real carton items from the live tune drafts, plus furniture so the pad-wrap rule can matter.
    const cartonWanted = ["Lamp", "Vase", "Clock", "Kettle", "Computer keyboard"];
    const furnitureWanted = ["Couch", "Piano", "Table", "Bed", "Chest of drawers"];
    const take: any[] = [];
    const used = new Set<string>();
    const pull = (cats: string[], maxPer: number) => {
      for (const cat of cats) {
        let n = 0;
        for (const d of eligible) {
          if (used.has(d.image_id)) continue;
          if (d.category !== cat) continue;
          take.push(d);
          used.add(d.image_id);
          n += 1;
          if (n >= maxPer) break;
        }
      }
    };
    pull(cartonWanted, 2);
    pull(furnitureWanted, 1);
    if (take.filter((d) => !isCartonForbidden(d.category)).length < 4 || take.filter((d) => isCartonForbidden(d.category)).length < 2) {
      throw new Error("pack practice: need at least four carton-ok drafts and two furniture drafts from the tune run");
    }
    chosen = take;
  } else {
    chosen = eligible.slice(0, 8);
  }
  const packable = chosen.map((d, i) => ({
    id: `item-${String(i + 1).padStart(3, "0")}`,
    image_id: d.image_id,
    category: d.category,
    description: d.description,
    fragile: Boolean(d.fragile),
    electronics: Boolean(d.electronics),
    serial_number: d.serial_number,
    room: "Living room",
    carton_ok: !isCartonForbidden(d.category),
  }));
  if (packable.length < 2) throw new Error("not enough drafts to run the pack agent");
  const ctx = makeClient();
  const boxes: Box[] = [];
  const flags: any[] = [];
  const finished = { done: false, summary: "" };
  const padWrapped: string[] = [];
  const log: any[] = [];
  const usages: Usage[] = [];
  let startingNote = "";
  if (scenario === "resume" || scenario === "fill-open") {
    // Fair resume-pack: a non-fragile box already holds some assigned items.
    // The validator must reject re-assigning those items, or putting a fragile
    // item in this non-fragile box. We do not script a fake rejection.
    const already = packable.filter((i) => !i.fragile).slice(0, 2);
    if (already.length < 2 || !packable.some((i) => i.fragile)) {
      throw new Error("pack resume: need at least two non-fragile items and one fragile item");
    }
    boxes.push({ box_id: "box-standard-1", size: "large", fragile: false, items: already.map((i) => i.id) });
    if (scenario === "fill-open") {
      startingNote = `This room is mid-pack. box-standard-1 already exists (large, non-fragile) and already holds: ${already.map((i) => i.id).join(", ")}. Prefer filling the already-open box before creating a new one, which is how a crew works when one carton is already open. The tool checker will reject any move that breaks the packing rules (an item can be in only one box; a box holds at most 12 items; a fragile item must not go in a non-fragile box). If a tool rejects a move, repair and continue.`;
    } else {
      startingNote = `This room is mid-pack. box-standard-1 already exists (large, non-fragile) and already holds: ${already.map((i) => i.id).join(", ")}. Do not assign those items again. Use the existing box when the rules allow. Create a new box only when the rules require it (a fragile item must not go in a non-fragile box).`;
    }
    console.log(`pack-${scenario} starting state: box-standard-1 already holds ${already.map((i) => i.id).join(", ")}`);
  }
  const practiceNote =
    "Pack these draft inventory lines for Living room. They still need human approval before a box is final. Carton-ok items (lamps, vases, clocks, kettles, keyboards, and similar small contents) go in boxes; fragile carton items go in fragile boxes. Large furniture (couch, sofa bed, bed, piano, table, chest of drawers, cabinetry, refrigerator, washing machine, oven) must be pad-wrapped and moved — not packed in a carton. You must call the tools to place every item: assign_item_to_box for carton-ok items, pad_wrap_item for large furniture. Do not stop after writing a plan in text. If a tool rejects a move, repair and continue. Finish only with write_room_summary after every item is in a box or pad-wrapped.";
  const promptText =
    scenario === "practice"
      ? `${practiceNote}\nItems:\n${JSON.stringify(packable, null, 2)}\nUse only the provided tools.`
      : scenario === "resume" || scenario === "fill-open"
      ? `${startingNote}\nContinue packing these draft inventory lines for Living room. They still need human approval before a box is final.\nItems:\n${JSON.stringify(packable, null, 2)}\nUse only the provided tools. Put every remaining item in exactly one box or pad-wrap it if it is large furniture. Fragile carton items go in fragile boxes. If a tool rejects a move, repair and continue. Finish with write_room_summary.`
      : `Pack these draft inventory lines for Living room. They still need human approval before a box is final.\nItems:\n${JSON.stringify(packable, null, 2)}\nUse only the provided tools. Put carton-ok items in boxes. Pad-wrap large furniture instead of boxing it. Fragile carton items go in fragile boxes. If you try an invalid move, the tool will reject it; repair and continue. Finish with write_room_summary.`;
  let input: any[] = [
    {
      role: "user",
      content: [
        {
          type: "input_text",
          text: promptText,
        },
      ],
    },
  ];
  for (let turn = 0; turn < (scenario === "practice" ? 16 : 12) && !finished.done; turn++) {
    let retriesUsed = 0;
    let res: Awaited<ReturnType<typeof ctx.client.respond>>;
    while (true) {
    spendGuard(ctx.ledger);
    const req: EmberRequest = {
      feature: "pack_agent",
      promptFile: PACK_PROMPT,
      input,
      reasoningEffort: "low",
      maxOutputTokens: PACK_MAX_OUTPUT_TOKENS,
      tools: PACK_TOOLS,
    };
    res = await ctx.client.respond(req);
    usages.push(res.usage);
    const last = ctx.ledger.entries().at(-1);
    if (last?.usage_missing || last?.send_failed) throw new Error("pack: usage_missing or send_failed; stopping.");
    const action = packTurnAction(res.truncated, retriesUsed);
    if (action === "retry") {
      log.push({
        turn,
        note: "truncated_output_retry",
        retriesUsed,
        output_tokens: res.usage.output_tokens,
        max_output_tokens: PACK_MAX_OUTPUT_TOKENS,
      });
      retriesUsed += 1;
      continue;
    }
    if (action === "fail") {
      log.push({
        turn,
        note: "truncated_output_failed",
        retriesUsed,
        text: res.text,
        output_tokens: res.usage.output_tokens,
        max_output_tokens: PACK_MAX_OUTPUT_TOKENS,
      });
      throw new Error("pack: response was cut off at the output-token limit after retries; not treating a truncated answer as the end of the tool loop.");
    }
    break;
    }
    let calls: { call_id: string; name: string; arguments: any }[] = extractToolCalls((res as { raw?: unknown }).raw);
    if (calls.length === 0) {
      try {
        const parsed = parseJsonObject(res.text || "{}");
        if (Array.isArray(parsed)) {
          calls = parsed.map((c, i) => ({ call_id: `t${turn}-${i}`, name: c.name || c.tool, arguments: c.arguments || c.args || {} }));
        } else if (parsed && parsed.tool) {
          calls = [{ call_id: `t${turn}-0`, name: parsed.tool, arguments: parsed.args || parsed.arguments || {} }];
        } else if (parsed && Array.isArray(parsed.calls)) {
          calls = parsed.calls.map((c: any, i: number) => ({ call_id: `t${turn}-${i}`, name: c.name || c.tool, arguments: c.arguments || c.args || {} }));
        }
      } catch {
        calls = [];
      }
    }
    if (calls.length === 0) {
      log.push({ turn, text: res.text, note: "no tool calls parsed" });
      const boxedIds = new Set(boxes.flatMap((b) => b.items));
      const remaining = packable.filter((i) => !boxedIds.has(i.id) && !padWrapped.includes(i.id));
      if (finished.done || remaining.length === 0) break;
      input = [
        ...input,
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: `No tool calls were received. A text plan does not place items. Remaining items: ${remaining.map((i) => `${i.id} (${i.category}, carton_ok=${i.carton_ok})`).join(", ")}. Call assign_item_to_box for carton-ok items and pad_wrap_item for large furniture, then write_room_summary.`,
            },
          ],
        },
      ];
      continue;
    }
    const results: string[] = [];
    for (const c of calls) {
      const result = execPackTool(c.name, c.arguments, packable, boxes, flags, finished, padWrapped);
      log.push({ turn, tool: c.name, args: c.arguments, result });
      results.push(`${c.name} ${JSON.stringify(c.arguments)} -> ${result}`);
    }
    input = [
      ...input,
      {
        role: "user",
        content: [
          { type: "input_text", text: `Tool results (deterministic checks applied):\n${results.join("\n")}` },
        ],
      },
    ];
  }
  const rejections = log.filter((l) => String(l.result || "").startsWith("rejected"));
  const repaired = rejections.map((r) => {
    const later = log.filter((l) => l.turn > r.turn && l.tool === r.tool);
    return { rejected: r, later_same_tool: later.length };
  });
  const outPath = scenario === "fresh" ? `${RUNS}/pack.json` : `${RUNS}/pack-${scenario}.json`;
  writeJson(outPath, {
    model: EMBER_MODEL,
    scenario,
    items: packable,
    boxes,
    padWrapped,
    flags,
    finished,
    log,
    rejections,
    startingNote: startingNote || null,
    note: "Boxes are not final until a person approves them. Large furniture is pad-wrapped and moved, not boxed.",
    pack_max_output_tokens: PACK_MAX_OUTPUT_TOKENS,
  });
  printSpend(ctx.ledger, scenario === "fresh" ? "pack" : `pack-${scenario}`, usages);
  console.log(`pack scenario=${scenario} turns=${log.length} boxes=${boxes.length} padWrapped=${padWrapped.length} finished=${finished.done} rejections=${rejections.length} file=${outPath}`);
}

function cmdStatus() {
  const settings = readSettings();
  const ledger = new Ledger(settings.ledgerPath);
  const entries = ledger.entries();
  const usages: Usage[] = entries.map((e) => ({
    input_tokens: e.input_tokens,
    cached_tokens: e.cached_tokens,
    output_tokens: e.output_tokens,
    reasoning_tokens: e.reasoning_tokens,
  }));
  const measured = usages.reduce((s, u) => s + measuredCost(u), 0);
  const flags = {
    usage_missing: entries.filter((e) => e.usage_missing).length,
    usage_suspect: entries.filter((e) => e.usage_suspect).length,
    send_failed: entries.filter((e) => e.send_failed).length,
  };
  mkdirSync(EXPORTS, { recursive: true });
  const header = "time,feature,model,reasoning_effort,input_tokens,cached_tokens,output_tokens,reasoning_tokens,cost_usd,reserved_usd,prompt_file,prompt_sha256,response_id,usage_missing,usage_suspect,send_failed";
  const rows = entries.map((e) =>
    [
      e.time,
      e.feature,
      e.model,
      e.reasoning_effort,
      e.input_tokens,
      e.cached_tokens,
      e.output_tokens,
      e.reasoning_tokens,
      e.cost_usd,
      e.reserved_usd ?? "",
      e.prompt_file,
      e.prompt_sha256,
      e.response_id,
      e.usage_missing ? 1 : 0,
      e.usage_suspect ? 1 : 0,
      e.send_failed ? 1 : 0,
    ].join(","),
  );
  writeFileSync(`${EXPORTS}/ledger.csv`, header + "\n" + rows.join("\n") + "\n");
  const summary = {
    model: EMBER_MODEL,
    api_base: DEFAULT_API_BASE,
    calls: entries.length,
    ledger_floor_usd: ledger.totalUsd(),
    measured_usd_from_usage: measured,
    hard_stop_usd: HARD_STOP_USD,
    spend_alert_usd: SPEND_ALERT_USD,
    live_demo_cap_usd: LIVE_DEMO_CAP_USD,
    flags,
    features: Object.fromEntries(
      [...new Set(entries.map((e) => e.feature))].map((f) => [f, entries.filter((e) => e.feature === f).length]),
    ),
  };
  writeJson(`${EXPORTS}/summary.json`, summary);
  printSpend(ledger, "status", usages);
  console.log(`status calls=${entries.length} flags=${JSON.stringify(flags)} export=${EXPORTS}/ledger.csv`);
  if (entries.some((e) => e.model !== EMBER_MODEL)) throw new Error("status: a ledger row is not muse-ember-1.0");
}

async function main() {
  const cmd = process.argv[2] || "status";
  try {
    if (cmd === "calibrate") await cmdCalibrate();
    else if (cmd === "tune") await cmdTune();
    else if (cmd === "selfcheck") await cmdSelfcheck();
    else if (cmd === "pack") await cmdPack("fresh");
    else if (cmd === "pack-resume") await cmdPack("resume");
    else if (cmd === "pack-fill-open") await cmdPack("fill-open");
    else if (cmd === "pack-practice") await cmdPack("practice");
    else if (cmd === "damage") await cmdDamage();
    else if (cmd === "holdout") await cmdHoldout();
    else if (cmd === "scale") await cmdScale();
    else if (cmd === "status") cmdStatus();
    else {
      console.error(`unknown command ${cmd}`);
      process.exitCode = 2;
    }
  } catch (e) {
    const msg = redact(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
    console.error(msg);
    process.exitCode = 1;
  }
}

await main();
