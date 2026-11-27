// Auto-accepted product matches from the fictional catalog, with search fallback and history. No live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildSearchLink,
  searchQueryFromItem,
  suggestProductMatch,
  applyProductMatchPatch,
  applyProductMatchDecision,
  validateProductMatch,
  isSafeHttpUrl,
  approvedProductExport,
  isExportableMatch,
  productMatchLabel,
} from "../server/product-match.ts";
import { parseUpcitemdbSearch, liveLookupEnabled } from "../server/product-lookup.ts";
import { ReviewState } from "../server/review.ts";
import { toCsv } from "../server/export.ts";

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

const unknown = {
  ...item,
  id: "item-unknown",
  description: "An unlabeled household widget with no catalog entry",
  category: "Unknown widget",
};

test("a catalog hit is auto-accepted as a direct product page with a price, store, and date", () => {
  const match = suggestProductMatch(item);
  assert.equal(match.status, "auto_accepted");
  assert.equal(match.auto_matched, true);
  assert.equal(match.link_kind, "product_page");
  assert.equal(match.product_name, "Example table lamp (MOCK)");
  assert.equal(match.model, "TL-10");
  assert.equal(match.price, "$45.00");
  assert.equal(match.store, "Example Home Goods (MOCK)");
  assert.equal(match.price_source, "Fictional demo catalog (MOCK)");
  assert.equal(match.price_date, "2026-11-27");
  assert.equal(match.link_url, "https://catalog.example.com/mock/table-lamp-tl-10");
  assert.equal(productMatchLabel(match), "Auto-matched");
  assert.equal(match.history[0].action, "auto_matched");
  assert.equal(isExportableMatch(match), true);
});

test("when the catalog misses, the fallback is a clearly marked Google Shopping search link", () => {
  const match = suggestProductMatch(unknown);
  assert.equal(match.status, "search_fallback");
  assert.equal(match.link_kind, "search");
  assert.equal(match.price, null);
  assert.match(match.store ?? "", /not a product page/);
  const query = searchQueryFromItem(unknown);
  assert.match(query, /Unknown widget/);
  assert.match(query, /unlabeled household widget/i);
  assert.equal(match.link_url, buildSearchLink(unknown));
  assert.match(match.link_url, /^https:\/\/www\.google\.com\/search\?tbm=shop&q=/);
  assert.ok(isSafeHttpUrl(match.link_url));
  assert.equal(productMatchLabel(match), "Search link — no product page");
  assert.equal(isExportableMatch(match), true);
});

test("javascript and other non-https links are rejected", () => {
  assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
  assert.equal(isSafeHttpUrl("data:text/html,hi"), false);
  assert.equal(isSafeHttpUrl("file:///etc/passwd"), false);
  assert.equal(isSafeHttpUrl("http://example.com/lamp"), false);
  assert.equal(isSafeHttpUrl("https://catalog.example.com/mock/table-lamp-tl-10"), true);
  const bad = applyProductMatchPatch(suggestProductMatch(item), {
    link_kind: "manual",
    link_url: "javascript:alert(1)",
  });
  assert.match(String(validateProductMatch(bad)), /https/);
});

test("a price cannot be saved without a source and a YYYY-MM-DD date", () => {
  const withPrice = applyProductMatchPatch(suggestProductMatch(item), { price: "$89.00", price_source: null, price_date: null });
  assert.match(String(validateProductMatch(withPrice)), /source/);
  const withSource = applyProductMatchPatch(withPrice, { price_source: "Reviewer-entered sample (MOCK)" });
  assert.match(String(validateProductMatch(withSource)), /date/);
  const badDate = applyProductMatchPatch(withSource, { price_date: "11/27/2026" });
  assert.match(String(validateProductMatch(badDate)), /YYYY-MM-DD/);
  const ok = applyProductMatchPatch(withSource, { price_date: "2026-11-27" });
  assert.equal(validateProductMatch(ok), null);
});

test("line approval does not change an auto-accepted match, and the export carries that link", () => {
  const r = new ReviewState();
  r.markShown([item]);
  assert.equal(r.productMatchFor(item).status, "auto_accepted");
  r.decide(item, "approve");
  assert.equal(r.status(item.id), "approved");
  assert.equal(r.productMatchFor(item).status, "auto_accepted");
  const share = r.adjusterShareRows([item]);
  assert.equal(share.length, 1);
  assert.equal(share[0].product_link, "https://catalog.example.com/mock/table-lamp-tl-10");
  assert.equal(share[0].product_price, "$45.00");
  assert.equal(share[0].product_store, "Example Home Goods (MOCK)");
  assert.equal(share[0].match_label, "Auto-matched");
  const csv = toCsv(r.exportRows([item], []));
  assert.match(csv, /,status,box_id,product_name,/);
  assert.match(csv, /catalog\.example\.com\/mock\/table-lamp-tl-10/);
  assert.match(csv, /\$45\.00/);
  assert.match(csv, /Example Home Goods \(MOCK\)/);
});

test("an edited match stays exportable, and a rejected match is replaced by a new lookup", () => {
  const r = new ReviewState();
  r.markShown([item]);
  r.decide(item, "approve");
  const edited = r.decideProductMatch(item, "edit", {
    product_name: "Acme table lamp (MOCK)",
    model: "L-200",
    link_kind: "manual",
    link_url: "https://catalog.example.com/manual/acme-l-200",
    price: "$89.00",
    price_source: "Reviewer-entered sample (MOCK)",
    price_date: "2026-11-27",
    store: "Reviewer-entered store (MOCK)",
  });
  assert.equal(edited.status, "edited");
  assert.equal(edited.auto_matched, false);
  assert.equal(r.adjusterShareRows([item])[0].product_name, "Acme table lamp (MOCK)");
  assert.match(toCsv(r.exportRows([item], [])), /\$89\.00/);
  const replaced = r.decideProductMatch(item, "reject");
  assert.notEqual(replaced.link_url, edited.link_url);
  assert.notEqual(replaced.status, "rejected");
  assert.ok(replaced.history.some((entry) => entry.action === "rejected"));
  assert.ok(replaced.history.some((entry) => entry.action === "lookup_retry" || entry.action === "search_fallback"));
  assert.equal(isExportableMatch(replaced), true);
  assert.equal(r.adjusterShareRows([item])[0].product_link, replaced.link_url);
});

test("a match cannot be decided before the line is shown", () => {
  const r = new ReviewState();
  assert.throws(() => r.decideProductMatch(item, "reject"), /has not been shown/);
  assert.throws(() => r.decideProductMatch(item, "edit", {
    product_name: "Manual lamp (MOCK)",
    link_url: "https://catalog.example.com/manual/lamp",
    link_kind: "manual",
  }), /has not been shown/);
});

test("the optional UPCitemdb parser reads a mocked offer and stays off by default", () => {
  assert.equal(liveLookupEnabled({}), false);
  assert.equal(liveLookupEnabled({ PRODUCT_LOOKUP: "upcitemdb" }), true);
  const offer = parseUpcitemdbSearch({
    items: [{
      title: "Example catalog lamp (MOCK)",
      model: "TL-10",
      offers: [{
        merchant: "Example Merchant (MOCK)",
        price: 45,
        link: "https://merchant.example.com/lamp",
        updated_t: Date.UTC(2026, 10, 27) / 1000,
      }],
    }],
  });
  assert.equal(offer?.product_name, "Example catalog lamp (MOCK)");
  assert.equal(offer?.price, "$45.00");
  assert.equal(offer?.store, "Example Merchant (MOCK)");
  assert.equal(offer?.link_url, "https://merchant.example.com/lamp");
  assert.equal(offer?.price_date, "2026-11-27");
});

test("POST /api/review/product-match auto-accepts, requires a shown line to change, and exports the link", async () => {
  const { handle } = await import("../server/server.ts");
  const JSON_HDR = { "content-type": "application/json" };
  const rev = handle("GET", "/api/review");
  const cookie = String((rev as { headers?: Record<string, string> }).headers?.["Set-Cookie"] || "").split(";")[0];
  const body = JSON.parse(String(rev.body));
  const token = body.reviewToken;
  const first = body.items[0];
  assert.ok(first.product_match.status === "auto_accepted" || first.product_match.status === "search_fallback");
  assert.match(first.product_match.link_url, /^https:\/\//);
  assert.ok(Array.isArray(first.product_match.history));
  const hdr = { ...JSON_HDR, cookie };
  const tooEarly = handle("POST", "/api/review/product-match", JSON.stringify({ id: first.id, reviewToken: token, action: "reject" }), hdr);
  assert.equal(tooEarly.status, 409);
  assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id: first.id, reviewToken: token }), hdr).status, 200);
  assert.equal(handle("POST", `/api/review/${first.id}/approve`, JSON.stringify({ reviewToken: token }), hdr).status, 200);
  const still = handle("GET", "/api/review", "", { cookie });
  const stillItem = JSON.parse(String(still.body)).items.find((i: { id: string }) => i.id === first.id);
  assert.equal(stillItem.status, "approved");
  assert.ok(stillItem.product_match.status === "auto_accepted" || stillItem.product_match.status === "search_fallback");
  const exp = handle("GET", "/api/export", "", { cookie });
  const share = JSON.parse(String(exp.body)).adjusterShare;
  const row = share.find((r: { id: string }) => r.id === first.id);
  assert.ok(row.product_name);
  assert.match(row.product_link, /^https:\/\//);
  const edited = handle("POST", "/api/review/product-match", JSON.stringify({
    id: first.id,
    reviewToken: token,
    action: "edit",
    product_name: "Sample floor lamp (MOCK)",
    model: "FL-1",
    link_kind: "manual",
    link_url: "https://catalog.example.com/manual/floor-lamp-fl-1",
    price: "$45.00",
    price_source: "Reviewer-entered sample (MOCK)",
    price_date: "2026-11-27",
    store: "Reviewer-entered store (MOCK)",
  }), hdr);
  assert.equal(edited.status, 200, String(edited.body));
  assert.equal(JSON.parse(String(edited.body)).product_match.status, "edited");
  const after = JSON.parse(String(handle("GET", "/api/export", "", { cookie }).body)).adjusterShare
    .find((r: { id: string }) => r.id === first.id);
  assert.equal(after.product_name, "Sample floor lamp (MOCK)");
  assert.equal(after.product_price, "$45.00");
  assert.equal(after.product_link, "https://catalog.example.com/manual/floor-lamp-fl-1");
});

test("applyProductMatchDecision records history for a reject-and-retry", () => {
  const current = suggestProductMatch(item);
  const result = applyProductMatchDecision(item, current, { action: "reject" });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.ok(result.match.history.some((entry) => entry.action === "rejected"));
    assert.notEqual(result.match.status, "rejected");
  }
});
