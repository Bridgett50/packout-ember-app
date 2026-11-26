import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EmberClient } from "../server/ember-client.ts";
import { Ledger } from "../server/ledger.ts";
import {
  isTruncatedResponse,
  packTurnAction,
  PACK_MAX_OUTPUT_TOKENS,
  PACK_TRUNCATION_MAX_RETRIES,
} from "../server/pack-turn.ts";

test("isTruncatedResponse detects finish_reason length and equivalent incomplete reasons", () => {
  assert.equal(isTruncatedResponse({ finish_reason: "length" }), true);
  assert.equal(isTruncatedResponse({ choices: [{ finish_reason: "length" }] }), true);
  assert.equal(isTruncatedResponse({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }), true);
  assert.equal(isTruncatedResponse({ status: "incomplete", incomplete_details: { reason: "length" } }), true);
  assert.equal(isTruncatedResponse({ stop_reason: "max_tokens" }), true);
  assert.equal(isTruncatedResponse({ status: "incomplete" }), true);
  assert.equal(isTruncatedResponse({ status: "completed", output_text: "ok", usage: { output_tokens: 797 } }), false);
  assert.equal(isTruncatedResponse({ status: "incomplete", incomplete_details: { reason: "content_filter" } }), false);
  assert.equal(isTruncatedResponse({ finish_reason: "stop" }), false);
  assert.equal(isTruncatedResponse(null), false);
});

test("a truncated pack answer is retried up to two times and is not treated as the model stopping", () => {
  assert.equal(PACK_MAX_OUTPUT_TOKENS, 2000);
  assert.equal(PACK_TRUNCATION_MAX_RETRIES, 2);
  assert.equal(packTurnAction(false, 0), "apply");
  assert.equal(packTurnAction(true, 0), "retry");
  assert.equal(packTurnAction(true, 1), "retry");
  assert.equal(packTurnAction(true, 2), "fail");
  assert.equal(packTurnAction(true, 2), "fail");
  // A complete "no tool calls" answer is applied (or nudged), never classified as a cut-off retry.
  assert.equal(packTurnAction(false, 0), "apply");
});

test("EmberClient.respond flags a length-truncated body so the pack loop can retry it", async () => {
  const ledger = new Ledger(join(mkdtempSync(join(tmpdir(), "pe-")), "ledger.jsonl"));
  const fakeFetch = (async () =>
    new Response(
      JSON.stringify({
        id: "resp_cut",
        status: "incomplete",
        incomplete_details: { reason: "max_output_tokens" },
        output_text: "Packing your Living room —",
        usage: { input_tokens: 100, output_tokens: 800 },
      }),
      { status: 200 },
    )) as typeof fetch;
  const c = new EmberClient({
    mode: "private",
    liveEnabled: true,
    apiKey: "test-only",
    apiBase: "http://mock.invalid",
    ledger,
    fetchImpl: fakeFetch,
  });
  const r = await c.respond({
    feature: "pack_agent",
    promptFile: "prompts/pack-agent.md",
    input: "MOCK",
    reasoningEffort: "low",
    maxOutputTokens: PACK_MAX_OUTPUT_TOKENS,
  });
  assert.equal(r.truncated, true);
  assert.equal(isTruncatedResponse(r.raw), true);
  assert.equal(packTurnAction(r.truncated, 0), "retry");
});

test("isTruncatedResponse matches the recorded Meta truncation-probe shape", () => {
  const probe = JSON.parse(readFileSync("data/gate2-run/truncation-probe.json", "utf8"));
  assert.equal(probe.outcome, "truncated");
  assert.equal(probe.detector_isTruncatedResponse, true);
  assert.equal(probe.observed_signals.status, "incomplete");
  assert.equal(probe.observed_signals.incomplete_details.reason, "max_output_tokens");
  assert.equal(probe.raw.status, "incomplete");
  assert.equal(probe.raw.incomplete_details.reason, "max_output_tokens");
  assert.equal(probe.raw.usage.output_tokens, 20);
  // The API also returns output[0].status "incomplete" and a request field truncation: "disabled".
  // The cut-off signal is status + incomplete_details.reason, which the detector already matches.
  assert.equal(isTruncatedResponse(probe.raw), true);
});
