// GTM-4: Create job / Start capture open a real blank claim, not the seeded demo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const JSON_HDR = { "content-type": "application/json" };

test("GTM-4: POST /api/jobs creates a blank job whose claim, exterior, and review are empty", async () => {
  const { handle } = await import("../server/server.ts");

  const demoClaim = JSON.parse(String(handle("GET", "/api/claim").body));
  assert.equal(demoClaim.claim.claim_number, "MOCK-CLM-2026-000417");
  assert.match(demoClaim.customer.insured_name, /Jordan Ellery/);
  const demoJob = JSON.parse(String(handle("GET", "/api/job").body));
  assert.match(demoJob.job.name, /Demo job/);
  assert.ok(demoJob.job.rooms.length > 0);
  const demoOps = JSON.parse(String(handle("GET", "/api/ops").body));
  assert.equal(demoOps.exterior.address_verification.address_confirmed, true);
  assert.equal(demoOps.exterior.photos.length, 6);

  const created = handle("POST", "/api/jobs", JSON.stringify({ name: "Fairhaven contents (MOCK)", id: "job-fairhaven-qa" }), JSON_HDR);
  assert.equal(created.status, 200, String(created.body));
  const job = JSON.parse(String(created.body));
  assert.equal(job.id, "job-fairhaven-qa");
  assert.equal(job.kind, "blank");
  const hdr = { "x-packout-job": job.id };

  const claim = JSON.parse(String(handle("GET", "/api/claim", "", hdr).body));
  assert.notEqual(claim.claim.claim_number, "MOCK-CLM-2026-000417");
  assert.doesNotMatch(claim.customer.insured_name, /Jordan Ellery/);
  assert.match(claim.customer.insured_name, /Fairhaven contents/);
  assert.equal(claim.job.status, "active");

  const jobBody = JSON.parse(String(handle("GET", "/api/job", "", hdr).body));
  assert.equal(jobBody.job.name, "Fairhaven contents (MOCK)");
  assert.deepEqual(jobBody.job.rooms, []);

  const ops = JSON.parse(String(handle("GET", "/api/ops", "", hdr).body));
  assert.equal(ops.exterior.address_verification.address_confirmed, false);
  assert.equal(ops.exterior.photos.length, 0);
  assert.equal(ops.intake.status, "not started");
  assert.deepEqual(ops.staging, []);
  assert.deepEqual(ops.placards, []);

  const review = JSON.parse(String(handle("GET", "/api/review", "", hdr).body));
  assert.deepEqual(review.items, []);
  const run = JSON.parse(String(handle("GET", "/api/run", "", hdr).body));
  assert.deepEqual(run.items, []);
  const pack = JSON.parse(String(handle("GET", "/api/pack", "", hdr).body));
  assert.deepEqual(pack.boxes, []);
  const exp = JSON.parse(String(handle("GET", "/api/export", "", hdr).body));
  assert.equal(exp.approvedCount, 0);
  assert.equal(exp.export_views.carrier.lines.length, 0);

  const home = readFileSync("web/src/launch/screens/ProjectHome.tsx", "utf8");
  assert.match(home, /hackathon:Job/);
  assert.match(home, /setActiveJob|activeJob/);
});
