// Suggested product matches: search or manual links, optional priced-with-source, never auto-final. No live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildSearchLink,
  searchQueryFromItem,
  suggestProductMatch,
  applyProductMatchPatch,
  validateProductMatch,
  isSafeHttpUrl,
  approvedProductExport,
} from "../server/product-match.ts";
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

test("a suggestion is built from the Ember description as a Google Shopping search link", () => {
  const match = suggestProductMatch(item);
  assert.equal(match.status, "suggested");
  assert.equal(match.edited, false);
  assert.equal(match.product_name, item.description);
  assert.equal(match.price, null);
  assert.equal(match.link_kind, "search");
  const query = searchQueryFromItem(item);
  assert.match(query, /Lamp/);
  assert.match(query, /White ceramic table lamp/);
  assert.equal(match.link_url, buildSearchLink(query));
  assert.match(match.link_url, /^https:\/\/www\.google\.com\/search\?tbm=shop&q=/);
  assert.ok(isSafeHttpUrl(match.link_url));
});

test("brand and model, when present, become the suggested product name", () => {
  const match = suggestProductMatch({ ...item, brand: "Acme", model: "L-200" });
  assert.equal(match.product_name, "Acme L-200");
  assert.equal(match.model, "L-200");
  assert.match(match.link_url, /Acme/);
  assert.match(match.link_url, /L-200/);
});

test("javascript and other non-http links are rejected", () => {
  assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
  assert.equal(isSafeHttpUrl("data:text/html,hi"), false);
  assert.equal(isSafeHttpUrl("file:///etc/passwd"), false);
  assert.equal(isSafeHttpUrl("https://www.google.com/search?q=lamp"), true);
  const bad = applyProductMatchPatch(suggestProductMatch(item), {
    link_kind: "manual",
    link_url: "javascript:alert(1)",
  });
  assert.match(String(validateProductMatch(bad, true)), /http or https/);
});

test("a price cannot be approved without a source and a YYYY-MM-DD date", () => {
  const withPrice = applyProductMatchPatch(suggestProductMatch(item), { price: "$89.00" });
  assert.match(String(validateProductMatch(withPrice, true)), /source/);
  const withSource = applyProductMatchPatch(withPrice, { price_source: "Reviewer-entered sample (MOCK)" });
  assert.match(String(validateProductMatch(withSource, true)), /date/);
  const badDate = applyProductMatchPatch(withSource, { price_date: "11/27/2026" });
  assert.match(String(validateProductMatch(badDate, true)), /YYYY-MM-DD/);
  const ok = applyProductMatchPatch(withSource, { price_date: "2026-11-27" });
  assert.equal(validateProductMatch(ok, true), null);
});

test("a product match is never auto-final: line approval does not approve it", () => {
  const r = new ReviewState();
  r.markShown([item]);
  r.decide(item, "approve");
  assert.equal(r.status(item.id), "approved");
  assert.equal(r.productMatchFor(item).status, "suggested");
  const share = r.adjusterShareRows([item]);
  assert.equal(share.length, 1);
  assert.equal(share[0].product_link, "");
  const csv = toCsv(r.exportRows([item], []));
  assert.match(csv, /,status,box_id,product_name,/);
  const row = csv.trim().split("\n")[1];
  assert.ok(row.endsWith(",,,,,,") || /,,,,,,$/.test(row));
  assert.doesNotMatch(row, /https:\/\//);
});

test("only an approved product match appears on the adjuster share and in the spreadsheet export", () => {
  const r = new ReviewState();
  r.markShown([item]);
  r.decide(item, "approve");
  const approved = r.decideProductMatch(item, "approve", {
    product_name: "Acme table lamp (MOCK)",
    model: "L-200",
    link_kind: "manual",
    link_url: "https://www.google.com/search?q=Acme+L-200+table+lamp",
    price: "$89.00",
    price_source: "Reviewer-entered sample (MOCK)",
    price_date: "2026-11-27",
  });
  assert.equal(approved.status, "approved");
  const share = r.adjusterShareRows([item]);
  assert.equal(share[0].product_name, "Acme table lamp (MOCK)");
  assert.equal(share[0].product_model, "L-200");
  assert.equal(share[0].product_link, "https://www.google.com/search?q=Acme+L-200+table+lamp");
  assert.equal(share[0].product_price, "$89.00");
  assert.equal(share[0].product_price_source, "Reviewer-entered sample (MOCK)");
  assert.equal(share[0].product_price_date, "2026-11-27");
  const csv = toCsv(r.exportRows([item], []));
  assert.match(csv, /Acme table lamp \(MOCK\)/);
  assert.match(csv, /\$89\.00/);
  assert.match(csv, /Reviewer-entered sample \(MOCK\)/);
  // A later edit returns the match to suggested, so it drops off the share and the CSV.
  const edited = r.decideProductMatch(item, "edit", { price: "$79.00", price_source: "Reviewer-entered sample (MOCK)", price_date: "2026-11-27" });
  assert.equal(edited.status, "suggested");
  assert.equal(r.adjusterShareRows([item])[0].product_link, "");
  assert.doesNotMatch(toCsv(r.exportRows([item], [])).split("\n")[1], /\$79\.00/);
});

test("reject hides the match, and a match cannot be decided before the line is shown", () => {
  const r = new ReviewState();
  assert.throws(() => r.decideProductMatch(item, "approve"), /has not been shown/);
  r.markShown([item]);
  r.decide(item, "approve");
  r.decideProductMatch(item, "approve", {
    link_url: buildSearchLink("lamp"),
    link_kind: "search",
  });
  r.decideProductMatch(item, "reject");
  assert.equal(r.productMatchFor(item).status, "rejected");
  assert.equal(r.adjusterShareRows([item])[0].product_link, "");
  assert.equal(approvedProductExport(r.productMatchFor(item)).product_name, "");
});

test("POST /api/review/product-match requires a shown line and does not auto-approve from line approval", async () => {
  const { handle } = await import("../server/server.ts");
  const JSON_HDR = { "content-type": "application/json" };
  const rev = handle("GET", "/api/review");
  const cookie = String((rev as { headers?: Record<string, string> }).headers?.["Set-Cookie"] || "").split(";")[0];
  const body = JSON.parse(String(rev.body));
  const token = body.reviewToken;
  const first = body.items[0];
  assert.equal(first.product_match.status, "suggested");
  assert.match(first.product_match.link_url, /^https:\/\/www\.google\.com\/search\?tbm=shop&q=/);
  const hdr = { ...JSON_HDR, cookie };
  const tooEarly = handle("POST", "/api/review/product-match", JSON.stringify({ id: first.id, reviewToken: token, action: "approve" }), hdr);
  assert.equal(tooEarly.status, 409);
  assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id: first.id, reviewToken: token }), hdr).status, 200);
  assert.equal(handle("POST", `/api/review/${first.id}/approve`, JSON.stringify({ reviewToken: token }), hdr).status, 200);
  const still = handle("GET", "/api/review", "", { cookie });
  const stillItem = JSON.parse(String(still.body)).items.find((i: { id: string }) => i.id === first.id);
  assert.equal(stillItem.status, "approved");
  assert.equal(stillItem.product_match.status, "suggested");
  const ok = handle("POST", "/api/review/product-match", JSON.stringify({
    id: first.id,
    reviewToken: token,
    action: "approve",
    product_name: "Sample floor lamp (MOCK)",
    model: "FL-1",
    link_kind: "search",
    price: "$45.00",
    price_source: "Reviewer-entered sample (MOCK)",
    price_date: "2026-11-27",
  }), hdr);
  assert.equal(ok.status, 200, String(ok.body));
  assert.equal(JSON.parse(String(ok.body)).product_match.status, "approved");
  const exp = handle("GET", "/api/export", "", { cookie });
  const share = JSON.parse(String(exp.body)).adjusterShare;
  const row = share.find((r: { id: string }) => r.id === first.id);
  assert.equal(row.product_name, "Sample floor lamp (MOCK)");
  assert.equal(row.product_price, "$45.00");
  assert.match(row.product_link, /^https:\/\//);
});
