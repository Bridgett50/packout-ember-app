// PR 8: live inventory on a new job, Trace scoped to that job.
// Tests use a fake Ember client only. No live Ember call, no .env file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import sharp from "sharp";
import { REQUIRED_EXTERIOR_STILLS } from "../web/src/exterior-stills.ts";

const ROOT = dirname(fileURLToPath(import.meta.url));
const ROLE = { "content-type": "application/json", "x-packout-role": "Owner", "x-packout-rbac": "true", "x-packout-actor": "owner@example.test" };
const WHEN = "2026-11-29T10:00:00.000-06:00";

async function jpegBytes(): Promise<Buffer> {
  return sharp({ create: { width: 32, height: 24, channels: 3, background: { r: 40, g: 80, b: 120 } } }).jpeg({ quality: 80 }).toBuffer();
}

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

async function startServer(dir: string, extraEnv: Record<string, string> = {}): Promise<{ base: string; stop: () => Promise<void> }> {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child: ChildProcess = spawn(process.execPath, ["server/server.ts"], {
    cwd: join(ROOT, ".."),
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      APP_MODE: "replay",
      EMBER_LIVE_ENABLED: "no",
      PACKOUT_DATA_DIR: dir,
      HOST: "127.0.0.1",
      PORT: String(port),
      LEDGER_PATH: join(dir, "ledger.jsonl"),
      PACKOUT_EMBER_FAKE: "yes",
      ...extraEnv,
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
  const start = Date.now();
  while (Date.now() - start < 20_000) {
    if (child.exitCode != null) { await stop(); throw new Error(`Server exited early (${child.exitCode}): ${log}`); }
    try { if ((await fetch(`${base}/api/status`)).ok) return { base, stop }; } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  await stop();
  throw new Error(`Server did not become ready: ${log}`);
}

async function api(base: string, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...ROLE, ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text };
}

async function seedJobWithRoomPhoto(base: string, name = "Inventory job (MOCK)"): Promise<string> {
  const created = await api(base, "POST", "/api/jobs", { name, rooms_in_scope: ["Living room"] });
  assert.equal(created.status, 200, created.text);
  const jobId = created.json.id as string;
  const hdr = { "x-packout-job": jobId };
  for (const still of REQUIRED_EXTERIOR_STILLS) {
    assert.equal((await api(base, "POST", "/api/job/exterior/photo", {
      photo_type: still.type, photo: still.photo, captured_at: WHEN, notes: "Licensed CC BY 2.0 stand-in still (MOCK).",
    }, hdr)).status, 200);
  }
  assert.equal((await api(base, "POST", "/api/job/exterior/confirm-address", {
    confirmed_by: "owner@example.test", confirmed_at: WHEN, notes: "Address confirmed against the fictional claim record (MOCK). GPS is fictional.",
  }, hdr)).status, 200);
  const jpeg = await jpegBytes();
  const uploaded = await api(base, "POST", "/api/job/photos", {
    kind: "room", room: "Living room", captured_at: WHEN, content_type: "image/jpeg",
    filename: "living-room.jpg", data_base64: jpeg.toString("base64"),
  }, hdr);
  assert.equal(uploaded.status, 200, uploaded.text);
  return jobId;
}

test("PR8: the per-job cap is $0.25 inside the $0.50 live cap, and the hard stop still refuses the next call", async () => {
  const { PER_JOB_CAP_USD, canCallForJob } = await import("../server/job-inventory.ts");
  const { LIVE_DEMO_CAP_USD, HARD_STOP_USD } = await import("../server/config.ts");
  assert.equal(PER_JOB_CAP_USD, 0.25);
  assert.ok(PER_JOB_CAP_USD < LIVE_DEMO_CAP_USD);
  assert.equal(HARD_STOP_USD, 6);
  const under = canCallForJob({ jobSpentUsd: 0.24, nextCostUsd: 0.009, ledgerSpentUsd: 0.24, sendFailed: false });
  assert.equal(under.ok, true);
  const overJob = canCallForJob({ jobSpentUsd: 0.25, nextCostUsd: 0.01, ledgerSpentUsd: 0.25, sendFailed: false });
  assert.equal(overJob.ok, false);
  assert.match(overJob.reason, /0\.25|per-job|per job/i);
  const overHard = canCallForJob({ jobSpentUsd: 0, nextCostUsd: 0.01, ledgerSpentUsd: 6, sendFailed: false });
  assert.equal(overHard.ok, false);
  assert.match(overHard.reason, /hard stop/i);
});

test("PR8: a send_failed flag on a job refuses the next live call until a person clears it", async () => {
  const { canCallForJob } = await import("../server/job-inventory.ts");
  const blocked = canCallForJob({ jobSpentUsd: 0, nextCostUsd: 0.01, ledgerSpentUsd: 0, sendFailed: true });
  assert.equal(blocked.ok, false);
  assert.match(blocked.reason, /send_failed|clear/i);
  const cleared = canCallForJob({ jobSpentUsd: 0, nextCostUsd: 0.01, ledgerSpentUsd: 0, sendFailed: false });
  assert.equal(cleared.ok, true);
});

test("PR8: a blank job's Trace starts at zero and does not use the Gate 2 150-call totals", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr8-blank-"));
  try {
    const srv = await startServer(dir);
    try {
      const created = await api(srv.base, "POST", "/api/jobs", { name: "Blank trace (MOCK)" });
      const jobId = created.json.id as string;
      const trace = await api(srv.base, "GET", "/api/trace", undefined, { "x-packout-job": jobId });
      assert.equal(trace.status, 200, trace.text);
      assert.equal(trace.json.job_calls ?? trace.json.committed?.calls, 0);
      assert.equal(Number(trace.json.job_cost_usd ?? 0), 0);
      assert.notEqual(trace.json.committed?.calls, 150);
      const live = trace.json.live ?? [];
      assert.ok(Array.isArray(live));
      assert.equal(live.length, 0);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR8 HTTP: a fake inventory run is $0, scopes Trace to the job, and shows items on Review and Pack", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr8-run-"));
  try {
    const srv = await startServer(dir);
    try {
      const jobId = await seedJobWithRoomPhoto(srv.base);
      const hdr = { "x-packout-job": jobId };
      const ran = await api(srv.base, "POST", "/api/run/inventory", {}, hdr);
      assert.equal(ran.status, 200, ran.text);
      assert.equal(Number(ran.json.cost_usd ?? 0), 0);
      assert.ok((ran.json.items ?? []).length >= 1, ran.text);
      assert.equal(ran.json.model ?? ran.json.models?.[0], "muse-ember-1.0");
      const trace = await api(srv.base, "GET", "/api/trace", undefined, hdr);
      assert.equal(trace.status, 200, trace.text);
      const live = trace.json.live ?? [];
      assert.ok(live.length >= 1, trace.text);
      assert.ok(live.every((e: { job_id?: string; model?: string }) => !e.job_id || e.job_id === jobId), trace.text);
      assert.ok(live.every((e: { model?: string; payload?: { model?: string } }) => (e.model ?? e.payload?.model ?? "muse-ember-1.0") === "muse-ember-1.0"), trace.text);
      assert.notEqual(trace.json.committed?.calls, 150);
      const run = await api(srv.base, "GET", "/api/run", undefined, hdr);
      assert.ok((run.json.items ?? []).length >= 1, run.text);
      const pack = await api(srv.base, "GET", "/api/pack", undefined, hdr);
      const packText = JSON.stringify(pack.json);
      assert.ok((pack.json.items ?? pack.json.boxes ?? []).length >= 1 || packText.includes("Living room"), pack.text);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR8 HTTP: /api/live/inventory is no longer 'not wired in Gate 1', and send_failed blocks the next call until cleared", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr8-fail-"));
  try {
    const srv = await startServer(dir, { PACKOUT_EMBER_FAIL: "yes" });
    try {
      const jobId = await seedJobWithRoomPhoto(srv.base, "Fail inventory (MOCK)");
      const hdr = { "x-packout-job": jobId };
      const first = await api(srv.base, "POST", "/api/live/inventory", {}, hdr);
      assert.notEqual(first.text.includes("not wired in Gate 1"), true, first.text);
      assert.ok(first.status >= 400 || first.json?.ok === false, first.text);
      const second = await api(srv.base, "POST", "/api/live/inventory", {}, hdr);
      assert.ok(second.status >= 400, second.text);
      assert.match(second.text, /send_failed|clear/i);
      const cleared = await api(srv.base, "POST", "/api/live/clear-send-failed", {}, hdr);
      assert.equal(cleared.status, 200, cleared.text);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR8: inventory uses the committed Ember model only", async () => {
  const { INVENTORY_MODEL } = await import("../server/job-inventory.ts");
  const { EMBER_MODEL } = await import("../server/config.ts");
  assert.equal(INVENTORY_MODEL, EMBER_MODEL);
  assert.equal(EMBER_MODEL, "muse-ember-1.0");
});
