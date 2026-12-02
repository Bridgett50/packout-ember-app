// Photo upload -> describe -> line -> Review, over HTTP with the fake describe client. No live Muse call, no key.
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


test("an uploaded photo is described, saved as a line above the replay on Review, and survives a restart; with the step off the upload is unchanged", { timeout: 90_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-describe-"));
  try {
    let srv = await startServer(dir, { PHOTO_DESCRIBE_FAKE: "yes" });
    let jobId = "";
    try {
      const status = await api(srv.base, "GET", "/api/status");
      assert.equal(status.json.photoDescribe, true);
      assert.equal(status.json.photoDescribeDailyCap, 30);
      assert.equal(status.json.photoDescribeDailyUsd, 0.25);
      jobId = await seedJobWithRoomPhoto(srv.base);
      const hdr = { "x-packout-job": jobId };
      const photos = await api(srv.base, "GET", "/api/job/photos", undefined, hdr);
      assert.equal(photos.json.photos.length, 1);
      const review = await api(srv.base, "GET", "/api/review", undefined, hdr);
      assert.equal(review.status, 200, review.text);
      const first = review.json.items[0];
      assert.match(first.id, /^live-001$/);
      assert.match(first.description, /Black electric guitar/);
      assert.equal(first.category, "Guitar");
      assert.equal(first.status, "draft");
      assert.match(first.photo, /^photo-/);
      assert.equal(status.json.photoDescribeUsedToday, 0);
      const again = await api(srv.base, "GET", "/api/status");
      assert.equal(again.json.photoDescribeUsedToday, 1);
    } finally {
      await srv.stop();
    }
    srv = await startServer(dir, { PHOTO_DESCRIBE_FAKE: "yes" });
    try {
      const review = await api(srv.base, "GET", "/api/review", undefined, { "x-packout-job": jobId });
      assert.equal(review.status, 200, review.text);
      assert.equal(review.json.items[0]?.id, "live-001");
      assert.match(review.json.items[0]?.description ?? "", /Black electric guitar/);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("with PHOTO_DESCRIBE off, an uploaded photo returns no describe block and makes no line", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-describe-off-"));
  try {
    const srv = await startServer(dir);
    try {
      assert.equal((await api(srv.base, "GET", "/api/status")).json.photoDescribe, false);
      const jobId = await seedJobWithRoomPhoto(srv.base);
      const review = await api(srv.base, "GET", "/api/review", undefined, { "x-packout-job": jobId });
      assert.equal(review.json.items.length, 0);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
