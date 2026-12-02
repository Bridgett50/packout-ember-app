// Tokenized, revocable, read-only adjuster share pages. Fictional data only. No live Ember calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ShareStore, isShareToken, renderSharePage, renderShareMissing } from "../server/share.ts";
import { OWNER_ROLE_HDR } from "./owner-headers.ts";

const row = {
  id: "item-001",
  room: "Living room",
  description: "White ceramic table lamp (MOCK)",
  category: "Lamp",
  photo: "photos/openimages/e916dd0b766b2f40.jpg",
  product_name: "White ceramic table lamp",
  product_model: "TL-10",
  product_link: "https://store.example.com/lamps/white-ceramic-table-lamp",
  product_price: "$45.00",
  product_price_source: "Results via Serper (Google Shopping)",
  product_price_date: "2026-11-27",
  product_store: "Example Lighting Co",
  link_kind: "product_page",
  match_label: "Auto-matched: similar item",
  match_reason: "Closest ceramic table lamp with a listed price.",
};

test("share tokens are 32-byte hex and the HTML page is read-only fictional data", () => {
  const store = new ShareStore();
  const snapshot = store.create([row]);
  assert.equal(isShareToken(snapshot.token), true);
  assert.equal(snapshot.token.length, 64);
  assert.equal(snapshot.revoked, false);
  const html = renderSharePage(snapshot);
  assert.match(html, /Adjuster share/);
  assert.match(html, /MOCK/);
  assert.match(html, /White ceramic table lamp/);
  assert.match(html, /store\.example\.com\/lamps\/white-ceramic-table-lamp/);
  assert.match(html, /\$45\.00/);
  assert.match(html, /Example Lighting Co/);
  assert.match(html, /Auto-matched: similar item/);
  assert.match(html, /Closest ceramic table lamp with a listed price\./);
  assert.match(html, /Results via Serper \(Google Shopping\)/);
  assert.match(html, /photos\/openimages\/e916dd0b766b2f40\.jpg/);
  assert.match(html, /data-testid="share-row-item-001"/);
  assert.doesNotMatch(html, /<script>/);
});

test("a revoked or unknown token does not serve the snapshot", () => {
  const store = new ShareStore();
  const snapshot = store.create([row]);
  assert.ok(store.revoke(snapshot.token)?.revoked);
  assert.equal(store.get(snapshot.token)?.revoked, true);
  assert.equal(store.get("not-a-token"), undefined);
  assert.equal(renderShareMissing("revoked").status, 410);
  assert.equal(renderShareMissing("missing").status, 404);
});

test("POST /api/share creates a live page and revoke takes it down", async () => {
  const { handle } = await import("../server/server.ts");
  const JSON_HDR = { "content-type": "application/json", ...OWNER_ROLE_HDR };
  const tooSoon = handle("POST", "/api/share", JSON.stringify({ reviewToken: "nope" }), JSON_HDR);
  assert.equal(tooSoon.status, 403);
  const rev = handle("GET", "/api/review");
  const cookie = String((rev as { headers?: Record<string, string> }).headers?.["Set-Cookie"] || "").split(";")[0];
  const body = JSON.parse(String(rev.body));
  const token = body.reviewToken;
  const first = body.items[0];
  const hdr = { ...JSON_HDR, cookie };
  assert.equal(handle("POST", "/api/share", JSON.stringify({ reviewToken: token }), hdr).status, 409);
  assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id: first.id, reviewToken: token }), hdr).status, 200);
  assert.equal(handle("POST", `/api/review/${first.id}/approve`, JSON.stringify({ reviewToken: token }), hdr).status, 200);
  assert.equal(handle("POST", "/api/review/product-match", JSON.stringify({
    id: first.id,
    reviewToken: token,
    action: "edit",
    product_name: "White ceramic table lamp",
    link_kind: "manual",
    link_url: "https://store.example.com/lamps/white-ceramic-table-lamp",
    price: "$49.99",
    price_source: "Results via Serper (Google Shopping)",
    price_date: "2026-11-27",
    store: "Example Lighting Co",
  }), hdr).status, 200);
  const created = handle("POST", "/api/share", JSON.stringify({ reviewToken: token }), hdr);
  assert.equal(created.status, 200, String(created.body));
  const payload = JSON.parse(String(created.body));
  assert.equal(isShareToken(payload.token), true);
  assert.equal(payload.path, `/share/${payload.token}`);
  const page = handle("GET", payload.path);
  assert.equal(page.status, 200);
  assert.equal(page.type, "text/html");
  assert.match(String(page.body), /Adjuster share/);
  assert.match(String(page.body), /MOCK/);
  assert.match(String(page.body), /https:\/\//);
  const exportBody = JSON.parse(String(handle("GET", "/api/export", "", { cookie }).body));
  assert.equal(exportBody.shareLink.token, payload.token);
  assert.equal(exportBody.shareLink.revoked, false);
  assert.ok(exportBody.adjusterShare[0].product_link);
  const revoked = handle("POST", "/api/share/revoke", JSON.stringify({ reviewToken: token, token: payload.token }), hdr);
  assert.equal(revoked.status, 200, String(revoked.body));
  assert.equal(handle("GET", payload.path).status, 410);
  assert.equal(handle("GET", "/share/" + "a".repeat(64)).status, 404);
});

test("B4: a second session cannot revoke another session's adjuster share link; the page stays up", async () => {
  const { handle } = await import("../server/server.ts");
  const JSON_HDR = { "content-type": "application/json", ...OWNER_ROLE_HDR };
  const open = () => {
    const rev = handle("GET", "/api/review", "", {}, `10.9.0.${Math.floor(Math.random() * 200) + 1}`);
    const cookie = String((rev as { headers?: Record<string, string> }).headers?.["Set-Cookie"] || "").split(";")[0];
    const body = JSON.parse(String(rev.body));
    return { cookie, token: body.reviewToken as string, first: body.items[0], hdr: { ...JSON_HDR, cookie } };
  };
  const a = open();
  assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id: a.first.id, reviewToken: a.token }), a.hdr).status, 200);
  assert.equal(handle("POST", `/api/review/${a.first.id}/approve`, JSON.stringify({ reviewToken: a.token }), a.hdr).status, 200);
  const created = handle("POST", "/api/share", JSON.stringify({ reviewToken: a.token }), a.hdr);
  assert.equal(created.status, 200, String(created.body));
  const share = JSON.parse(String(created.body));
  assert.equal(handle("GET", share.path).status, 200);
  const b = open();
  assert.notEqual(b.cookie, a.cookie);
  const attack = handle("POST", "/api/share/revoke", JSON.stringify({ reviewToken: b.token, token: share.token }), b.hdr);
  assert.equal(attack.status, 404, String(attack.body));
  assert.equal(handle("GET", share.path).status, 200, "the owner's share page must stay up");
  const store = new ShareStore();
  const owned = store.create([row], "Fictional claim (MOCK)", "session-a");
  assert.equal(store.revoke(owned.token, "session-b"), undefined);
  assert.equal(store.get(owned.token)?.revoked, false);
  assert.equal(store.revoke(owned.token, "session-a")?.revoked, true);
  const ownerRevoke = handle("POST", "/api/share/revoke", JSON.stringify({ reviewToken: a.token, token: share.token }), a.hdr);
  assert.equal(ownerRevoke.status, 200);
  assert.equal(handle("GET", share.path).status, 410);
});
