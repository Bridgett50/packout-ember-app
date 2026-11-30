// PR 1 blocker follow-up: a claim written through HTTP must survive a real
// process restart when a data directory is configured. These tests start the
// server with a temp PGlite directory, post through the HTTP routes, kill the
// process, start a new server on the same directory, and read the rows back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { openClaimStore, FINAL_SIGNOFF_REQUIRED_SIGNERS } from "../server/persist/index.ts";

const WHEN = "2026-11-29T19:20:00.000-06:00";
const STILL = { photo_type: "front_elevation", photo: "photos/exterior/4670406821.jpg", captured_at: "2026-11-29T09:20:00-06:00", notes: "Licensed CC BY 2.0 stand-in still (MOCK)." };
const ROLE = { "content-type": "application/json", "x-packout-role": "Owner", "x-packout-rbac": "true", "x-packout-actor": "owner@example.test" };
const RECEIPT_THUMB = `data:image/jpeg;base64,${Buffer.from("fake-jpeg-bytes-for-test").toString("base64")}`;
const RECEIPT_UPLOAD = {
  kind: "receipt",
  fileName: "receipt.jpg",
  sha256: createHash("sha256").update("x").digest("hex"),
  originalBytes: 2048,
  capturedAt: "2026-11-20T10:00:00-06:00",
  thumb: RECEIPT_THUMB,
  vendor: "Example Hardware",
  date: "2026-11-20",
  amount: "24.99",
  room: "Kitchen",
  itemId: "",
  note: "",
};

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
    s.on("error", reject);
  });
}

async function waitForStatus(base: string, child: ChildProcess, timeoutMs = 20_000): Promise<void> {
  const start = Date.now();
  let last = "";
  while (Date.now() - start < timeoutMs) {
    if (child.exitCode != null) throw new Error(`Server exited early (${child.exitCode}): ${last}`);
    try {
      const res = await fetch(`${base}/api/status`);
      if (res.ok) return;
      last = await res.text();
    } catch (e) {
      last = (e as Error).message;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Server did not become ready: ${last}`);
}

async function startServer(dir: string): Promise<{ base: string; child: ChildProcess; stop: () => Promise<void> }> {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["server/server.ts"], {
    cwd: join(import.meta.dirname, ".."),
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      APP_MODE: "replay",
      EMBER_LIVE_ENABLED: "no",
      PACKOUT_DATA_DIR: dir,
      HOST: "127.0.0.1",
      PORT: String(port),
      LEDGER_PATH: join(dir, "ledger.jsonl"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout?.on("data", (c) => { log += String(c); });
  child.stderr?.on("data", (c) => { log += String(c); });
  const stop = async () => {
    if (child.exitCode == null) {
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => { child.kill("SIGKILL"); resolve(); }, 4000);
        child.once("exit", () => { clearTimeout(t); resolve(); });
      });
    }
  };
  try {
    await waitForStatus(base, child);
  } catch (e) {
    await stop();
    throw new Error(`${(e as Error).message}\n${log}`);
  }
  return { base, child, stop };
}

async function runLedgerRecord(dir: string, responseId: string, cost: number): Promise<void> {
  const child = spawn(process.execPath, [
    "--import",
    "./tests/register-tsx.mjs",
    "./tests/record-ledger-once.ts",
    dir,
    responseId,
    String(cost),
  ], {
    cwd: join(import.meta.dirname, ".."),
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout?.on("data", (c) => { log += String(c); });
  child.stderr?.on("data", (c) => { log += String(c); });
  const code = await new Promise<number>((resolve) => child.once("exit", (c) => resolve(c ?? 1)));
  if (code !== 0) throw new Error(`record-ledger-once exited ${code}: ${log}`);
}

async function api(base: string, method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<{ status: number; json: any; text: string; headers: Headers }> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...ROLE, ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text, headers: res.headers };
}

test("PR1 HTTP: a job, an exterior photo, and a Direct Pay document survive a process restart", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr1-http-"));
  const jobId = "job-pr1-http-claim";
  const jobHdr = { "x-packout-job": jobId };
  let token = "";
  try {
    const first = await startServer(dir);
    try {
      const created = await api(first.base, "POST", "/api/jobs", { name: "Fairhaven contents (MOCK)", id: jobId });
      assert.equal(created.status, 200, created.text);
      assert.equal(created.json.id, jobId);
      const photo = await api(first.base, "POST", "/api/job/exterior/photo", STILL, jobHdr);
      assert.equal(photo.status, 200, photo.text);
      const dp = await api(first.base, "POST", "/api/direct-pay", {
        id: "dp-http-1",
        status: "signed",
        title: "Direct Pay Authorization",
        version: "sample-2026-07-02",
        payload: { kind: "direct_pay" },
        signers: [
          { id: "dp-s-ins", role: "insured", name: "Jordan Ellery (MOCK)", signed_at: WHEN, signature: { method: "drawn" } },
          { id: "dp-s-rep", role: "representative", name: "Casey Morgan (MOCK)", signed_at: WHEN, signature: { method: "drawn" } },
        ],
      }, jobHdr);
      assert.equal(dp.status, 200, dp.text);
    } finally {
      await first.stop();
    }

    const second = await startServer(dir);
    try {
      const job = await api(second.base, "GET", "/api/job", undefined, jobHdr);
      assert.equal(job.status, 200, job.text);
      assert.equal(job.json.job?.name ?? job.json.name, "Fairhaven contents (MOCK)");
      const claim = await api(second.base, "GET", "/api/claim", undefined, jobHdr);
      assert.equal(claim.status, 200, claim.text);
      const ops = await api(second.base, "GET", "/api/ops", undefined, jobHdr);
      assert.equal(ops.status, 200, ops.text);
      assert.equal(ops.json.exterior.photos.length, 1);
      assert.equal(ops.json.exterior.photos[0].photo_type, "front_elevation");
      const dp = await api(second.base, "GET", "/api/direct-pay", undefined, jobHdr);
      assert.equal(dp.status, 200, dp.text);
      assert.equal(dp.json.title, "Direct Pay Authorization");
      assert.equal(dp.json.signers.length, 2);
      token = "ok";
    } finally {
      await second.stop();
    }
    assert.equal(token, "ok");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR1 HTTP: pack-back and a customer-only final sign-off survive a process restart", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr1-pb-"));
  const jobId = "job-pr1-http-packback";
  const jobHdr = { "x-packout-job": jobId };
  try {
    const first = await startServer(dir);
    try {
      const created = await api(first.base, "POST", "/api/jobs", { name: "Pack-back job (MOCK)", id: jobId });
      assert.equal(created.status, 200, created.text);
      const box = await api(first.base, "POST", "/api/packback", { id: "pb-box-http", box_id: "BOX-8801", current_status: "out_for_delivery", payload: { label_id: "LBL-8801" } }, jobHdr);
      assert.equal(box.status, 200, box.text);
      const stagePhoto = await api(first.base, "POST", "/api/packback/stage-photo", {
        id: "pb-photo-http",
        box_id: "BOX-8801",
        stage: "delivered_to_room",
        photo_id: "photo-pb-http",
        photo: { id: "photo-pb-http", kind: "packback_stage", photo_type: "delivery", content_type: "image/jpeg", bytes_b64: Buffer.from([1, 2, 3, 4]).toString("base64"), captured_at: WHEN },
        advanced_at: WHEN,
        advanced_by: "crew@example.test",
      }, jobHdr);
      assert.equal(stagePhoto.status, 200, stagePhoto.text);
      const delivery = await api(first.base, "POST", "/api/packback/signature", { id: "pb-sig-d", box_id: "BOX-8801", kind: "delivery", signer: "Jordan Ellery (MOCK)", signed_at: WHEN, method: "drawn", status: "signed" }, jobHdr);
      assert.equal(delivery.status, 200, delivery.text);
      const close = await api(first.base, "POST", "/api/packback/signature", { id: "pb-sig-c", box_id: "BOX-8801", kind: "close", signer: "Jordan Ellery (MOCK)", signed_at: WHEN, method: "drawn", status: "signed" }, jobHdr);
      assert.equal(close.status, 200, close.text);
      const signoff = await api(first.base, "POST", "/api/final-signoff", {
        id: "fs-http-1",
        status: "complete",
        payload: { gate: "final_review_completion_signoff" },
        signers: [{ id: "fs-cust", role: "customer", name: "Jordan Ellery (MOCK)", signed_at: WHEN, payload: { method: "drawn" } }],
      }, jobHdr);
      assert.equal(signoff.status, 200, signoff.text);
    } finally {
      await first.stop();
    }

    const second = await startServer(dir);
    try {
      const pb = await api(second.base, "GET", "/api/packback?box_id=BOX-8801", undefined, jobHdr);
      assert.equal(pb.status, 200, pb.text);
      assert.equal(pb.json.box_id, "BOX-8801");
      assert.equal(pb.json.stage_photos.length, 1);
      assert.deepEqual(pb.json.signatures.map((s: { kind: string }) => s.kind).sort(), ["close", "delivery"]);
      const fs = await api(second.base, "GET", "/api/final-signoff", undefined, jobHdr);
      assert.equal(fs.status, 200, fs.text);
      assert.deepEqual(fs.json.required_signers, ["customer"]);
      assert.equal(fs.json.signers.length, 1);
      assert.equal(fs.json.signers[0].role, "customer");
    } finally {
      await second.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR1 HTTP: intake, preferred contact, consent, waiver, company, inventory lines, review, share, portal upload, queue decision, and spend survive a process restart", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr1-rest-"));
  const insuranceId = "job-pr1-http-rest";
  const cashId = "job-pr1-http-cash";
  const insHdr = { "x-packout-job": insuranceId };
  const cashHdr = { "x-packout-job": cashId };
  let shareToken = "";
  let portalToken = "";
  let customerToken = "";
  let uploadId = "";
  let cookie = "";
  let reviewToken = "";
  try {
    const first = await startServer(dir);
    try {
      assert.equal((await api(first.base, "POST", "/api/jobs", { name: "Rest job (MOCK)", id: insuranceId, rooms_in_scope: ["Kitchen"] })).status, 200);
      assert.equal((await api(first.base, "POST", "/api/jobs", { name: "Cash job (MOCK)", id: cashId, job_type: "not_insurance" })).status, 200);

      const intake = await api(first.base, "POST", "/api/intake", {
        id: "intake-http",
        message_id: "msg-http-1",
        received_at: WHEN,
        raw_text: "Claim: MOCK-CLM-PR1-HTTP\nInsured: Jordan Ellery (MOCK)",
        parsed: { claim_number: "MOCK-CLM-PR1-HTTP" },
        clock_started_at: WHEN,
      }, insHdr);
      assert.equal(intake.status, 200, intake.text);

      const contact = await api(first.base, "POST", "/api/preferred-contact", { method: "call", flagged_text_unproven: false }, insHdr);
      assert.equal(contact.status, 200, contact.text);

      const consent = await api(first.base, "POST", "/api/consent", {
        id: "consent-http",
        kind: "text_opt_in",
        who_consented: "Jordan Ellery (MOCK)",
        phone: "+15555550100",
        consented_at: WHEN,
        method: "written",
        words: "Sample consent words (MOCK).",
      }, insHdr);
      assert.equal(consent.status, 200, consent.text);

      const waiver = await api(first.base, "POST", "/api/direct-pay/waiver", {
        id: "dpw-http",
        decided_by: "owner@example.test",
        decided_at: WHEN,
        reason: "Not an insurance claim.",
      }, cashHdr);
      assert.equal(waiver.status, 200, waiver.text);

      const company = await api(first.base, "POST", "/api/launch/company", {
        id: "co-loving-grace-http",
        legal_name: "Loving Grace Technologies (MOCK)",
        payload: { city: "sample" },
      });
      assert.equal(company.status, 200, company.text);

      const launchDp = await api(first.base, "POST", "/api/launch/direct-pay", {
        job_id: insuranceId,
        id: "dp-launch-http",
        status: "signed",
        title: "Direct Pay Authorization",
        version: "sample-2026-07-02",
        payload: { kind: "direct_pay", source: "launch" },
        signers: [{ id: "dp-launch-s", role: "insured", name: "Jordan Ellery (MOCK)", signed_at: WHEN, signature: { method: "drawn" } }],
      });
      assert.equal(launchDp.status, 200, launchDp.text);

      const line = await api(first.base, "POST", "/api/inventory/lines", {
        line_id: "line-http-1",
        body: { id: "line-http-1", description: "Table lamp (MOCK)", category: "Lamps", qty: 1, room: "Living room", needs_review: true, status: "draft" },
      }, insHdr);
      assert.equal(line.status, 200, line.text);

      const reviewGet = await api(first.base, "GET", "/api/review", undefined, insHdr);
      assert.equal(reviewGet.status, 200, reviewGet.text);
      reviewToken = reviewGet.json.reviewToken;
      cookie = String(reviewGet.headers.get("set-cookie") ?? "").split(";")[0];
      const sess = { cookie, ...insHdr };
      const shown = await api(first.base, "POST", "/api/review/shown", { id: "line-http-1", reviewToken }, sess);
      assert.equal(shown.status, 200, shown.text);
      const approved = await api(first.base, "POST", "/api/review/line-http-1/approve", { reviewToken }, sess);
      assert.equal(approved.status, 200, approved.text);

      const share = await api(first.base, "POST", "/api/share", { reviewToken }, sess);
      assert.equal(share.status, 200, share.text);
      shareToken = share.json.token;

      const portal = await api(first.base, "POST", "/api/portal/links", { role: "adjuster", ttlHours: 24, reviewToken, company: "co-loving-grace-http" }, sess);
      assert.equal(portal.status, 200, portal.text);
      portalToken = portal.json.token;

      const customer = await api(first.base, "POST", "/api/portal/links", { role: "customer", ttlHours: 24, reviewToken, company: "co-loving-grace-http" }, sess);
      assert.equal(customer.status, 200, customer.text);
      customerToken = customer.json.token;

      const uploaded = await api(first.base, "POST", `/api/portal/v/${customerToken}/upload`, RECEIPT_UPLOAD);
      assert.equal(uploaded.status, 200, uploaded.text);
      uploadId = uploaded.json.id;
      assert.match(uploadId, /^up-/);
      assert.equal(uploaded.json.status, "in_review");

      const decided = await api(first.base, "POST", "/api/portal/queue/decide", { id: uploadId, decision: "approve", reviewToken, company: "co-loving-grace-http" }, sess);
      assert.equal(decided.status, 200, decided.text);
      assert.equal(decided.json.status, "approved");

      const spend = await api(first.base, "POST", "/api/spend", {
        id: "spend-http-1",
        cost_usd: 0.058055,
        feature: "inventory",
        payload: { model: "muse-ember-1.0" },
        recorded_at: WHEN,
      }, insHdr);
      assert.equal(spend.status, 200, spend.text);
    } finally {
      await first.stop();
    }

    const second = await startServer(dir);
    try {
      const intake = await api(second.base, "GET", "/api/intake", undefined, insHdr);
      assert.equal(intake.status, 200, intake.text);
      assert.equal(intake.json.message_id, "msg-http-1");
      const contact = await api(second.base, "GET", "/api/preferred-contact", undefined, insHdr);
      assert.equal(contact.json.method, "call");
      const consent = await api(second.base, "GET", "/api/consent", undefined, insHdr);
      assert.equal(consent.json[0]?.words ?? consent.json.records?.[0]?.words, "Sample consent words (MOCK).");
      const waiver = await api(second.base, "GET", "/api/direct-pay/waiver", undefined, cashHdr);
      assert.equal(waiver.json.reason, "Not an insurance claim.");
      const company = await api(second.base, "GET", "/api/launch/company/co-loving-grace-http");
      assert.equal(company.json.legal_name, "Loving Grace Technologies (MOCK)");
      const launchDp = await api(second.base, "GET", "/api/direct-pay", undefined, insHdr);
      assert.equal(launchDp.json.title, "Direct Pay Authorization");
      const lines = await api(second.base, "GET", "/api/inventory/lines", undefined, insHdr);
      const lineRows = Array.isArray(lines.json) ? lines.json : lines.json.lines;
      assert.equal(lineRows[0].body.description, "Table lamp (MOCK)");
      const run = await api(second.base, "GET", "/api/run", undefined, insHdr);
      assert.ok((run.json.items ?? []).some((i: { id: string }) => i.id === "line-http-1"));
      const review = await api(second.base, "GET", "/api/review", undefined, insHdr);
      const reviewed = (review.json.items ?? []).find((i: { id: string }) => i.id === "line-http-1");
      assert.ok(reviewed, "approved inventory line missing from review after restart");
      assert.equal(reviewed.status, "approved");
      const sharePage = await fetch(`${second.base}/share/${shareToken}`);
      assert.equal(sharePage.status, 200, await sharePage.text());
      const claimAfter = await api(second.base, "GET", "/api/claim", undefined, insHdr);
      assert.equal(claimAfter.status, 200, claimAfter.text);
      assert.deepEqual(claimAfter.json.schedule?.rooms_in_scope, ["Kitchen"]);
      const portalView = await api(second.base, "GET", `/api/portal/v/${portalToken}`);
      assert.equal(portalView.status, 200, portalView.text);
      const adjUploads = portalView.json.uploads ?? [];
      assert.equal(adjUploads.length, 1, portalView.text);
      assert.equal(adjUploads[0].id, uploadId);
      const customerView = await api(second.base, "GET", `/api/portal/v/${customerToken}`);
      assert.equal(customerView.status, 200, customerView.text);
      const custUploads = customerView.json.uploads ?? [];
      assert.equal(custUploads.length, 1, customerView.text);
      assert.equal(custUploads[0].id, uploadId);
      assert.equal(custUploads[0].status, "approved");
      assert.equal(custUploads[0].room, "Kitchen");
      const reviewAgain = await api(second.base, "GET", "/api/review", undefined, insHdr);
      assert.equal(reviewAgain.status, 200, reviewAgain.text);
      const sess2 = { cookie: String(reviewAgain.headers.get("set-cookie") ?? "").split(";")[0], ...insHdr };
      const queue = await api(second.base, "GET", "/api/portal/queue?company=co-loving-grace-http", undefined, sess2);
      assert.equal(queue.status, 200, queue.text);
      const queued = (queue.json.uploads ?? []).find((u: { id: string }) => u.id === uploadId);
      assert.ok(queued, "approved portal upload missing from the staff queue after restart");
      assert.equal(queued.status, "approved");
      const trace = await api(second.base, "GET", "/api/trace", undefined, insHdr);
      assert.equal(trace.status, 200, trace.text);
      assert.ok(Array.isArray(trace.json.mock) || trace.json.mock, "Gate 2 fixture must stay on /api/trace");
      const live = trace.json.live as { id?: string; feature?: string; cost_usd?: number }[];
      assert.ok(live.some((e) => e.feature === "inventory" && Math.abs(Number(e.cost_usd) - 0.058055) < 1e-9));
    } finally {
      await second.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR1 HTTP: Ledger.record writes spend_log so live Ember spend survives a process restart", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr1-ledger-"));
  const responseId = "ledger-restart-item-draft";
  const cost = 0.012345;
  try {
    await runLedgerRecord(dir, responseId, cost);
    const srv = await startServer(dir);
    try {
      const trace = await api(srv.base, "GET", "/api/trace");
      assert.equal(trace.status, 200, trace.text);
      assert.ok(Array.isArray(trace.json.mock) || trace.json.mock, "Gate 2 fixture must stay on /api/trace");
      const live = (trace.json.live ?? []) as { response_id?: string; feature?: string; cost_usd?: number }[];
      assert.ok(
        live.some((e) => e.response_id === responseId && e.feature === "item_draft" && Math.abs(Number(e.cost_usd) - cost) < 1e-9),
        `live spend after restart missing Ledger.record entry: ${JSON.stringify(live)}`,
      );
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR1: final sign-off refuses to complete without a customer signer row", async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr1-fs-"));
  const store = await openClaimStore({ dataDir: dir });
  try {
    await store.createJob({
      id: "job-pr1-fs-refuse",
      company_id: null,
      name: "Refuse job (MOCK)",
      kind: "blank",
      job_type: "insurance",
      human_job_number: null,
      created_at: WHEN,
      created_by: "owner@example.test",
      payload: {},
    });
    await assert.rejects(
      () => store.storeFinalSignoff(
        { id: "fs-bad", job_id: "job-pr1-fs-refuse", status: "complete", created_at: WHEN, payload: {} },
        [{ id: "fs-rep-only", role: "representative", name: "Casey Morgan (MOCK)", signed_at: WHEN, payload: {} }],
      ),
      /customer/i,
    );
    assert.deepEqual(FINAL_SIGNOFF_REQUIRED_SIGNERS, ["customer"]);
    const missing = await store.getFinalSignoff("job-pr1-fs-refuse");
    assert.equal(missing, null);
  } finally {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR1 HTTP: a complete final sign-off without a customer signer is refused", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr1-fs-http-"));
  const jobId = "job-pr1-http-fs-refuse";
  const jobHdr = { "x-packout-job": jobId };
  try {
    const srv = await startServer(dir);
    try {
      assert.equal((await api(srv.base, "POST", "/api/jobs", { name: "Refuse HTTP (MOCK)", id: jobId })).status, 200);
      const res = await api(srv.base, "POST", "/api/final-signoff", {
        id: "fs-http-bad",
        status: "complete",
        signers: [{ id: "fs-rep", role: "representative", name: "Casey Morgan (MOCK)", signed_at: WHEN, payload: {} }],
      }, jobHdr);
      assert.equal(res.status, 400);
      assert.match(res.text, /customer/i);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR1: launch screens post Direct Pay and company data to the server, not only the browser", async () => {
  const storeSrc = await readFile(join(import.meta.dirname, "../web/src/launch/store.ts"), "utf8");
  assert.match(storeSrc, /\/api\/launch\/company/);
  assert.match(storeSrc, /\/api\/launch\/direct-pay/);
  assert.match(storeSrc, /writePlatform|tenants/);
  assert.match(storeSrc, /sign-direct-pay/);
});

test("PR1: replay with no data directory still serves the demo job from memory", async () => {
  const { handle } = await import("../server/server.ts");
  const demo = JSON.parse(String(handle("GET", "/api/job").body));
  assert.match(demo.job.name, /Demo job/);
});
