// One recorded muse-ember-1.0 packout-day compare on two tune-set bedroom stills.
// This-run measured cap $0.25. Stop immediately on a billing error. $6 hard stop still applies.
// Never prints secrets. Does not rewrite the official 149-row export by itself.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { readFileSync } from "node:fs";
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
import { packoutDaySchema } from "../server/packout-match.ts";

const ROOT = process.cwd();
const THIS_RUN_CAP_USD = 0.25;
const PACKOUT_PROMPT = "prompts/packout-day-match.md";
const OUT = "data/gate2-run/same-room-packout-day-results.json";
const MAX_OUTPUT_TOKENS = 2000;

const PAIR = {
  room: "Bedroom",
  inspection: "photos/openimages/6c582f286b611dbb.jpg",
  packout: "photos/openimages/50c91362e9bc580f.jpg",
  inspection_id: "6c582f286b611dbb",
  packout_id: "50c91362e9bc580f",
  note: "Two licensed CC BY 2.0 tune-set stills of bedroom beds with dark headboards, standing in for a same-room-type packout-day compare. They are not two visits to the fictional loss address or the same real house. Neither image_id is in the holdout split.",
} as const;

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

async function main() {
  const { client, ledger } = makeClient();
  const floorBefore = ledger.totalUsd();
  const pending = ledger.pendingUsd();
  console.log(
    `same-room packout-day precheck: ledger_floor_usd=${floorBefore.toFixed(6)} pending_usd=${pending.toFixed(6)} this_run_cap_usd=${THIS_RUN_CAP_USD.toFixed(2)} hard_stop_usd=${HARD_STOP_USD.toFixed(2)}`,
  );
  if (floorBefore + pending >= HARD_STOP_USD) {
    throw new BudgetExceededError(`Hard stop: ledger floor would reach $${HARD_STOP_USD.toFixed(2)}.`);
  }

  const startedAt = new Date().toISOString();
  try {
    const inspectionUrl = await photoToDataUrl(PAIR.inspection);
    const packoutUrl = await photoToDataUrl(PAIR.packout);
    const matchReq: EmberRequest = {
      feature: "packout-day-match",
      promptFile: PACKOUT_PROMPT,
      input: [
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: `Flag each numbered pair. pair_index matches the list below.\nPairs:\n0: room=${PAIR.room} inspection=${PAIR.inspection} packout=${PAIR.packout} (two stills follow, inspection then packout-day)`,
            },
            { type: "input_image", image_url: inspectionUrl },
            { type: "input_image", image_url: packoutUrl },
          ],
        },
      ],
      reasoningEffort: "minimal",
      jsonSchema: packoutDaySchema as unknown as { name: string; schema: object },
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    };
    const matchRes = await client.respond(matchReq);
    const parsed = parseJsonObject(matchRes.text);
    const cost = costUsd(matchRes.usage);
    console.log(
      `packout-day-match: response_id=${matchRes.id} measured_usd=${cost.toFixed(6)} tokens input=${matchRes.usage.input_tokens} output=${matchRes.usage.output_tokens} truncated=${matchRes.truncated}`,
    );
    if (cost > THIS_RUN_CAP_USD) {
      throw new BudgetExceededError(
        `This-run measured cap: $${cost.toFixed(6)} would exceed $${THIS_RUN_CAP_USD.toFixed(2)}.`,
      );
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
      measured_usd_from_usage: cost,
      model: EMBER_MODEL,
      schema_note: "This call used the current packout-day schema, which includes different_room_check_pairing. The earlier recorded call resp_6b09eba17407046286cf437f was answered under the four-flag schema that did not include that flag.",
      pair: PAIR,
      call: {
        feature: "packout-day-match",
        response_id: matchRes.id,
        truncated: matchRes.truncated,
        usage: matchRes.usage,
        measured_usd: cost,
        parsed,
        text: matchRes.text,
      },
    };
    mkdirSync(dirname(join(ROOT, OUT)), { recursive: true });
    writeFileSync(join(ROOT, OUT), JSON.stringify(out, null, 2) + "\n");
    console.log(`wrote ${OUT}`);
  } catch (err) {
    const message = redact(err instanceof Error ? err.message : String(err));
    const billing = isBillingHalt(err);
    const out = {
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      ok: false,
      billing_halt: billing,
      this_run_cap_usd: THIS_RUN_CAP_USD,
      hard_stop_usd: HARD_STOP_USD,
      ledger_floor_usd_before: floorBefore,
      ledger_floor_usd_after: ledger.totalUsd(),
      measured_usd_from_usage: 0,
      model: EMBER_MODEL,
      pair: PAIR,
      error: message,
    };
    mkdirSync(dirname(join(ROOT, OUT)), { recursive: true });
    writeFileSync(join(ROOT, OUT), JSON.stringify(out, null, 2) + "\n");
    console.error(billing ? `BILLING HALT: ${message}` : message);
    process.exitCode = 1;
  }
}

main();
