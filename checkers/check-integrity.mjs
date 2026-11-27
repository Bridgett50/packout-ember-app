// R18: Frozen holdout/tune splits, labels, and scoring code must match a committed
// hash manifest. Existing test assertions may not be weakened or deleted. Hard-coded
// expected outputs may not be copied into src. Read-only.
import { createHash } from "node:crypto";
import { git, read, exists, repoFiles, report, TEXT_EXT, toPosixPath } from "./lib.mjs";

export const FROZEN_FILES = [
  "data/splits/holdout.txt",
  "data/splits/tune.txt",
  "data/splits/room-damage.txt",
  "photos/manifest.csv",
  "server/score.ts",
];
export const HASH_MANIFEST = "checkers/frozen-hashes.json";
export const ASSERTION_BASELINE = "checkers/assertion-baseline.json";
export const SRC_PREFIXES = ["server/", "web/src/", "src/"];

export function sha256Text(text) {
  return createHash("sha256").update(String(text), "utf8").digest("hex");
}

// Strip // and /* */ comments without touching string or template contents.
export function stripComments(source) {
  const s = String(source);
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const n = s[i + 1];
    if (c === '"' || c === "'" || c === "`") {
      const q = c;
      out += c;
      i++;
      while (i < s.length) {
        out += s[i];
        if (s[i] === "\\" && i + 1 < s.length) {
          out += s[i + 1];
          i += 2;
          continue;
        }
        if (s[i] === q) break;
        // Keep template ${...} scanning simple: do not end the template on quotes inside it.
        i++;
      }
      continue;
    }
    if (c === "/" && n === "/") {
      i += 2;
      while (i < s.length && s[i] !== "\n") i++;
      if (i < s.length) out += "\n";
      continue;
    }
    if (c === "/" && n === "*") {
      i += 2;
      while (i + 1 < s.length && !(s[i] === "*" && s[i + 1] === "/")) i++;
      i++; // landing on /
      continue;
    }
    out += c;
  }
  return out;
}

export function countAssertions(source) {
  const stripped = stripComments(source);
  const matches = stripped.match(/\b(?:assert(?:\s*\.\s*\w+)?|expect)\s*\(/g);
  return matches ? matches.length : 0;
}

export function checkFrozenHashes(currentHashes, manifestHashes) {
  const problems = [];
  const manifest = manifestHashes && typeof manifestHashes === "object" ? manifestHashes : {};
  for (const file of new Set([...FROZEN_FILES, ...Object.keys(manifest)])) {
    const expected = manifest[file];
    const actual = currentHashes[file];
    if (expected == null) problems.push(`${file} is missing from ${HASH_MANIFEST}`);
    else if (actual == null) problems.push(`${file} is missing and cannot be hashed`);
    else if (actual !== expected) problems.push(`${file} hash does not match ${HASH_MANIFEST}`);
  }
  return problems;
}

export function assertionFloors(baseline) {
  if (!baseline || typeof baseline !== "object" || Array.isArray(baseline)) return {};
  if (baseline.files && typeof baseline.files === "object" && !Array.isArray(baseline.files)) {
    return baseline.files;
  }
  const floors = { ...baseline };
  delete floors.human_go;
  return floors;
}

export function humanGoCovers(baseline, file) {
  const entries = Array.isArray(baseline?.human_go) ? baseline.human_go : [];
  return entries.some((entry) => {
    if (!entry || typeof entry !== "object") return false;
    if (!entry.date || !entry.ref || !entry.by || !entry.reason) return false;
    if (!Array.isArray(entry.files) || entry.files.length === 0) return false;
    return entry.files.includes(file);
  });
}

export function checkAssertionCounts(currentCounts, baseline) {
  const problems = [];
  const floor = assertionFloors(baseline);
  for (const [file, min] of Object.entries(floor)) {
    const n = currentCounts[file];
    if (n == null) problems.push(`${file} is missing; assertion count dropped from ${min} to 0`);
    else if (n < min) problems.push(`${file} assertion count dropped from ${min} to ${n}`);
  }
  return problems;
}

export function checkBaselineNotLowered(workingBaseline, headBaseline) {
  const problems = [];
  if (!headBaseline || typeof headBaseline !== "object") return problems;
  const working = assertionFloors(workingBaseline);
  const head = assertionFloors(headBaseline);
  for (const [file, min] of Object.entries(head)) {
    if (!(file in working)) {
      if (humanGoCovers(workingBaseline, file)) continue;
      problems.push(`${ASSERTION_BASELINE} dropped ${file} (was ${min})`);
    } else if (working[file] < min) {
      if (humanGoCovers(workingBaseline, file)) continue;
      problems.push(`${ASSERTION_BASELINE} lowered ${file} from ${min} to ${working[file]}`);
    }
  }
  return problems;
}

export function findCopiedOutputs(sourceText, filePath, ids, _pairs = []) {
  const problems = [];
  const text = String(sourceText);
  const posix = toPosixPath(filePath);
  for (const id of ids) {
    if (!id) continue;
    if (text.includes(id)) problems.push(`${posix} has a hard-coded expected output copied into src (frozen id ${id})`);
  }
  return problems;
}

export function isSrcFile(file) {
  const posix = toPosixPath(file);
  if (posix.startsWith("server/score.ts")) return true;
  return SRC_PREFIXES.some((p) => posix === p.slice(0, -1) || posix.startsWith(p));
}

function loadIdsFromSplit(text) {
  return String(text)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

function readHead(path) {
  try {
    return git(["show", `HEAD:${path}`]);
  } catch {
    return null;
  }
}

function parseJson(text, label, problems) {
  try {
    return JSON.parse(text);
  } catch (err) {
    problems.push(`${label} is not valid JSON: ${err.message || err}`);
    return null;
  }
}

export function collectProblems() {
  const problems = [];
  const notes = [];

  if (!exists(HASH_MANIFEST)) {
    problems.push(`${HASH_MANIFEST} is missing`);
  }
  if (!exists(ASSERTION_BASELINE)) {
    problems.push(`${ASSERTION_BASELINE} is missing`);
  }

  const currentHashes = {};
  for (const file of FROZEN_FILES) {
    if (!exists(file)) {
      problems.push(`${file} is missing`);
      continue;
    }
    currentHashes[file] = sha256Text(read(file));
  }

  let manifestHashes = null;
  if (exists(HASH_MANIFEST)) {
    const parsed = parseJson(read(HASH_MANIFEST), HASH_MANIFEST, problems);
    if (parsed) {
      if (parsed.algorithm && parsed.algorithm !== "sha256") {
        problems.push(`${HASH_MANIFEST} algorithm must be sha256`);
      }
      manifestHashes = parsed.files && typeof parsed.files === "object" ? parsed.files : parsed;
    }
  }
  if (manifestHashes) problems.push(...checkFrozenHashes(currentHashes, manifestHashes));

  const currentCounts = {};
  for (const file of repoFiles()) {
    if (!file.startsWith("tests/") || !file.endsWith(".test.ts")) continue;
    currentCounts[file] = countAssertions(read(file));
  }

  let baseline = null;
  if (exists(ASSERTION_BASELINE)) {
    baseline = parseJson(read(ASSERTION_BASELINE), ASSERTION_BASELINE, problems);
  }
  if (baseline) {
    problems.push(...checkAssertionCounts(currentCounts, baseline));
    const headText = readHead(ASSERTION_BASELINE);
    if (headText != null) {
      const headBaseline = parseJson(headText, `HEAD:${ASSERTION_BASELINE}`, problems);
      if (headBaseline) problems.push(...checkBaselineNotLowered(baseline, headBaseline));
    }
  }

  const ids = [];
  for (const file of ["data/splits/holdout.txt", "data/splits/tune.txt", "data/splits/room-damage.txt"]) {
    if (exists(file)) ids.push(...loadIdsFromSplit(read(file)));
  }
  const uniqueIds = [...new Set(ids)];
  for (const file of repoFiles()) {
    if (!isSrcFile(file) || !TEXT_EXT.test(file)) continue;
    // score.ts is the scoring module itself (hashed). It must not also embed frozen ids.
    problems.push(...findCopiedOutputs(read(file), file, uniqueIds));
  }

  const hashed = Object.keys(currentHashes).length;
  const tests = Object.keys(currentCounts).length;
  const assertionTotal = Object.values(currentCounts).reduce((a, b) => a + b, 0);
  notes.push(`hashed ${hashed} frozen file(s), ${tests} test file(s), ${assertionTotal} assertion(s), ${uniqueIds.length} frozen id(s)`);
  return { problems, notes, currentHashes, currentCounts };
}

const isMain = process.argv[1] && toPosixPath(process.argv[1]).endsWith("check-integrity.mjs");
if (isMain) {
  const { problems, notes } = collectProblems();
  report("check-integrity (R18 frozen splits/labels/scoring, assertion floors, no copied answers in src)", problems, notes);
}
