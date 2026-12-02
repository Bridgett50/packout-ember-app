// Photo upload -> Muse describe -> saved line -> store lookup. All Muse calls here are mocks: no key, no network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { readFileSync } from "node:fs";
import {
  describeUploadedPhoto, reserveDescribe, recordDescribeCost, resetDescribeCapsForTests, describeUsageToday,
  buildDescribeRequest, photoDescribeEnabled, dailyDescribeCap, dailyDescribeUsd, isBillingError, DESCRIBE_PROMPT,
  type DescribeClient,
} from "../server/photo-describe.ts";
import { itemDraftSchema } from "../server/item-schema.ts";
import { EMBER_MODEL } from "../server/config.ts";
import { ReviewState } from "../server/review.ts";
import { heuristicPickCandidate } from "../server/product-match.ts";
import { searchPhraseFromItem } from "../server/product-ember.ts";

beforeEach(() => resetDescribeCapsForTests());

const jpeg = () => sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 30, g: 60, b: 90 } } }).jpeg().toBuffer();
const draft = { photo_index: 0, description: "Black electric guitar with white pickguard and chrome bridge", category: "Guitar", brand: null, model: null, serial_number: null, condition_observed: "No visible damage", damage_notes: null, fragile: true, electronics: false, high_value: false, confidence: 0.93 };
const okClient = (calls: any[] = []): DescribeClient => ({
  async respond(req) {
    calls.push(req);
    return { id: "resp-1", text: JSON.stringify({ items: [draft] }), usage: { input_tokens: 700, cached_tokens: 0, output_tokens: 90, reasoning_tokens: 0 } };
  },
});
const deps = (client: DescribeClient | null, extra: Record<string, unknown> = {}) => ({ client, nextLineId: () => "live-001", env: {} as NodeJS.ProcessEnv, ...extra });

test("the describe request is the offline run script's request: same prompt file, schema, text, minimal effort, one 512 px photo", async () => {
  const script = readFileSync("scripts/run-live.ts", "utf8");
  assert.match(script, /const ITEM_PROMPT = "prompts\/item-draft\.md"/);
  assert.match(script, /Draft one inventory line per photo\. photo_index is the 0-based order below\./);
  assert.match(script, /reasoningEffort: "minimal"/);
  const calls: any[] = [];
  const out = await describeUploadedPhoto({ photoId: "photo-1", room: "Living room", bytes: await jpeg() }, deps(okClient(calls)));
  assert.equal(out.status, "described");
  const req = calls[0];
  assert.equal(req.promptFile, DESCRIBE_PROMPT);
  assert.equal(req.promptFile, "prompts/item-draft.md");
  assert.equal(req.reasoningEffort, "minimal");
  assert.equal(req.jsonSchema, itemDraftSchema);
  assert.equal(req.feature, "photo_describe");
  const parts = req.input[0].content;
  assert.match(parts[0].text, /^Draft one inventory line per photo\. photo_index is the 0-based order below\.\nPhotos:\n0: photo-1/);
  assert.equal(parts.filter((p: any) => p.type === "input_image").length, 1);
  assert.match(parts[1].image_url, /^data:image\/jpeg;base64,/);
  assert.ok(req.maxOutputTokens > 0 && req.maxOutputTokens <= 8000);
});

test("a described photo becomes a draft line with the description, then the store lookup runs on that line", async () => {
  const seen: any[] = [];
  const out = await describeUploadedPhoto({ photoId: "photo-9", room: "Office", bytes: await jpeg() }, deps(okClient(), {
    lookup: async (item: any) => { seen.push(item); return { status: "auto_accepted", search_phrase: searchPhraseFromItem(item), link_url: "https://shop.example/p/1", link_kind: "product_page", history: [] } as any; },
  }));
  assert.equal(out.status, "described");
  if (out.status !== "described") return;
  assert.equal(out.line.id, "live-001");
  assert.equal(out.line.photo, "photo-9");
  assert.equal(out.line.room, "Office");
  assert.equal(out.line.description, draft.description);
  assert.equal(out.line.status, "draft");
  assert.ok(String(out.line.source).includes(EMBER_MODEL));
  assert.equal(seen[0].description, draft.description);
  assert.equal((out.line.product_match as any).search_phrase, "black electric guitar white pickguard chrome bridge");
  // cost is measured from returned usage at the published rates: 700*0.10 + 90*0.50 per million
  assert.equal(out.cost_usd, (700 * 0.10 + 90 * 0.50) / 1_000_000);
  assert.equal(describeUsageToday().count, 1);
  assert.ok(Math.abs(describeUsageToday().usd - out.cost_usd) < 1e-12);
});

test("with no client the step is off and nothing is called", async () => {
  const out = await describeUploadedPhoto({ photoId: "p", room: "r", bytes: await jpeg() }, deps(null));
  assert.equal(out.status, "off");
});

test("lookup off or capped leaves the described line without a match", async () => {
  const out = await describeUploadedPhoto({ photoId: "p", room: "r", bytes: await jpeg() }, deps(okClient(), { lookup: async () => null }));
  assert.equal(out.status, "described");
  if (out.status === "described") assert.equal(out.line.product_match, undefined);
});

test("daily cap: the 31st describe is refused politely and no Muse call is made", async () => {
  let calls = 0;
  const client: DescribeClient = { async respond() { calls++; return okClient().respond({} as any); } };
  for (let i = 0; i < 30; i++) assert.equal((await describeUploadedPhoto({ photoId: "p", room: "r", bytes: await jpeg() }, deps(client))).status, "described");
  const over = await describeUploadedPhoto({ photoId: "p", room: "r", bytes: await jpeg() }, deps(client));
  assert.equal(over.status, "limit");
  assert.match(over.message, /limit for today/);
  assert.equal(calls, 30);
});

test("the env can lower a cap but never raise it above 30 a day or $0.25 a day", () => {
  assert.equal(dailyDescribeCap({}), 30);
  assert.equal(dailyDescribeCap({ PHOTO_DESCRIBE_DAILY_CAP: "5" }), 5);
  assert.equal(dailyDescribeCap({ PHOTO_DESCRIBE_DAILY_CAP: "500" }), 30);
  assert.equal(dailyDescribeUsd({}), 0.25);
  assert.equal(dailyDescribeUsd({ PHOTO_DESCRIBE_DAILY_USD: "0.1" }), 0.1);
  assert.equal(dailyDescribeUsd({ PHOTO_DESCRIBE_DAILY_USD: "9" }), 0.25);
});

test("daily dollar cap: past $0.25 the next describe is refused", async () => {
  recordDescribeCost(0.2);
  assert.equal((await reserveDescribe(undefined, {})).ok, true);
  recordDescribeCost(0.06);
  const gate = await reserveDescribe(undefined, {});
  assert.equal(gate.ok, false);
  if (!gate.ok) { assert.equal(gate.reason, "usd"); assert.match(gate.error, /spending limit/); }
});

test("a restart does not reset the day: counts are rebuilt from the saved spend log", async () => {
  const now = new Date();
  const rows = Array.from({ length: 30 }, () => ({ feature: "photo_describe", recorded_at: now.toISOString(), cost_usd: 0.0001 }));
  rows.push({ feature: "inventory", recorded_at: now.toISOString(), cost_usd: 1 }, { feature: "photo_describe", recorded_at: "2020-01-01T00:00:00Z", cost_usd: 1 });
  const gate = await reserveDescribe(async () => rows, {}, now);
  assert.equal(gate.ok, false);
  if (!gate.ok) assert.equal(gate.reason, "daily");
});

test("any billing error stops describing until restart, and the photo is still kept", async () => {
  let calls = 0;
  const client: DescribeClient = { async respond() { calls++; throw new Error("Muse Ember HTTP 402: billing required"); } };
  const first = await describeUploadedPhoto({ photoId: "p", room: "r", bytes: await jpeg() }, deps(client));
  assert.equal(first.status, "billing");
  assert.match(first.message, /billing problem/);
  assert.match(first.message, /photo is saved/);
  const second = await describeUploadedPhoto({ photoId: "p", room: "r", bytes: await jpeg() }, deps(client));
  assert.equal(second.status, "billing");
  assert.equal(calls, 1);
  assert.equal(isBillingError(new Error("HTTP 401")), true);
  assert.equal(isBillingError(new Error("network reset")), false);
});

test("an unusable reply or a network error is a polite error, not a crash, and leaves no line", async () => {
  const junk: DescribeClient = { async respond() { return { id: "x", text: "{\"items\":[]}", usage: { input_tokens: 1, cached_tokens: 0, output_tokens: 1, reasoning_tokens: 0 } }; } };
  assert.equal((await describeUploadedPhoto({ photoId: "p", room: "r", bytes: await jpeg() }, deps(junk))).status, "error");
  const down: DescribeClient = { async respond() { throw new Error("socket hang up"); } };
  const out = await describeUploadedPhoto({ photoId: "p", room: "r", bytes: await jpeg() }, deps(down));
  assert.equal(out.status, "error");
  assert.doesNotMatch(out.message, /socket/);
});

test("the step is on only when PHOTO_DESCRIBE=muse, a key is set, and the base is Meta's", () => {
  assert.equal(photoDescribeEnabled({}), false);
  assert.equal(photoDescribeEnabled({ PHOTO_DESCRIBE: "muse" }), false);
  assert.equal(photoDescribeEnabled({ MODEL_API_KEY: "k" }), false);
  assert.equal(photoDescribeEnabled({ PHOTO_DESCRIBE: "muse", MODEL_API_KEY: "k" }), true);
  assert.equal(photoDescribeEnabled({ PHOTO_DESCRIBE: "muse", MODEL_API_KEY: "k", MODEL_API_BASE: "https://elsewhere.example/v1" }), false);
});

test("Review keeps the match a photo line arrived with, and still suggests none for a plain line", () => {
  const review = new ReviewState();
  const carried = { status: "auto_accepted", link_url: "https://shop.example/p/1", link_kind: "product_page", history: [], product_name: "Guitar" } as any;
  assert.equal(review.productMatchFor({ id: "live-001", description: "Black electric guitar", category: "Guitar", product_match: carried } as any).link_url, "https://shop.example/p/1");
  assert.equal(review.productMatchFor({ id: "item-900", description: "Black electric guitar", category: "Guitar" } as any).status, "unmatched");
});

test("small fixes: 'game' items are skipped and 'including' is dropped from the query", () => {
  const piano = { category: "Piano", description: "Dark wood keyboard musical instrument with keys", brand: null, model: null };
  const cand = (title: string, url: string, store: string) => ({ product_name: title, model: null, link_url: url, raw_link: url, price: "$10.00", price_value: 10, store, source_kind: "serper", attribution: "x" }) as any;
  const game = cand("88 Keys - Piano Keyboard Board Game", "https://www.pianogames.com/products/88-keys-board-game", "Pianogames");
  const real = cand("Yamaha Digital Piano 88 keys", "https://www.musicstore.com/products/yamaha-digital-piano", "Musicstore");
  assert.equal(heuristicPickCandidate(piano as any, [game]), null);
  assert.equal(heuristicPickCandidate(piano as any, [game, real])?.candidate.store, "Musicstore");
  assert.equal(searchPhraseFromItem({ category: "Computer keyboard", brand: null, model: null, description: "Close-up view of black computer keyboard keys including U, I, O, J, K, L, M, N" }), "black computer keyboard keys");
});

test("buildDescribeRequest sends exactly one image", () => {
  const req = buildDescribeRequest("photo-5", "data:image/jpeg;base64,AAAA");
  assert.equal((req.input as any)[0].content.length, 2);
});
