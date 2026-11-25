// R17: No hallucinations. Fails if README.md or the demo script states a number for
// accuracy, cost per item, or photo count without either a [PLACEHOLDER] or a cited source/log path.
// Read-only.
import { read, exists, report } from "./lib.mjs";

const ACCURACY_RE = /\b\d+(?:\.\d+)?%\s*(?:accuracy|holdout|precision|recall)\b|\b(?:accuracy|holdout(?:\s+accuracy)?)\b[^.\n]{0,45}\b\d+(?:\.\d+)?%/i;
const UNIT_COST_RE = /\$\d+(?:\.\d+)?\s*(?:per\s+(?:item|photo|line)|\/\s*(?:item|photo|line))\b|\b(?:cost\s+per\s+(?:item|photo)|unit\s+cost|per[- ](?:item|photo)\s+cost)\b[^.\n]{0,45}\$\d+(?:\.\d+)?/i;
const PHOTO_COUNT_RE = /(?:^|[^\d.])\b\d+(?:,\d{3})*\s+(?:CC\s+BY\s+2\.0\s+|Open\s+Images(?:\s+(?:Dataset\s+)?V7)?\s+|damaged[- ]room\s+|demo\s+|kept\s+|labeled\s+|holdout\s+|verified\s+|baseline\s+|added\s+|new\s+|total\s+)?photos?\b|\b\d+(?:,\d{3})*-photo\b/i;

const PLACEHOLDER_RE = /\[(?:MEASURED|TARGET|TBD|TODO|GATE\s*2|PLACEHOLDER)[^\]]*\]/i;
const SOURCE_PATH_RE = /(?:photos\/(?:manifest\.csv|license-check\.tsv|review-log\.tsv|reviewed\.txt|excluded\.txt|ATTRIBUTION\.md)|trace\/ledger\.jsonl|data\/fixtures\/[a-z0-9_.-]+\.json|(?:server|checkers|scripts|tests)\/[a-z0-9_.-]+|RULES\.md|README\.md|live-run-checklist\.md|https?:\/\/\S+|commit\s+[0-9a-f]{7,40})/i;
const BATCH_SETTING_RE = /\b\d+\s+(?:photos?\s+per\s+request|per\s+request)\b/i;

// The demo script, live-run checklist and game plan are copied into docs/ so every
// clone (and every reviewer) checks the same text. A missing file is a failure.
const targets = ["README.md", "docs/demo-script.md", "docs/live-run-checklist.md", "docs/game-plan.txt"].map(
  (label) => ({ label, text: exists(label) ? read(label) : "" })
);

const problems = [];
for (const { label, text } of targets) {
  if (!text) {
    problems.push(`${label}: file missing`);
    continue;
  }
  text.split("\n").forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const cleaned = trimmed.replace(/\bCC\s+BY\s+2\.0\b/gi, "CC-BY-license");
    const hitAccuracy = ACCURACY_RE.test(cleaned);
    const hitCost = UNIT_COST_RE.test(cleaned);
    const hitPhotos = PHOTO_COUNT_RE.test(cleaned) && !BATCH_SETTING_RE.test(cleaned);
    if ((hitAccuracy || hitCost || hitPhotos) && !PLACEHOLDER_RE.test(trimmed) && !SOURCE_PATH_RE.test(trimmed)) {
      const kinds = [hitAccuracy && "accuracy", hitCost && "cost-per-item", hitPhotos && "photo-count"].filter(Boolean).join(", ");
      problems.push(`${label}:${i + 1}: states ${kinds} without a [PLACEHOLDER] or cited source/log path`);
    }
  });
}

report("check-facts (R17 no hallucinations on accuracy, unit cost, photo counts)", problems, [`${targets.length} doc(s) checked`]);
