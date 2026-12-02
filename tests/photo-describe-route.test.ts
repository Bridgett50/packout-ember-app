// POST /api/review/photo with a mock Muse client: no key, no network, no cost.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { handleRequest, setDescribeClientForTests } from "../server/server.ts";
import { OWNER_ROLE_HDR } from "./owner-headers.ts";
import { resetDescribeCapsForTests, type DescribeClient } from "../server/photo-describe.ts";

beforeEach(() => { resetDescribeCapsForTests(); setDescribeClientForTests(undefined); });

const draft = { photo_index: 0, description: "Black electric guitar with white pickguard and chrome bridge", category: "Guitar", brand: null, model: null, serial_number: null, condition_observed: "No visible damage", damage_notes: null, fragile: true, electronics: false, high_value: false, confidence: 0.93 };
const mock = (): DescribeClient => ({ async respond() { return { id: "r1", text: JSON.stringify({ items: [draft] }), usage: { input_tokens: 700, cached_tokens: 0, output_tokens: 90, reasoning_tokens: 0 } }; } });
const jpeg = () => sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 30, g: 60, b: 90 } } }).jpeg().toBuffer();

async function session() {
  const res = await handleRequest("GET", "/api/review", "", {}, "127.0.0.1");
  const cookie = String(res.headers?.["Set-Cookie"] ?? "").split(";")[0];
  return { cookie, token: JSON.parse(String(res.body)).reviewToken as string };
}
const post = (path: string, body: unknown, cookie: string) => handleRequest("POST", path, JSON.stringify(body), { cookie, "content-type": "application/json" }, "127.0.0.1");

test("an uploaded photo is described, added above the replay lines, shown-acked, and its match is kept", async () => {
  setDescribeClientForTests(mock());
  const { cookie, token } = await session();
  const res = await post("/api/review/photo", { reviewToken: token, data_base64: (await jpeg()).toString("base64") }, cookie);
  assert.equal(res.status, 200, String(res.body));
  const out = JSON.parse(String(res.body));
  assert.equal(out.status, "described");
  assert.equal(out.line.id, "item-101");
  assert.equal(out.line.description, draft.description);
  assert.match(out.line.photo_data_url, /^data:image\/jpeg;base64,/);
  const list = await handleRequest("GET", "/api/review", "", { cookie }, "127.0.0.1");
  const items = JSON.parse(String(list.body)).items;
  assert.equal(items[0].id, "item-101");
  assert.equal(items.length, 51);
  const shown = await post("/api/review/shown", { reviewToken: token, id: "item-101" }, cookie);
  assert.equal(shown.status, 200, String(shown.body));
  const approved = await handleRequest("POST", "/api/review/item-101/approve", JSON.stringify({ reviewToken: token }), { cookie, "content-type": "application/json", ...OWNER_ROLE_HDR }, "127.0.0.1");
  assert.equal(approved.status, 200, String(approved.body));
});

test("without a Muse client the photo route says it is off, and a bad token or bad photo is refused", async () => {
  const { cookie, token } = await session();
  assert.equal((await post("/api/review/photo", { reviewToken: token, data_base64: (await jpeg()).toString("base64") }, cookie)).status, 409);
  setDescribeClientForTests(mock());
  assert.equal((await post("/api/review/photo", { reviewToken: "nope", data_base64: "AAAA" }, cookie)).status, 403);
  assert.equal((await post("/api/review/photo", { reviewToken: token, data_base64: "not an image" }, cookie)).status, 400);
});

test("a session may add at most 10 photo lines", async () => {
  setDescribeClientForTests(mock());
  const { cookie, token } = await session();
  const b64 = (await jpeg()).toString("base64");
  for (let i = 0; i < 10; i++) assert.equal((await post("/api/review/photo", { reviewToken: token, data_base64: b64 }, cookie)).status, 200);
  assert.equal((await post("/api/review/photo", { reviewToken: token, data_base64: b64 }, cookie)).status, 429);
});

test("status reports the describe step and its caps", async () => {
  const res = await handleRequest("GET", "/api/status", "", {}, "127.0.0.1");
  const s = JSON.parse(String(res.body));
  assert.equal(s.photoDescribe, false);
  assert.equal(s.photoDescribeDailyCap, 30);
  assert.equal(s.photoDescribeDailyUsd, 0.25);
  assert.equal(typeof s.photoDescribeSpentUsd, "number");
  assert.ok(s.photoDescribeSpentUsd >= 0);
});
