// Relay settings and relay-then-direct fallback. Mocks only: no key, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { museRelay, withFallback, photoDescribeEnabled, isRelayStopError, type DescribeClient } from "../server/photo-describe.ts";

const SECRET = "x".repeat(32);
const ok = (id: string): DescribeClient => ({ async respond() { return { id, text: "{}", usage: { input_tokens: 1, cached_tokens: 0, output_tokens: 1, reasoning_tokens: 0 } }; } });
const fail = (msg: string): DescribeClient => ({ async respond() { throw new Error(msg); } });

test("relay settings need an https URL and a long secret, and end in /v1", () => {
  assert.equal(museRelay({}), null);
  assert.equal(museRelay({ MUSE_RELAY_URL: "http://a.example", MUSE_RELAY_SECRET: SECRET }), null);
  assert.equal(museRelay({ MUSE_RELAY_URL: "https://a.example", MUSE_RELAY_SECRET: "short" }), null);
  assert.deepEqual(museRelay({ MUSE_RELAY_URL: "https://a.example/", MUSE_RELAY_SECRET: SECRET }), { apiBase: "https://a.example/v1", secret: SECRET });
  assert.deepEqual(museRelay({ MUSE_RELAY_URL: "https://a.example/v1", MUSE_RELAY_SECRET: SECRET }), { apiBase: "https://a.example/v1", secret: SECRET });
});

test("photo describe can run on the relay alone, still only with PHOTO_DESCRIBE=muse", () => {
  assert.equal(photoDescribeEnabled({ PHOTO_DESCRIBE: "muse", MUSE_RELAY_URL: "https://a.example", MUSE_RELAY_SECRET: SECRET }), true);
  assert.equal(photoDescribeEnabled({ MUSE_RELAY_URL: "https://a.example", MUSE_RELAY_SECRET: SECRET }), false);
});

test("relay first, direct call as the fallback, billing errors not retried", async () => {
  const req = {} as any;
  assert.equal((await withFallback(ok("relay"), ok("direct")).respond(req)).id, "relay");
  assert.equal((await withFallback(fail("HTTP 502"), ok("direct")).respond(req)).id, "direct");
  await assert.rejects(withFallback(fail("HTTP 502"), null).respond(req), /502/);
  await assert.rejects(withFallback(fail("HTTP 402: insufficient credits"), ok("direct")).respond(req), /402/);
});

test("a relay 429 or daily cap does not fall through to the direct key", async () => {
  const req = {} as any;
  let directCalls = 0;
  const direct: DescribeClient = {
    async respond() {
      directCalls += 1;
      return { id: "direct", text: "{}", usage: { input_tokens: 1, cached_tokens: 0, output_tokens: 1, reasoning_tokens: 0 } };
    },
  };
  const relayCap = fail('Muse Ember request failed: HTTP 429: {"error":{"message":"Relay daily cap reached.","code":"rate_limit_exceeded"}}');
  await assert.rejects(withFallback(relayCap, direct).respond(req), /429/);
  await assert.rejects(withFallback(fail("Relay daily cap reached."), direct).respond(req), /daily cap/);
  assert.equal(isRelayStopError(new Error("HTTP 429")), true);
  assert.equal(directCalls, 0);
  assert.equal((await withFallback(fail("HTTP 502"), direct).respond(req)).id, "direct");
  assert.equal(directCalls, 1);
});
