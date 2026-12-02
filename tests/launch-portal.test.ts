// Launch screens 13, 14, 17, 18: role-split live links, insured uploads, tenant review queue. The server is
// exercised through handle() in replay mode with fictional data. No network, no Muse Ember calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PortalStore, MAX_TTL_HOURS } from "../server/portal-links.ts";
import { validateUpload, thumbBytes, MAX_THUMB_BYTES } from "../web/src/launch/logic/uploads.ts";
import { OWNER_ROLE_HDR } from "./owner-headers.ts";

const JSON_HDR = { "content-type": "application/json", ...OWNER_ROLE_HDR };
const thumb = `data:image/jpeg;base64,${Buffer.from("fake-jpeg-bytes-for-test").toString("base64")}`;
const upload = (over: Record<string, unknown> = {}) => ({
  kind: "receipt", fileName: "receipt.jpg", sha256: createHash("sha256").update("x").digest("hex"), originalBytes: 2048, capturedAt: "2026-11-20T10:00:00-06:00",
  thumb, vendor: "Example Hardware", date: "2026-11-20", amount: "24.99", room: "Kitchen", itemId: "", note: "", ...over,
});

test("upload validation: receipts need vendor/date/amount, previews must be small JPEGs, room must be in scope", () => {
  const rooms = ["Kitchen"];
  assert.deepEqual(validateUpload(upload() as any, rooms, "2026-11-29"), []);
  assert.equal(validateUpload(upload({ vendor: "", date: "", amount: "" }) as any, rooms, "2026-11-29").length, 3);
  assert.deepEqual(validateUpload(upload({ kind: "photo", vendor: "", date: "", amount: "" }) as any, rooms, "2026-11-29"), [], "photos skip receipt fields");
  assert.match(validateUpload(upload({ thumb: "data:image/svg+xml;base64,PHN2Zz4=" }) as any, rooms, "2026-11-29").join(), /JPEG/);
  assert.match(validateUpload(upload({ thumb: "javascript:alert(1)" }) as any, rooms, "2026-11-29").join(), /JPEG/);
  const big = `data:image/jpeg;base64,${Buffer.alloc(MAX_THUMB_BYTES + 10).toString("base64")}`;
  assert.match(validateUpload(upload({ thumb: big }) as any, rooms, "2026-11-29").join(), /too large/);
  assert.match(validateUpload(upload({ room: "Garage" }) as any, rooms, "2026-11-29").join(), /room/);
  assert.match(validateUpload(upload({ date: "2027-01-01" }) as any, rooms, "2026-11-29").join(), /future/);
  assert.match(validateUpload(upload({ sha256: "zz" }) as any, rooms, "2026-11-29").join(), /hash/);
  assert.match(validateUpload(upload({ note: "x".repeat(600) }) as any, rooms, "2026-11-29").join(), /too long/);
  assert.match(validateUpload({ kind: "virus" } as any, rooms, "2026-11-29").join(), /receipt or item photo/);
  assert.equal(thumbBytes(thumb), "fake-jpeg-bytes-for-test".length);
});

test("store: links expire, revoke, and refuse unknown tokens; TTL is bounded; audit is per owner", () => {
  let now = new Date("2026-11-29T10:00:00Z");
  const store = new PortalStore<object>(() => now);
  const a = {}, b = {};
  assert.throws(() => store.create(a, "customer", 0, "x"), /1 to/);
  assert.throws(() => store.create(a, "customer", MAX_TTL_HOURS + 1, "x"), /1 to/);
  assert.throws(() => store.create(a, "admin" as any, 5, "x"), /Role/);
  const link = store.create(a, "customer", 2, "Dana");
  assert.match(link.token, /^[a-f0-9]{64}$/);
  assert.equal(store.access(link.token, "view").ok, true);
  assert.equal(store.revoke(b, link.token), null, "another session cannot revoke it");
  now = new Date("2026-11-29T12:00:00Z");
  const exp = store.access(link.token, "view");
  assert.equal(exp.ok, false);
  assert.equal(!exp.ok && exp.status, 410);
  const l2 = store.create(a, "adjuster", 5, "Dana");
  store.revoke(a, l2.token);
  const rv = store.access(l2.token, "view");
  assert.equal(!rv.ok && rv.status, 410);
  const unk = store.access("f".repeat(64), "view");
  assert.equal(!unk.ok && unk.status, 404);
  assert.equal(store.listFor(b).length, 0);
  assert.ok(store.auditFor(a).some((e) => e.action.includes("refused view: expired")));
  assert.ok(store.auditFor(a).every((e) => e.token.endsWith("…")), "audit hides full tokens");
});

test("end to end: drafts never reach portals; approvals do; uploads go through review; revoke kills access", async () => {
  const { handle } = await import("../server/server.ts");
  const CO = "harbor-lane-demo";
  // Staff session.
  const rev = handle("GET", "/api/review");
  const cookie = (rev.headers?.["Set-Cookie"] ?? "").split(";")[0];
  const H = { ...JSON_HDR, cookie };
  const reviewToken = JSON.parse(String(rev.body)).reviewToken;
  assert.equal(handle("POST", "/api/portal/links", JSON.stringify({ role: "customer" }), H).status, 403, "review token required");
  assert.equal(handle("POST", "/api/portal/links", JSON.stringify({ role: "owner", reviewToken }), H).status, 400);
  const cust = JSON.parse(String(handle("POST", "/api/portal/links", JSON.stringify({ role: "customer", ttlHours: 24, reviewToken, company: CO }), H).body));
  const adj = JSON.parse(String(handle("POST", "/api/portal/links", JSON.stringify({ role: "adjuster", ttlHours: 24, reviewToken, company: CO }), H).body));
  assert.match(cust.path, /^\/portal\/[a-f0-9]{64}$/);

  // Nothing approved yet: both portals show zero items and no draft-only fields.
  const view = (t: string) => handle("GET", `/api/portal/v/${t}`);
  for (const t of [cust.token, adj.token]) {
    const body = String(view(t).body);
    const v = JSON.parse(body);
    assert.equal(v.items.length, 0);
    assert.doesNotMatch(body, /needs_review|review_reason|confidence|"draft"/);
  }
  assert.equal(JSON.parse(String(view(cust.token).body)).header.policy_number, undefined, "customer header omits policy number");
  assert.ok(JSON.parse(String(view(adj.token).body)).header.policy_number, "adjuster header has policy number");

  // Approve one shown line; it appears on both portals, other lines do not.
  handle("POST", "/api/review/shown", JSON.stringify({ id: "item-001", reviewToken }), H);
  assert.equal(handle("POST", "/api/review/item-001/approve", JSON.stringify({ reviewToken }), H).status, 200);
  const av = JSON.parse(String(view(adj.token).body));
  assert.deepEqual(av.items.map((i: any) => i.id), ["item-001"]);
  assert.deepEqual(Object.keys(av.items[0]).sort(), ["category", "description", "id", "photo", "room"]);

  // Customer upload -> pending; adjuster cannot see it; adjuster cannot upload.
  const up = handle("POST", `/api/portal/v/${cust.token}/upload`, JSON.stringify(upload()), JSON_HDR);
  assert.equal(up.status, 200, String(up.body));
  const upId = JSON.parse(String(up.body)).id;
  assert.equal(handle("POST", `/api/portal/v/${adj.token}/upload`, JSON.stringify(upload()), JSON_HDR).status, 403);
  assert.equal(handle("POST", `/api/portal/v/${cust.token}/upload`, JSON.stringify(upload({ vendor: "" })), JSON_HDR).status, 400);
  assert.equal(JSON.parse(String(view(adj.token).body)).uploads.length, 0, "pending uploads are hidden from the adjuster");
  assert.equal(JSON.parse(String(view(cust.token).body)).uploads[0].status, "in_review");

  // Staff queue: send back needs a note; approve shows it to the adjuster.
  const q = JSON.parse(String(handle("GET", `/api/portal/queue?company=${CO}`, "", H).body));
  assert.equal(q.uploads.length, 1);
  assert.equal(handle("GET", "/api/portal/queue", "", JSON_HDR).body, JSON.stringify({ uploads: [] }), "no session, no queue");
  assert.equal(handle("POST", "/api/portal/queue/decide", JSON.stringify({ id: upId, decision: "send_back", note: "", reviewToken, company: CO }), H).status, 409);
  assert.equal(handle("POST", "/api/portal/queue/decide", JSON.stringify({ id: upId, decision: "approve", reviewToken, company: CO }), H).status, 200);
  assert.equal(handle("POST", "/api/portal/queue/decide", JSON.stringify({ id: upId, decision: "approve", reviewToken, company: CO }), H).status, 409, "no double decision");
  const av2 = JSON.parse(String(view(adj.token).body));
  assert.equal(av2.uploads.length, 1);
  assert.equal(av2.uploads[0].status, undefined, "adjuster does not see internal review status");

  // Downloads: adjuster only, approved lines only, logged.
  const csv = handle("GET", `/api/portal/v/${adj.token}/inventory.csv`);
  assert.equal(csv.status, 200);
  assert.equal(String(csv.body).trim().split("\n").length, 2);
  assert.equal(handle("GET", `/api/portal/v/${cust.token}/inventory.csv`).status, 403);
  assert.equal(handle("POST", `/api/portal/v/${adj.token}`, "{}", JSON_HDR).status, 405);

  // Revoke: every later request is refused.
  assert.equal(handle("POST", "/api/portal/revoke", JSON.stringify({ token: adj.token, reviewToken, company: CO }), H).status, 200);
  assert.equal(view(adj.token).status, 410);
  assert.equal(handle("GET", `/api/portal/v/${adj.token}/inventory.csv`).status, 410);
  assert.equal(view("0".repeat(64)).status, 404);
  const links = JSON.parse(String(handle("GET", `/api/portal/links?company=${CO}`, "", H).body));
  assert.equal(links.links.find((l: any) => l.token === adj.token).live, false);
  assert.ok(links.audit.some((e: any) => e.action === "download inventory.csv"));
});

test("B10: live links, uploads, and the review queue are scoped to the company that created them", async () => {
  const { handle } = await import("../server/server.ts");
  const rev = handle("GET", "/api/review", "", {}, "10.10.0.7");
  const cookie = (rev.headers?.["Set-Cookie"] ?? "").split(";")[0];
  const H = { ...JSON_HDR, cookie };
  const reviewToken = JSON.parse(String(rev.body)).reviewToken;
  const make = (company: unknown, role = "customer") => handle("POST", "/api/portal/links", JSON.stringify({ role, ttlHours: 24, reviewToken, company }), H);
  assert.equal(make(undefined).status, 400, "a company id is required");
  assert.equal(make("../x").status, 400, "company ids are slugs");
  const a = JSON.parse(String(make("harbor-lane-demo").body));
  const aAdj = JSON.parse(String(make("harbor-lane-demo", "adjuster").body));
  const b = JSON.parse(String(make("other-co").body));
  const list = (company: string) => JSON.parse(String(handle("GET", `/api/portal/links?company=${company}`, "", H).body));
  assert.deepEqual(list("harbor-lane-demo").links.map((l: any) => l.token).sort(), [a.token, aAdj.token].sort());
  assert.deepEqual(list("other-co").links.map((l: any) => l.token), [b.token]);
  assert.ok(list("other-co").audit.every((e: any) => e.token === `${b.token.slice(0, 8)}…`), "audit is per company too");
  assert.equal(handle("GET", "/api/portal/links", "", H).status, 400, "listing needs a company id");

  // Company B's session cannot revoke company A's link, even in the same browser session.
  assert.equal(handle("POST", "/api/portal/revoke", JSON.stringify({ token: a.token, reviewToken, company: "other-co" }), H).status, 404);
  assert.equal(handle("GET", `/api/portal/v/${a.token}`).status, 200);

  // An upload on company B's customer link shows only in company B's queue, and never on company A's adjuster link.
  assert.equal(handle("POST", `/api/portal/v/${b.token}/upload`, JSON.stringify(upload()), JSON_HDR).status, 200);
  const qa = JSON.parse(String(handle("GET", "/api/portal/queue?company=harbor-lane-demo", "", H).body));
  const qb = JSON.parse(String(handle("GET", "/api/portal/queue?company=other-co", "", H).body));
  assert.equal(qa.uploads.length, 0);
  assert.equal(qb.uploads.length, 1);
  const upId = qb.uploads[0].id;
  assert.equal(handle("POST", "/api/portal/queue/decide", JSON.stringify({ id: upId, decision: "approve", reviewToken, company: "harbor-lane-demo" }), H).status, 404, "company A cannot decide company B's upload");
  assert.equal(handle("POST", "/api/portal/queue/decide", JSON.stringify({ id: upId, decision: "approve", reviewToken, company: "other-co" }), H).status, 200);
  assert.equal(JSON.parse(String(handle("GET", `/api/portal/v/${aAdj.token}`).body)).uploads.length, 0, "company A's adjuster never sees company B's upload");
  const store = new PortalStore<object>();
  const owner = {};
  const x = store.create(owner, "customer", 5, "Dana", "harbor-lane-demo");
  assert.equal(store.revoke(owner, x.token, "other-co"), null);
  assert.equal(store.listFor(owner, "other-co").length, 0);
  assert.equal(store.listFor(owner, "harbor-lane-demo").length, 1);
});

test("B10: the staff screens send the active company on every live-link and queue call", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../web/src/launch/screens/Portals.tsx", import.meta.url), "utf8");
  assert.match(src, /\/api\/portal\/links\?company=/);
  assert.match(src, /\/api\/portal\/queue\?company=/);
  assert.equal((src.match(/reviewToken, company \}/g) ?? []).length, 4, "create, revoke, approve, send back");
});
