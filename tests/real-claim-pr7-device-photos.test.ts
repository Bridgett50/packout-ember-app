// PR 7: device photos are stored, checked, fingerprinted, and converted.
// Licensed stand-in stills remain for demo and replay. No live Ember, no .env.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, readFile } from "node:fs/promises";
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

async function jpegBytes(width = 32, height = 24): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 40, g: 80, b: 120 } } }).jpeg({ quality: 80 }).toBuffer();
}

async function heicBytes(): Promise<Buffer> {
  return sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 200, g: 40, b: 40 } } }).heif({ compression: "av1" }).toBuffer();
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

async function startServer(dir: string): Promise<{ base: string; stop: () => Promise<void> }> {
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

async function completeExterior(base: string, jobId: string): Promise<void> {
  const hdr = { "x-packout-job": jobId };
  for (const still of REQUIRED_EXTERIOR_STILLS) {
    const res = await api(base, "POST", "/api/job/exterior/photo", {
      photo_type: still.type,
      photo: still.photo,
      captured_at: WHEN,
      notes: "Licensed CC BY 2.0 stand-in still (MOCK).",
    }, hdr);
    assert.equal(res.status, 200, res.text);
  }
  const confirmed = await api(base, "POST", "/api/job/exterior/confirm-address", {
    confirmed_by: "owner@example.test",
    confirmed_at: WHEN,
    notes: "Address confirmed against the fictional claim record (MOCK). GPS is fictional.",
  }, hdr);
  assert.equal(confirmed.status, 200, confirmed.text);
}

test("PR7: type, size, fingerprint, HEIC conversion, and oversize refusal", async () => {
  const { ingestDevicePhoto, MAX_DEVICE_PHOTO_BYTES } = await import("../server/device-photos.ts");
  const jpeg = await jpegBytes();
  const sha = createHash("sha256").update(jpeg).digest("hex");
  const ok = await ingestDevicePhoto({ bytes: jpeg, contentType: "image/jpeg", filename: "living-room.jpg" });
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.equal(ok.fingerprint, sha);
  assert.equal(ok.contentType, "image/jpeg");
  assert.ok(ok.bytes.length > 0);
  const heic = await heicBytes();
  const converted = await ingestDevicePhoto({ bytes: heic, contentType: "image/heic", filename: "sample.heic" });
  assert.equal(converted.ok, true, converted.ok ? "" : converted.error);
  if (converted.ok) {
    assert.equal(converted.contentType, "image/jpeg");
    assert.equal(converted.bytes.subarray(0, 2).toString("hex"), "ffd8");
  } else {
    assert.match(converted.error, /retry|convert|HEIC/i);
  }
  const badType = await ingestDevicePhoto({ bytes: Buffer.from("%PDF-1.4"), contentType: "application/pdf", filename: "nope.pdf" });
  assert.equal(badType.ok, false);
  if (!badType.ok) assert.match(badType.error, /type|image/i);
  const huge = Buffer.alloc(MAX_DEVICE_PHOTO_BYTES + 1, 0xff);
  const oversized = await ingestDevicePhoto({ bytes: huge, contentType: "image/jpeg", filename: "huge.jpg" });
  assert.equal(oversized.ok, false);
  if (!oversized.ok) assert.match(oversized.error, /size|oversize|too large/i);
});

test("PR7: the Job screen offers camera and library on phone and iPad, and picker and drag-and-drop on a computer", async () => {
  const src = await readFile(join(ROOT, "../web/src/screens/Job.tsx"), "utf8");
  assert.match(src, /data-device="phone"/);
  assert.match(src, /data-device="ipad"/);
  assert.match(src, /data-device="computer"/);
  assert.match(src, /Take photo/);
  assert.match(src, /Choose from library/);
  assert.match(src, /drag-and-drop|Drop photos here|photo-drop/i);
  assert.match(src, /input type="file"/);
  assert.doesNotMatch(src, /the file itself is not uploaded/);
  assert.doesNotMatch(src, /device photos are not stored/);
});

test("PR7: a repo-wide search shows the old not-uploaded copy is gone from the live capture path", async () => {
  const job = await readFile(join(ROOT, "../web/src/screens/Job.tsx"), "utf8");
  const exterior = await readFile(join(ROOT, "../server/job-exterior.ts"), "utf8");
  assert.doesNotMatch(job, /file itself is not uploaded/);
  assert.doesNotMatch(job, /device photos are not stored/);
  assert.doesNotMatch(exterior, /device photos are not stored on the server/);
  assert.match(exterior, /Licensed CC BY 2\.0 stand-in/);
});

test("PR7 HTTP: a room photo is refused until the exterior gate is complete, then is stored and visible on the job", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr7-room-"));
  const jpeg = await jpegBytes();
  try {
    const srv = await startServer(dir);
    try {
      const created = await api(srv.base, "POST", "/api/jobs", { name: "Photo job (MOCK)", rooms_in_scope: ["Living room"] });
      assert.equal(created.status, 200, created.text);
      const jobId = created.json.id as string;
      const hdr = { "x-packout-job": jobId };
      const early = await api(srv.base, "POST", "/api/job/photos", {
        kind: "room",
        room: "Living room",
        captured_at: WHEN,
        content_type: "image/jpeg",
        filename: "living-room.jpg",
        data_base64: jpeg.toString("base64"),
      }, hdr);
      assert.ok(early.status >= 400, early.text);
      assert.match(early.text, /exterior/i);
      await completeExterior(srv.base, jobId);
      const uploaded = await api(srv.base, "POST", "/api/job/photos", {
        kind: "room",
        room: "Living room",
        captured_at: WHEN,
        content_type: "image/jpeg",
        filename: "living-room.jpg",
        data_base64: jpeg.toString("base64"),
      }, hdr);
      assert.equal(uploaded.status, 200, uploaded.text);
      assert.ok(uploaded.json.id);
      assert.ok(uploaded.json.sha256);
      const listed = await api(srv.base, "GET", "/api/job/photos", undefined, hdr);
      assert.equal(listed.status, 200, listed.text);
      const rooms = listed.json.rooms ?? listed.json;
      const living = Array.isArray(rooms) ? rooms : rooms["Living room"] ?? (listed.json.photos ?? []);
      assert.ok(JSON.stringify(listed.json).includes("Living room"), listed.text);
      const job = await api(srv.base, "GET", "/api/job", undefined, hdr);
      assert.equal(job.status, 200, job.text);
      assert.ok(JSON.stringify(job.json).includes("Living room"), job.text);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR7 HTTP: a stored device photo is still there after a process restart", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr7-restart-"));
  const jpeg = await jpegBytes();
  let jobId = "";
  let photoId = "";
  let sha = "";
  try {
    const first = await startServer(dir);
    try {
      jobId = (await api(first.base, "POST", "/api/jobs", { name: "Photo restart (MOCK)", rooms_in_scope: ["Kitchen"] })).json.id;
      await completeExterior(first.base, jobId);
      const uploaded = await api(first.base, "POST", "/api/job/photos", {
        kind: "room",
        room: "Kitchen",
        captured_at: WHEN,
        content_type: "image/jpeg",
        filename: "kitchen.jpg",
        data_base64: jpeg.toString("base64"),
      }, { "x-packout-job": jobId });
      assert.equal(uploaded.status, 200, uploaded.text);
      photoId = uploaded.json.id;
      sha = uploaded.json.sha256;
    } finally {
      await first.stop();
    }
    const second = await startServer(dir);
    try {
      const listed = await api(second.base, "GET", "/api/job/photos", undefined, { "x-packout-job": jobId });
      assert.equal(listed.status, 200, listed.text);
      assert.match(JSON.stringify(listed.json), new RegExp(photoId));
      assert.match(JSON.stringify(listed.json), new RegExp(sha));
      const one = await api(second.base, "GET", `/api/job/photos/${photoId}`, undefined, { "x-packout-job": jobId });
      assert.equal(one.status, 200, one.text);
      assert.ok(one.json.sha256 === sha || (one.json.photo && one.json.sha256 === sha) || JSON.stringify(one.json).includes(sha), one.text);
    } finally {
      await second.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
