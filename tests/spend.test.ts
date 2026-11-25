// Spend guard tests: worst-case estimate, max_output_tokens on every request, reservations under concurrency,
// non-positive estimates, and the $0.50 live-demo cap set by deployment mode. No network: fetch is mocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { costUsd, worstCaseUsd, estimateInputTokens, PRICES } from "../server/pricing.ts";
import { Ledger, BudgetExceededError } from "../server/ledger.ts";
import { EmberClient, LiveCallsDisabledError } from "../server/ember-client.ts";
import { readSettings } from "../server/config.ts";

const tmpLedger = () => new Ledger(join(mkdtempSync(join(tmpdir(), "pe-")), "ledger.jsonl"));
const usage = (i: number, c: number, o: number, r = 0) => ({ input_tokens: i, cached_tokens: c, output_tokens: o, reasoning_tokens: r });
const okResponse = () => new Response(JSON.stringify({ id: "resp_mock", output_text: "{}", usage: { input_tokens: 100, output_tokens: 10 } }), { status: 200 });
const fill = (l: Ledger, usd: number, live_demo = false) => l.record({ feature: "t", reasoning_effort: "minimal", usage: usage(0, 0, Math.round(usd / PRICES.standard.output * 1_000_000)), prompt_file: "p", prompt_text: "p", response_id: "r", live_demo });
const req = (maxOutputTokens: number) => ({ feature: "item_draft", promptFile: "prompts/item-draft.md", input: "MOCK", reasoningEffort: "minimal" as const, maxOutputTokens });
const client = (ledger: Ledger, fetchImpl: typeof fetch, mode: "private" | "live-demo" = "private") =>
  new EmberClient({ mode, liveEnabled: true, hasPasscode: true, apiKey: "test-only", apiBase: "http://mock.invalid", ledger, fetchImpl });

test("long-context pricing: cached and output tokens also bill at the higher tier", () => {
  // 300K input (100K cached) + 10K output: 200K x $0.30 + 100K x $0.012 + 10K x $1.50, per 1M
  assert.equal(costUsd(usage(300_000, 100_000, 10_000)), 0.0762);
});

test("exactly 200,000 input tokens bills at the standard tier", () => {
  assert.equal(costUsd(usage(200_000, 0, 0)), 0.02);
  assert.equal(costUsd(usage(200_000, 0, 1_000)), 0.0205);
  assert.equal(costUsd(usage(200_001, 0, 1_000)), 0.0615003);
});

test("worst case = all input uncached + full max_output_tokens, and it must be positive", () => {
  assert.equal(worstCaseUsd(1_000, 1_000), 0.0006);
  assert.equal(worstCaseUsd(250_000, 1_000), 0.0765);
  assert.throws(() => worstCaseUsd(0, 100), RangeError);
  assert.throws(() => worstCaseUsd(100, 0), RangeError);
  assert.throws(() => worstCaseUsd(100, 1.5), RangeError);
  assert.ok(estimateInputTokens("", "") > 0);
  assert.ok(estimateInputTokens("x".repeat(300), [{ type: "input_image", image_url: "data:..." }]) >= 2_000);
});

test("the ledger refuses zero, negative, NaN, and missing estimates", () => {
  const l = tmpLedger();
  for (const bad of [0, -0.01, NaN, Infinity, undefined as unknown as number]) assert.throws(() => l.reserve(bad, false), BudgetExceededError, String(bad));
});

test("every request sends max_output_tokens; missing, zero, or oversized limits are refused before fetch", async () => {
  const bodies: any[] = [];
  const c = client(tmpLedger(), (async (_u: string, init: any) => { bodies.push(JSON.parse(init.body)); return okResponse(); }) as unknown as typeof fetch);
  await c.respond(req(700));
  assert.equal(bodies[0].max_output_tokens, 700);
  for (const bad of [0, -5, 1.5, 100_000, undefined as unknown as number]) await assert.rejects(c.respond(req(bad)), BudgetExceededError, String(bad));
  assert.equal(bodies.length, 1);
});

const worstFor = (maxOut: number) => worstCaseUsd(estimateInputTokens(readFileSync("prompts/item-draft.md", "utf8"), "MOCK"), maxOut);

test("refuses unless the worst case fits the remaining budget", async () => {
  const w = worstFor(8_000);
  assert.ok(w > 0.004 && w < 0.01, String(w));
  const l = tmpLedger();
  fill(l, 6 - 2 * w); // room for one worst case, not two
  let calls = 0;
  const c = client(l, (async () => { calls++; return okResponse(); }) as typeof fetch);
  await c.respond(req(8_000)); // fits: actual cost is tiny
  fill(l, w); // now less than one worst case is left
  await assert.rejects(c.respond(req(8_000)), BudgetExceededError);
  assert.equal(calls, 1); // no request sent after the refusal
});

test("concurrent calls cannot both pass: the first reserves its worst case", async () => {
  const w = worstFor(4_000);
  const l = tmpLedger();
  fill(l, 6 - 1.5 * w); // one worst case fits; two do not
  let calls = 0;
  let releaseFetch!: () => void;
  const gate = new Promise<void>((r) => (releaseFetch = r));
  const c = client(l, (async () => { calls++; await gate; return okResponse(); }) as typeof fetch);
  const first = c.respond(req(4_000));
  const second = c.respond(req(4_000));
  const outcome = await Promise.race([second.then(() => "passed", () => "refused"), new Promise((r) => setTimeout(() => r("hung"), 2_000))]);
  releaseFetch();
  await first;
  assert.equal(outcome, "refused");
  assert.equal(calls, 1);
  assert.equal(l.pendingUsd(), 0); // the reservation was settled by the ledger line
});

test("a failed request releases its reservation", async () => {
  const l = tmpLedger();
  const c = client(l, (async () => new Response("", { status: 500 })) as typeof fetch);
  await assert.rejects(c.respond(req(100)));
  assert.equal(l.pendingUsd(), 0);
  assert.equal(l.entries().length, 0);
});

test("the $0.50 cap comes from live-demo deployment mode, not from the request", async () => {
  assert.equal(readSettings({ APP_MODE: "live-demo" }).mode, "live-demo");
  const l = tmpLedger();
  fill(l, 0.499, true);
  const demo = client(l, (async () => okResponse()) as typeof fetch, "live-demo");
  await assert.rejects(demo.respond(req(8_000)), /Live-demo cap/);
  // A request cannot opt out: extra fields are ignored and the mode still applies.
  await assert.rejects(demo.respond({ ...req(8_000), liveDemo: false } as any), /Live-demo cap/);
  // The owner's private mode is not limited by the demo cap (only by the $6.00 hard stop).
  const priv = client(l, (async () => okResponse()) as typeof fetch, "private");
  await priv.respond(req(8_000));
  // Every live-demo call is tagged in the trace.
  const l2 = tmpLedger();
  await client(l2, (async () => okResponse()) as typeof fetch, "live-demo").respond(req(100));
  assert.equal(l2.entries()[0].live_demo, true);
});

test("live-demo mode needs a passcode and cannot raise the cap", () => {
  assert.throws(() => new EmberClient({ mode: "live-demo", liveEnabled: true, hasPasscode: false, apiKey: "k", apiBase: "http://x", ledger: tmpLedger() }), LiveCallsDisabledError);
  const big = new Ledger(join(mkdtempSync(join(tmpdir(), "pe-")), "l.jsonl"), 6, 5);
  assert.throws(() => new EmberClient({ mode: "live-demo", liveEnabled: true, hasPasscode: true, apiKey: "k", apiBase: "http://x", ledger: big }), LiveCallsDisabledError);
});
