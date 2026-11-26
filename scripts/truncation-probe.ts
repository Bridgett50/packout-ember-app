// One deliberate live muse-ember-1.0 call with a tiny output limit,
// to record the raw cut-off signal Meta actually sends. Uses the normal
// EmberClient and ledger. Never prints secrets or Authorization headers.
import { readFileSync, writeFileSync } from "node:fs";
import { EmberClient, type EmberRequest, LiveCallsDisabledError } from "../server/ember-client.ts";
import { Ledger, BudgetExceededError } from "../server/ledger.ts";
import { EMBER_MODEL, HARD_STOP_USD, SPEND_ALERT_USD, DEFAULT_API_BASE, readSettings } from "../server/config.ts";
import { costUsd, type Usage } from "../server/pricing.ts";

const PROMPT_FILE = "prompts/truncation-probe.md";
const OUT = "data/gate2-run/truncation-probe.json";
const LEDGER_EXPORT = "data/gate2-run/ledger.csv";
const SUMMARY_EXPORT = "data/gate2-run/summary.json";
const MAX_OUTPUT_TOKENS = 20;
const FEATURE = "truncation_probe";

function redact(s: string, key?: string): string {
  let out = s.replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]");
  if (key) out = out.split(key).join("[REDACTED]");
  return out;
}

function stripSecrets(value: unknown, key?: string): unknown {
  if (typeof value === "string") return redact(value, key);
  if (Array.isArray(value)) return value.map((v) => stripSecrets(v, key));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/^(authorization|api_key|apiKey|headers|cookie|set-cookie)$/i.test(k)) continue;
      out[k] = stripSecrets(v, key);
    }
    return out;
  }
  return value;
}

function assertClean(label: string, text: string, key?: string) {
  if (key && text.includes(key)) throw new Error(`${label}: refused to write; secret material would be included`);
  if (/Bearer\s+\S+/i.test(text) && !/Bearer \[REDACTED\]/.test(text)) {
    throw new Error(`${label}: refused to write; an Authorization header would be included`);
  }
  if (/data:image\//i.test(text)) throw new Error(`${label}: refused to write; a data URL would be included`);
}

function pickSignals(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object") return { raw_type: raw === null ? "null" : typeof raw };
  const j = raw as Record<string, any>;
  const observed: Record<string, unknown> = {};
  for (const k of ["id", "status", "finish_reason", "stop_reason", "incomplete_details", "incomplete", "output_text"]) {
    if (j[k] !== undefined) observed[k] = j[k];
  }
  if (j.usage && typeof j.usage === "object") {
    observed.usage = {
      input_tokens: j.usage.input_tokens,
      output_tokens: j.usage.output_tokens,
      input_tokens_details: j.usage.input_tokens_details,
      output_tokens_details: j.usage.output_tokens_details,
    };
  }
  if (Array.isArray(j.choices)) {
    observed.choices = j.choices.map((c: any) => ({
      finish_reason: c?.finish_reason,
      stop_reason: c?.stop_reason,
      native_finish_reason: c?.native_finish_reason,
    }));
  }
  if (Array.isArray(j.output)) {
    observed.output = j.output.map((o: any) => ({
      type: o?.type,
      status: o?.status,
      finish_reason: o?.finish_reason,
      stop_reason: o?.stop_reason,
      incomplete_details: o?.incomplete_details,
    }));
  }
  return observed;
}

function exportLedger(ledgerPath: string) {
  const entries = readFileSync(ledgerPath, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const header =
    "time,feature,model,reasoning_effort,input_tokens,cached_tokens,output_tokens,reasoning_tokens,cost_usd,reserved_usd,measured_usd_from_usage,prompt_file,prompt_sha256,response_id,usage_missing,usage_suspect,send_failed";
  const rows = entries.map((e: any) => {
    const usage: Usage = {
      input_tokens: e.input_tokens || 0,
      cached_tokens: e.cached_tokens || 0,
      output_tokens: e.output_tokens || 0,
      reasoning_tokens: e.reasoning_tokens || 0,
    };
    const measured = e.input_tokens || e.output_tokens ? costUsd(usage) : 0;
    return [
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
      measured,
      e.prompt_file,
      e.prompt_sha256,
      e.response_id,
      e.usage_missing ? 1 : 0,
      e.usage_suspect ? 1 : 0,
      e.send_failed ? 1 : 0,
    ].join(",");
  });
  const csv = header + "\n" + rows.join("\n") + "\n";
  assertClean(LEDGER_EXPORT, csv);
  writeFileSync(LEDGER_EXPORT, csv);
  const usages: Usage[] = entries.map((e: any) => ({
    input_tokens: e.input_tokens || 0,
    cached_tokens: e.cached_tokens || 0,
    output_tokens: e.output_tokens || 0,
    reasoning_tokens: e.reasoning_tokens || 0,
  }));
  const measuredTotal = usages.reduce((s, u) => s + (u.input_tokens || u.output_tokens ? costUsd(u) : 0), 0);
  const floorTotal = entries.reduce((s: number, e: any) => s + (e.cost_usd || 0), 0);
  const summary = {
    model: "muse-ember-1.0",
    api_base: "https://api.meta.ai/v1",
    calls: entries.length,
    ledger_floor_usd: floorTotal,
    measured_usd_from_usage: measuredTotal,
    hard_stop_usd: 6,
    spend_alert_usd: 5,
    flags: {
      usage_missing: entries.filter((e: any) => e.usage_missing).length,
      usage_suspect: entries.filter((e: any) => e.usage_suspect).length,
      send_failed: entries.filter((e: any) => e.send_failed).length,
    },
    features: Object.fromEntries(
      [...new Set(entries.map((e: any) => e.feature))].map((f) => [f, entries.filter((e: any) => e.feature === f).length]),
    ),
    tokens: usages.reduce(
      (s, u) => ({
        input_tokens: s.input_tokens + u.input_tokens,
        cached_tokens: s.cached_tokens + u.cached_tokens,
        output_tokens: s.output_tokens + u.output_tokens,
        reasoning_tokens: s.reasoning_tokens + u.reasoning_tokens,
      }),
      { input_tokens: 0, cached_tokens: 0, output_tokens: 0, reasoning_tokens: 0 },
    ),
    note: "cost_usd in ledger.csv is the reservation-floor charge (max(reservation, computed)). measured_usd_from_usage uses Meta published rates on returned usage and is the figure to use for unit cost. The local trace/ledger.jsonl is gitignored; this folder is the auditable export.",
  };
  const summaryText = JSON.stringify(summary, null, 2) + "\n";
  assertClean(SUMMARY_EXPORT, summaryText);
  writeFileSync(SUMMARY_EXPORT, summaryText);
  return { calls: entries.length, floorTotal, measuredTotal };
}

function makeClient() {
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
  return { client, ledger, ledgerPath: settings.ledgerPath };
}

async function main() {
  const key = process.env.MODEL_API_KEY;
  const { client, ledger, ledgerPath } = makeClient();
  const spent = ledger.totalUsd();
  const pending = ledger.pendingUsd();
  if (spent + pending >= SPEND_ALERT_USD) {
    throw new BudgetExceededError(`Spend alert: ledger $${spent.toFixed(4)} would reach the $${SPEND_ALERT_USD.toFixed(2)} alert.`);
  }
  if (spent + pending >= HARD_STOP_USD) {
    throw new BudgetExceededError(`Hard stop: ledger $${spent.toFixed(4)} would reach $${HARD_STOP_USD.toFixed(2)}.`);
  }
  console.log(`truncation-probe: model=${EMBER_MODEL} base=${DEFAULT_API_BASE} max_output_tokens=${MAX_OUTPUT_TOKENS} effort=minimal ledger_floor_before=${spent.toFixed(6)}`);

  const req: EmberRequest = {
    feature: FEATURE,
    promptFile: PROMPT_FILE,
    input: [
      {
        role: "user",
        content: [
          {
            type: "input_text",
            text: "Write the full packing plan now. Include at least twenty numbered steps and a short closing paragraph. Do not summarize.",
          },
        ],
      },
    ],
    reasoningEffort: "minimal",
    maxOutputTokens: MAX_OUTPUT_TOKENS,
  };

  const record: Record<string, unknown> = {
    kind: "truncation_probe",
    model: EMBER_MODEL,
    api_base: DEFAULT_API_BASE,
    max_output_tokens: MAX_OUTPUT_TOKENS,
    feature: FEATURE,
    prompt_file: PROMPT_FILE,
    reasoning_effort: "minimal",
    time: new Date().toISOString(),
  };

  try {
    const res = await client.respond(req);
    const raw = stripSecrets(res.raw, key);
    const observed = pickSignals(raw);
    record.time = new Date().toISOString();
    record.response_id = res.id;
    record.usage = res.usage;
    record.detector_isTruncatedResponse = res.truncated;
    record.outcome = res.truncated ? "truncated" : "completed";
    record.observed_signals = observed;
    record.output_text_preview = typeof res.text === "string" ? res.text.slice(0, 240) : "";
    record.raw = raw;
    console.log(`outcome=${record.outcome} detector_isTruncatedResponse=${res.truncated} response_id=${res.id}`);
    console.log(`observed_signals=${JSON.stringify(observed)}`);
    console.log(`usage input=${res.usage.input_tokens} cached=${res.usage.cached_tokens} output=${res.usage.output_tokens} reasoning=${res.usage.reasoning_tokens}`);
  } catch (e) {
    const message = redact(e instanceof Error ? e.message : String(e), key);
    record.outcome = "error";
    record.detector_isTruncatedResponse = false;
    record.error = message;
    record.raw = null;
    console.log(`outcome=error detector_isTruncatedResponse=false`);
    console.log(`error=${message.slice(0, 500)}`);
  }

  const text = JSON.stringify(record, null, 2) + "\n";
  assertClean(OUT, text, key);
  writeFileSync(OUT, text);
  const totals = exportLedger(ledgerPath);
  console.log(`wrote ${OUT}`);
  console.log(`ledger export calls=${totals.calls} floor=${totals.floorTotal} measured=${totals.measuredTotal} ledger_floor_after=${ledger.totalUsd().toFixed(6)}`);
}

main().catch((e) => {
  const key = process.env.MODEL_API_KEY;
  console.error(redact(e instanceof Error ? e.message : String(e), key).slice(0, 500));
  process.exit(1);
});
