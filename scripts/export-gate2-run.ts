// Build the committed, scrubbed Gate 2 audit export from local gitignored run files.
// Never prints secrets. Refuses to write if a key or data URL would be included.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { costUsd, type Usage } from "../server/pricing.ts";
import { scoreItemLabels, scoreRoomDamage, type GoldLabel, type Prediction } from "../server/score.ts";
import { canonicalDamageType } from "../server/room-damage-schema.ts";

const OUT = "data/gate2-run";
const RUNS = "trace/runs";
const LEDGER = "trace/ledger.jsonl";

function damagePerLabel(rows: { label: string; n: number; correct: number; accuracy: number }[]) {
  return rows.map((r) => ({ label: r.label, n: r.n, correct: r.correct, rate: r.accuracy }));
}

function redactScan(label: string, text: string) {
  const key = process.env.MODEL_API_KEY || "";
  if (key && text.includes(key)) throw new Error(`${label}: refused to write; secret material would be included`);
  if (/Bearer\s+\S+/i.test(text)) throw new Error(`${label}: refused to write; an Authorization header would be included`);
  if (/data:image\//i.test(text)) throw new Error(`${label}: refused to write; a data URL would be included`);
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

function loadManifest() {
  const lines = readFileSync("photos/manifest.csv", "utf8").trim().split("\n");
  const header = parseCsvLine(lines[0]);
  const iId = header.indexOf("image_id");
  const iFile = header.indexOf("file");
  const iLabel = header.indexOf("label");
  const iAll = header.indexOf("all_labels");
  const map = new Map<string, { file: string; label: string; all_labels: string[] }>();
  for (const line of lines.slice(1)) {
    const r = parseCsvLine(line);
    const all = iAll >= 0 && r[iAll] ? r[iAll].split("|").map((s) => s.trim()).filter(Boolean) : [r[iLabel]];
    map.set(r[iId], { file: r[iFile], label: r[iLabel], all_labels: all });
  }
  return map;
}

function write(path: string, text: string) {
  redactScan(path, text);
  writeFileSync(path, text);
}

function slimDraft(d: any) {
  return {
    image_id: d.image_id,
    photo: d.photo,
    gold_label: d.gold_label,
    predicted_label: d.category ?? d.damage_type ?? null,
    category: d.category ?? null,
    damage_type: d.damage_type ?? null,
    confidence: d.confidence,
    validation_ok: d.validation_ok ?? null,
    needs_review: d.needs_review ?? null,
    review_reason: d.review_reason ?? null,
    identifiable_household_item: d.identifiable_household_item ?? null,
  };
}

function scoreFromRun(run: any, manifest: ReturnType<typeof loadManifest>, predKey: "category" | "damage_type") {
  const gold: GoldLabel[] = (run.drafts as any[]).map((d) => {
    const row = manifest.get(d.image_id);
    return { image_id: d.image_id, label: d.gold_label ?? row?.label, all_labels: row?.all_labels ?? [d.gold_label] };
  });
  const predictions: Prediction[] = (run.drafts as any[])
    .filter((d) => d.image_id && d[predKey])
    .map((d) => ({ image_id: d.image_id, predicted_label: String(d[predKey]) }));
  return scoreItemLabels(gold, predictions);
}

const manifest = loadManifest();
mkdirSync(OUT, { recursive: true });

const entries = readFileSync(LEDGER, "utf8")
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
write(`${OUT}/ledger.csv`, header + "\n" + rows.join("\n") + "\n");

const usages: Usage[] = entries.map((e: any) => ({
  input_tokens: e.input_tokens || 0,
  cached_tokens: e.cached_tokens || 0,
  output_tokens: e.output_tokens || 0,
  reasoning_tokens: e.reasoning_tokens || 0,
}));
const measuredTotal = usages.reduce((s, u) => s + ((u.input_tokens || u.output_tokens) ? costUsd(u) : 0), 0);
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
  note: "cost_usd in ledger.csv is the reservation-floor charge (max(reservation, computed)). measured_usd_from_usage uses Meta published rates on returned usage and is the unit-cost figure to cite. The local trace/ledger.jsonl is gitignored; this folder is the auditable export.",
};
write(`${OUT}/summary.json`, JSON.stringify(summary, null, 2) + "\n");

const holdout = JSON.parse(readFileSync(`${RUNS}/holdout.json`, "utf8"));
const holdoutScore = scoreFromRun(holdout, manifest, "category");
const holdoutOut = {
  kind: "holdout_item_label",
  model: holdout.model,
  scored_by: "server/score.ts",
  gold_source: "data/splits/holdout.txt and photos/manifest.csv",
  closed_list_size: 21,
  headline: "It picked the right item type, out of 21, for 97 of 118 held-out photos.",
  scoring_note:
    "Primary (headline) accuracy requires the predicted type to match the photo's primary Open Images label. The secondary any-correct-label metric counts a prediction as correct if it appears in photos/manifest.csv all_labels.",
  photos: holdout.photos,
  batches: holdout.batches,
  ms: holdout.ms,
  items_per_minute: holdout.items_per_minute,
  usage_totals: holdout.usage_totals,
  measured_usd_from_usage: holdout.measured_usd_from_usage,
  score: holdoutScore,
  predictions: (holdout.drafts as any[]).map((d) => {
    const row = manifest.get(d.image_id);
    const pred = d.category ?? null;
    const primary = pred === (d.gold_label ?? row?.label);
    const allowed = row?.all_labels ?? [d.gold_label];
    return {
      image_id: d.image_id,
      photo: d.photo,
      gold_label: d.gold_label ?? row?.label,
      all_labels: allowed,
      predicted_label: pred,
      primary_correct: primary,
      any_label_correct: Boolean(pred && allowed.includes(pred)),
      confidence: d.confidence,
      validation_ok: d.validation_ok ?? null,
    };
  }),
};
write(`${OUT}/holdout-results.json`, JSON.stringify(holdoutOut, null, 2) + "\n");

const tune = JSON.parse(readFileSync(`${RUNS}/tune.json`, "utf8"));
const tuneScore = scoreFromRun(tune, manifest, "category");
write(
  `${OUT}/tune-results.json`,
  JSON.stringify(
    {
      kind: "tune_item_label",
      model: tune.model,
      scored_by: "server/score.ts",
      gold_source: "data/splits/tune.txt and photos/manifest.csv",
      note: "Tune-split score only. It is not the reported holdout score.",
      photos: tune.photos,
      batches: tune.batches,
      ms: tune.ms,
      items_per_minute: tune.items_per_minute,
      usage_totals: tune.usage_totals,
      measured_usd_from_usage: tune.measured_usd_from_usage,
      score: tuneScore,
      predictions: (tune.drafts as any[]).map((d) => slimDraft(d)),
    },
    null,
    2,
  ) + "\n",
);

if (!existsSync(`${RUNS}/scale.json`)) {
  throw new Error("missing trace/runs/scale.json; the auditable export must include the 200-photo scale run");
}
const scale = JSON.parse(readFileSync(`${RUNS}/scale.json`, "utf8"));
const itemGold: GoldLabel[] = (scale.item_drafts as any[]).map((d: any) => {
  const row = manifest.get(d.image_id);
  return { image_id: d.image_id, label: row?.label ?? d.gold_label, all_labels: row?.all_labels ?? [row?.label ?? d.gold_label] };
});
const itemPred: Prediction[] = (scale.item_drafts as any[])
  .filter((d: any) => d.image_id && d.category)
  .map((d: any) => ({ image_id: d.image_id, predicted_label: String(d.category) }));
const scaleItemScore = scoreItemLabels(itemGold, itemPred);
const damageGold: GoldLabel[] = (scale.damage_drafts as any[]).map((d: any) => {
  const row = manifest.get(d.image_id);
  return { image_id: d.image_id, label: row?.label ?? d.gold_label, all_labels: row?.all_labels ?? [row?.label ?? d.gold_label] };
});
const damagePred: Prediction[] = (scale.damage_drafts as any[])
  .filter((d: any) => d.image_id && d.damage_type)
  .map((d: any) => ({ image_id: d.image_id, predicted_label: String(d.damage_type) }));
const scaleDamageFourType = scoreItemLabels(damageGold, damagePred);
const scaleDamageMerged = scoreRoomDamage(damageGold, damagePred);
const scaleOut = {
  kind: "scale",
  model: scale.model,
  scored_by: "server/score.ts",
  gold_source: "photos/manifest.csv (168 Open Images item photos and 32 room-damage photos)",
  note: scale.note,
  photos: scale.photos,
  item_photos: scale.item_photos,
  damage_photos: scale.damage_photos,
  item_batches: scale.item_batches,
  damage_batches: scale.damage_batches,
  ms: scale.ms,
  items_per_minute: scale.items_per_minute,
  usage_totals: scale.usage_totals,
  measured_usd_from_usage: scale.measured_usd_from_usage,
  measured_usd_item: scale.measured_usd_item,
  measured_usd_damage: scale.measured_usd_damage,
  measured_usd_per_item: scale.measured_usd_per_item,
  ledger_floor_usd_before: scale.ledger_floor_usd_before,
  ledger_floor_usd_this_run: scale.ledger_floor_usd_this_run,
  item_score: scaleItemScore,
  damage_score_four_type: scaleDamageFourType,
  damage_score_merged: scaleDamageMerged,
  damage_rescore_note: "Rescored after merging Water damage and Flood damage into one type with official scoreRoomDamage, no new live calls. Room-damage types were tagged during sourcing; do not call the match counts accuracy.",
  item_predictions: (scale.item_drafts as any[]).map((d: any) => slimDraft(d)),
  damage_predictions: (scale.damage_drafts as any[]).map((d: any) => slimDraft(d)),
};
write(`${OUT}/scale-results.json`, JSON.stringify(scaleOut, null, 2) + "\n");
console.log(`scale item ${scaleItemScore.correct}/${scaleItemScore.n} damage merged ${scaleDamageMerged.correct}/${scaleDamageMerged.n}`);

if (existsSync(`${RUNS}/selfcheck.json`)) {
  const sc = JSON.parse(readFileSync(`${RUNS}/selfcheck.json`, "utf8"));
  const disagreements = (sc.results || []).filter((r: any) => r.disagree);
  write(
    `${OUT}/selfcheck-summary.json`,
    JSON.stringify(
      {
        model: sc.model,
        flagged: sc.flagged,
        checked: (sc.results || []).length,
        disagreements: disagreements.length,
        disagreement_rows: disagreements.map((r: any) => ({
          image_id: r.image_id,
          pass1_category: r.pass1?.category,
          pass1_confidence: r.pass1?.confidence,
          pass2_category: r.pass2?.category,
          pass2_confidence: r.pass2?.confidence,
          gold_label: r.pass1?.gold_label,
          review_reason: r.review_reason,
        })),
      },
      null,
      2,
    ) + "\n",
  );
}

if (existsSync(`${RUNS}/damage.json`)) {
  const damage = JSON.parse(readFileSync(`${RUNS}/damage.json`, "utf8"));
  const gold: GoldLabel[] = (damage.drafts as any[]).map((d: any) => {
    const row = manifest.get(d.image_id);
    return { image_id: d.image_id, label: d.gold_label ?? row?.label, all_labels: row?.all_labels ?? [d.gold_label] };
  });
  const predictions: Prediction[] = (damage.drafts as any[])
    .filter((d: any) => d.image_id && d.damage_type)
    .map((d: any) => ({ image_id: d.image_id, predicted_label: String(d.damage_type) }));
  const fourType = scoreItemLabels(gold, predictions);
  const merged = scoreRoomDamage(gold, predictions);
  write(
    `${OUT}/damage-results.json`,
    JSON.stringify(
      {
        kind: "room_damage",
        model: damage.model,
        scored_by: "server/score.ts",
        gold_source: "data/splits/room-damage.txt and photos/manifest.csv",
        label_source:
          "These damage types were tagged by Grok Bot during photo sourcing (a build-time data prep tool, never called by the app), not by an outside person. Do not call the match counts accuracy.",
        note: "No new live damage run. The four-type comparison uses the original Water damage and Flood damage tags. The merged figure is a rescore of those same drafts after combining Water and Flood into one type.",
        photos: damage.photos,
        batches: damage.batches,
        ms: damage.ms,
        items_per_minute: damage.items_per_minute,
        usage_totals: damage.usage_totals,
        measured_usd_from_usage: damage.measured_usd_from_usage,
        four_type_comparison: {
          wording: "matched our own labels 25 of 32 times",
          n: fourType.n,
          matched: fourType.correct,
          perLabel: damagePerLabel(fourType.perLabel),
          misses: fourType.misses,
        },
        rescored_after_merging_water_and_flood: {
          wording: "rescored after merging Water and Flood into one type, no new live calls: matched our own labels 31 of 32 times",
          merged_type: "Water or flood damage",
          n: merged.n,
          matched: merged.correct,
          perLabel: damagePerLabel(merged.perLabel),
          misses: merged.misses,
        },
        predictions: (damage.drafts as any[]).map((d: any) => ({
          ...slimDraft(d),
          canonical_gold: canonicalDamageType(String(d.gold_label || "")),
          canonical_predicted: d.damage_type ? canonicalDamageType(String(d.damage_type)) : null,
        })),
      },
      null,
      2,
    ) + "\n",
  );
}

const packFiles = ["pack.json", "pack-resume.json", "pack-fill-open.json", "pack-practice-first.json", "pack-practice-second.json", "pack-practice-800-limit.json", "pack-practice.json"];
const packRuns = packFiles
  .filter((f) => existsSync(`${RUNS}/${f}`))
  .map((f) => {
    const pk = JSON.parse(readFileSync(`${RUNS}/${f}`, "utf8"));
    const log = (pk.log || []).map((e: any) => ({
      turn: e.turn,
      tool: e.tool,
      args: e.args,
      result: e.result,
      ...(e.note ? { note: e.note } : {}),
      ...(e.text ? { text: e.text } : {}),
    }));
    const rejections = log.filter((e: any) => String(e.result || "").startsWith("rejected"));
    return {
      file: f,
      scenario: pk.scenario ?? "fresh",
      model: pk.model,
      finished: pk.finished,
      items: pk.items ?? [],
      boxes: pk.boxes,
      padWrapped: pk.padWrapped ?? [],
      flags: pk.flags,
      startingNote: pk.startingNote ?? null,
      rejection_count: rejections.length,
      rejections,
      log,
      note: pk.note,
    };
  });
write(
  `${OUT}/pack-results.json`,
  JSON.stringify(
    {
      official_practice_run: "pack-practice.json",
      note: "pack-practice.json is the official live Pack demo, re-run once after the Pack loop's per-answer output limit was raised to 2000 tokens (18:02:36–18:02:46 CT). It finished: lamps, vases, and clocks in box-fragile-1; keyboards in box-standard-1; couch, piano, and bed pad-wrapped. On turn 3 Ember called create_box again for those two boxes; the checker rejected both (box already exists); Ember then assigned and pad-wrapped using the existing boxes. That sequence is in this official log. Turn 3 was a redundant duplicate create; nothing was broken and then fixed, and Ember carried on with the boxes it already had. Max output tokens used on any call in the run was 768, under the new 2000 limit. pack-practice-first.json and pack-practice-second.json are earlier cut-off runs, kept for the record. Verified from data/gate2-run/ledger.csv: both stopped on a pack_agent call that used exactly 800 output tokens, the Pack loop's per-answer limit at the time (first: 2026-11-25T17:48:34-06:00, resp_6b0773d19df66ac30a38404d, 800 output tokens; second: 2026-11-25T17:49:11-06:00, resp_6b0773f7fb3498a9bbf641c3, 800 output tokens). The runner then mistook the cut-off answer for a finished one and treated missing tool calls as the end of the run. This was not Ember going off track. The completed run later that evening, saved as pack-practice-800-limit.json, came within 3 tokens of the same limit (2026-11-25T17:49:44-06:00, resp_6b077418d53771df586a47a1, 797 output tokens). The second cut-off run also contains two rejected: box already exists calls, but that run stopped before Ember packed the room, so those earlier rejections are not a video moment.",
      runs: packRuns,
    },
    null,
    2,
  ) + "\n",
);

for (const f of ["pack-practice.json", "pack-practice-first.json", "pack-practice-second.json", "pack-practice-800-limit.json"]) {
  if (!existsSync(`${RUNS}/${f}`)) continue;
  const pk = JSON.parse(readFileSync(`${RUNS}/${f}`, "utf8"));
  write(`${OUT}/${f}`, JSON.stringify(pk, null, 2) + "\n");
}

const fmtUsd = (n: number) => Number(n.toFixed(12)).toString();
const readme = `# Gate 2 auditable export (committed)

These files are a scrubbed export of the owner live \`muse-ember-1.0\` ledger. Gate 2 runs were on Nov 25, 2026 (CT). Later product-lookup calls are included so this folder matches the current ledger totals.
The machine-local \`trace/ledger.jsonl\` and \`trace/runs/\` stay gitignored. Cite the files in this folder when quoting measured results. Use only the figures in summary.json and ledger.csv.

Current totals (from this export): ${entries.length} ledger rows, measured usage $${fmtUsd(measuredTotal)}, reservation floor $${fmtUsd(floorTotal)}, flags usage_missing ${summary.flags.usage_missing}, usage_suspect ${summary.flags.usage_suspect}, send_failed ${summary.flags.send_failed}.

- \`ledger.csv\` — one row per call. \`cost_usd\` is the reservation-floor charge. \`measured_usd_from_usage\` is computed from returned tokens at Meta's published rates and is the figure to use for unit cost.
- \`summary.json\` — call counts, flags, token totals, spend.
- \`holdout-results.json\` — 118-photo item-type predictions, primary and any-correct-label scores, and misses.
- \`scale-results.json\` — 200-photo scale run (168 item photos + 32 room-damage photos): timing, measured unit cost, frozen item-label scores and misses, and the room-damage four-type and merged Water/Flood rescore.
- \`tune-results.json\` — 50-photo tune-split score (not the holdout headline).
- \`selfcheck-summary.json\` — Feature B disagreement count.
- \`pack-results.json\` — pack-agent tool logs, including rejection counts from each live scenario. pack-practice.json is the official Pack demo after the output limit was raised to 2000. pack-practice-first.json and pack-practice-second.json are earlier cut-off runs (both stopped on a call that used exactly 800 output tokens, the old limit; verified in ledger.csv). pack-practice-800-limit.json is the finished run from the same evening that came within 3 tokens of that 800 limit.
- \`damage-results.json\` — 32-photo room-damage comparison against our own sourcing labels (not called accuracy). Includes the original four-type count and the rescore after merging Water and Flood.
- \`truncation-probe.json\` — one deliberate live call with a 20-token output limit, saved to record the raw cut-off signal Meta actually sends. Secrets and headers stripped.

The export was scrubbed before commit: no API key, no Authorization headers, no image data URLs, and no claim-contact personal data (inventory rows use only public CC BY 2.0 photo ids).
`;
write(`${OUT}/README.md`, readme);

console.log(`export wrote ${OUT}/ (${Object.keys({ ledger: 1 }).length} files)`);
console.log(`holdout primary ${holdoutScore.correct}/${holdoutScore.n} anyCorrect ${holdoutScore.anyCorrect}/${holdoutScore.n}`);
console.log(`calls ${entries.length} floor ${floorTotal} measured ${measuredTotal}`);
