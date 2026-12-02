// Photo describe must honor EMBER_LIVE_ENABLED and LIVE_DEMO_CAP_USD. Mocked fetch only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger, BudgetExceededError } from "../server/ledger.ts";
import { EmberClient } from "../server/ember-client.ts";
import { LIVE_DEMO_CAP_USD } from "../server/config.ts";
import { photoDescribeClientPlan } from "../server/photo-describe.ts";

const tmpLedger = () => new Ledger(join(mkdtempSync(join(tmpdir(), "pe-cap-")), "ledger.jsonl"));

test("photo describe stays off unless live calls are enabled, and the plan always applies the live-demo cap", () => {
  assert.equal(photoDescribeClientPlan({ mode: "replay", liveEnabled: false }), null);
  assert.equal(photoDescribeClientPlan({ mode: "private", liveEnabled: false }), null);
  const replay = photoDescribeClientPlan({ mode: "replay", liveEnabled: true });
  assert.equal(replay?.mode, "private");
  assert.equal(replay?.liveEnabled, true);
  assert.equal(replay?.enforceLiveDemoCap, true);
  const demo = photoDescribeClientPlan({ mode: "live-demo", liveEnabled: true, hasPasscode: true });
  assert.equal(demo?.mode, "live-demo");
  assert.equal(demo?.enforceLiveDemoCap, true);
  assert.equal(LIVE_DEMO_CAP_USD, 0.5);
});

test("photo describe refuses another call once live-demo spend reaches $0.50, and does not send it", async () => {
  const ledger = tmpLedger();
  ledger.record({
    feature: "photo_describe",
    reasoning_effort: "minimal",
    usage: { input_tokens: 1, cached_tokens: 0, output_tokens: 1, reasoning_tokens: 0 },
    prompt_file: "prompts/item-draft.md",
    prompt_text: "seed",
    response_id: "seed",
    live_demo: true,
    cost_usd_override: 0.5,
  });
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return new Response("nope", { status: 500 });
  }) as typeof fetch;
  const capped = new EmberClient({
    mode: "private",
    liveEnabled: true,
    enforceLiveDemoCap: true,
    apiKey: "test-only",
    apiBase: "http://mock.invalid",
    ledger,
    fetchImpl,
  });
  await assert.rejects(
    capped.respond({ feature: "photo_describe", promptFile: "prompts/item-draft.md", input: "MOCK", reasoningEffort: "minimal", maxOutputTokens: 100 }),
    BudgetExceededError,
  );
  assert.equal(calls, 0);

  const open = tmpLedger();
  const allowed = new EmberClient({
    mode: "private",
    liveEnabled: true,
    enforceLiveDemoCap: true,
    apiKey: "test-only",
    apiBase: "http://mock.invalid",
    ledger: open,
    fetchImpl: (async () => new Response(JSON.stringify({
      id: "resp_cap_ok",
      output_text: "{}",
      usage: { input_tokens: 10, output_tokens: 4 },
    }), { status: 200 })) as typeof fetch,
  });
  const res = await allowed.respond({ feature: "photo_describe", promptFile: "prompts/item-draft.md", input: "MOCK", reasoningEffort: "minimal", maxOutputTokens: 100 });
  assert.equal(res.id, "resp_cap_ok");
  assert.equal(open.entries()[0]?.live_demo, true);
  assert.equal(open.entries()[0]?.feature, "photo_describe");
});
