// R17: No hallucinations. Fails if README.md or the demo script states a number for
// accuracy, cost per item, or photo count without either a [PLACEHOLDER] or a cited source/log path.
// Read-only.
import { read, exists, report } from "./lib.mjs";

const ACCURACY_RE = /\b\d+(?:\.\d+)?%\s*(?:accuracy|holdout|precision|recall)\b|\b(?:accuracy|holdout(?:\s+accuracy)?)\b[^.\n]{0,45}\b\d+(?:\.\d+)?%/i;
const UNIT_COST_RE = /\$\d+(?:\.\d+)?\s*(?:per\s+(?:item|photo|line|room|job|run|claim)|\/\s*(?:item|photo|line|room|job|run|claim))\b|\b(?:cost\s+per\s+(?:item|photo|room|job|run|claim)|unit\s+cost|per[- ](?:item|photo|room|job|run|claim)\s+cost)\b[^.\n]{0,45}\$\d+(?:\.\d+)?/i;
const PHOTO_COUNT_RE = /(?:^|[^\d.])\b\d+(?:,\d{3})*\s+(?:CC\s+BY\s+2\.0\s+|Open\s+Images(?:\s+(?:Dataset\s+)?V7)?\s+|damaged[- ]room\s+|demo\s+|kept\s+|labeled\s+|holdout\s+|verified\s+|baseline\s+|added\s+|new\s+|total\s+)?photos?\b|\b\d+(?:,\d{3})*-photo\b/i;

const PLACEHOLDER_RE = /\[(?:MEASURED|TARGET|TBD|TODO|GATE\s*2|PLACEHOLDER)[^\]]*\]/i;
const SOURCE_PATH_RE = /(?:photos\/(?:manifest\.csv|license-check\.tsv|review-log\.tsv|reviewed\.txt|excluded\.txt|ATTRIBUTION\.md|flickr-owners\.tsv)|trace\/ledger\.jsonl|data\/(?:fixtures\/[a-z0-9_.-]+\.json|splits\/[a-z0-9_.-]+|gate2-run\/[a-z0-9_.-]+)|(?:server|checkers|scripts|tests)\/[a-z0-9_.-]+|RULES\.md|README\.md|live-run-checklist\.md|https?:\/\/\S+|commit\s+[0-9a-f]{7,40})/i;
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
    // A tests/ cite used to back a unit-cost $ figure must actually contain that figure.
    if (hitCost) {
      const cites = [...trimmed.matchAll(/\b(tests\/[a-z0-9_.-]+)(?::(\d+))?/gi)];
      if (cites.length) {
        const costRe = new RegExp(UNIT_COST_RE.source, "gi");
        const amounts = [];
        let cm;
        while ((cm = costRe.exec(trimmed))) amounts.push(...(cm[0].match(/\$\d+(?:\.\d+)?/g) || []));
        for (const cite of cites) {
          const file = cite[1];
          const lineNo = cite[2] ? Number(cite[2]) : 0;
          if (!exists(file)) {
            problems.push(`${label}:${i + 1}: cited ${file} does not exist in the repo`);
            continue;
          }
          const srcLines = read(file).split("\n");
          const window = lineNo ? (srcLines[lineNo - 1] || "") : srcLines.join("\n");
          if (lineNo && !srcLines[lineNo - 1]) {
            problems.push(`${label}:${i + 1}: cited ${file}:${lineNo} is past the end of the file`);
            continue;
          }
          for (const amount of amounts) {
            const n = amount.slice(1);
            if (!window.includes(n)) problems.push(`${label}:${i + 1}: ${amount} is not in cited ${lineNo ? `${file}:${lineNo}` : file}`);
          }
        }
      }
    }
  });
}

// Backticked file or directory paths in the four docs must exist in the repo
// (or be named in .gitignore, e.g. the local trace ledger). Line/range suffixes
// and a packout-ember/ or packout-ember-app/ prefix are stripped. Box-only paths (../, /workspace/, ~/)
// are allowed only when the line labels them as box or box-only.
const TICK_RE = /`([^`]+)`/g;
const FILE_EXT_RE = /\.(md|txt|ts|tsx|mjs|cjs|js|csv|json|jsonl|tsv|html|ya?ml)$/i;
const ignoreRules = exists(".gitignore")
  ? read(".gitignore").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && !l.startsWith("!"))
  : [];
const ignored = (file) =>
  ignoreRules.some((rule) => rule === file || rule === `${file}/` || (rule.endsWith("/") && (file === rule.slice(0, -1) || file.startsWith(rule))));
const present = (file) => exists(file) || ignored(file) || exists(file.replace(/\/$/, ""));
for (const { label, text } of targets) {
  if (!text) continue;
  text.split("\n").forEach((line, i) => {
    TICK_RE.lastIndex = 0;
    let m;
    while ((m = TICK_RE.exec(line))) {
      let cited = m[1].trim();
      if (!cited || cited.startsWith("[") || cited.startsWith("/")) continue;
      if (/^https?:\/\//i.test(cited)) continue;
      if (cited.includes("=")) cited = cited.slice(cited.indexOf("=") + 1).trim();
      if (/^https?:\/\//i.test(cited)) continue;
      if (cited.startsWith("packout-ember-app/")) cited = cited.slice("packout-ember-app/".length);
      if (cited.startsWith("packout-ember/")) cited = cited.slice("packout-ember/".length);
      cited = cited.replace(/:\d+(?:-\d+)?$/, "");
      const isBox = cited.startsWith("../") || cited.startsWith("/workspace/") || cited === "~" || cited.startsWith("~/");
      if (isBox) {
        if (!/\bbox(?:-only)?\b/i.test(line)) problems.push(`${label}:${i + 1}: box path \`${m[1]}\` is not labeled box or box-only`);
        continue;
      }
      if (/(^|\/)\*(?:\.[A-Za-z0-9]+)?$/.test(cited) || /\/\*\//.test(cited)) {
        const dir = cited.replace(/\/[^/]*\*.*$/, "");
        if (!dir || !present(dir)) problems.push(`${label}:${i + 1}: cited path \`${m[1]}\` does not exist in the repo`);
        continue;
      }
      const isFile = FILE_EXT_RE.test(cited);
      const isDir = /\/$/.test(cited);
      if (!isFile && !isDir) continue;
      if (!present(cited)) problems.push(`${label}:${i + 1}: cited path \`${m[1]}\` does not exist in the repo`);
    }
  });
}

report("check-facts (R17 no hallucinations on accuracy, unit cost, photo counts)", problems, [`${targets.length} doc(s) checked`]);
