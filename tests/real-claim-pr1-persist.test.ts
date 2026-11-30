// PR 1: jobs, photos, intake, Direct Pay, waiver, pack-back, final sign-off,
// contact, consent, approvals, packing, links, company records, and the spend
// log survive a process restart against an in-process Postgres (PGlite).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  openClaimStore,
  FINAL_SIGNOFF_REQUIRED_SIGNERS,
  type ClaimStore,
  type JobRecord,
} from "../server/persist/index.ts";

const WHEN = "2026-11-29T19:10:00.000-06:00";

async function freshDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "packout-pr1-"));
}

async function withRestart<T>(seed: (store: ClaimStore) => Promise<void>, read: (store: ClaimStore) => Promise<T>): Promise<T> {
  const dir = await freshDir();
  const first = await openClaimStore({ dataDir: dir });
  try {
    await seed(first);
  } finally {
    await first.close();
  }
  const second = await openClaimStore({ dataDir: dir });
  try {
    return await read(second);
  } finally {
    await second.close();
    await rm(dir, { recursive: true, force: true });
  }
}

function sampleJob(over: Partial<JobRecord> = {}): JobRecord {
  return {
    id: "job-pr1-fairhaven",
    company_id: null,
    name: "Fairhaven contents (MOCK)",
    kind: "blank",
    job_type: "insurance",
    human_job_number: "LG-2026-0001",
    created_at: WHEN,
    created_by: "owner@example.test",
    payload: { claim_number: "MOCK-CLM-PR1-1" },
    ...over,
  };
}

test("PR1: a created job is still there after a process restart", async () => {
  const job = await withRestart(
    async (store) => {
      await store.createJob(sampleJob());
    },
    async (store) => store.getJob("job-pr1-fairhaven"),
  );
  assert.ok(job, "job missing after restart");
  assert.equal(job.id, "job-pr1-fairhaven");
  assert.equal(job.name, "Fairhaven contents (MOCK)");
  assert.equal(job.kind, "blank");
  assert.equal(job.job_type, "insurance");
  assert.equal(job.human_job_number, "LG-2026-0001");
  assert.equal(job.created_by, "owner@example.test");
  assert.equal(job.payload.claim_number, "MOCK-CLM-PR1-1");
});

test("PR1: a stored photo is still there after a process restart", async () => {
  const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x01, 0x02, 0x03]);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const photo = await withRestart(
    async (store) => {
      await store.createJob(sampleJob());
      await store.storePhoto({
        id: "photo-front",
        job_id: "job-pr1-fairhaven",
        kind: "exterior",
        photo_type: "front",
        storage_key: "jobs/job-pr1-fairhaven/front.jpg",
        content_type: "image/jpeg",
        sha256: sha,
        bytes,
        captured_at: WHEN,
        created_at: WHEN,
        metadata: { source: "library" },
      });
    },
    async (store) => store.getPhoto("photo-front"),
  );
  assert.ok(photo, "photo missing after restart");
  assert.equal(photo.job_id, "job-pr1-fairhaven");
  assert.equal(photo.kind, "exterior");
  assert.equal(photo.photo_type, "front");
  assert.equal(photo.content_type, "image/jpeg");
  assert.equal(photo.sha256, sha);
  assert.ok(photo.bytes, "photo bytes missing after restart");
  assert.deepEqual(Array.from(photo.bytes), Array.from(bytes));
  assert.equal(photo.metadata.source, "library");
});

test("PR1: an intake record is still there after a process restart", async () => {
  const intake = await withRestart(
    async (store) => {
      await store.createJob(sampleJob());
      await store.storeIntake({
        id: "intake-1",
        job_id: "job-pr1-fairhaven",
        message_id: "msg-assignment-1",
        received_at: WHEN,
        raw_text: "Claim: MOCK-CLM-PR1-1\nInsured: Jordan Ellery (MOCK)",
        parsed: { claim_number: "MOCK-CLM-PR1-1", preferred_contact: "call" },
        clock_started_at: WHEN,
      });
    },
    async (store) => store.getIntakeByJob("job-pr1-fairhaven"),
  );
  assert.ok(intake, "intake missing after restart");
  assert.equal(intake.message_id, "msg-assignment-1");
  assert.match(intake.raw_text, /MOCK-CLM-PR1-1/);
  assert.equal(intake.parsed.claim_number, "MOCK-CLM-PR1-1");
  assert.ok(intake.clock_started_at);
});

test("PR1: a Direct Pay document with signers is still there after a process restart", async () => {
  const doc = await withRestart(
    async (store) => {
      await store.createJob(sampleJob());
      await store.storeDirectPayDocument(
        {
          id: "dp-1",
          job_id: "job-pr1-fairhaven",
          status: "signed",
          title: "Direct Pay Authorization",
          version: "sample-2026-07-02",
          created_at: WHEN,
          payload: { kind: "direct_pay" },
        },
        [
          { id: "dp-s-insured", role: "insured", name: "Jordan Ellery (MOCK)", signed_at: WHEN, signature: { method: "drawn" } },
          { id: "dp-s-rep", role: "representative", name: "Casey Morgan (MOCK)", signed_at: WHEN, signature: { method: "drawn" } },
        ],
      );
    },
    async (store) => store.getDirectPayDocument("job-pr1-fairhaven"),
  );
  assert.ok(doc, "Direct Pay document missing after restart");
  assert.equal(doc.title, "Direct Pay Authorization");
  assert.equal(doc.status, "signed");
  assert.equal(doc.signers.length, 2);
  assert.deepEqual(doc.signers.map((s) => s.role).sort(), ["insured", "representative"]);
  assert.equal(doc.signers.find((s) => s.role === "insured")?.name, "Jordan Ellery (MOCK)");
});

test("PR1: a Direct Pay waiver row is still there after a process restart", async () => {
  const waiver = await withRestart(
    async (store) => {
      await store.createJob(sampleJob({ id: "job-pr1-cash", job_type: "not_insurance", human_job_number: "LG-2026-0002", name: "Cash job (MOCK)" }));
      await store.storeDirectPayWaiver({
        id: "dpw-1",
        job_id: "job-pr1-cash",
        decided_by: "owner@example.test",
        decided_at: WHEN,
        reason: "Not an insurance claim.",
      });
    },
    async (store) => store.getDirectPayWaiver("job-pr1-cash"),
  );
  assert.ok(waiver, "Direct Pay waiver missing after restart");
  assert.equal(waiver.job_id, "job-pr1-cash");
  assert.equal(waiver.decided_by, "owner@example.test");
  assert.equal(waiver.reason, "Not an insurance claim.");
});

test("PR1: pack-back boxes, stage photos, and delivery and close signatures are still there after a process restart", async () => {
  const box = await withRestart(
    async (store) => {
      await store.createJob(sampleJob());
      await store.storePhoto({
        id: "photo-packback-stage",
        job_id: "job-pr1-fairhaven",
        kind: "packback_stage",
        photo_type: "delivery",
        storage_key: "jobs/job-pr1-fairhaven/packback.jpg",
        content_type: "image/jpeg",
        sha256: "abc",
        bytes: Uint8Array.from([1, 2, 3, 4]),
        captured_at: WHEN,
        created_at: WHEN,
        metadata: {},
      });
      await store.storePackbackBox({
        id: "pb-box-1",
        job_id: "job-pr1-fairhaven",
        box_id: "BOX-1001",
        current_status: "closed",
        payload: { label_id: "LBL-1001" },
      });
      await store.addPackbackStagePhoto({
        id: "pb-photo-1",
        box_row_id: "pb-box-1",
        stage: "delivered_to_room",
        photo_id: "photo-packback-stage",
        advanced_at: WHEN,
        advanced_by: "crew@example.test",
      });
      await store.addPackbackSignature({
        id: "pb-sig-delivery",
        box_row_id: "pb-box-1",
        kind: "delivery",
        signer: "Jordan Ellery (MOCK)",
        signed_at: WHEN,
        method: "drawn",
        status: "signed",
        payload: {},
      });
      await store.addPackbackSignature({
        id: "pb-sig-close",
        box_row_id: "pb-box-1",
        kind: "close",
        signer: "Jordan Ellery (MOCK)",
        signed_at: WHEN,
        method: "drawn",
        status: "signed",
        payload: {},
      });
    },
    async (store) => store.getPackbackBox("job-pr1-fairhaven", "BOX-1001"),
  );
  assert.ok(box, "pack-back box missing after restart");
  assert.equal(box.current_status, "closed");
  assert.equal(box.payload.label_id, "LBL-1001");
  assert.equal(box.stage_photos.length, 1);
  assert.equal(box.stage_photos[0].photo_id, "photo-packback-stage");
  assert.equal(box.stage_photos[0].stage, "delivered_to_room");
  assert.deepEqual(box.signatures.map((s) => s.kind).sort(), ["close", "delivery"]);
  assert.ok(box.signatures.every((s) => s.signer === "Jordan Ellery (MOCK)"));
});

test("PR1: a final sign-off signed by the customer only is still there after a process restart", async () => {
  const signoff = await withRestart(
    async (store) => {
      await store.createJob(sampleJob());
      await store.storeFinalSignoff(
        {
          id: "fs-1",
          job_id: "job-pr1-fairhaven",
          status: "complete",
          created_at: WHEN,
          payload: { gate: "final_review_completion_signoff" },
        },
        [{ id: "fs-s-customer", role: "customer", name: "Jordan Ellery (MOCK)", signed_at: WHEN, payload: { method: "drawn" } }],
      );
    },
    async (store) => store.getFinalSignoff("job-pr1-fairhaven"),
  );
  assert.ok(signoff, "final sign-off missing after restart");
  assert.deepEqual(FINAL_SIGNOFF_REQUIRED_SIGNERS, ["customer"]);
  assert.deepEqual(signoff.required_signers, ["customer"]);
  assert.equal(signoff.signers.length, 1);
  assert.equal(signoff.signers[0].role, "customer");
  assert.equal(signoff.signers[0].name, "Jordan Ellery (MOCK)");
  assert.equal(signoff.status, "complete");
});

test("PR1: preferred contact and consent records are still there after a process restart", async () => {
  const result = await withRestart(
    async (store) => {
      await store.createJob(sampleJob());
      await store.setPreferredContact({
        job_id: "job-pr1-fairhaven",
        method: "call",
        flagged_text_unproven: false,
        updated_at: WHEN,
      });
      await store.storeConsent({
        id: "consent-1",
        job_id: "job-pr1-fairhaven",
        kind: "text_opt_in",
        who_consented: "Jordan Ellery (MOCK)",
        phone: "+15555550100",
        consented_at: WHEN,
        method: "written",
        words: "Sample consent words (MOCK).",
        payload: {},
      });
    },
    async (store) => ({
      contact: await store.getPreferredContact("job-pr1-fairhaven"),
      consent: await store.listConsent("job-pr1-fairhaven"),
    }),
  );
  assert.ok(result.contact, "preferred contact missing after restart");
  assert.equal(result.contact.method, "call");
  assert.equal(result.contact.flagged_text_unproven, false);
  assert.equal(result.consent.length, 1);
  assert.equal(result.consent[0].kind, "text_opt_in");
  assert.equal(result.consent[0].who_consented, "Jordan Ellery (MOCK)");
  assert.equal(result.consent[0].words, "Sample consent words (MOCK).");
});

test("PR1: approvals, packing, portal and share links, and company records are still there after a process restart", async () => {
  const result = await withRestart(
    async (store) => {
      await store.createCompany({
        id: "co-loving-grace",
        legal_name: "Loving Grace Technologies (MOCK)",
        created_at: WHEN,
        payload: { city: "sample" },
      });
      await store.createJob(sampleJob({ company_id: "co-loving-grace" }));
      await store.storeApproval({
        id: "appr-1",
        job_id: "job-pr1-fairhaven",
        subject_type: "inventory_line",
        subject_id: "line-1",
        action: "approve",
        actor: "owner@example.test",
        approved_at: WHEN,
        payload: {},
      });
      await store.storePacking({
        id: "pack-1",
        job_id: "job-pr1-fairhaven",
        box_id: "BOX-2001",
        payload: { room: "Kitchen", item_count: 4 },
      });
      await store.storePortalLink({
        token: "portal-token-pr1",
        job_id: "job-pr1-fairhaven",
        company_id: "co-loving-grace",
        role: "adjuster",
        created_at: WHEN,
        expires_at: null,
        revoked_at: null,
        payload: { claim_label: "Fairhaven (MOCK)" },
      });
      await store.storeShareLink({
        token: "share-token-pr1",
        job_id: "job-pr1-fairhaven",
        created_at: WHEN,
        revoked: false,
        claim_label: "Fairhaven contents (MOCK)",
        payload: {},
      });
    },
    async (store) => ({
      company: await store.getCompany("co-loving-grace"),
      job: await store.getJob("job-pr1-fairhaven"),
      approvals: await store.listApprovals("job-pr1-fairhaven"),
      packing: await store.listPacking("job-pr1-fairhaven"),
      portal: await store.getPortalLink("portal-token-pr1"),
      share: await store.getShareLink("share-token-pr1"),
    }),
  );
  assert.ok(result.company, "company missing after restart");
  assert.equal(result.company.legal_name, "Loving Grace Technologies (MOCK)");
  assert.equal(result.job?.company_id, "co-loving-grace");
  assert.equal(result.approvals.length, 1);
  assert.equal(result.approvals[0].action, "approve");
  assert.equal(result.approvals[0].subject_id, "line-1");
  assert.equal(result.packing.length, 1);
  assert.equal(result.packing[0].box_id, "BOX-2001");
  assert.equal(result.packing[0].payload.item_count, 4);
  assert.ok(result.portal, "portal link missing after restart");
  assert.equal(result.portal.job_id, "job-pr1-fairhaven");
  assert.equal(result.portal.role, "adjuster");
  assert.ok(result.share, "share link missing after restart");
  assert.equal(result.share.claim_label, "Fairhaven contents (MOCK)");
  assert.equal(result.share.revoked, false);
});

test("PR1: the Ember spend log is still there after a process restart", async () => {
  const rows = await withRestart(
    async (store) => {
      await store.createJob(sampleJob());
      await store.recordSpend({
        id: "spend-1",
        job_id: "job-pr1-fairhaven",
        recorded_at: WHEN,
        cost_usd: 0.058055,
        feature: "inventory",
        payload: { model: "muse-ember-1.0", prompt_sha256: "abc" },
      });
    },
    async (store) => store.listSpend("job-pr1-fairhaven"),
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].feature, "inventory");
  assert.equal(rows[0].payload.model, "muse-ember-1.0");
  assert.ok(Math.abs(rows[0].cost_usd - 0.058055) < 1e-9);
});

test("PR1: replay mode still serves the demo job from memory when no database is configured", async () => {
  assert.notEqual(process.env.APP_MODE, "private");
  assert.notEqual(process.env.APP_MODE, "live-demo");
  const { handle } = await import("../server/server.ts");
  const demo = JSON.parse(String(handle("GET", "/api/job").body));
  assert.match(demo.job.name, /Demo job/);
  const created = handle("POST", "/api/jobs", JSON.stringify({ name: "Replay memory job (MOCK)", id: "job-pr1-replay-mem" }), { "content-type": "application/json" });
  assert.equal(created.status, 200, String(created.body));
  const job = JSON.parse(String(created.body));
  assert.equal(job.id, "job-pr1-replay-mem");
  assert.equal(job.kind, "blank");
});

test("PR1: opening the store does not read a .env file", async () => {
  const dir = await freshDir();
  const beforeMode = process.env.APP_MODE;
  const beforeLive = process.env.EMBER_LIVE_ENABLED;
  try {
    await writeFile(join(dir, ".env"), "APP_MODE=private\nEMBER_LIVE_ENABLED=yes\n", "utf8");
    const store = await openClaimStore({ dataDir: dir });
    try {
      assert.equal(process.env.APP_MODE, beforeMode);
      assert.equal(process.env.EMBER_LIVE_ENABLED, beforeLive);
    } finally {
      await store.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
