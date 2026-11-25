// Spend guard tests: worst-case estimate, max_output_tokens on every request, reservations under concurrency,
// post-send failure billing, missing usage fallback, input validation, persistent live-demo ledger, and cap checks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { costUsd, worstCaseUsd, estimateInputTokens, decodeDataImageDimensions, rebuildInput, InvalidInputError, PRICES, USAGE_SUSPECT_INPUT_FACTOR, SAFETY_FACTOR, SCHEMA_MAX_BYTES, assertJsonSchemaSize } from "../server/pricing.ts";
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

async function realImage(width: number, height: number, format: "png" | "jpeg" | "webp" | "gif" = "png"): Promise<string> {
  const img = sharp({ create: { width, height, channels: 3, background: { r: 40, g: 80, b: 160 } } });
  const buf =
    format === "jpeg" ? await img.jpeg({ quality: 80, progressive: false }).toBuffer() :
    format === "webp" ? await img.webp().toBuffer() :
    format === "gif" ? await img.gif().toBuffer() :
    await img.png().toBuffer();
  const mime = format === "jpeg" ? "jpeg" : format;
  return `data:image/${mime};base64,${buf.toString("base64")}`;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  return out;
}

function craftApngWithLargeFctl(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(8, 0);
  ihdr.writeUInt32BE(8, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const fctl = Buffer.alloc(26);
  fctl.writeUInt32BE(0, 0);
  fctl.writeUInt32BE(640, 4);
  fctl.writeUInt32BE(480, 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("fcTL", fctl),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function craftWebpAnmfTrick(): Buffer {
  const vp8x = Buffer.alloc(18);
  vp8x.write("VP8X", 0);
  vp8x.writeUInt32LE(10, 4);
  vp8x[8] = 0x02; // animation
  vp8x[12] = 7; // canvas width 8
  vp8x[15] = 7; // canvas height 8
  const anmfData = Buffer.alloc(16);
  anmfData.writeUIntLE(639, 6, 3); // width-1
  anmfData.writeUIntLE(479, 9, 3); // height-1
  const anmf = Buffer.alloc(8 + anmfData.length);
  anmf.write("ANMF", 0);
  anmf.writeUInt32LE(anmfData.length, 4);
  anmfData.copy(anmf, 8);
  const content = Buffer.concat([vp8x, anmf]);
  const riff = Buffer.alloc(12 + content.length);
  riff.write("RIFF", 0);
  riff.writeUInt32LE(4 + content.length, 4);
  riff.write("WEBP", 8);
  content.copy(riff, 12);
  return riff;
}

async function outgoingJpegMeta(body: any): Promise<{ url: string; width: number; height: number; format: string }> {
  const urls: string[] = [];
  const visit = (p: any) => { if (p && p.type === "input_image" && typeof p.image_url === "string") urls.push(p.image_url); };
  const input = body.input;
  if (Array.isArray(input)) {
    for (const item of input) {
      if (item && item.type === "input_image") visit(item);
      else if (item && Array.isArray(item.content)) for (const p of item.content) visit(p);
    }
  }
  assert.equal(urls.length, 1);
  const m = urls[0].match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
  assert.ok(m, "outgoing image must be a JPEG data URL");
  const meta = await sharp(Buffer.from(m[1], "base64")).metadata();
  return { url: urls[0], width: meta.width ?? 0, height: meta.height ?? 0, format: meta.format ?? "" };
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

  // Valid <= 512 px PNG & JPEG data URLs pass (header-only fixtures for the cheap walk; real pixels for send).
  assert.deepEqual(decodeDataImageDimensions(pngDataUrl(512, 384)), { width: 512, height: 384 });
  assert.deepEqual(decodeDataImageDimensions(jpegDataUrl(256, 512)), { width: 256, height: 512 });
  const realPng = await realImage(512, 384, "png");
  const realJpeg = await realImage(256, 512, "jpeg");
  assert.deepEqual(decodeDataImageDimensions(realPng), { width: 512, height: 384 });
  assert.deepEqual(decodeDataImageDimensions(realJpeg), { width: 256, height: 512 });
  await c.respond(req(100, [{ role: "user", content: [{ type: "input_text", text: "item" }, { type: "input_image", image_url: realPng }] }]));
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
  const png = await realImage(16, 16, "png");

  await assert.rejects(c.respond(req(100, [{ type: "input_text", text: "ok", file_id: "abc" }])), InvalidInputError);
  await assert.rejects(c.respond(req(100, [{ type: "input_image", image_url: png, source: "https://evil.example" }])), InvalidInputError);
  assert.equal(bodies.length, 0);

  await c.respond(req(100, [{ role: "user", content: [{ type: "input_text", text: "item" }, { type: "input_image", image_url: png }] }]));
  assert.equal(bodies.length, 1);
  const sent = JSON.stringify(bodies[0].input);
  assert.equal(sent.includes("file_id"), false);
  assert.equal(sent.includes("source"), false);
  const out = bodies[0].input;
  assert.equal(out[0].role, "user");
  assert.deepEqual(out[0].content[0], { type: "input_text", text: "item" });
  assert.equal(out[0].content[1].type, "input_image");
  assert.notEqual(out[0].content[1].image_url, png);
  const meta = await outgoingJpegMeta(bodies[0]);
  assert.equal(meta.format, "jpeg");
  assert.ok(meta.width <= 512 && meta.height <= 512);
  assert.equal(sent.includes(png.slice(png.indexOf(",") + 1, png.indexOf(",") + 80)), false);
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

test("R1: concatenated JPEGs, APNG fcTL, and WebP ANMF are refused or re-encoded to a <=512 JPEG; raw bytes are never sent", async () => {
  const asUrl = (b: Buffer, type = "jpeg") => `data:image/${type};base64,${b.toString("base64")}`;
  const imgInput = (url: string) => [{ type: "input_image" as const, image_url: url }];

  const small = await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 10, g: 20, b: 30 } } }).jpeg({ progressive: false }).toBuffer();
  const large = await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 200, g: 10, b: 10 } } }).jpeg({ progressive: false }).toBuffer();
  const tiny = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } }).jpeg({ progressive: false }).toBuffer();

  const concat = Buffer.concat([small, large]); // 400x300 + 640x480
  const prefix = Buffer.concat([tiny, large]); // 8x8 prefix + 640x480
  assert.throws(() => decodeDataImageDimensions(asUrl(concat)), InvalidInputError);
  assert.throws(() => decodeDataImageDimensions(asUrl(prefix)), InvalidInputError);

  const apng = craftApngWithLargeFctl();
  assert.throws(() => decodeDataImageDimensions(asUrl(apng, "png")), InvalidInputError);

  const webpTrick = craftWebpAnmfTrick();
  assert.throws(() => decodeDataImageDimensions(asUrl(webpTrick, "webp")), InvalidInputError);

  async function refusedOrSmallOutgoing(url: string) {
    const bodies: any[] = [];
    const c = client(tmpLedger(), (async (_u: string, init: any) => { bodies.push(JSON.parse(init.body)); return okResponse(); }) as unknown as typeof fetch);
    try {
      await c.respond(req(100, imgInput(url)));
    } catch (e) {
      assert.ok(e instanceof InvalidInputError, String(e));
      assert.equal(bodies.length, 0);
      return;
    }
    assert.equal(bodies.length, 1);
    const meta = await outgoingJpegMeta(bodies[0]);
    assert.equal(meta.format, "jpeg");
    assert.ok(meta.width <= 512 && meta.height <= 512);
  }

  await refusedOrSmallOutgoing(asUrl(concat));
  await refusedOrSmallOutgoing(asUrl(prefix));
  await refusedOrSmallOutgoing(asUrl(apng, "png"));
  await refusedOrSmallOutgoing(asUrl(webpTrick, "webp"));

  const honest = await realImage(400, 300, "png");
  const bodies: any[] = [];
  const c = client(tmpLedger(), (async (_u: string, init: any) => { bodies.push(JSON.parse(init.body)); return okResponse(); }) as unknown as typeof fetch);
  await c.respond(req(100, imgInput(honest)));
  assert.equal(bodies.length, 1);
  const meta = await outgoingJpegMeta(bodies[0]);
  assert.equal(meta.format, "jpeg");
  assert.ok(meta.width <= 512 && meta.height <= 512);
  assert.notEqual(meta.url, honest);
});

test("R2: recorded cost is always max(reservation, computed); {1,1} and {0,100} are usage_suspect", async () => {
  const w = worstFor(200);
  for (const usageObj of [
    { input_tokens: 1, output_tokens: 1 },
    { input_tokens: 0, output_tokens: 100 },
  ]) {
    const l = tmpLedger();
    const computed = costUsd({ input_tokens: usageObj.input_tokens, cached_tokens: 0, output_tokens: usageObj.output_tokens, reasoning_tokens: 0 });
    await client(l, (async () => new Response(JSON.stringify({ id: "u", output_text: "{}", usage: usageObj }), { status: 200 })) as typeof fetch).respond(req(200));
    const e = l.entries()[0];
    assert.equal(e.usage_suspect, true, JSON.stringify(usageObj));
    assert.equal(e.cost_usd, Math.max(w, computed), JSON.stringify(usageObj));
    assert.equal(l.pendingUsd(), 0);
  }
});

test("R3: jsonSchema UTF-8 bytes are included in the token estimate and a schema over 16 KB is refused before reserve", async () => {
  const small = { name: "item", schema: { type: "object", properties: { a: { type: "string" } } } };
  const withSchema = estimateInputTokens("hello", "MOCK", small);
  const without = estimateInputTokens("hello", "MOCK");
  assert.ok(withSchema > without);

  const bigSchema = { name: "big", schema: { type: "object", description: "x".repeat(SCHEMA_MAX_BYTES) } };
  assert.ok(Buffer.byteLength(JSON.stringify(bigSchema.schema), "utf8") + Buffer.byteLength("big") > SCHEMA_MAX_BYTES);
  assert.throws(() => assertJsonSchemaSize(bigSchema), InvalidInputError);

  let fetches = 0;
  const l = tmpLedger();
  const c = client(l, (async () => { fetches++; return okResponse(); }) as typeof fetch);
  await assert.rejects(c.respond({ ...req(100), jsonSchema: bigSchema }), InvalidInputError);
  assert.equal(fetches, 0);
  assert.equal(l.entries().length, 0);
  assert.equal(l.pendingUsd(), 0);

  const prompt = readFileSync("prompts/item-draft.md", "utf8");
  const w = worstCaseUsd(estimateInputTokens(prompt, "MOCK", small), 100);
  await c.respond({ ...req(100), jsonSchema: small });
  assert.equal(fetches, 1);
  assert.equal(l.entries()[0].reserved_usd, w);
});


function jpegSofMarkers(buf: Buffer): number[] {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return [];
  const sofs: number[] = [];
  let pos = 2;
  while (pos < buf.length) {
    if (buf[pos] !== 0xff) break;
    while (pos < buf.length && buf[pos] === 0xff) pos++;
    if (pos >= buf.length) break;
    const marker = buf[pos++];
    if (marker === 0xd9) break;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (pos + 1 >= buf.length) break;
    const len = buf.readUInt16BE(pos);
    if (len < 2 || pos + len > buf.length) break;
    const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
    if (isSof) sofs.push(marker);
    if (marker === 0xda) break;
    pos += len;
  }
  return sofs;
}

test("R9: outgoing JPEG is baseline (SOF0, not progressive SOF2)", async () => {
  const honest = await realImage(64, 48, "png");
  const bodies: any[] = [];
  const c = client(tmpLedger(), (async (_u: string, init: any) => { bodies.push(JSON.parse(init.body)); return okResponse(); }) as unknown as typeof fetch);
  await c.respond(req(100, [{ type: "input_image", image_url: honest }]));
  const meta = await outgoingJpegMeta(bodies[0]);
  const buf = Buffer.from(meta.url.slice(meta.url.indexOf(",") + 1), "base64");
  const sofs = jpegSofMarkers(buf);
  assert.deepEqual(sofs, [0xc0], `expected baseline SOF0 only, got ${sofs.map((m) => "0x" + m.toString(16)).join(",")}`);
  assert.equal(sofs.includes(0xc2), false);
});
