// Unit tests: cost math, hard stop, replay lock, live-off default, retry, CSV export. No network: fetch is mocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { costUsd } from "../server/pricing.ts";
import { Ledger, BudgetExceededError, centralIso } from "../server/ledger.ts";
import { EmberClient, LiveCallsDisabledError } from "../server/ember-client.ts";
import { readSettings, HARD_STOP_USD, LIVE_DEMO_CAP_USD } from "../server/config.ts";
import { toCsv } from "../server/export.ts";

const tmpLedger = () => new Ledger(join(mkdtempSync(join(tmpdir(), "pe-")), "ledger.jsonl"));
const usage = (i: number, c: number, o: number, r = 0) => ({ input_tokens: i, cached_tokens: c, output_tokens: o, reasoning_tokens: r });

test("cost math uses Meta's published Ember rates", () => {
  assert.equal(costUsd(usage(100_000, 0, 0)), 0.01); // $0.10 per 1M input
  assert.equal(costUsd(usage(100_000, 100_000, 0)), 0.0004); // $0.004 per 1M cached input
  assert.equal(costUsd(usage(0, 0, 1_000_000)), 0.50);
  assert.equal(costUsd(usage(400, 0, 150)), 0.000115); // plan figure per photo
  assert.equal(costUsd(usage(200_001, 0, 0)), 0.0600003); // long-context tier bills the whole request
});

test("caps are $6.00 project and $0.50 live demo", () => {
  assert.equal(HARD_STOP_USD, 6);
  assert.equal(LIVE_DEMO_CAP_USD, 0.5);
});

test("hard stop refuses a call that would reach $6.00", () => {
  const l = tmpLedger();
  for (let k = 0; k < 6; k++) l.record({ feature: "t", reasoning_effort: "minimal", usage: usage(0, 0, 1_980_000), prompt_file: "p", prompt_text: "p", response_id: `r${k}` });
  assert.ok(Math.abs(l.totalUsd() - 5.94) < 1e-9);
  assert.throws(() => l.assertCanSpend(0.06), BudgetExceededError);
  assert.doesNotThrow(() => l.assertCanSpend(0.05));
});

test("ledger lines carry every trace field and a CT timestamp", () => {
  const l = tmpLedger();
  const e = l.record({ feature: "item_draft", reasoning_effort: "minimal", usage: usage(400, 100, 150, 20), prompt_file: "prompts/item-draft.md", prompt_text: "x", response_id: "resp_1", now: new Date("2026-11-25T15:00:00Z") });
  assert.equal(e.time, "2026-11-25T09:00:00-06:00");
  assert.equal(e.model, "muse-ember-1.0");
  const line = JSON.parse(readFileSync(l.path, "utf8").trim());
  for (const k of ["time", "feature", "model", "reasoning_effort", "input_tokens", "cached_tokens", "output_tokens", "reasoning_tokens", "cost_usd", "prompt_file", "prompt_sha256", "response_id"]) assert.ok(k in line, k);
});

test("defaults: replay mode, live calls off", () => {
  const s = readSettings({});
  assert.equal(s.mode, "replay");
  assert.equal(s.liveEnabled, false);
});

test("replay mode cannot create a live Ember client", () => {
  assert.throws(() => new EmberClient({ mode: "replay", liveEnabled: true, apiKey: "test", apiBase: "http://x", ledger: tmpLedger() }), LiveCallsDisabledError);
});

test("private mode still needs EMBER_LIVE_ENABLED=yes and a key", () => {
  assert.throws(() => new EmberClient({ mode: "private", liveEnabled: false, apiKey: "test", apiBase: "http://x", ledger: tmpLedger() }), LiveCallsDisabledError);
  assert.throws(() => new EmberClient({ mode: "private", liveEnabled: true, apiBase: "http://x", ledger: tmpLedger() }), LiveCallsDisabledError);
});

test("client retries 429, records usage, and the hard stop blocks before any request", async () => {
  const ledger = tmpLedger();
  let calls = 0;
  const fakeFetch = (async () => {
    calls++;
    if (calls === 1) return new Response("", { status: 429, headers: { "retry-after": "0" } });
    return new Response(JSON.stringify({ id: "resp_mock", output_text: "{}", usage: { input_tokens: 300, input_tokens_details: { cached_tokens: 200 }, output_tokens: 50, output_tokens_details: { reasoning_tokens: 10 } } }), { status: 200 });
  }) as typeof fetch;
  const c = new EmberClient({ mode: "private", liveEnabled: true, apiKey: "test-only", apiBase: "http://mock.invalid", ledger, fetchImpl: fakeFetch });
  const r = await c.respond({ feature: "item_draft", promptFile: "prompts/item-draft.md", input: "MOCK", reasoningEffort: "minimal", estimateUsd: 0.001 });
  assert.equal(calls, 2);
  assert.equal(r.usage.cached_tokens, 200);
  assert.equal(ledger.entries().length, 1);
  await assert.rejects(c.respond({ feature: "x", promptFile: "prompts/item-draft.md", input: "MOCK", reasoningEffort: "minimal", estimateUsd: 6 }), BudgetExceededError);
  assert.equal(calls, 2); // no request sent after the stop
});

test("live demo cap of $0.50 applies to live_demo calls only", async () => {
  const ledger = tmpLedger();
  ledger.record({ feature: "t", reasoning_effort: "minimal", usage: usage(0, 0, 990_000), prompt_file: "p", prompt_text: "p", response_id: "r", live_demo: true });
  const c = new EmberClient({ mode: "private", liveEnabled: true, apiKey: "test-only", apiBase: "http://mock.invalid", ledger, fetchImpl: (async () => { throw new Error("should not be called"); }) as typeof fetch });
  await assert.rejects(c.respond({ feature: "x", promptFile: "prompts/item-draft.md", input: "MOCK", reasoningEffort: "minimal", estimateUsd: 0.01, liveDemo: true }), BudgetExceededError);
});

test("CSV export includes approved lines only", () => {
  const base = { room: "Kitchen", description: "d", category: "c", brand: null, model: null, serial_number: null, condition_observed: "ok" };
  const csv = toCsv([{ id: "a", status: "approved", ...base }, { id: "b", status: "draft", ...base }]);
  assert.match(csv, /^id,room/);
  assert.match(csv, /\na,/);
  assert.doesNotMatch(csv, /\nb,/);
});

test("server in replay mode refuses live routes", async () => {
  const { handle } = await import("../server/server.ts");
  const r = handle("POST", "/api/live/item-draft");
  assert.equal(r.status, 403);
  const s = JSON.parse(String(handle("GET", "/api/status").body));
  assert.equal(s.mode, "replay");
  assert.equal(s.liveCalls, 0);
});
