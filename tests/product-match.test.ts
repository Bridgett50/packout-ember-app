// Real-lookup pipeline tests with injected Serper/Best Buy payloads. No live network, no fictional catalog.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildSearchLink,
  searchQueryFromItem,
  suggestProductMatch,
  lookupProductMatch,
  applyProductMatchPatch,
  applyProductMatchDecision,
  applyProductMatchDecisionAsync,
  validateProductMatch,
  isSafeHttpUrl,
  approvedProductExport,
  isExportableMatch,
  productMatchLabel,
  unmatchedMatch,
} from "../server/product-match.ts";
import { parsePickPayload } from "../server/product-ember.ts";
import {
  parseSerperShopping,
  parseBestBuyProducts,
  parseUpcitemdbSearch,
  parsePrice,
  liveProductLookupEnabled,
  serperEnabled,
  bestBuyEnabled,
  isGoogleRedirectUrl,
  extractRedirectTarget,
  resolveProductLink,
  offerFromCandidate,
  recordSerperCredit,
  countSerperCredits,
  parseSerperOrganic,
  resolveStoreCandidate,
  storeDomainMatches,
  isProductDetailUrl,
  isSameStoreProductPage,
  GOOGLE_SHOPPING_PRICE_LABEL,
  recalledBestBuyOffers,
  rememberBestBuyOffers,
  clearBestBuyMemory,
  BESTBUY_CACHE_HOURS,
  SERPER_ATTRIBUTION,
  type ShoppingCandidate,
} from "../server/product-lookup.ts";
import { searchPhraseFromItem, descriptionKeywords } from "../server/product-ember.ts";
import { ReviewState } from "../server/review.ts";
import { toCsv } from "../server/export.ts";
import { OWNER_ROLE_HDR } from "./owner-headers.ts";

const item = {
  id: "item-001",
  description: "White ceramic table lamp with a black metal frame",
  category: "Lamp",
  brand: null,
  model: null,
  serial_number: null,
  condition_observed: "No visible damage",
  room: "Living room",
  needs_review: false,
  status: "draft",
};

const serperCandidate: ShoppingCandidate = {
  product_name: "White ceramic table lamp with black frame",
  model: null,
  link_url: "https://store.example.com/lamps/white-ceramic-table-lamp",
  raw_link: "https://store.example.com/lamps/white-ceramic-table-lamp",
  price: "$49.99",
  price_value: 49.99,
  store: "Example Lighting Co",
  source_kind: "serper",
  attribution: SERPER_ATTRIBUTION,
};

const altCandidate: ShoppingCandidate = {
  ...serperCandidate,
  product_name: "Black metal floor lamp",
  link_url: "https://www.otherlighting.com/lamps/floor-lamp",
  raw_link: "https://www.otherlighting.com/lamps/floor-lamp",
  price: "$79.00",
  price_value: 79,
  store: "Other Lighting Co",
};

function passingCheck(url: string) {
  return { ok: true, status: 200, final_url: url, redirected_from_google: false, at: "2026-11-27T17:00:00.000Z" };
}

test("default replay leaves a line unmatched, with blank cost and no invented link", () => {
  const match = suggestProductMatch(item);
  assert.equal(match.status, "unmatched");
  assert.equal(match.auto_matched, false);
  assert.equal(match.price, null);
  assert.equal(match.link_url, "");
  assert.equal(productMatchLabel(match), "No store match yet, add a link");
  assert.equal(isExportableMatch(match), false);
  assert.equal(approvedProductExport(match).product_price, "");
  assert.equal(approvedProductExport(match).product_link, "");
  assert.equal(match.history[0].action, "unmatched");
});

test("a search phrase uses brand and model when they are readable, otherwise plain words", () => {
  assert.match(searchPhraseFromItem({ category: "Lamp", description: "unused", brand: "Acme", model: "L-200" }), /^acme l-200\b/);
  const phrase = searchQueryFromItem(item);
  assert.match(phrase, /white/);
  assert.match(phrase, /lamp/);
  assert.doesNotMatch(phrase, /Acme/);
});

test("an injected Serper hit is auto-accepted only after https, price, and a live check pass", async () => {
  const match = await lookupProductMatch(item, {
    candidates: [serperCandidate],
    pick: (rows) => ({ candidate: rows[0], reason: "Same kind of table lamp with a listed price." }),
    liveCheck: passingCheck,
    now: () => new Date("2026-11-27T17:00:00.000Z"),
  });
  assert.equal(match.status, "auto_accepted");
  assert.equal(match.auto_matched, true);
  assert.equal(match.link_kind, "product_page");
  assert.equal(match.product_name, serperCandidate.product_name);
  assert.equal(match.price, "$49.99");
  assert.equal(match.store, "Example Lighting Co");
  assert.equal(match.price_source, SERPER_ATTRIBUTION);
  assert.equal(match.price_date, "2026-11-27");
  assert.equal(match.link_url, serperCandidate.link_url);
  assert.equal(match.link_resolution, "direct");
  assert.equal(match.live_check?.ok, true);
  assert.equal(match.pick_reason, "Same kind of table lamp with a listed price.");
  assert.equal(productMatchLabel(match), "Auto-matched: similar item");
  assert.equal(isExportableMatch(match), true);
});

test("a failed live check or a missing price leaves the line unmatched", async () => {
  const dead = await lookupProductMatch(item, {
    candidates: [serperCandidate],
    pick: (rows) => ({ candidate: rows[0], reason: "ok" }),
    liveCheck: (url) => ({ ok: false, status: 404, final_url: url, redirected_from_google: false, at: "2026-11-27T17:00:00.000Z" }),
  });
  assert.equal(dead.status, "unmatched");
  assert.equal(dead.price, null);
  const noPrice = await lookupProductMatch(item, {
    candidates: [{ ...serperCandidate, price: "", price_value: -1 }],
    pick: (rows) => ({ candidate: rows[0], reason: "ok" }),
    liveCheck: passingCheck,
  });
  assert.equal(noPrice.status, "unmatched");
});

test("a failed live check retries the remaining candidates once", async () => {
  const second = {
    ...serperCandidate,
    product_name: "Backup ceramic lamp",
    store: "Backup Lighting",
    link_url: "https://www.backuplighting.com/lamps/backup-ceramic-lamp",
    raw_link: "https://www.backuplighting.com/lamps/backup-ceramic-lamp",
    price: "$39.00",
    price_value: 39,
  };
  const match = await lookupProductMatch(item, {
    candidates: [serperCandidate, second],
    pick: (rows) => ({ candidate: rows[0], reason: "First available." }),
    liveCheck: (url) => ({
      ok: url.includes("backup-ceramic-lamp"),
      status: url.includes("backup-ceramic-lamp") ? 200 : 500,
      final_url: url,
      redirected_from_google: false,
      at: "2026-11-27T17:00:00.000Z",
    }),
  });
  assert.equal(match.status, "auto_accepted");
  assert.equal(match.product_name, "Backup ceramic lamp");
  assert.equal(match.store, "Backup Lighting");
  assert.equal(match.price, "$39.00");
  assert.equal(match.live_check?.ok, true);
});

test("javascript and other non-https links are rejected", () => {
  assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
  assert.equal(isSafeHttpUrl("data:text/html,hi"), false);
  assert.equal(isSafeHttpUrl("file:///etc/passwd"), false);
  assert.equal(isSafeHttpUrl("http://store.example.com/lamp"), false);
  assert.equal(isSafeHttpUrl("https://store.example.com/lamps/white-ceramic-table-lamp"), true);
  const bad = applyProductMatchPatch(unmatchedMatch(item), {
    product_name: "Lamp",
    link_kind: "manual",
    link_url: "javascript:alert(1)",
  });
  assert.match(String(validateProductMatch(bad)), /https/);
});

test("a price cannot be saved without a source and a YYYY-MM-DD date", () => {
  const withPrice = applyProductMatchPatch(unmatchedMatch(item), { product_name: "Lamp", link_url: "https://store.example.com/lamp", price: "$89.00", price_source: null, price_date: null });
  assert.match(String(validateProductMatch(withPrice)), /source/);
  const withSource = applyProductMatchPatch(withPrice, { price_source: "Reviewer-entered sample" });
  assert.match(String(validateProductMatch(withSource)), /date/);
  const badDate = applyProductMatchPatch(withSource, { price_date: "11/27/2026" });
  assert.match(String(validateProductMatch(badDate)), /YYYY-MM-DD/);
  const ok = applyProductMatchPatch(withSource, { price_date: "2026-11-27" });
  assert.equal(validateProductMatch(ok), null);
});

test("line approval does not change an auto-accepted match, and the export carries that link", async () => {
  const r = new ReviewState();
  const match = await lookupProductMatch(item, {
    candidates: [serperCandidate],
    pick: (rows) => ({ candidate: rows[0], reason: "Closest table lamp." }),
    liveCheck: passingCheck,
    now: () => new Date("2026-11-27T17:00:00.000Z"),
  });
  r.markShown([item]);
  r.setProductMatch(item.id, match);
  r.decide(item, "approve");
  assert.equal(r.status(item.id), "approved");
  assert.equal(r.productMatchFor(item).status, "auto_accepted");
  const share = r.adjusterShareRows([item]);
  assert.equal(share.length, 1);
  assert.equal(share[0].product_link, serperCandidate.link_url);
  assert.equal(share[0].product_price, "$49.99");
  assert.equal(share[0].product_store, "Example Lighting Co");
  assert.equal(share[0].match_label, "Auto-matched: similar item");
  assert.equal(share[0].match_reason, "Closest table lamp.");
  const csv = toCsv(r.exportRows([item], []));
  assert.match(csv, /,status,box_id,product_name,/);
  assert.match(csv, /store\.example\.com\/lamps\/white-ceramic-table-lamp/);
  assert.match(csv, /\$49\.99/);
  assert.match(csv, /Example Lighting Co/);
  assert.match(csv, /Results via Serper \(Google Shopping\)/);
});

test("an edited match stays exportable, and a rejected match triggers a new lookup", async () => {
  const r = new ReviewState();
  const first = await lookupProductMatch(item, {
    candidates: [serperCandidate],
    pick: (rows) => ({ candidate: rows[0], reason: "first" }),
    liveCheck: passingCheck,
  });
  r.markShown([item]);
  r.setProductMatch(item.id, first);
  r.decide(item, "approve");
  const edited = r.decideProductMatch(item, "edit", {
    product_name: "Reviewer-chosen table lamp",
    model: "L-200",
    link_kind: "manual",
    link_url: "https://store.example.com/manual/l-200",
    price: "$89.00",
    price_source: "Reviewer-entered sample",
    price_date: "2026-11-27",
    store: "Reviewer-entered store",
  });
  assert.equal(edited.status, "edited");
  assert.equal(edited.auto_matched, false);
  assert.equal(r.adjusterShareRows([item])[0].product_name, "Reviewer-chosen table lamp");
  assert.match(toCsv(r.exportRows([item], [])), /\$89\.00/);
  const replaced = await r.decideProductMatchAsync(item, "reject", {}, {
    candidates: [serperCandidate, altCandidate],
    pick: (rows) => ({ candidate: rows.find((row) => row.link_url.includes("floor-lamp")) ?? rows[0], reason: "next option" }),
    liveCheck: passingCheck,
  });
  assert.notEqual(replaced.link_url, edited.link_url);
  assert.notEqual(replaced.status, "rejected");
  assert.ok(replaced.history.some((entry) => entry.action === "rejected"));
  assert.ok(replaced.history.some((entry) => entry.action === "lookup_retry" || entry.action === "unmatched"));
  assert.equal(isExportableMatch(replaced), true);
  assert.equal(r.adjusterShareRows([item])[0].product_link, replaced.link_url);
  assert.equal(replaced.link_url, altCandidate.link_url);
});

test("a match cannot be decided before the line is shown", () => {
  const r = new ReviewState();
  assert.throws(() => r.decideProductMatch(item, "reject"), /has not been shown/);
  assert.throws(() => r.decideProductMatch(item, "edit", {
    product_name: "Manual lamp",
    link_url: "https://store.example.com/manual/lamp",
    link_kind: "manual",
  }), /has not been shown/);
});

test("live lookup stays off by default, and Best Buy is skipped without a key", () => {
  assert.equal(liveProductLookupEnabled({}), false);
  assert.equal(serperEnabled({}), false);
  assert.equal(bestBuyEnabled({}), false);
  assert.equal(serperEnabled({ PRODUCT_LOOKUP: "serper", SERPER_API_KEY: "k".repeat(40) }), true);
  assert.equal(bestBuyEnabled({ PRODUCT_LOOKUP: "live", BESTBUY_API_KEY: "k".repeat(16) }), true);
  assert.equal(bestBuyEnabled({ PRODUCT_LOOKUP: "serper", BESTBUY_API_KEY: "k".repeat(16) }), false);
  assert.equal(serperEnabled({ SERPER_API_KEY: "k".repeat(40) }), false);
});

test("the Serper Shopping parser keeps the top five priced https results and records a credit", () => {
  const offers = parseSerperShopping({
    shopping: [
      { title: "Lamp A", source: "Store A", link: "https://a.example.com/a", price: "$10.00" },
      { title: "Lamp B", source: "Store B", link: "http://b.example.com/b", price: "$11.00" },
      { title: "Lamp C", source: "Store C", link: "https://c.example.com/c", price: "USD 12" },
      { title: "Lamp D", source: "Store D", link: "https://d.example.com/d", price: "$13.50" },
      { title: "Lamp E", source: "Store E", link: "https://e.example.com/e", price: "$14" },
      { title: "Lamp F", source: "Store F", link: "https://f.example.com/f", price: "$15.00" },
      { title: "Lamp G", source: "Store G", link: "https://g.example.com/g", price: "$16.00" },
    ],
  });
  assert.equal(offers.length, 5);
  assert.equal(offers[0].store, "Store A");
  assert.equal(offers[1].price, "$12.00");
  assert.equal(offers[4].link_url, "https://f.example.com/f");
  assert.ok(offers.every((row) => row.attribution === SERPER_ATTRIBUTION));
  const dir = mkdtempSync(join(tmpdir(), "serper-credits-"));
  const path = join(dir, "serper-ledger.jsonl");
  recordSerperCredit({ at: "2026-11-27T17:00:00.000Z", query: "white table lamp", ok: true, result_count: 5, status: 200, path });
  recordSerperCredit({ at: "2026-11-27T17:01:00.000Z", query: "tan sofa", ok: true, result_count: 4, status: 200, path });
  assert.equal(countSerperCredits(path), 2);
  assert.match(readFileSync(path, "utf8"), /white table lamp/);
  assert.doesNotMatch(readFileSync(path, "utf8"), /SERPER_API_KEY|X-API-KEY/);
  rmSync(dir, { recursive: true, force: true });
});

test("the Best Buy parser reads sale prices and memory expires after 72 hours", () => {
  clearBestBuyMemory();
  const offers = parseBestBuyProducts({
    products: [
      { name: "Table Lamp", model: "TL-1", url: "https://www.bestbuy.com/site/table-lamp/123.p", salePrice: 39.99, regularPrice: 49.99 },
    ],
  });
  assert.equal(offers.length, 1);
  assert.equal(offers[0].store, "Best Buy");
  assert.equal(offers[0].price, "$39.99");
  assert.equal(offers[0].attribution, "Source: Best Buy");
  rememberBestBuyOffers("table lamp", offers, 0);
  assert.equal(recalledBestBuyOffers("table lamp", 60 * 60 * 1000)?.[0].price, "$39.99");
  assert.equal(recalledBestBuyOffers("table lamp", (BESTBUY_CACHE_HOURS + 1) * 60 * 60 * 1000), null);
  clearBestBuyMemory();
});

test("a Google Shopping redirect is resolved to the store page and recorded", async () => {
  const google = "https://www.google.com/url?url=https%3A%2F%2Fstore.example.com%2Flampe";
  assert.equal(isGoogleRedirectUrl(google), true);
  assert.equal(extractRedirectTarget(google), "https://store.example.com/lampe");
  const resolved = await resolveProductLink(google);
  assert.equal(resolved.url, "https://store.example.com/lampe");
  assert.equal(resolved.redirected_from_google, true);
  assert.equal(resolved.resolution, "google_redirect");
  const offer = offerFromCandidate(
    { ...serperCandidate, raw_link: google, link_url: google },
    resolved,
    { ok: true, status: 200, final_url: resolved.url, redirected_from_google: true, at: "2026-11-27T17:00:00.000Z" },
    { search_phrase: "white table lamp", pick_reason: "Direct store page after redirect.", now: new Date("2026-11-27T17:00:00.000Z") },
  );
  assert.equal(offer.link_resolution, "google_redirect");
  assert.equal(offer.link_url, "https://store.example.com/lampe");
  assert.equal(parsePrice("$1,299.00"), 1299);
  const upc = parseUpcitemdbSearch({
    items: [{ title: "Legacy lamp", offers: [{ merchant: "Old Merchant", price: 10, link: "https://merchant.example.com/lamp" }] }],
  });
  assert.equal(upc?.price, "$10.00");
});

test("POST /api/review/product-match starts unmatched, allows a manual URL, and exports that link", async () => {
  const { handle } = await import("../server/server.ts");
  const JSON_HDR = { "content-type": "application/json", ...OWNER_ROLE_HDR };
  const rev = handle("GET", "/api/review");
  const cookie = String((rev as { headers?: Record<string, string> }).headers?.["Set-Cookie"] || "").split(";")[0];
  const body = JSON.parse(String(rev.body));
  const token = body.reviewToken;
  const first = body.items[0];
  assert.equal(first.product_match.status, "unmatched");
  assert.equal(first.product_match.price, null);
  assert.equal(first.product_match.link_url, "");
  assert.match(productMatchLabel(first.product_match), /No store match yet/);
  const hdr = { ...JSON_HDR, cookie };
  const tooEarly = handle("POST", "/api/review/product-match", JSON.stringify({ id: first.id, reviewToken: token, action: "lookup" }), hdr);
  assert.equal(tooEarly.status, 409);
  assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id: first.id, reviewToken: token }), hdr).status, 200);
  assert.equal(handle("POST", `/api/review/${first.id}/approve`, JSON.stringify({ reviewToken: token }), hdr).status, 200);
  const still = handle("GET", "/api/review", "", { cookie });
  const stillItem = JSON.parse(String(still.body)).items.find((i: { id: string }) => i.id === first.id);
  assert.equal(stillItem.status, "approved");
  assert.equal(stillItem.product_match.status, "unmatched");
  const exp = handle("GET", "/api/export", "", { cookie });
  const share = JSON.parse(String(exp.body)).adjusterShare;
  const row = share.find((r: { id: string }) => r.id === first.id);
  assert.equal(row.product_link, "");
  assert.equal(row.product_price, "");
  const edited = handle("POST", "/api/review/product-match", JSON.stringify({
    id: first.id,
    reviewToken: token,
    action: "edit",
    product_name: "Manual floor lamp",
    model: "FL-1",
    link_kind: "manual",
    link_url: "https://store.example.com/manual/floor-lamp-fl-1",
    price: "$45.00",
    price_source: "Reviewer-entered sample",
    price_date: "2026-11-27",
    store: "Reviewer-entered store",
  }), hdr);
  assert.equal(edited.status, 200, String(edited.body));
  assert.equal(JSON.parse(String(edited.body)).product_match.status, "edited");
  const after = JSON.parse(String(handle("GET", "/api/export", "", { cookie }).body)).adjusterShare
    .find((r: { id: string }) => r.id === first.id);
  assert.equal(after.product_name, "Manual floor lamp");
  assert.equal(after.product_price, "$45.00");
  assert.equal(after.product_link, "https://store.example.com/manual/floor-lamp-fl-1");
});

test("applyProductMatchDecision records history for a reject-and-retry", async () => {
  const current = await lookupProductMatch(item, {
    candidates: [serperCandidate],
    pick: (rows) => ({ candidate: rows[0], reason: "first" }),
    liveCheck: passingCheck,
  });
  const result = applyProductMatchDecision(item, current, { action: "reject" });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.ok(result.match.history.some((entry) => entry.action === "rejected"));
    assert.equal(result.match.status, "unmatched");
  }
  const retried = await applyProductMatchDecisionAsync(item, current, { action: "reject" }, {
    candidates: [altCandidate],
    pick: (rows) => ({ candidate: rows[0], reason: "replacement" }),
    liveCheck: passingCheck,
  });
  assert.equal(retried.ok, true);
  if (retried.ok) {
    assert.equal(retried.match.link_url, altCandidate.link_url);
    assert.ok(retried.match.history.some((entry) => entry.action === "rejected"));
  }
});

test("buildSearchLink is still an https URL and is not used as a fake product page", () => {
  const url = buildSearchLink(item);
  assert.match(url, /^https:\/\/www\.google\.com\/search\?tbm=shop&q=/);
  assert.ok(isSafeHttpUrl(url));
  const match = suggestProductMatch(item);
  assert.notEqual(match.link_url, url);
});

test("a Google Shopping viewer URL is resolved to a store page through Serper search, not HTML scraping", async () => {
  const google = "https://www.google.com/search?ibp=oshop&q=hampton+bay+lamp";
  const fetchImpl: typeof fetch = async (input, init) => {
    if (String(input).includes("google.serper.dev/search")) {
      return new Response(JSON.stringify({
        organic: [
          { title: "Hampton Bay Eastcott 15 in. Table Lamp", link: "https://www.homedepot.com/p/Hampton-Bay-Eastcott-15-in-Table-Lamp/338696179" },
        ],
      }), { status: 200 });
    }
    return new Response("", { status: 200 });
  };
  const resolved = await resolveStoreCandidate({
    ...serperCandidate,
    product_name: "Hampton Bay Eastcott 15 in. Table Lamp",
    store: "Home Depot",
    link_url: google,
    raw_link: google,
  }, { fetchImpl, apiKey: "k".repeat(40) });
  assert.equal(resolved.url, "https://www.homedepot.com/p/Hampton-Bay-Eastcott-15-in-Table-Lamp/338696179");
  assert.equal(resolved.redirected_from_google, true);
  assert.equal(resolved.resolution, "google_redirect");
  assert.deepEqual(parseSerperOrganic({ organic: [{ link: "https://www.homedepot.com/p/x" }, { link: "https://www.google.com/search?q=x" }] }), ["https://www.homedepot.com/p/x"]);
  const leftover = await lookupProductMatch(item, {
    candidates: [{ ...serperCandidate, link_url: google, raw_link: google }],
    pick: (rows) => ({ candidate: rows[0], reason: "ok" }),
    liveCheck: passingCheck,
    fetchImpl,
    allowLive: true,
  });
  assert.equal(leftover.status, "search_fallback");
  assert.equal(leftover.link_url, google);
  assert.equal(leftover.link_kind, "search");
  assert.equal(leftover.auto_matched, false);
  assert.equal(productMatchLabel(leftover), "Price shown on Google Shopping");
  assert.equal(leftover.price_source, GOOGLE_SHOPPING_PRICE_LABEL);
  assert.equal(isExportableMatch(leftover), false);
});

test("parsePickPayload reads a 1-based index and ignores surrounding text", () => {
  const rows = [
    { ...serperCandidate, product_name: "One" },
    { ...serperCandidate, product_name: "Two" },
  ];
  const wrapped = parsePickPayload('Here is the pick:\n{"index": 2, "reason": "Closer match."}\n', rows);
  assert.equal(wrapped?.index, 2);
  assert.equal(wrapped?.candidate.product_name, "Two");
  assert.equal(wrapped?.reason, "Closer match.");
  assert.equal(parsePickPayload('{"index": 0, "reason": "None fit."}', rows), null);
  assert.equal(parsePickPayload("{", rows), null);
});

test("a resolved store URL is auto-accepted only when it is a same-store product page", async () => {
  const google = "https://www.google.com/search?ibp=oshop&q=lamp";
  const cases = [
    { store: "Mark & Day", url: "https://www.lowes.com/pd/Livabliss-Leynar-18H-x-12W-x-12D-Accent-Table-Lamp/5017843997", name: "Mark & Day to Lowe's" },
    { store: "Overstock", url: "https://www.ebay.com/itm/125863966787", name: "Overstock to eBay" },
    { store: "Walmart", url: "https://www.walmart.com/reviews/product/5028608227", name: "Walmart reviews page" },
    { store: "Wayfair", url: "https://www.wayfair.com/keyword.php?keyword=elegant+vase", name: "Wayfair search page" },
    { store: "Etsy - Seller", url: "https://www.etsy.com/market/wavy_metal_lamp", name: "Etsy category page" },
    { store: "Article", url: "https://www.article.com/c/w44-26-dmp-sofa-loveseats", name: "Article category page" },
  ];
  for (const row of cases) {
    assert.equal(isSameStoreProductPage(row.store, row.url), false, row.name);
    const match = await lookupProductMatch(item, {
      candidates: [{
        ...serperCandidate,
        product_name: row.name,
        store: row.store,
        link_url: google,
        raw_link: google,
        price: "$10.00",
        price_value: 10,
      }],
      pick: (rows) => ({ candidate: rows[0], reason: "ok" }),
      liveCheck: passingCheck,
      fetchImpl: async () => new Response(JSON.stringify({ organic: [{ link: row.url }] }), { status: 200 }),
      allowLive: true,
      serperKey: "k".repeat(40),
    });
    assert.equal(match.status, "search_fallback", row.name);
    assert.equal(match.link_url, google, row.name);
    assert.equal(match.auto_matched, false, row.name);
    assert.equal(productMatchLabel(match), "Price shown on Google Shopping", row.name);
    assert.equal(isExportableMatch(match), false, row.name);
  }
  assert.equal(storeDomainMatches("Mark & Day", "https://www.lowes.com/pd/x/1"), false);
  assert.equal(storeDomainMatches("Overstock", "https://www.ebay.com/itm/1"), false);
  assert.equal(storeDomainMatches("Walmart", "https://www.walmart.com/reviews/product/1"), true);
  assert.equal(isProductDetailUrl("https://www.walmart.com/reviews/product/5028608227"), false);
  assert.equal(isProductDetailUrl("https://www.wayfair.com/keyword.php?keyword=elegant+vase"), false);
  assert.equal(isProductDetailUrl("https://www.etsy.com/market/wavy_metal_lamp"), false);
  assert.equal(isProductDetailUrl("https://www.article.com/c/w44-26-dmp-sofa-loveseats"), false);
  assert.equal(isProductDetailUrl("https://www.homedepot.com/p/Hampton-Bay-Eastcott-15-in-Table-Lamp/338696179"), true);
  assert.equal(storeDomainMatches("Home Depot", "https://www.homedepot.com/p/Hampton-Bay-Eastcott-15-in-Table-Lamp/338696179"), true);
  const accepted = await lookupProductMatch(item, {
    candidates: [{
      ...serperCandidate,
      product_name: "Hampton Bay Eastcott 15 in. Table Lamp",
      store: "Home Depot",
      link_url: google,
      raw_link: google,
    }],
    pick: (rows) => ({ candidate: rows[0], reason: "same store" }),
    liveCheck: passingCheck,
    fetchImpl: async () => new Response(JSON.stringify({
      organic: [{ link: "https://www.homedepot.com/p/Hampton-Bay-Eastcott-15-in-Table-Lamp/338696179" }],
    }), { status: 200 }),
    allowLive: true,
    serperKey: "k".repeat(40),
  });
  assert.equal(accepted.status, "auto_accepted");
  assert.equal(accepted.link_url, "https://www.homedepot.com/p/Hampton-Bay-Eastcott-15-in-Table-Lamp/338696179");
  assert.equal(productMatchLabel(accepted), "Auto-matched: similar item");
});

test("a line with no usable link stays unmatched", async () => {
  const match = await lookupProductMatch(item, {
    candidates: [{ ...serperCandidate, link_url: "", raw_link: "", price: "", price_value: -1 }],
    pick: (rows) => ({ candidate: rows[0], reason: "ok" }),
    liveCheck: passingCheck,
  });
  assert.equal(match.status, "unmatched");
  assert.equal(match.link_url, "");
  assert.equal(match.price, null);
  assert.equal(productMatchLabel(match), "No store match yet, add a link");
});


test("PRODUCT_MATCH_SEED replaces a stored unmatched match and leaves an accepted one alone", () => {
  const prev = process.env.PRODUCT_MATCH_SEED;
  const dir = mkdtempSync(join(tmpdir(), "packout-seed-"));
  const seedPath = join(dir, "seed.json");
  const seeded = {
    product_name: "Sagebrook Home Metal Dome Table Lamp",
    model: null,
    link_url: "https://www.mathishome.com/mathis-home/home-decor/decor-direct-ship/metal-22-in-dome-table-lamp/SGDS-50084-02.html",
    link_kind: "product_page",
    price: "$225.00",
    price_source: "Results via Serper (Google Shopping)",
    price_date: "2026-12-01",
    store: "Mathis Home",
    status: "auto_accepted",
    auto_matched: true,
    history: [],
  };
  writeFileSync(seedPath, JSON.stringify({ matches: { "item-043": seeded } }));
  process.env.PRODUCT_MATCH_SEED = seedPath;
  const item = { id: "item-043", needs_review: false, status: "draft", category: "Lamp", description: "Dome lamp", brand: null, model: null };
  try {
    const r = new ReviewState();
    r.applySnapshot({
      productMatches: [["item-043", unmatchedMatch({ category: "Lamp", description: "Dome lamp", brand: null, model: null })]],
    });
    const match = r.productMatchFor(item);
    assert.equal(match.status, "auto_accepted");
    assert.equal(match.price, "$225.00");
    assert.equal(match.link_url, seeded.link_url);
    assert.equal(match.store, "Mathis Home");

    const kept = new ReviewState();
    kept.setProductMatch("item-043", { ...seeded, product_name: "Keep the reviewer edit", status: "edited", auto_matched: false });
    assert.equal(kept.productMatchFor(item).product_name, "Keep the reviewer edit");
    assert.equal(kept.productMatchFor(item).status, "edited");
  } finally {
    if (prev === undefined) delete process.env.PRODUCT_MATCH_SEED;
    else process.env.PRODUCT_MATCH_SEED = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the search query is built from the AI description: key shopping words, no room scene, about 8-12 words, item name only as a fallback", () => {
  const couch = { category: "Couch", brand: null, model: null, description: "Light blue sectional couch with orange, patterned, yellow and green pillows, next to a small white table and floor lamp" };
  const q = searchPhraseFromItem(couch);
  assert.equal(q, "light blue sectional couch orange patterned yellow green pillows");
  assert.doesNotMatch(q, /floor|lamp|table/);
  const oven = { category: "Oven", brand: "Miele", model: null, description: "Miele built-in stainless steel oven with black glass door and top digital display" };
  const words = searchPhraseFromItem(oven).split(" ");
  assert.equal(words[0], "miele");
  assert.ok(words.length >= 8 && words.length <= 12, String(words.length));
  assert.ok(words.includes("stainless") && words.includes("steel") && words.includes("black"));
  assert.equal(searchPhraseFromItem({ category: "Washing machine", brand: null, model: null, description: "" }), "washing machine");
  const piano = { category: "Piano", brand: null, model: null, description: "Old dark wood keyboard musical instrument with visible keys, buttons and mechanical interior components, lid open" };
  assert.equal(searchPhraseFromItem(piano).split(" ")[0], "piano");
  assert.ok(searchPhraseFromItem(piano).split(" ").length <= 12);
  assert.deepEqual(descriptionKeywords(couch, 3), ["light", "blue", "sectional"]);
});

test("search phrase drops camera and layout words from live photo descriptions", () => {
  const phrase = (category: string, description: string) => searchPhraseFromItem({ category, description, brand: null, model: null } as any);
  assert.equal(phrase("Kettle", "White glossy ceramic teapot in foreground with matching small creamer pitcher to its left."), "kettle white glossy ceramic teapot");
  assert.equal(phrase("Lamp", "Table or floor lamp with black conical shade, photographed out of focus in front of a bright window"), "table floor lamp black conical shade");
  assert.equal(phrase("Washing machine", "Stacked red front-loading laundry appliances; lower unit is a washing machine with a circular glass door."), "washing machine stacked red front loading laundry appliances");
});
