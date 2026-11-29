// B7: Muse Ember is the only model the app calls. Any mention of Grok must carry the build-time disclosure,
// and RULES.md is no longer skipped. No live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { modelProblems, GROK_DISCLOSURE } from "../checkers/check-models.mjs";

test("check-models flags an unflagged Grok mention and accepts one that carries the disclosure", () => {
  assert.equal(GROK_DISCLOSURE, "build-time data prep tool, never called by the app");
  const bad = modelProblems([{ file: "README.md", text: "Photos were screened by Grok Bot." }]);
  assert.equal(bad.problems.length, 1);
  assert.match(bad.problems[0], /Grok/);
  const ok = modelProblems([{ file: "README.md", text: `Grok Bot screened photos (a ${GROK_DISCLOSURE}).\nCalls use muse-ember-1.0.` }]);
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.emberRefs, 1);
});

test("check-models still flags other model names and now reads RULES.md", () => {
  assert.equal(modelProblems([{ file: "RULES.md", text: "Reviewed by Claude.\nmuse-ember-1.0" }]).problems.length, 1);
  assert.equal(modelProblems([{ file: "server/x.ts", text: 'const m = "gpt-4o";\nmuse-ember-1.0' }]).problems.length, 1);
  assert.equal(modelProblems([{ file: "server/x.ts", text: 'const m = "muse-spark-1.0";\nmuse-ember-1.0' }]).problems.length, 2);
  assert.equal(modelProblems([{ file: "server/x.ts", text: 'fetch("https://api.x.ai/v1");\nmuse-ember-1.0' }]).problems.length, 1);
  assert.equal(modelProblems([{ file: "package.json", text: '{"dependencies":{"openai":"1"}}\nmuse-ember-1.0' }]).problems.length, 1);
});

test("the README discloses the offline Grok step plainly and keeps its damage-tag match counts apart from 97 of 118", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const lines = readme.split("\n");
  const top = lines.slice(0, 12).join("\n");
  assert.match(top, /only AI model this app calls is Muse Ember \(`muse-ember-1\.0`\)/);
  assert.match(top, /Grok Bot/);
  for (const l of lines) {
    if (/97 of 118|97\/118/.test(l)) assert.doesNotMatch(l, /25 of 32|31 of 32/, "damage-tag counts must not share a line with 97 of 118");
  }
  const rules = readFileSync(new URL("../RULES.md", import.meta.url), "utf8");
  assert.match(rules, new RegExp(GROK_DISCLOSURE));
});

test("the repo model checker exits 0 on the current tree", () => {
  const script = fileURLToPath(new URL("../checkers/check-models.mjs", import.meta.url));
  const r = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /PASS check-models/);
});
