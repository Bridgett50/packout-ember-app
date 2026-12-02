// Live store lookup limits and the no-AI fallback picker. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reserveLookup, resetLookupCapsForTests, lookupsUsedToday } from "../server/lookup-cap.ts";
import { lookupProductMatch, heuristicPickCandidate } from "../server/product-match.ts";
import { liveProductLookupEnabled, isProductDetailUrl, SERPER_ATTRIBUTION, type ShoppingCandidate } from "../server/product-lookup.ts";

const lamp = { category: "Lamp", description: "Table lamp with white domed shade and metal base, lit", brand: null, model: null };

function cand(name: string, url: string, price: string, store: string): ShoppingCandidate {
  return { product_name: name, model: null, link_url: url, raw_link: url, price, price_value: Number(price.replace(/[^0-9.]/g, "")), store, source_kind: "serper", attribution: SERPER_ATTRIBUTION };
}

test("lookup caps: the daily cap and the per-session cap each stop a lookup with a polite message", () => {
  resetLookupCapsForTests();
  const env = { PRODUCT_LOOKUP_DAILY_CAP: "3", PRODUCT_LOOKUP_SESSION_CAP: "2" } as NodeJS.ProcessEnv;
  assert.equal(reserveLookup("a", env).ok, true);
  assert.equal(reserveLookup("a", env).ok, true);
  const third = reserveLookup("a", env);
  assert.equal(third.ok, false);
  if (!third.ok) {
    assert.equal(third.reason, "session");
    assert.match(third.error, /limit reached/i);
  }
  assert.equal(reserveLookup("b", env).ok, true);
  const fourth = reserveLookup("c", env);
  assert.equal(fourth.ok, false);
  if (!fourth.ok) assert.equal(fourth.reason, "daily");
  assert.equal(lookupsUsedToday(), 3);
  resetLookupCapsForTests();
});

test("lookup caps default to 100 a day and 15 a session when env is unset", () => {
  resetLookupCapsForTests();
  const env = {} as NodeJS.ProcessEnv;
  for (let i = 0; i < 15; i++) assert.equal(reserveLookup("s", env).ok, true);
  assert.equal(reserveLookup("s", env).ok, false);
  resetLookupCapsForTests();
  for (let i = 0; i < 100; i++) assert.equal(reserveLookup(`s${i}`, env).ok, true);
  assert.equal(reserveLookup("fresh", env).ok, false);
  resetLookupCapsForTests();
});

test("with no key, lookup is off and a lookup returns an unmatched line without any network call", async () => {
  assert.equal(liveProductLookupEnabled({} as NodeJS.ProcessEnv), false);
  assert.equal(liveProductLookupEnabled({ PRODUCT_LOOKUP: "serper" } as NodeJS.ProcessEnv), false);
  const match = await lookupProductMatch(lamp, { env: {} as NodeJS.ProcessEnv, heuristicPick: true });
  assert.equal(match.status, "unmatched");
  assert.equal(match.link_url, "");
});

test("the no-AI picker needs the category word, prefers more word overlap, and says it is not AI", async () => {
  const rows = [
    cand("Black metal floor stand", "https://www.astore.com/products/black-floor-stand", "$10.00", "Astore"),
    cand("Metal dome table lamp white shade", "https://www.bstore.com/products/metal-dome-table-lamp", "$225.00", "Bstore"),
    cand("Table lamp", "https://www.cstore.com/products/table-lamp", "$30.00", "Cstore"),
  ];
  const pick = heuristicPickCandidate(lamp, rows);
  assert.equal(pick?.candidate.store, "Bstore");
  assert.match(pick?.reason ?? "", /not AI/);
  assert.equal(heuristicPickCandidate(lamp, [rows[0]]), null);
  const match = await lookupProductMatch(lamp, {
    candidates: rows,
    heuristicPick: true,
    liveCheck: (url) => ({ ok: true, status: 200, final_url: url, redirected_from_google: false, at: "2026-12-01T20:00:00.000Z" }),
  });
  assert.equal(match.store, "Bstore");
  assert.match(match.pick_reason ?? "", /not AI/);
});

test("the no-AI picker skips toys and accessories, and numbered category pages are not product pages", () => {
  const piano = { category: "Piano", description: "Old dark wood piano with keys visible", brand: null, model: null };
  const toy = cand("Walnut Thumb Piano", "https://www.craftstore.com/products/walnut-thumb-piano", "$69.00", "Craftstore");
  const real = cand("Upright Piano Yamaha", "https://www.musicstore.com/products/yamaha-upright-piano", "$3999.00", "Musicstore");
  assert.equal(heuristicPickCandidate(piano, [toy]), null);
  assert.equal(heuristicPickCandidate(piano, [toy, real])?.candidate.store, "Musicstore");
  assert.equal(isProductDetailUrl("https://www.royaltonmusic.com/c-99-keyboards.aspx"), false);
  assert.equal(isProductDetailUrl("https://www.musicstore.com/products/yamaha-upright-piano"), true);
});

test("short category slugs are not product pages, product slugs with ids or long names are", () => {
  assert.equal(isProductDetailUrl("https://www.westmusic.com/digital-pianos-keyboards/home-keyboards/digital-pianos"), false);
  assert.equal(isProductDetailUrl("https://www.westmusic.com/yamaha-p-45-88-key-digital-piano-black"), true);
  const guitar = { category: "Guitar", description: "Black and white electric guitar", brand: null, model: null };
  const canvas = cand("Close-Up Of A Black And White Electric Guitar Large Canvas", "https://www.canvasstore.com/products/guitar-canvas", "$66.00", "Canvasstore");
  assert.equal(heuristicPickCandidate(guitar, [canvas]), null);
});

test("the no-AI picker also reads the link slug, so a bedding set is not picked for a bed", () => {
  const bed = { category: "Bed", description: "Bed with black upholstered headboard and grey pillows", brand: null, model: null };
  const set = cand("Nestl Bed in a Bag", "https://www.mystore.com/p/nestl-queen-size-bedding-set/-/A-93721057", "$44.49", "Mystore");
  assert.equal(heuristicPickCandidate(bed, [set]), null);
});

test("filter and shop-category paths are not product pages", () => {
  assert.equal(isProductDetailUrl("https://www.next.us/en/shop/home/bed-linen-sets/f/colour-white-pattern-geometric"), false);
  assert.equal(isProductDetailUrl("https://www.target.com/p/nestl-bed-in-a-bag/-/A-93721057"), true);
});

import { pickAutoLookupIds, AUTO_LOOKUP_MAX } from "../web/src/lookup-auto.ts";

test("automatic lookup picks only on-screen lines with a description, no match, and no earlier try, up to the page limit", () => {
  const fresh = (id: string, extra: Record<string, unknown> = {}) => ({ id, description: "Blue couch", product_match: { status: "unmatched", history: [{}] }, ...extra });
  const items = [
    fresh("a"),
    fresh("b", { description: "" }),
    fresh("c", { product_match: { status: "auto_accepted", link_url: "https://x.example/p/1", history: [{}] } }),
    fresh("d", { product_match: { status: "unmatched", history: [{}, {}] } }),
    fresh("e"),
    ...["f", "g", "h", "i", "j", "k", "l"].map((id) => fresh(id)),
  ];
  const all = new Set(items.map((i) => i.id));
  const picked = pickAutoLookupIds(items, all);
  assert.deepEqual(picked.slice(0, 3), ["a", "e", "f"]);
  assert.equal(picked.length, AUTO_LOOKUP_MAX);
  assert.deepEqual(pickAutoLookupIds(items, new Set(["e"])), ["e"]);
  assert.deepEqual(pickAutoLookupIds(items, all, 1), ["a"]);
});

test("the plain picker skips accessories such as a piano stand when the description does not mention them", () => {
  const piano = { category: "Piano", description: "Dark wood keyboard musical instrument with keys", brand: null, model: null };
  const stand = cand("Mid-Century Piano Stand Wood Keyboard Table Desk", "https://www.etsyshop.com/products/piano-stand", "$300.00", "Etsyshop");
  const real = cand("Yamaha Digital Piano 88 keys", "https://www.musicstore.com/products/yamaha-digital-piano", "$900.00", "Musicstore");
  assert.equal(heuristicPickCandidate(piano, [stand]), null);
  assert.equal(heuristicPickCandidate(piano, [stand, real])?.candidate.store, "Musicstore");
});
