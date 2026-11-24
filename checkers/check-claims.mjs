// R7/R8: no untested claims; fixtures labeled MOCK. Read-only.
import { repoFiles, read, TEXT_EXT, report } from "./lib.mjs";

const SKIP = (f) => f === "RULES.md" || f.startsWith("checkers/") || f.startsWith("photos/") || f.endsWith("package-lock.json");
const BANNED = [
  [/HUBZone/i, "HUBZone claim"], [/\bWOSB\b/, "WOSB claim"], [/\b8\(a\)/, "8(a) claim"], [/finalist/i, "finalist claim"],
  [/xactimate[- ]compatible/i, "untested Xactimate claim"], [/XactContents/i, "XactContents named before the import test"],
  [/\b(is|are) covered\b|\bnot covered\b|\bcaused by mold\b|\bmold sublimit\b/i, "coverage or causation conclusion"],
];
const problems = [];
for (const f of repoFiles()) {
  if (SKIP(f) || !TEXT_EXT.test(f)) continue;
  read(f).split("\n").forEach((line, i) => {
    for (const [re, label] of BANNED) if (re.test(line)) problems.push(`${f}:${i + 1}: ${label}`);
  });
}
// Every fixture must be labeled MOCK.
const fixtures = repoFiles().filter((f) => f.startsWith("data/fixtures/") && f.endsWith(".json"));
for (const f of fixtures) {
  const j = JSON.parse(read(f));
  if (j.mock !== true || !/MOCK/.test(j.label || "")) problems.push(`${f}: fixture is not labeled mock:true with a MOCK label`);
}
report("check-claims (R7/R8 claims and MOCK labels)", problems, [`${fixtures.length} fixture file(s) checked for MOCK labels`]);
