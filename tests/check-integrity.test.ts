// R18 integrity checker: frozen hashes, assertion floors, and no copied answers in src. No live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  sha256Text,
  countAssertions,
  checkFrozenHashes,
  checkAssertionCounts,
  checkBaselineNotLowered,
  findCopiedOutputs,
  humanGoCovers,
} from "../checkers/check-integrity.mjs";

test("countAssertions counts assert and expect calls and ignores comments", () => {
  const src = [
    "import assert from \"node:assert/strict\";",
    "// assert.equal(1, 2);",
    "/* expect(0); */",
    "assert.equal(1, 1);",
    "assert.deepEqual(a, b);",
    "expect(x).toBe(1);",
  ].join("\n");
  assert.equal(countAssertions(src), 3);
});

test("a dropped assertion count fails and a raised count passes", () => {
  const baseline = { "tests/a.test.ts": 5 };
  assert.ok(checkAssertionCounts({ "tests/a.test.ts": 4 }, baseline).length > 0);
  assert.equal(checkAssertionCounts({ "tests/a.test.ts": 5 }, baseline).length, 0);
  assert.equal(checkAssertionCounts({ "tests/a.test.ts": 6 }, baseline).length, 0);
  assert.ok(checkAssertionCounts({}, baseline).length > 0);
  assert.equal(checkAssertionCounts({ "tests/a.test.ts": 5, "tests/new.test.ts": 1 }, baseline).length, 0);
});

test("hash mismatch fails and a matching manifest passes", () => {
  const text = "holdout-id-1\n";
  const hash = sha256Text(text);
  const file = "data/splits/holdout.txt";
  const current = {
    [file]: hash,
    "data/splits/tune.txt": hash,
    "data/splits/room-damage.txt": hash,
    "photos/manifest.csv": hash,
    "server/score.ts": hash,
  };
  const manifest = { ...current };
  assert.equal(checkFrozenHashes(current, manifest).length, 0);
  assert.ok(checkFrozenHashes({ ...current, [file]: "deadbeef" }, manifest).length > 0);
  assert.ok(checkFrozenHashes({ ...current, [file]: undefined }, manifest).length > 0);
});

test("hard-coded frozen ids copied into src fail, and clean src passes", () => {
  const ids = ["abc123def456"];
  const clean = "export function score() { return { overall: 0 }; }\n";
  assert.equal(findCopiedOutputs(clean, "server/score.ts", ids).length, 0);
  const dirty = 'const answers = { "abc123def456": "Chair" };\n';
  assert.ok(findCopiedOutputs(dirty, "server/cheat.ts", ids).length > 0);
});

test("baseline floors already in git cannot be lowered", () => {
  const head = { "tests/a.test.ts": 10 };
  assert.ok(checkBaselineNotLowered({ "tests/a.test.ts": 9 }, head).length > 0);
  assert.equal(checkBaselineNotLowered({ "tests/a.test.ts": 10 }, head).length, 0);
  assert.equal(checkBaselineNotLowered({ "tests/a.test.ts": 11 }, head).length, 0);
  assert.equal(checkBaselineNotLowered({ "tests/a.test.ts": 10 }, null).length, 0);
});


test("a documented human Go may lower a test-file floor, but an undocumented drop still fails", () => {
  const head = { "tests/a.test.ts": 10, "tests/b.test.ts": 4 };
  const undocumented = { "tests/a.test.ts": 8, "tests/b.test.ts": 4 };
  assert.ok(checkBaselineNotLowered(undocumented, head).length > 0);
  const documented = {
    files: { "tests/a.test.ts": 8, "tests/b.test.ts": 4 },
    human_go: [{
      date: "2026-11-27",
      ref: "t2152u",
      by: "Bridgett Sanders",
      reason: "Logged owner Go for auto-accepted product matches. Not a frozen-hash change.",
      files: ["tests/a.test.ts"],
    }],
  };
  assert.equal(checkBaselineNotLowered(documented, head).length, 0);
  assert.equal(humanGoCovers(documented, "tests/a.test.ts"), true);
  assert.equal(humanGoCovers(documented, "tests/b.test.ts"), false);
  const stillProtected = {
    files: { "tests/a.test.ts": 8, "tests/b.test.ts": 2 },
    human_go: documented.human_go,
  };
  assert.ok(checkBaselineNotLowered(stillProtected, head).length > 0);
});

test("the repo checker exits 0 on the current tree", () => {
  const script = fileURLToPath(new URL("../checkers/check-integrity.mjs", import.meta.url));
  const r = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /PASS check-integrity/);
});
