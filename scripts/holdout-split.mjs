// Deterministic stratified item-label split used by scripts/make-splits.mjs and checkers/check-splits.mjs. Pure; no I/O, no network.
import { createHash } from "node:crypto";

export const TUNE_SIZE = 50;

export const sha256Hex = (s) => createHash("sha256").update(String(s), "utf8").digest("hex");

export const cmpIds = (a, b) => {
  const ka = sha256Hex(a);
  const kb = sha256Hex(b);
  if (ka < kb) return -1;
  if (ka > kb) return 1;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
};

export function parseCsvLine(line) {
  const out = [];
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

export function openImagesRows(manifestText) {
  const lines = manifestText.trim().split("\n");
  const header = parseCsvLine(lines[0]);
  const iId = header.indexOf("image_id");
  const iFile = header.indexOf("file");
  const iLabel = header.indexOf("label");
  const iSrc = header.indexOf("source_dataset");
  const out = [];
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const r = parseCsvLine(line);
    const file = r[iFile] || "";
    const src = r[iSrc] || "";
    if (file.startsWith("photos/damaged/") || /damaged-room/i.test(src)) continue;
    if (!/Open Images/i.test(src) && !file.startsWith("photos/openimages/")) continue;
    out.push({ image_id: r[iId], label: r[iLabel], file });
  }
  return out;
}

// Exact rule, also written in data/splits/holdout.txt and data/splits/tune.txt headers:
// 1. Use only Open Images photos from photos/manifest.csv (exclude photos/damaged/).
// 2. Group by the manifest label field. Within each label, sort image_ids by SHA-256(image_id) hex (UTF-8), then by image_id.
// 3. Labels with one photo go entirely to holdout (a singleton cannot appear in both sets).
// 4. Labels with n >= 2 each get k tune photos, k in [1, n-1], with k summing to TUNE_SIZE (50):
//    a. Let m be the number of such labels and C = sum (n_i - 2) the number of photos that can go either way after reserving one per set.
//    b. R = TUNE_SIZE - m extra tune seats.
//    c. For each label, extra_i = floor((n_i - 2) * R / C) using integer arithmetic (0 if C is 0).
//    d. Remainder for label i is ((n_i - 2) * R) modulo C (0 if C is 0). Award the leftover S = R - sum(extra_i) seats to the S labels with the largest remainder; ties break by label string ascending (UTF-8).
//    e. k_i = 1 + extra_i + 1 if awarded a leftover seat, else 1 + extra_i.
// 5. For each multi-photo label, the first k_i ids in the step-2 order go to tune; the rest go to holdout.
// 6. The written id lists are sorted by SHA-256(image_id) hex, then image_id.
export function buildItemLabelSplit(rows, tuneSize = TUNE_SIZE) {
  const by = new Map();
  for (const r of rows) {
    if (!r.image_id || !r.label) throw new Error("row missing image_id or label");
    if (!by.has(r.label)) by.set(r.label, []);
    by.get(r.label).push(r.image_id);
  }
  for (const ids of by.values()) ids.sort(cmpIds);

  const tuneSet = new Set();
  const holdSet = new Set();
  const multi = [];
  for (const [label, ids] of by) {
    if (ids.length === 1) holdSet.add(ids[0]);
    else if (ids.length >= 2) multi.push(label);
  }
  multi.sort();
  const m = multi.length;
  if (m > tuneSize) throw new Error(`cannot put every multi-photo label into a tune set of ${tuneSize}`);
  const C = multi.reduce((s, lab) => s + by.get(lab).length - 2, 0);
  const R = tuneSize - m;
  if (C === 0 && R !== 0) throw new Error("no spare photos to fill tune without emptying a label from holdout");
  const extraFloor = new Map();
  const remainder = new Map();
  let sumE = 0;
  for (const lab of multi) {
    const cap = by.get(lab).length - 2;
    const e = C === 0 ? 0 : Math.floor((cap * R) / C);
    extraFloor.set(lab, e);
    remainder.set(lab, C === 0 ? 0 : (cap * R) % C);
    sumE += e;
  }
  const S = R - sumE;
  const awarded = new Set(
    [...multi]
      .sort((a, b) => {
        const d = remainder.get(b) - remainder.get(a);
        if (d !== 0) return d;
        if (a < b) return -1;
        if (a > b) return 1;
        return 0;
      })
      .slice(0, S),
  );
  const alloc = {};
  for (const lab of multi) {
    const k = 1 + extraFloor.get(lab) + (awarded.has(lab) ? 1 : 0);
    const ids = by.get(lab);
    if (k < 1 || k > ids.length - 1) throw new Error(`allocation ${k} out of range for ${lab} (n=${ids.length})`);
    alloc[lab] = k;
    for (let i = 0; i < k; i++) tuneSet.add(ids[i]);
    for (let i = k; i < ids.length; i++) holdSet.add(ids[i]);
  }
  if (tuneSet.size !== tuneSize) throw new Error(`tune size ${tuneSet.size} != ${tuneSize}`);
  return {
    tune: [...tuneSet].sort(cmpIds),
    holdout: [...holdSet].sort(cmpIds),
    alloc,
  };
}

export const SPLIT_RULE_HEADER = `# Deterministic stratified item-label split. One Open Images image_id per line.
# Rule (rebuilds exactly; implemented in scripts/holdout-split.mjs as buildItemLabelSplit):
# 1. Use only Open Images photos from photos/manifest.csv (exclude photos/damaged/).
# 2. Group by the manifest label field. Within each label, sort image_ids by SHA-256(image_id) hex (UTF-8), then by image_id.
# 3. Labels with one photo go entirely to holdout (a singleton cannot appear in both sets).
# 4. Labels with n >= 2 each get k tune photos, k in [1, n-1], with k summing to 50:
#    a. Let m be the number of such labels and C = sum (n_i - 2) the number of photos that can go either way after reserving one per set.
#    b. R = 50 - m extra tune seats.
#    c. For each label, extra_i = floor((n_i - 2) * R / C) using integer arithmetic (0 if C is 0).
#    d. Remainder for label i is ((n_i - 2) * R) modulo C (0 if C is 0). Award the leftover S = R - sum(extra_i) seats to the S labels with the largest remainder; ties break by label string ascending (UTF-8).
#    e. k_i = 1 + extra_i, plus 1 if awarded a leftover seat.
# 5. For each multi-photo label, the first k_i ids in the step-2 order go to tune; the rest go to holdout.
# 6. These id lists are sorted by SHA-256(image_id) hex, then image_id.
# Count of holdout.txt is the true item-label holdout size. Never use holdout ids for prompt tuning or the 50-photo run.
# Created Nov 25, 2026, CT.
`;
