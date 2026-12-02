// P1 follow-up from the third outside review of fix-gtm-v23: blank-job exterior
// gate controls, job-scoped portal and share links, and share/portal role checks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { requiredPerm } from "../server/rbac.ts";
import { OWNER_ROLE_HDR } from "./owner-headers.ts";

const JSON_HDR = { "content-type": "application/json", ...OWNER_ROLE_HDR };
const STILLS = {
  front_elevation: "photos/exterior/4670406821.jpg",
  address_marker: "photos/exterior/2530788268.jpg",
  street_view: "photos/exterior/870427245.jpg",
  main_entry: "photos/exterior/3716836335.jpg",
  driveway_loading_access: "photos/exterior/3325245595.jpg",
  front_yard_access: "photos/exterior/6409092729.jpg",
} as const;

function session(handle: typeof import("../server/server.ts").handle, extra: Record<string, string> = {}) {
  const rev = handle("GET", "/api/review", "", extra);
  const cookie = String((rev as { headers?: Record<string, string> }).headers?.["Set-Cookie"] || "").split(";")[0];
  const reviewToken = JSON.parse(String(rev.body)).reviewToken as string;
  return { cookie, reviewToken, hdr: { ...JSON_HDR, cookie, ...extra } };
}

test("GTM-C1: a blank job can complete the exterior gate through Job screen controls and job-scoped endpoints", async () => {
  const { handle } = await import("../server/server.ts");
  const created = handle("POST", "/api/jobs", JSON.stringify({ name: "Willow Creek contents (MOCK)", id: "job-v23c-gate" }), JSON_HDR);
  assert.equal(created.status, 200, String(created.body));
  const jobHdr = { "x-packout-job": "job-v23c-gate" };
  const before = JSON.parse(String(handle("GET", "/api/ops", "", jobHdr).body));
  assert.equal(before.exterior.address_verification.address_confirmed, false);
  assert.equal(before.exterior.photos.length, 0);

  const ui = readFileSync("web/src/screens/Job.tsx", "utf8");
  assert.match(ui, /post\("\/api\/job\/exterior\/photo"/);
  assert.match(ui, /post\("\/api\/job\/exterior\/confirm-address"/);
  assert.match(ui, /data-testid="exterior-add-photo"/);
  assert.match(ui, /data-testid="exterior-confirm-address"/);
  assert.match(ui, /Driveway \/ loading access/);
  assert.match(ui, /confirmed_by|Confirm address/);

  let atHour = 20;
  for (const [photo_type, photo] of Object.entries(STILLS)) {
    const captured_at = `2026-11-29T09:${atHour}:00-06:00`;
    atHour += 2;
    const res = handle("POST", "/api/job/exterior/photo", JSON.stringify({ photo_type, photo, captured_at, notes: "Licensed CC BY 2.0 stand-in still (MOCK)." }), { ...JSON_HDR, ...jobHdr });
    assert.equal(res.status, 200, String(res.body));
  }
  const mid = JSON.parse(String(handle("GET", "/api/ops", "", jobHdr).body));
  assert.equal(mid.exterior.photos.length, 6);
  assert.equal(mid.exterior.address_verification.address_confirmed, false);

  const confirm = handle("POST", "/api/job/exterior/confirm-address", JSON.stringify({
    confirmed_by: "Alex Rivera (MOCK)",
    confirmed_at: "2026-11-29T09:40:00-06:00",
    crew_arrival_at: "2026-11-29T09:18:00-06:00",
    notes: "Address confirmed against the fictional claim record (MOCK). GPS is fictional.",
  }), { ...JSON_HDR, ...jobHdr });
  assert.equal(confirm.status, 200, String(confirm.body));
  const after = JSON.parse(String(confirm.body));
  assert.equal(after.exterior.address_verification.address_confirmed, true);
  assert.equal(after.exterior.address_verification.confirmed_by, "Alex Rivera (MOCK)");
  assert.equal(after.exterior.address_verification.confirmed_at, "2026-11-29T09:40:00-06:00");
  assert.equal(after.exterior.address_verification.gps_is_fictional, true);
  assert.equal(after.exterior.photos.length, 6);
  assert.equal(after.complete, true);
  const ops = JSON.parse(String(handle("GET", "/api/ops", "", jobHdr).body));
  assert.equal(ops.exterior.address_verification.address_confirmed, true);
  assert.equal(ops.exterior.photos.length, 6);
  assert.match(ops.exterior.photos[0].captured_at, /2026-11-29T09:20:00-06:00/);

  const demo = handle("POST", "/api/job/exterior/photo", JSON.stringify({
    photo_type: "front_elevation", photo: STILLS.front_elevation, captured_at: "2026-11-29T09:20:00-06:00",
  }), JSON_HDR);
  assert.equal(demo.status, 409);
  assert.match(String(demo.body), /demo job/i);
});

test("GTM-C2: portal and share links store the job they were created for; a blank-job recipient view is not the seeded demo", async () => {
  const { handle } = await import("../server/server.ts");
  const created = handle("POST", "/api/jobs", JSON.stringify({ name: "Cedar Point contents (MOCK)", id: "job-v23c-links" }), JSON_HDR);
  assert.equal(created.status, 200, String(created.body));
  const jobHdr = { "x-packout-job": "job-v23c-links" };
  const { hdr, reviewToken } = session(handle, jobHdr);

  const linkRes = handle("POST", "/api/portal/links", JSON.stringify({
    role: "adjuster", ttlHours: 24, reviewToken, company: "harborlane",
  }), hdr);
  assert.equal(linkRes.status, 200, String(linkRes.body));
  const link = JSON.parse(String(linkRes.body));
  assert.equal(link.jobId, "job-v23c-links");

  const demoHdr = { "x-packout-job": "demo" };
  const view = handle("GET", `/api/portal/v/${link.token}`, "", demoHdr);
  assert.equal(view.status, 200, String(view.body));
  const payload = JSON.parse(String(view.body));
  assert.equal(payload.header.claim_number, "Not assigned (MOCK)");
  assert.match(payload.header.insured_name, /Cedar Point contents/);
  assert.match(payload.header.project, /Cedar Point contents/);
  assert.doesNotMatch(payload.header.insured_name, /Jordan Ellery/);
  assert.notEqual(payload.header.claim_number, "MOCK-CLM-2026-000417");

  const bare = JSON.parse(String(handle("GET", `/api/portal/v/${link.token}`).body));
  assert.equal(bare.header.claim_number, "Not assigned (MOCK)");
  assert.doesNotMatch(JSON.stringify(bare.header), /Jordan Ellery|MOCK-CLM-2026-000417/);

  const shareRes = handle("POST", "/api/share", JSON.stringify({ reviewToken }), hdr);
  assert.equal(shareRes.status, 200, String(shareRes.body));
  const share = JSON.parse(String(shareRes.body));
  assert.equal(share.jobId, "job-v23c-links");
  const page = handle("GET", share.path, "", demoHdr);
  assert.equal(page.status, 200, String(page.body));
  const html = String(page.body);
  assert.match(html, /Cedar Point contents/);
  assert.doesNotMatch(html, /Jordan Ellery/);
  assert.doesNotMatch(html, /MOCK-CLM-2026-000417/);
  assert.doesNotMatch(html, /Fictional PackOut Ember demo claim/);
});

test("GTM-C3: share, portal link, revoke, and queue decide require the right permission; Crew is denied and the Export and Portal buttons disable", async () => {
  const { handle } = await import("../server/server.ts");
  assert.equal(requiredPerm("/api/share", "POST"), "send_packages");
  assert.equal(requiredPerm("/api/share/revoke", "POST"), "send_packages");
  assert.equal(requiredPerm("/api/portal/links", "POST"), "send_packages");
  assert.equal(requiredPerm("/api/portal/revoke", "POST"), "send_packages");
  assert.equal(requiredPerm("/api/portal/queue/decide", "POST"), "approve_items");

  const { hdr, reviewToken } = session(handle);
  const crew = { ...hdr, "x-packout-role": "Crew" };
  const company = "harborlane";
  for (const [path, body, msg] of [
    ["/api/share", { reviewToken }, /cannot send packages/i],
    ["/api/share/revoke", { reviewToken, token: "a".repeat(64) }, /cannot send packages/i],
    ["/api/portal/links", { role: "adjuster", ttlHours: 24, reviewToken, company }, /cannot send packages/i],
    ["/api/portal/revoke", { token: "a".repeat(64), reviewToken, company }, /cannot send packages/i],
    ["/api/portal/queue/decide", { id: "up-x", decision: "approve", note: "", reviewToken, company }, /cannot approve items/i],
  ] as const) {
    const res = handle("POST", path, JSON.stringify(body), crew);
    assert.equal(res.status, 403, `${path} ${res.status} ${res.body}`);
    assert.match(String(res.body), msg);
  }

  const ownerLink = handle("POST", "/api/portal/links", JSON.stringify({
    role: "customer", ttlHours: 24, reviewToken, company,
  }), hdr);
  assert.notEqual(ownerLink.status, 403, String(ownerLink.body));

  const exportUi = readFileSync("web/src/screens/Export.tsx", "utf8");
  assert.match(exportUi, /actionBlock\(access, "send_packages"\)/);
  assert.match(exportUi, /Create adjuster share link/);
  assert.match(exportUi, /Revoke link/);
  assert.match(exportUi, /disabled=\{[^}]*shareBlock/);
  const portalsUi = readFileSync("web/src/launch/screens/Portals.tsx", "utf8");
  assert.match(portalsUi, /actionBlock\(useAccess\(\), "send_packages"\)/);
  assert.match(portalsUi, /actionBlock\(useAccess\(\), "approve_items"\)/);
  assert.match(portalsUi, /disabled=\{!reviewToken \|\| Boolean\(linkBlock\)\}/);
  assert.match(portalsUi, /disabled=\{!!l\.revokedAt \|\| Boolean\(linkBlock\)\}/);
  assert.match(portalsUi, /disabled=\{Boolean\(queueBlock\)\}/);

  const comment = readFileSync("server/rbac.ts", "utf8").slice(0, 800);
  assert.doesNotMatch(comment, /the request is not blocked here/);
  assert.match(comment, /missing|omitted/i);
  assert.match(comment, /denied|refuses|refuse/i);
});
