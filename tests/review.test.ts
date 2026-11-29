// R9 tests: no line or box becomes approved unless a person was shown it; per-session state, review token,
// shown-ack per line, JSON Content-Type enforcement, and explicit Confirm export before CSV download.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ReviewState, ApprovalError } from "../server/review.ts";
import { toCsv } from "../server/export.ts";
import { appPackBoxes } from "../server/pack-items.ts";
import { OWNER_ROLE_HDR } from "./owner-headers.ts";

const run = JSON.parse(readFileSync("data/fixtures/run.json", "utf8"));
const pack = JSON.parse(readFileSync("data/fixtures/pack.json", "utf8"));
const items = run.items;
const confident = items.filter((i: any) => !i.needs_review);
const closer = items.filter((i: any) => i.needs_review);
const boxes = appPackBoxes(pack, items);
const box = boxes[0];

test("a line that was never shown cannot be approved", () => {
  const r = new ReviewState();
  assert.throws(() => r.decide(items[0], "approve"), ApprovalError);
  assert.equal(r.status(items[0].id), "draft");
});

test("a shown line can be approved on its own; a closer-look line is still decided one at a time", () => {
  const r = new ReviewState();
  r.markShown(items);
  assert.ok(closer.length > 0 && confident.length > 1);
  r.decide(items.find((i: any) => i.id === closer[0].id), "approve");
  assert.equal(r.status(closer[0].id), "approved");
  r.decide(items.find((i: any) => i.id === confident[0].id), "approve");
  assert.equal(r.status(confident[0].id), "approved");
});

test("a box is final only after its own approval, which needs every line approved and the box shown", () => {
  const r = new ReviewState();
  r.markShown(items);
  assert.throws(() => r.approveBox(box), ApprovalError);
  r.markBoxesShown(boxes);
  assert.throws(() => r.approveBox(box), ApprovalError);
  for (const id of box.items) r.decide(items.find((i: any) => i.id === id), "approve");
  r.approveBox(box);
  assert.equal(r.boxStatus(box.box_id), "approved");
  r.decide(items.find((i: any) => i.id === box.items[0]), "reject");
  assert.equal(r.boxStatus(box.box_id), "draft");
});

test("export holds approved lines only; box_id is blank until the box is approved", () => {
  const r = new ReviewState();
  r.markShown(items);
  r.markBoxesShown(boxes);
  for (const id of box.items) r.decide(items.find((i: any) => i.id === id), "approve");
  const other = items.find((i: any) => !box.items.includes(i.id));
  r.decide(other, "reject");
  let rows = r.exportRows(items, boxes);
  assert.deepEqual(rows.map((x) => x.id).sort(), [...box.items].sort());
  assert.ok(rows.every((x) => x.box_id === ""));
  r.approveBox(box);
  rows = r.exportRows(items, boxes);
  assert.ok(rows.every((x) => x.box_id === box.box_id));
  const csv = toCsv(rows as any);
  assert.match(csv.split("\n")[0], /,status,box_id,product_name,product_model,product_link,product_price,product_price_source,product_price_date,product_store$/);
  assert.doesNotMatch(csv, new RegExp(`\\n${other.id},`));
});

test("findings 10 & 11: per-visitor session, reviewToken, shown-ack per line, 415 non-JSON POST, and Confirm export gate", async () => {
  const { handle } = await import("../server/server.ts");
  const JSON_HDR = { "content-type": "application/json", ...OWNER_ROLE_HDR };

  // POST without Content-Type: application/json -> 415
  assert.equal(handle("POST", `/api/review/${confident[0].id}/approve`, "{}").status, 415);
  assert.equal(handle("POST", "/api/export/confirm", "{}", { "content-type": "text/plain" }).status, 415);

  // No approve-all route; pack approve and export confirm (and review approve) require a session reviewToken (403 otherwise)
  assert.equal(handle("POST", "/api/review/approve-confident", "{}", JSON_HDR).status, 404);
  assert.equal(handle("POST", `/api/review/${confident[0].id}/approve`, "{}", JSON_HDR).status, 403);
  assert.equal(handle("POST", `/api/pack/box/${box.box_id}/approve`, "{}", JSON_HDR).status, 403);
  assert.equal(handle("POST", "/api/export/confirm", "{}", JSON_HDR).status, 403);

  // Visitor A loads /api/review -> gets session cookie & reviewToken
  const revA = handle("GET", "/api/review");
  const cookieA = revA.headers!["Set-Cookie"].split(";")[0];
  const tokenA = JSON.parse(String(revA.body)).reviewToken;
  assert.ok(cookieA.startsWith("pe_session="));
  assert.ok(typeof tokenA === "string" && tokenA.length > 10);
  const hdrA = { "content-type": "application/json", ...OWNER_ROLE_HDR, cookie: cookieA };

  // GET /api/review alone is NOT enough: approval before shown-ack returns 409
  assert.equal(handle("POST", `/api/review/${confident[0].id}/approve`, JSON.stringify({ reviewToken: tokenA }), hdrA).status, 409);

  // Missing or wrong reviewToken returns 403
  assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id: confident[0].id }), hdrA).status, 403);
  assert.equal(handle("POST", `/api/review/${confident[0].id}/approve`, JSON.stringify({ reviewToken: "wrong" }), hdrA).status, 403);

  // Confirm export and pack approve with a wrong or missing token are 403 even in-session
  assert.equal(handle("POST", `/api/pack/box/${box.box_id}/approve`, "{}", hdrA).status, 403);
  assert.equal(handle("POST", `/api/pack/box/${box.box_id}/approve`, JSON.stringify({ reviewToken: "wrong" }), hdrA).status, 403);
  assert.equal(handle("POST", "/api/export/confirm", "{}", hdrA).status, 403);
  // Confirm export with a valid token but no approved lines returns 409; CSV before Confirm export returns 409
  assert.equal(handle("POST", "/api/export/confirm", JSON.stringify({ reviewToken: tokenA }), hdrA).status, 409);
  assert.equal(handle("GET", "/api/export.csv", "", { cookie: cookieA }).status, 409);

  // Client posts shown-ack per rendered line
  assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id: closer[0].id, reviewToken: tokenA }), hdrA).status, 200);
  assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id: confident[1].id, reviewToken: tokenA }), hdrA).status, 200);

  // Shown confident line is approved one at a time (the list route is gone)
  assert.equal(handle("POST", `/api/review/${confident[1].id}/approve`, JSON.stringify({ reviewToken: tokenA }), hdrA).status, 200);

  // Visitor B has isolated state: Visitor A's approval & shown-ack do not apply to Visitor B
  const revB = handle("GET", "/api/review");
  const cookieB = revB.headers!["Set-Cookie"].split(";")[0];
  const tokenB = JSON.parse(String(revB.body)).reviewToken;
  assert.notEqual(cookieA, cookieB);
  const runB = JSON.parse(String(handle("GET", "/api/run", "", { cookie: cookieB }).body));
  assert.ok(runB.items.every((i: any) => i.status === "draft"));
  assert.equal(handle("POST", `/api/review/${confident[1].id}/approve`, JSON.stringify({ reviewToken: tokenB }), { "content-type": "application/json", ...OWNER_ROLE_HDR, cookie: cookieB }).status, 409);

  // Export CSV still refused for Visitor A until explicit Confirm export
  assert.equal(handle("GET", "/api/export.csv", "", { cookie: cookieA }).status, 409);
  assert.equal(handle("POST", "/api/export/confirm", JSON.stringify({ reviewToken: tokenA }), hdrA).status, 200);
  const csv = String(handle("GET", "/api/export.csv", "", { cookie: cookieA }).body);
  assert.equal(csv.trim().split("\n").length, 2);

  // Further review decision invalidates exportConfirmed until re-confirmed
  assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id: confident[0].id, reviewToken: tokenA }), hdrA).status, 200);
  assert.equal(handle("POST", `/api/review/${confident[0].id}/approve`, JSON.stringify({ reviewToken: tokenA }), hdrA).status, 200);
  assert.equal(handle("GET", "/api/export.csv", "", { cookie: cookieA }).status, 409);
  assert.equal(handle("POST", "/api/export/confirm", JSON.stringify({ reviewToken: tokenA }), hdrA).status, 200);
  assert.equal(String(handle("GET", "/api/export.csv", "", { cookie: cookieA }).body).trim().split("\n").length, 3);
});

test("C1: sessions are created only on GET /api/review; 1000 cookieless /api/status calls do not evict an active session", async () => {
  const { handle } = await import("../server/server.ts");
  const JSON_HDR = { "content-type": "application/json", ...OWNER_ROLE_HDR };

  const statusNoCookie = handle("GET", "/api/status");
  assert.equal(statusNoCookie.status, 200);
  assert.equal(statusNoCookie.headers?.["Set-Cookie"], undefined);

  const rev = handle("GET", "/api/review");
  const cookie = rev.headers!["Set-Cookie"].split(";")[0];
  const token = JSON.parse(String(rev.body)).reviewToken;
  const hdr = { ...JSON_HDR, cookie };
  const first = JSON.parse(String(rev.body)).items[0];
  assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id: first.id, reviewToken: token }), hdr).status, 200);
  assert.equal(handle("POST", `/api/review/${first.id}/approve`, JSON.stringify({ reviewToken: token }), hdr).status, 200);

  for (let i = 0; i < 1000; i++) {
    const r = handle("GET", "/api/status");
    assert.equal(r.status, 200);
    assert.equal(r.headers?.["Set-Cookie"], undefined);
  }

  const run = JSON.parse(String(handle("GET", "/api/run", "", { cookie }).body));
  assert.equal(run.items.find((i: any) => i.id === first.id).status, "approved");
  const again = handle("GET", "/api/review", "", { cookie });
  assert.equal(JSON.parse(String(again.body)).reviewToken, token);
  assert.equal(again.headers?.["Set-Cookie"], undefined);
});

test("C8: GET /api/review keeps the same review token; a second approve with the original token does not 403/409", async () => {
  const { handle } = await import("../server/server.ts");
  const first = handle("GET", "/api/review");
  const cookie = first.headers!["Set-Cookie"].split(";")[0];
  const token = JSON.parse(String(first.body)).reviewToken;
  const items = JSON.parse(String(first.body)).items.filter((i: any) => !i.needs_review);
  const hdr = { "content-type": "application/json", ...OWNER_ROLE_HDR, cookie };

  const second = handle("GET", "/api/review", "", { cookie });
  assert.equal(JSON.parse(String(second.body)).reviewToken, token);
  assert.equal(second.headers?.["Set-Cookie"], undefined);

  assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id: items[0].id, reviewToken: token }), hdr).status, 200);
  assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id: items[1].id, reviewToken: token }), hdr).status, 200);
  assert.equal(handle("POST", `/api/review/${items[0].id}/approve`, JSON.stringify({ reviewToken: token }), hdr).status, 200);
  // Fast second click on the same line, and an approve of another line, both keep the original token.
  assert.equal(handle("POST", `/api/review/${items[0].id}/approve`, JSON.stringify({ reviewToken: token }), hdr).status, 200);
  assert.equal(handle("POST", `/api/review/${items[1].id}/approve`, JSON.stringify({ reviewToken: token }), hdr).status, 200);
  const third = handle("GET", "/api/review", "", { cookie });
  assert.equal(JSON.parse(String(third.body)).reviewToken, token);
});

test("B1: 1001 cookieless GET /api/review do not evict an active reviewed session; new-session creates are capped per IP", async () => {
  const { handle } = await import("../server/server.ts");
  const JSON_HDR = { "content-type": "application/json", ...OWNER_ROLE_HDR };

  const rev = handle("GET", "/api/review", "", {}, "203.0.113.1");
  const cookie = rev.headers!["Set-Cookie"].split(";")[0];
  const token = JSON.parse(String(rev.body)).reviewToken;
  const first = JSON.parse(String(rev.body)).items[0];
  const hdr = { ...JSON_HDR, cookie };
  assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id: first.id, reviewToken: token }), hdr).status, 200);
  assert.equal(handle("POST", `/api/review/${first.id}/approve`, JSON.stringify({ reviewToken: token }), hdr).status, 200);

  // 21st new session from one socket address is 429 and does not set a cookie.
  let limited = 0;
  let created = 0;
  for (let i = 0; i < 21; i++) {
    const r = handle("GET", "/api/review", "", {}, "203.0.113.50");
    if (r.status === 429) {
      limited++;
      assert.equal(r.headers?.["Set-Cookie"], undefined);
    } else {
      assert.equal(r.status, 200);
      created++;
    }
  }
  assert.equal(created, 20);
  assert.equal(limited, 1);

  for (let i = 0; i < 1001; i++) {
    const ip = `${10 + Math.floor(i / 256)}.${i % 256}.0.1`;
    const r = handle("GET", "/api/review", "", {}, ip);
    assert.equal(r.status, 200, `i=${i} status ${r.status} body=${String(r.body).slice(0, 120)}`);
  }

  const run = JSON.parse(String(handle("GET", "/api/run", "", { cookie }).body));
  assert.equal(run.items.find((i: any) => i.id === first.id).status, "approved");
  const again = handle("GET", "/api/review", "", { cookie });
  assert.equal(JSON.parse(String(again.body)).reviewToken, token);
  assert.equal(again.headers?.["Set-Cookie"], undefined);
});

test("R9: 30 distinct X-Forwarded-For values from one socket without TRUST_PROXY: the 21st create is 429", async () => {
  const { handle } = await import("../server/server.ts");
  delete process.env.TRUST_PROXY;
  const socket = "198.51.100.20";
  let created = 0;
  let limited = 0;
  for (let i = 0; i < 30; i++) {
    const r = handle("GET", "/api/review", "", { "x-forwarded-for": `203.0.113.${i}`, "x-real-ip": `192.0.2.${i}` }, socket);
    if (r.status === 429) {
      limited++;
      assert.equal(r.headers?.["Set-Cookie"], undefined);
    } else {
      assert.equal(r.status, 200, `i=${i} status ${r.status}`);
      created++;
    }
  }
  assert.equal(created, 20);
  assert.equal(limited, 10);
});

test("GTM-1: there is no approve-all or approve-listed control on Review or on the server", async () => {
  const { handle } = await import("../server/server.ts");
  const JSON_HDR = { "content-type": "application/json", ...OWNER_ROLE_HDR };
  assert.equal(handle("POST", "/api/review/approve-listed", JSON.stringify({ ids: [confident[0].id] }), JSON_HDR).status, 404);
  assert.equal(handle("POST", "/api/review/approve-confident", JSON.stringify({ ids: [confident[0].id] }), JSON_HDR).status, 404);
  const ui = readFileSync("web/src/screens/Review.tsx", "utf8");
  assert.doesNotMatch(ui, /approve-listed/);
  assert.doesNotMatch(ui, /Approve \$\{.*\} confident lines/);
  assert.doesNotMatch(ui, /confirm the listed confident lines together/);
  const server = readFileSync("server/server.ts", "utf8");
  assert.doesNotMatch(server, /approve-listed/);
  const reviewSrc = readFileSync("server/review.ts", "utf8");
  assert.doesNotMatch(reviewSrc, /approveListed/);
});

test("GTM-3: a Review Save changes edit appears in the CSV, contents rows, and export preview", async () => {
  const { handle } = await import("../server/server.ts");
  const JSON_HDR = { "content-type": "application/json", ...OWNER_ROLE_HDR };
  const rev = handle("GET", "/api/review");
  const cookie = rev.headers!["Set-Cookie"].split(";")[0];
  const body = JSON.parse(String(rev.body));
  const token = body.reviewToken;
  const item = body.items.find((i: { id: string }) => i.id === "item-001");
  const original = String(item.description);
  assert.ok(original);
  const hdr = { ...JSON_HDR, cookie };
  const edited = "MOCK-EDIT-QA-ZEBRA sofa (sample)";
  const editRes = handle("POST", `/api/review/${item.id}/edit`, JSON.stringify({
    reviewToken: token,
    description: edited,
    category: item.category,
    condition_observed: "Edited condition (MOCK)",
  }), hdr);
  assert.equal(editRes.status, 200, String(editRes.body));
  const saved = JSON.parse(String(editRes.body));
  assert.equal(saved.description, edited);

  const listed = JSON.parse(String(handle("GET", "/api/review", "", { cookie }).body));
  const after = listed.items.find((i: { id: string }) => i.id === "item-001");
  assert.equal(after.description, edited);

  assert.equal(handle("POST", "/api/review/shown", JSON.stringify({ id: item.id, reviewToken: token }), hdr).status, 200);
  assert.equal(handle("POST", `/api/review/${item.id}/approve`, JSON.stringify({ reviewToken: token }), hdr).status, 200);
  assert.equal(handle("POST", "/api/export/confirm", JSON.stringify({ reviewToken: token }), hdr).status, 200);

  const csv = String(handle("GET", "/api/export.csv", "", { cookie }).body);
  assert.match(csv, /MOCK-EDIT-QA-ZEBRA sofa \(sample\)/);
  const csvRow = csv.split("\n").find((line) => line.startsWith("item-001,")) ?? "";
  assert.doesNotMatch(csvRow, /Light blue sectional couch/);

  const exp = JSON.parse(String(handle("GET", "/api/export", "", { cookie }).body));
  assert.equal(exp.export_views.carrier.lines[0].description, edited);
  const share = exp.adjusterShare.find((r: { id: string }) => r.id === "item-001");
  assert.equal(share.description, edited);

  const ui = readFileSync("web/src/screens/Review.tsx", "utf8");
  assert.match(ui, /\/api\/review\/\$\{id\}\/edit|\/api\/review\/.+" \+ id \+ "\/edit|\/api\/review\/\$\{item\.id\}\/edit/);
});
