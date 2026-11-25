// Frozen holdout/tune split: no overlap, Open Images only, holdout ids stay out of run/tune scripts. Read-only.
import { repoFiles, read, exists, report, TEXT_EXT } from "./lib.mjs";
import { buildItemLabelSplit, openImagesRows, TUNE_SIZE } from "../scripts/holdout-split.mjs";

const problems = [];
const loadIds = (file) => {
  if (!exists(file)) return null;
  return read(file).split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
};

const holdoutFile = "data/splits/holdout.txt";
const tuneFile = "data/splits/tune.txt";
const damageFile = "data/splits/room-damage.txt";
const holdout = loadIds(holdoutFile);
const tune = loadIds(tuneFile);
const damage = loadIds(damageFile);
if (!holdout) problems.push(`${holdoutFile} is missing`);
if (!tune) problems.push(`${tuneFile} is missing`);

if (holdout && tune) {
  const holdSet = new Set(holdout);
  const tuneSet = new Set(tune);
  if (holdSet.size !== holdout.length) problems.push(`${holdoutFile} has duplicate ids`);
  if (tuneSet.size !== tune.length) problems.push(`${tuneFile} has duplicate ids`);
  for (const id of holdout) if (tuneSet.has(id)) problems.push(`${id} is in both holdout.txt and tune.txt`);

  if (!exists("photos/manifest.csv")) {
    problems.push("photos/manifest.csv is missing");
  } else {
    const lines = read("photos/manifest.csv").trim().split("\n");
    const header = lines[0].split(",");
    const iId = header.indexOf("image_id");
    const iFile = header.indexOf("file");
    const iSrc = header.indexOf("source_dataset");
    const parse = (line) => {
      const out = []; let cur = ""; let q = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
        else if (c === '"') q = true; else if (c === ",") { out.push(cur); cur = ""; } else cur += c;
      }
      out.push(cur); return out;
    };
    const oi = new Set();
    const damaged = new Set();
    const manifest = new Set();
    for (const line of lines.slice(1)) {
      const r = parse(line);
      const id = r[iId];
      manifest.add(id);
      if ((r[iFile] || "").startsWith("photos/damaged/") || /damaged-room/i.test(r[iSrc] || "")) damaged.add(id);
      else if (/Open Images/i.test(r[iSrc] || "")) oi.add(id);
    }
    for (const id of holdout) {
      if (!manifest.has(id)) problems.push(`holdout id ${id} is not in photos/manifest.csv`);
      else if (!oi.has(id)) problems.push(`holdout id ${id} is not an Open Images photo with human-verified labels`);
    }
    for (const id of tune) {
      if (!manifest.has(id)) problems.push(`tune id ${id} is not in photos/manifest.csv`);
      else if (!oi.has(id)) problems.push(`tune id ${id} is not an Open Images photo with human-verified labels`);
    }
    for (const id of oi) {
      if (!holdSet.has(id) && !tuneSet.has(id)) problems.push(`Open Images photo ${id} is in the manifest but in neither holdout.txt nor tune.txt`);
    }
    // Rebuild from the documented rule and require a byte-for-byte id match (order included).
    let expected;
    try {
      expected = buildItemLabelSplit(openImagesRows(read("photos/manifest.csv")), TUNE_SIZE);
    } catch (err) {
      problems.push(`holdout split rebuild failed: ${err.message || err}`);
    }
    if (expected) {
      const same = (a, b, name) => {
        if (a.length !== b.length) {
          problems.push(`${name} has ${a.length} ids but the documented rule rebuilds ${b.length}`);
          return;
        }
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) problems.push(`${name} does not match the documented rule (first difference at ${a[i]} vs ${b[i]})`);
      };
      same(holdout, expected.holdout, "data/splits/holdout.txt");
      same(tune, expected.tune, "data/splits/tune.txt");
    }
    const labelOf = new Map();
    const oiRows = openImagesRows(read("photos/manifest.csv"));
    for (const r of oiRows) labelOf.set(r.image_id, r.label);
    const counts = new Map();
    for (const r of oiRows) counts.set(r.label, (counts.get(r.label) || 0) + 1);
    const holdLabels = new Set(holdout.map((id) => labelOf.get(id)).filter(Boolean));
    for (const [label, n] of counts) {
      if (n >= 2 && !holdLabels.has(label)) problems.push(`multi-photo label ${label} (${n} photos) is missing from the holdout`);
    }
    for (const id of damaged) {
      if (holdSet.has(id) || tuneSet.has(id)) problems.push(`damaged-room photo ${id} must not be in the item-label holdout or tune split`);
    }
    if (damage) {
      const damageSet = new Set(damage);
      if (damageSet.size !== damage.length) problems.push(`${damageFile} has duplicate ids`);
      for (const id of damage) {
        if (!damaged.has(id)) problems.push(`room-damage id ${id} is not a damaged-room photo in the manifest`);
        if (holdSet.has(id) || tuneSet.has(id)) problems.push(`room-damage id ${id} overlaps the item-label split`);
      }
      for (const id of damaged) if (!damageSet.has(id)) problems.push(`damaged-room photo ${id} is missing from ${damageFile}`);
    }
  }
}

// Holdout ids must not appear in run configs or tuning scripts.
const SKIP = (f) =>
  f.startsWith("photos/") ||
  f.startsWith("data/splits/") ||
  f.startsWith("data/gate2-run/") ||
  f.startsWith("docs/") ||
  f.startsWith("checkers/") ||
  f === "README.md" ||
  f === "RULES.md" ||
  f.endsWith("package-lock.json") ||
  f === "photos/ATTRIBUTION.md";
if (holdout && holdout.length) {
  const idRe = new RegExp(`\\b(${holdout.map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`);
  for (const f of repoFiles()) {
    if (SKIP(f) || !TEXT_EXT.test(f)) continue;
    // scripts/, prompts/, and any other remaining repo text (configs) may not cite a holdout id
    if (!(f.startsWith("scripts/") || f.startsWith("prompts/") || f.startsWith("server/") || f.startsWith("web/") || f.startsWith("tests/") || f.includes("gate.json") || f.startsWith("data/"))) continue;
    const text = read(f);
    const m = text.match(idRe);
    if (m) problems.push(`${f} references holdout id ${m[1]}`);
  }
}

const notes = [];
if (holdout && tune) notes.push(`holdout ${holdout.length}, tune ${tune.length}${damage ? `, room-damage ${damage.length}` : ""}`);
report("check-splits (frozen holdout vs tune, no holdout leakage)", problems, notes);
