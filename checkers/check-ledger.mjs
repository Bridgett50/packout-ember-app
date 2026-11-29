// R2/R3/R14: spend cap, zero live calls before Go, trace schema. Read-only.
import { read, readResolved, existsResolved, report } from "./lib.mjs";

const problems = [];
const notes = [];
const gate = JSON.parse(read("checkers/gate.json"));
const FIELDS = ["time", "feature", "model", "reasoning_effort", "input_tokens", "cached_tokens", "output_tokens", "reasoning_tokens", "cost_usd", "prompt_file", "prompt_sha256", "response_id"];
const ledgerPath = process.env.LEDGER_PATH || "trace/ledger.jsonl";

let entries = [];
if (existsResolved(ledgerPath)) {
  entries = readResolved(ledgerPath).split("\n").filter(Boolean).map((l, i) => {
    try { return JSON.parse(l); } catch { problems.push(`ledger line ${i + 1} is not JSON`); return null; }
  }).filter(Boolean);
}
entries.forEach((e, i) => {
  for (const k of FIELDS) if (!(k in e)) problems.push(`ledger line ${i + 1} missing ${k}`);
  if (e.model !== "muse-ember-1.0") problems.push(`ledger line ${i + 1} model ${e.model}`);
});
const total = entries.reduce((s, e) => s + (Number(e.cost_usd) || 0), 0);
notes.push(`ledger path: ${ledgerPath}, ledger entries: ${entries.length}, cost_usd total (reserved price) $${total.toFixed(6)}`);
if (!gate.liveCallsAllowed && entries.length > 0) problems.push(`gate ${gate.gate} allows no live calls, but the ledger has ${entries.length}`);
if (total > 6) problems.push(`ledger total $${total.toFixed(4)} exceeds the $6.00 hard stop`);

// The committed recorded-call export (data/gate2-run/ledger.csv) is reported too, so "$0 live" is not
// mistaken for "$0 ever": it lists the earlier recorded Muse Ember calls and what they cost.
const recordedPath = "data/gate2-run/ledger.csv";
if (existsResolved(recordedPath)) {
  const [head, ...rows] = readResolved(recordedPath).split("\n").filter(Boolean);
  const cols = head.split(",");
  const mi = cols.indexOf("measured_usd_from_usage");
  const mo = cols.indexOf("model");
  let measured = 0;
  rows.forEach((r, i) => {
    const c = r.split(",");
    if (c[mo] !== "muse-ember-1.0") problems.push(`${recordedPath} row ${i + 2} model ${c[mo]}`);
    measured += Number(c[mi]) || 0;
  });
  notes.push(`recorded earlier calls in ${recordedPath}: ${rows.length} rows, all muse-ember-1.0, measured $${measured.toFixed(6)} (not live; replayed)`);
}

const cfg = read("server/config.ts");
if (!/HARD_STOP_USD\s*=\s*6(\.0+)?\b/.test(cfg)) problems.push("server/config.ts HARD_STOP_USD is not 6.00");
if (!/LIVE_DEMO_CAP_USD\s*=\s*0\.5\b/.test(cfg)) problems.push("server/config.ts LIVE_DEMO_CAP_USD is not 0.50");
if (!/SPEND_ALERT_USD\s*=\s*5(\.0+)?\b/.test(cfg)) problems.push("server/config.ts SPEND_ALERT_USD is not 5.00");
if (!/EMBER_MODEL\s*=\s*"muse-ember-1\.0"/.test(cfg)) problems.push("server/config.ts EMBER_MODEL is not muse-ember-1.0");
const envEx = read(".env.example");
if (!/^EMBER_LIVE_ENABLED=no$/m.test(envEx)) problems.push(".env.example must default EMBER_LIVE_ENABLED=no");
if (!/^APP_MODE=replay$/m.test(envEx)) problems.push(".env.example must default APP_MODE=replay");
report("check-ledger (R2/R3/R14 spend, zero live calls, trace schema)", problems, notes);
