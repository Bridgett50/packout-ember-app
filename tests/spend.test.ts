// Spend guard tests: worst-case estimate, max_output_tokens on every request, reservations under concurrency,
// post-send failure billing, missing usage fallback, input validation, persistent live-demo ledger, and cap checks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { costUsd, worstCaseUsd, estimateInputTokens, decodeDataImageDimensions, rebuildInput, InvalidInputError, PRICES, USAGE_SUSPECT_INPUT_FACTOR, SAFETY_FACTOR } from "../server/pricing.ts";
import { Ledger, BudgetExceededError } from "../server/ledger.ts";
import { EmberClient, LiveCallsDisabledError } from "../server/ember-client.ts";
import { readSettings, assertLiveDemoStorage, listenAddress } from "../server/config.ts";

const tmpLedger = () => new Ledger(join(mkdtempSync(join(tmpdir(), "pe-")), "ledger.jsonl"));
const usage = (i: number, c: number, o: number, r = 0) => ({ input_tokens: i, cached_tokens: c, output_tokens: o, reasoning_tokens: r });
const okResponse = () => new Response(JSON.stringify({ id: "resp_mock", output_text: "{}", usage: { input_tokens: 100, output_tokens: 10 } }), { status: 200 });
const fill = (l: Ledger, usd: number, live_demo = false) => l.record({ feature: "t", reasoning_effort: "minimal", usage: usage(0, 0, Math.round(usd / PRICES.standard.output * 1_000_000)), prompt_file: "p", prompt_text: "p", response_id: "r", live_demo });
const req = (maxOutputTokens: number, input: unknown = "MOCK") => ({ feature: "item_draft", promptFile: "prompts/item-draft.md", input, reasoningEffort: "minimal" as const, maxOutputTokens });
const client = (ledger: Ledger, fetchImpl: typeof fetch, mode: "private" | "live-demo" = "private") =>
  new EmberClient({ mode, liveEnabled: true, hasPasscode: true, apiKey: "test-only", apiBase: "http://mock.invalid", ledger, fetchImpl });

// Helper to create minimal valid PNG and JPEG headers in data URLs for dimension validation tests.
function pngDataUrl(width: number, height: number): string {
  const b = Buffer.alloc(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return `data:image/png;base64,${b.toString("base64")}`;
}

function jpegDataUrl(width: number, height: number): string {
  const b = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, (height >> 8) & 0xff, height & 0xff, (width >> 8) & 0xff, width & 0xff, 0x03, 0x01, 0x11, 0x00, 0xff, 0xd9]);
  return `data:image/jpeg;base64,${b.toString("base64")}`;
}

test("long-context pricing: cached and output tokens also bill at the higher tier", () => {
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
  assert.ok(estimateInputTokens("x".repeat(300), [{ type: "input_image", image_url: pngDataUrl(512, 512) }]) >= 2_000);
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
  assert.equal(l.pendingUsd(), 0);
});

test("finding 5: missing or non-numeric usage records reserved worst-case cost and flags usage_missing", async () => {
  for (const body of [
    { id: "resp_no_usage", output_text: "{}" },
    { id: "resp_bad_num", output_text: "{}", usage: { input_tokens: "100", output_tokens: 10 } },
    { id: "resp_nan", output_text: "{}", usage: { input_tokens: null, output_tokens: 10 } },
  ]) {
    const l = tmpLedger();
    const w = worstFor(200);
    const c = client(l, (async () => new Response(JSON.stringify(body), { status: 200 })) as typeof fetch);
    await c.respond(req(200));
    const entries = l.entries();
    assert.equal(entries.length, 1);
    assert.equal(entries[0].cost_usd, w);
    assert.equal(entries[0].usage_missing, true);
    assert.equal(l.pendingUsd(), 0);
  }
});

test("finding 6: post-send failure (5xx, network drop, non-JSON 200) records worst-case cost; pre-send failure releases reservation", async () => {
  const w = worstFor(100);

  // 500 after send
  const l500 = tmpLedger();
  await assert.rejects(client(l500, (async () => new Response("err", { status: 500 })) as typeof fetch).respond(req(100)));
  assert.equal(l500.pendingUsd(), 0);
  assert.equal(l500.entries().length, 1);
  assert.equal(l500.entries()[0].cost_usd, w);
  assert.equal(l500.entries()[0].send_failed, true);

  // Network drop after send
  const lDrop = tmpLedger();
  await assert.rejects(client(lDrop, (async () => { throw new Error("ECONNRESET"); }) as typeof fetch).respond(req(100)));
  assert.equal(lDrop.pendingUsd(), 0);
  assert.equal(lDrop.entries().length, 1);
  assert.equal(lDrop.entries()[0].cost_usd, w);
  assert.equal(lDrop.entries()[0].send_failed, true);

  // Non-JSON 200 after send
  const lNonJson = tmpLedger();
  await assert.rejects(client(lNonJson, (async () => new Response("<html>bad gateway</html>", { status: 200 })) as typeof fetch).respond(req(100)));
  assert.equal(lNonJson.pendingUsd(), 0);
  assert.equal(lNonJson.entries().length, 1);
  assert.equal(lNonJson.entries()[0].cost_usd, w);
  assert.equal(lNonJson.entries()[0].send_failed, true);

  // Pre-send failure (unserializable circular jsonSchema after reserve, before fetch) releases reservation without billing
  const lPre = tmpLedger();
  let fetchCalled = false;
  const circular: any = {};
  circular.self = circular;
  await assert.rejects(
    client(lPre, (async () => { fetchCalled = true; return okResponse(); }) as typeof fetch).respond({
      ...req(100),
      jsonSchema: { name: "bad", schema: circular },
    }),
  );
  assert.equal(fetchCalled, false);
  assert.equal(lPre.pendingUsd(), 0);
  assert.equal(lPre.entries().length, 0);
});

test("finding 7 / A2: Ledger and EmberClient refuse raised caps; mutation to 1000 is still refused by reserve()", () => {
  const path = join(mkdtempSync(join(tmpdir(), "pe-")), "l.jsonl");
  assert.throws(() => new Ledger(path, 1000, 0.5), BudgetExceededError);
  assert.throws(() => new Ledger(path, 6, 5), BudgetExceededError);
  assert.throws(() => new EmberClient({ mode: "live-demo", liveEnabled: true, hasPasscode: false, apiKey: "k", apiBase: "http://x", ledger: tmpLedger() }), LiveCallsDisabledError);

  const l = tmpLedger();
  assert.equal(l.hardStopUsd, 6);
  assert.equal(l.liveDemoCapUsd, 0.5);
  // Cap fields are readonly; assignment must not raise the cap used by reserve().
  try { (l as any).hardStopUsd = 1000; } catch { /* frozen / getter-only */ }
  try { (l as any).liveDemoCapUsd = 5; } catch { /* frozen / getter-only */ }
  try { Object.defineProperty(l, "hardStopUsd", { value: 1000, configurable: true }); } catch { /* frozen */ }
  fill(l, 5.94);
  assert.throws(() => l.reserve(0.06, false), BudgetExceededError); // still the $6.00 constant, not 1000
  assert.doesNotThrow(() => l.reserve(0.05, false));
});

test("finding 8: accepts only text and <= 512 px data-URL images; refuses input_file, URLs, and > 512 px images before send", async () => {
  let fetches = 0;
  const l = tmpLedger();
  const c = client(l, (async () => { fetches++; return okResponse(); }) as typeof fetch);

  // Valid <= 512 px PNG & JPEG data URLs pass
  assert.deepEqual(decodeDataImageDimensions(pngDataUrl(512, 384)), { width: 512, height: 384 });
  assert.deepEqual(decodeDataImageDimensions(jpegDataUrl(256, 512)), { width: 256, height: 512 });
  await c.respond(req(100, [{ role: "user", content: [{ type: "input_text", text: "item" }, { type: "input_image", image_url: pngDataUrl(512, 384) }] }]));
  assert.equal(fetches, 1);

  // Refused types/dimensions before fetch
  const badInputs: unknown[] = [
    [{ type: "input_file", file_url: "https://example.com/a.pdf" }],
    [{ type: "input_image", image_url: "https://example.com/photo.jpg" }],
    [{ type: "input_image", image_url: "http://127.0.0.1/secret.jpg" }],
    [{ type: "input_image", image_url: pngDataUrl(513, 200) }],
    [{ type: "input_image", image_url: jpegDataUrl(400, 800) }],
    [{ type: "input_audio", data: "AAAA" }],
  ];
  for (const bad of badInputs) {
    await assert.rejects(c.respond(req(100, bad)), InvalidInputError);
  }
  assert.equal(fetches, 1); // none of the rejected inputs touched fetch
});

test("finding 9: live-demo refuses to start without LEDGER_PERSISTENT=1 and an existing writable LEDGER_PATH", () => {
  const dir = mkdtempSync(join(tmpdir(), "pe-persist-"));
  assert.throws(() => assertLiveDemoStorage(readSettings({ APP_MODE: "live-demo", LEDGER_PATH: join(dir, "ledger.jsonl") })), /LEDGER_PERSISTENT=1/);
  assert.throws(() => assertLiveDemoStorage(readSettings({ APP_MODE: "live-demo", LEDGER_PERSISTENT: "1" })), /LEDGER_PATH/);
  assert.throws(() => assertLiveDemoStorage(readSettings({ APP_MODE: "live-demo", LEDGER_PERSISTENT: "1", LEDGER_PATH: join(dir, "missing", "ledger.jsonl") })), /does not exist/);
  assert.doesNotThrow(() => assertLiveDemoStorage(readSettings({ APP_MODE: "live-demo", LEDGER_PERSISTENT: "1", LEDGER_PATH: join(dir, "ledger.jsonl") })));
  assert.doesNotThrow(() => assertLiveDemoStorage(readSettings({ APP_MODE: "replay" })));
});

test("the $0.50 cap comes from live-demo deployment mode, not from the request", async () => {
  assert.equal(readSettings({ APP_MODE: "live-demo" }).mode, "live-demo");
  const l = tmpLedger();
  fill(l, 0.499, true);
  const demo = client(l, (async () => okResponse()) as typeof fetch, "live-demo");
  await assert.rejects(demo.respond(req(8_000)), /Live-demo cap/);
  await assert.rejects(demo.respond({ ...req(8_000), liveDemo: false } as any), /Live-demo cap/);
  const priv = client(l, (async () => okResponse()) as typeof fetch, "private");
  await priv.respond(req(8_000));
  const l2 = tmpLedger();
  await client(l2, (async () => okResponse()) as typeof fetch, "live-demo").respond(req(100));
  assert.equal(l2.entries()[0].live_demo, true);
});

function sofSegment(width: number, height: number): Buffer {
  return Buffer.from([0xff, 0xc0, 0x00, 0x0b, 0x08, (height >> 8) & 0xff, height & 0xff, (width >> 8) & 0xff, width & 0xff, 0x03, 0x01, 0x11, 0x00]);
}

test("A1: JPEG walks every SOF (including an injected small frame) and refuses any frame > 512 px; malformed/missing SOF is refused", () => {
  // A valid-looking 640x480 JPEG with a 1x1 SOF injected after SOI must be refused (max frame is 640x480).
  const sneaky = Buffer.concat([Buffer.from([0xff, 0xd8]), sofSegment(1, 1), sofSegment(640, 480), Buffer.from([0xff, 0xd9])]);
  assert.throws(() => decodeDataImageDimensions(`data:image/jpeg;base64,${sneaky.toString("base64")}`), InvalidInputError);

  const justSmall = Buffer.concat([Buffer.from([0xff, 0xd8]), sofSegment(1, 1), Buffer.from([0xff, 0xd9])]);
  assert.deepEqual(decodeDataImageDimensions(`data:image/jpeg;base64,${justSmall.toString("base64")}`), { width: 1, height: 1 });

  const noSof = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  assert.throws(() => decodeDataImageDimensions(`data:image/jpeg;base64,${noSof.toString("base64")}`), InvalidInputError);

  const truncated = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08]);
  assert.throws(() => decodeDataImageDimensions(`data:image/jpeg;base64,${truncated.toString("base64")}`), InvalidInputError);

  // GIF: logical screen 1x1 plus an image descriptor 640x480 must be refused.
  const gif = Buffer.from([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
    0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, // 1x1 logical screen, no GCT
    0x2c, 0x00, 0x00, 0x00, 0x00, 0x80, 0x02, 0xe0, 0x01, 0x00, // image 640x480
    0x02, 0x00, // LZW min code size + empty sub-block
    0x3b,
  ]);
  assert.throws(() => decodeDataImageDimensions(`data:image/gif;base64,${gif.toString("base64")}`), InvalidInputError);

  // A 1x1 GIF with a matching 1x1 descriptor is accepted.
  const gifOk = Buffer.from([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61,
    0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
    0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0x02, 0x00,
    0x3b,
  ]);
  assert.deepEqual(decodeDataImageDimensions(`data:image/gif;base64,${gifOk.toString("base64")}`), { width: 1, height: 1 });
});

test("A3+B1: zero usage, output over max_output_tokens, or input > 4x the reserved estimate records max(reserved, computed) and flags usage_suspect; later calls are refused once the ledger is at or past the hard stop", async () => {
  const estimated = estimateInputTokens(readFileSync("prompts/item-draft.md", "utf8"), "MOCK");
  const w = worstFor(200);

  // 0 input and 0 output
  const lZero = tmpLedger();
  await client(lZero, (async () => new Response(JSON.stringify({ id: "z", output_text: "{}", usage: { input_tokens: 0, output_tokens: 0 } }), { status: 200 })) as typeof fetch).respond(req(200));
  assert.equal(lZero.entries()[0].usage_suspect, true);
  assert.equal(lZero.entries()[0].cost_usd, w);
  assert.equal(lZero.pendingUsd(), 0);

  // output_tokens > maxOutputTokens: computed cost may exceed reserved
  const lOut = tmpLedger();
  const bigOut = 50_000; // > 200
  const computedOut = costUsd({ input_tokens: 100, cached_tokens: 0, output_tokens: bigOut, reasoning_tokens: 0 });
  await client(lOut, (async () => new Response(JSON.stringify({ id: "o", output_text: "{}", usage: { input_tokens: 100, output_tokens: bigOut } }), { status: 200 })) as typeof fetch).respond(req(200));
  assert.equal(lOut.entries()[0].usage_suspect, true);
  assert.equal(lOut.entries()[0].cost_usd, Math.max(w, computedOut));

  // input_tokens > 4x reserved input estimate
  const lIn = tmpLedger();
  const hugeIn = estimated * USAGE_SUSPECT_INPUT_FACTOR + 1;
  const computedIn = costUsd({ input_tokens: hugeIn, cached_tokens: 0, output_tokens: 10, reasoning_tokens: 0 });
  await client(lIn, (async () => new Response(JSON.stringify({ id: "i", output_text: "{}", usage: { input_tokens: hugeIn, output_tokens: 10 } }), { status: 200 })) as typeof fetch).respond(req(200));
  assert.equal(lIn.entries()[0].usage_suspect, true);
  assert.equal(lIn.entries()[0].cost_usd, Math.max(worstFor(200), computedIn));

  // A recorded suspect line may push the ledger past the hard stop; subsequent calls must be refused.
  const lCap = tmpLedger();
  fill(lCap, 5.90);
  const enormousOut = 2_000_000; // $1.00 at standard output rates, well over remaining budget
  const computedPast = costUsd({ input_tokens: 100, cached_tokens: 0, output_tokens: enormousOut, reasoning_tokens: 0 });
  assert.ok(computedPast > 0.10);
  const cCap = client(lCap, (async () => new Response(JSON.stringify({ id: "past", output_text: "{}", usage: { input_tokens: 100, output_tokens: enormousOut } }), { status: 200 })) as typeof fetch);
  await cCap.respond(req(200));
  assert.equal(lCap.entries().at(-1)?.usage_suspect, true);
  assert.ok(lCap.totalUsd() >= 6);
  await assert.rejects(cCap.respond(req(200)), BudgetExceededError);
});

test("A4: outgoing input is rebuilt to only input_text / input_image; unknown keys (file_id, source) are refused and never reach the fetch body", async () => {
  const bodies: any[] = [];
  const c = client(tmpLedger(), (async (_u: string, init: any) => { bodies.push(JSON.parse(init.body)); return okResponse(); }) as unknown as typeof fetch);
  const png = pngDataUrl(16, 16);

  await assert.rejects(c.respond(req(100, [{ type: "input_text", text: "ok", file_id: "abc" }])), InvalidInputError);
  await assert.rejects(c.respond(req(100, [{ type: "input_image", image_url: png, source: "https://evil.example" }])), InvalidInputError);
  assert.equal(bodies.length, 0);

  const rebuilt = rebuildInput([{ role: "user", content: [{ type: "input_text", text: "item" }, { type: "input_image", image_url: png }] }]);
  await c.respond(req(100, [{ role: "user", content: [{ type: "input_text", text: "item" }, { type: "input_image", image_url: png }] }]));
  assert.equal(bodies.length, 1);
  const sent = JSON.stringify(bodies[0].input);
  assert.equal(sent.includes("file_id"), false);
  assert.equal(sent.includes("source"), false);
  assert.deepEqual(bodies[0].input, rebuilt);
  assert.deepEqual(bodies[0].input, [{ role: "user", content: [{ type: "input_text", text: "item" }, { type: "input_image", image_url: png }] }]);
});

test("B3: the server listen address uses HOST (default 0.0.0.0) and PORT (default 8787)", () => {
  assert.deepEqual(listenAddress({}), { host: "0.0.0.0", port: 8787 });
  assert.deepEqual(listenAddress({ HOST: "127.0.0.1", PORT: "9000" }), { host: "127.0.0.1", port: 9000 });
  assert.throws(() => listenAddress({ PORT: "0" }), /Invalid PORT/);
});

test("C6: input-token estimate uses UTF-8 byte length, so rare Unicode is not under-counted", () => {
  const ascii = "a".repeat(10_000);
  const rare = "\u{1F600}".repeat(10_000); // 10,000 4-byte emoji (40 KB), JS string length 20,000
  assert.equal(Buffer.byteLength(ascii, "utf8"), 10_000);
  assert.equal(Buffer.byteLength(rare, "utf8"), 40_000);
  assert.equal(rare.length, 20_000);
  const estAscii = estimateInputTokens("", ascii);
  const estRare = estimateInputTokens("", rare);
  const fromBytes = (n: number) => Math.ceil((n / 3) * SAFETY_FACTOR) + 1;
  assert.equal(estAscii, fromBytes(10_000));
  assert.equal(estRare, fromBytes(40_000));
  assert.ok(estRare > fromBytes(rare.length)); // byte length is more conservative than JS string length
});
