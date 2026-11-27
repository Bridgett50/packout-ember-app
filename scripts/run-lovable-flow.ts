// Recorded muse-ember-1.0 room-scan and packout-day compare on licensed CC BY stills.
// This-run measured cap $0.25. Stop immediately on a billing error. $6 hard stop still applies.
// Never prints secrets. Does not rewrite data/gate2-run/summary.json.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { EmberClient, LiveCallsDisabledError, type EmberRequest } from "../server/ember-client.ts";
import { Ledger, BudgetExceededError } from "../server/ledger.ts";
import { costUsd, type Usage } from "../server/pricing.ts";
import {
  readSettings,
  EMBER_MODEL,
  DEFAULT_API_BASE,
  HARD_STOP_USD,
  PHOTO_MAX_PX,
} from "../server/config.ts";
import { roomScanSchema } from "../server/materials-takeoff.ts";
import { packoutDaySchema } from "../server/packout-match.ts";

const ROOT = process.cwd();
const THIS_RUN_CAP_USD = 0.25;
const ROOM_SCAN_PROMPT = "prompts/room-scan-materials.md";
const PACKOUT_PROMPT = "prompts/packout-day-match.md";
const OUT = "data/gate2-run/lovable-flow-results.json";
const MAX_OUTPUT_TOKENS = 2000;

const ROOM_SCAN_PHOTOS = [
  { room: "Kitchen", file: "photos/openimages/1c638bccdd166c99.jpg" },
  { room: "Kitchen", file: "photos/openimages/fcecb8614f1b8c70.jpg" },
  { room: "Living room", file: "photos/openimages/e916dd0b766b2f40.jpg" },
  { room: "Living room", file: "photos/openimages/0c9b2fa4f623f229.jpg" },
  { room: "Bedroom", file: "photos/openimages/6c582f286b611dbb.jpg" },
  { room: "Bedroom", file: "photos/openimages/15f0965b63397a40.jpg" },
  { room: "Office", file: "photos/openimages/571e87b93aecab33.jpg" },
  { room: "Laundry", file: "photos/openimages/80a17b76041f644e.jpg" },
] as const;

const PACKOUT_PAIRS = [
  {
    room: "Living room",
    inspection: "photos/openimages/e916dd0b766b2f40.jpg",
    packout: "photos/openimages/571e87b93aecab33.jpg",
  },
  {
    room: "Bedroom",
    inspection: "photos/openimages/6c582f286b611dbb.jpg",
    packout: "photos/openimages/15f0965b63397a40.jpg",
  },
  {
    room: "Kitchen",
    inspection: "photos/openimages/1c638bccdd166c99.jpg",
    packout: "photos/damaged/8305411748.jpg",
  },
] as const;

function redact(s: string): string {
  const key = process.env.MODEL_API_KEY || "";
  return key && s.includes(key) ? s.replaceAll(key, "[redacted]") : s;
}

async function photoToDataUrl(file: string): Promise<string> {
  const buf = await sharp(readFileSync(join(ROOT, file)))
    .rotate()
    .resize({ width: PHOTO_MAX_PX, height: PHOTO_MAX_PX, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
  return `data:image/jpeg;base64,${buf.toString("base64")}`;
}

function parseJsonObject(text: string): unknown {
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

function isBillingHalt(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b401\b|\b402\b|billing/i.test(msg);
}

function makeClient(): { client: EmberClient; ledger: Ledger } {
  const settings = readSettings();
  if (settings.apiBase !== DEFAULT_API_BASE) {
    throw new Error("Refused: MODEL_API_BASE must be the Meta Model API base.");
  }
  if (EMBER_MODEL !== "muse-ember-1.0") throw new Error("Refused: EMBER_MODEL must equal muse-ember-1.0");
  if (settings.mode !== "private") {
    throw new LiveCallsDisabledError(`APP_MODE must be private for this recorded flow (got ${settings.mode}).`);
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

function writeOut(value: unknown) {
  mkdirSync(dirname(join(ROOT, OUT)), { recursive: true });
  writeFileSync(join(ROOT, OUT), JSON.stringify(value, null, 2) + "\n");
}

async function main() {
  const { client, ledger } = makeClient();
  const floorBefore = ledger.totalUsd();
  const pending = ledger.pendingUsd();
  console.log(
    `lovable-flow precheck: ledger_floor_usd=${floorBefore.toFixed(6)} pending_usd=${pending.toFixed(6)} this_run_cap_usd=${THIS_RUN_CAP_USD.toFixed(2)} hard_stop_usd=${HARD_STOP_USD.toFixed(2)}`,
  );
  if (floorBefore + pending >= HARD_STOP_USD) {
    throw new BudgetExceededError(`Hard stop: ledger floor would reach $${HARD_STOP_USD.toFixed(2)}.`);
  }

  const usages: Usage[] = [];
  const calls: Record<string, unknown>[] = [];
  let measured = 0;
  const startedAt = new Date().toISOString();

  const recordCall = (feature: string, res: { id: string; text: string; usage: Usage; truncated: boolean }, parsed: unknown) => {
    const cost = costUsd(res.usage);
    measured += cost;
    usages.push(res.usage);
    calls.push({
      feature,
      response_id: res.id,
      truncated: res.truncated,
      usage: res.usage,
      measured_usd: cost,
      parsed,
      text: res.text,
    });
    console.log(
      `${feature}: measured_usd=${cost.toFixed(6)} this_run_measured_usd=${measured.toFixed(6)} tokens input=${res.usage.input_tokens} output=${res.usage.output_tokens} truncated=${res.truncated}`,
    );
    if (measured > THIS_RUN_CAP_USD) {
      throw new BudgetExceededError(
        `This-run measured cap: $${measured.toFixed(6)} would exceed $${THIS_RUN_CAP_USD.toFixed(2)}.`,
      );
    }
  };

  try {
    const scanUrls = await Promise.all(ROOM_SCAN_PHOTOS.map((p) => photoToDataUrl(p.file)));
    const scanList = ROOM_SCAN_PHOTOS.map((p, i) => `${i}: room=${p.room} file=${p.file}`).join("\n");
    const scanReq: EmberRequest = {
      feature: "room-scan-materials",
      promptFile: ROOM_SCAN_PROMPT,
      input: [
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: `Draft one room-scan record for each of these rooms: Kitchen, Living room, Bedroom, Office, Laundry. Combine stills that share a room. photo_index is the 0-based order below.\nPhotos:\n${scanList}`,
            },
            ...scanUrls.map((image_url) => ({ type: "input_image", image_url })),
          ],
        },
      ],
      reasoningEffort: "minimal",
      jsonSchema: roomScanSchema as unknown as { name: string; schema: object },
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    };
    const scanRes = await client.respond(scanReq);
    const scanParsed = parseJsonObject(scanRes.text);
    recordCall("room-scan-materials", scanRes, scanParsed);

    if (measured >= THIS_RUN_CAP_USD) {
      throw new BudgetExceededError(`This-run measured cap already reached after the room-scan call.`);
    }

    const pairUrls: string[] = [];
    const pairLines: string[] = [];
    for (const [i, pair] of PACKOUT_PAIRS.entries()) {
      pairUrls.push(await photoToDataUrl(pair.inspection), await photoToDataUrl(pair.packout));
      pairLines.push(
        `${i}: room=${pair.room} inspection=${pair.inspection} packout=${pair.packout} (two stills follow, inspection then packout-day)`,
      );
    }
    const matchReq: EmberRequest = {
      feature: "packout-day-match",
      promptFile: PACKOUT_PROMPT,
      input: [
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: `Flag each numbered pair. pair_index matches the list below.\nPairs:\n${pairLines.join("\n")}`,
            },
            ...pairUrls.map((image_url) => ({ type: "input_image", image_url })),
          ],
        },
      ],
      reasoningEffort: "minimal",
      jsonSchema: packoutDaySchema as unknown as { name: string; schema: object },
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    };
    const matchRes = await client.respond(matchReq);
    const matchParsed = parseJsonObject(matchRes.text);
    recordCall("packout-day-match", matchRes, matchParsed);
  } catch (err) {
    const message = redact(err instanceof Error ? err.message : String(err));
    const billing = isBillingHalt(err);
    const out = {
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      ok: false,
      billing_halt: billing,
      error: message,
      this_run_cap_usd: THIS_RUN_CAP_USD,
      hard_stop_usd: HARD_STOP_USD,
      ledger_floor_usd_before: floorBefore,
      ledger_floor_usd_after: ledger.totalUsd(),
      measured_usd_from_usage: measured,
      room_scan_photos: ROOM_SCAN_PHOTOS,
      packout_pairs: PACKOUT_PAIRS,
      calls,
    };
    writeOut(out);
    if (billing) {
      console.error(`BILLING HALT: ${message}. Stopped. Results written to ${OUT}.`);
      process.exit(2);
    }
    console.error(`lovable-flow failed: ${message}. Results written to ${OUT}.`);
    process.exit(1);
  }

  const out = {
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    ok: true,
    billing_halt: false,
    this_run_cap_usd: THIS_RUN_CAP_USD,
    hard_stop_usd: HARD_STOP_USD,
    ledger_floor_usd_before: floorBefore,
    ledger_floor_usd_after: ledger.totalUsd(),
    measured_usd_from_usage: measured,
    model: EMBER_MODEL,
    room_scan_photos: ROOM_SCAN_PHOTOS,
    packout_pairs: PACKOUT_PAIRS,
    calls,
  };
  writeOut(out);
  console.log(
    `lovable-flow done: ok=true this_run measured_usd=${measured.toFixed(6)} ledger_floor_after=${ledger.totalUsd().toFixed(6)} wrote ${OUT}`,
  );
}

main().catch((err) => {
  console.error(redact(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
