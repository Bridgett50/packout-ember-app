// B13: check-screens covers all 41 App Map screens and RULES.md R10 describes the merged app. No live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { screenProblems, REQUIRED_NOT_CONNECTED } from "../checkers/check-screens.mjs";

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("check-screens passes on the tree and reports 41 of 41 App Map screens", () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("../checkers/check-screens.mjs", import.meta.url))], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /App Map screens covered: 41 of 41/);
  assert.match(r.stdout, /launch screen components with an honest label: 3[0-9] of 3[0-9]/);
});

test("check-screens fails when a map number is missing, a launch screen has no honest label, or a not-connected note disappears", () => {
  const registry = read("web/src/launch/registry.tsx");
  const base = screenProblems({ registry });
  assert.deepEqual(base.problems, []);
  assert.equal(base.covered, 41);
  const dropped = screenProblems({ registry: registry.replace('mapIds: [41]', 'mapIds: [99]') });
  assert.ok(dropped.problems.some((p: string) => /App Map screen 41 has no destination/.test(p)), dropped.problems.join("\n"));
  const unlabeled = screenProblems({ override: { "web/src/launch/screens/Programs.tsx": read("web/src/launch/screens/Programs.tsx").replaceAll("<Honest", "<div") } });
  assert.ok(unlabeled.problems.some((p: string) => /FemaScreen has no <Honest/.test(p)), unlabeled.problems.join("\n"));
  const quiet = screenProblems({ override: { "web/src/launch/screens/Money.tsx": read("web/src/launch/screens/Money.tsx").replace("Customer pickup", "Pickup") } });
  assert.ok(quiet.problems.some((p: string) => /Customer pickup/.test(p)), quiet.problems.join("\n"));
  assert.ok(REQUIRED_NOT_CONNECTED.length >= 7);
});

test("RULES.md R10 describes seven core screens plus launch screens, not 'not built here'", () => {
  const rules = read("RULES.md");
  const r10 = rules.split("\n").find((l) => l.startsWith("R10.")) ?? "";
  assert.doesNotMatch(r10, /not built here/);
  assert.doesNotMatch(r10, /Seven screens only/);
  assert.match(r10, /seven core hackathon screens/i);
  assert.match(r10, /41 App Map/);
  assert.match(r10, /Works now \/ Not connected yet/);
});
