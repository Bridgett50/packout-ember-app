// PR 9: unify discard paths. The customer and the carrier both sign, and a
// photo of the item on the job is required, before any discard. Device photos
// are allowed. Missing photos are still refused. Fictional sample data only.
import { test } from "node:test";
import assert from "node:assert/strict";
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

async function jpegBytes(): Promise<Buffer> {
  return sharp({ create: { width: 32, height: 24, channels: 3, background: { r: 80, g: 40, b: 20 } } }).jpeg({ quality: 80 }).toBuffer();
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

async function seedJobWithRoomPhoto(base: string): Promise<{ jobId: string; photoUrl: string }> {
  const created = await api(base, "POST", "/api/jobs", { name: "Discard job (MOCK)" });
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
  const uploaded = await api(base, "POST", "/api/job/photos", {
    kind: "room", room: "Kitchen", captured_at: WHEN, content_type: "image/jpeg",
    filename: "discard-item.jpg", data_base64: (await jpegBytes()).toString("base64"),
  }, hdr);
  assert.equal(uploaded.status, 200, uploaded.text);
  return { jobId, photoUrl: String(uploaded.json.url) };
}

function signoff(signer: string, role: string) {
  return { status: "signed", signer, signed_at: WHEN, method: "MOCK SignaturePad", role };
}

test("PR9: a device photo on the job is accepted, a missing photo is refused, and a real item id is allowed", async () => {
  const { validateDiscardHold, isDiscardPhoto } = await import("../server/discard-hold.ts");
  assert.equal(isDiscardPhoto("photos/openimages/fcecb8614f1b8c70.jpg"), true);
  assert.equal(isDiscardPhoto("/api/job/photos/photo-abc"), true);
  assert.equal(isDiscardPhoto(""), false);
  assert.equal(isDiscardPhoto("../secrets"), false);
  const hold = {
    authorization_type: "discard",
    item: { id: "item-kitchen-1", room: "Kitchen", description: "Non-salvageable fixture (MOCK).", photo: "/api/job/photos/photo-abc" },
    photo: "/api/job/photos/photo-abc",
    insured_signoff: signoff("Jordan Ellery (MOCK)", "customer"),
    carrier_signoff: signoff("Avery Quinlan (MOCK)", "carrier"),
  };
  const ok = validateDiscardHold(hold);
  assert.equal(ok.ok, true, "device photo and real item id should validate");
  if (ok.ok) assert.equal(ok.cleared, true);
  const noPhoto = structuredClone(hold);
  noPhoto.photo = "";
  noPhoto.item.photo = "";
  const missing = validateDiscardHold(noPhoto);
  assert.equal(missing.ok, false);
});

test("PR9: one signature is not enough; the customer and the carrier must both sign before a discard is cleared", async () => {
  const { validateDiscardHold, discardHoldCleared } = await import("../server/discard-hold.ts");
  const base = {
    authorization_type: "discard",
    item: { id: "item-kitchen-1", room: "Kitchen", description: "Non-salvageable fixture (MOCK).", photo: "photos/openimages/fcecb8614f1b8c70.jpg" },
    photo: "photos/openimages/fcecb8614f1b8c70.jpg",
    insured_signoff: signoff("Jordan Ellery (MOCK)", "customer"),
    carrier_signoff: signoff("Avery Quinlan (MOCK)", "carrier"),
  };
  const both = validateDiscardHold(base);
  assert.equal(both.ok, true);
  if (both.ok) {
    assert.equal(both.cleared, true);
    assert.equal(discardHoldCleared(both.hold), true);
  }
  const customerOnly = structuredClone(base);
  customerOnly.carrier_signoff = { status: "pending", signer: "", signed_at: null, method: "MOCK SignaturePad", role: "carrier" };
  const blocked = validateDiscardHold(customerOnly);
  assert.equal(blocked.ok, true);
  if (blocked.ok) assert.equal(blocked.cleared, false);
});

test("PR9 HTTP: /api/discard/approve refuses a discard until the customer and the carrier have both signed and a photo is on the job", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr9-"));
  try {
    const srv = await startServer(dir);
    try {
      const { jobId, photoUrl } = await seedJobWithRoomPhoto(srv.base);
      const hdr = { "x-packout-job": jobId };
      const item = { id: "item-kitchen-1", room: "Kitchen", description: "Non-salvageable fixture (MOCK).", photo: photoUrl };
      const customer = signoff("Jordan Ellery (MOCK)", "customer");
      const carrier = signoff("Avery Quinlan (MOCK)", "carrier");
      const noSig = await api(srv.base, "POST", "/api/discard/approve", { item, photo: photoUrl, customer_signoff: customer }, hdr);
      assert.ok(noSig.status >= 400, noSig.text);
      assert.match(noSig.text, /carrier|both/i);
      const noPhoto = await api(srv.base, "POST", "/api/discard/approve", { item: { ...item, photo: "" }, photo: "", customer_signoff: customer, carrier_signoff: carrier }, hdr);
      assert.ok(noPhoto.status >= 400, noPhoto.text);
      const ok = await api(srv.base, "POST", "/api/discard/approve", { item, photo: photoUrl, customer_signoff: customer, carrier_signoff: carrier }, hdr);
      assert.equal(ok.status, 200, ok.text);
      assert.equal(ok.json.cleared ?? ok.json.ok, true);
      const ops = await api(srv.base, "GET", "/api/ops", undefined, hdr);
      assert.equal(ops.status, 200, ops.text);
      assert.equal(ops.json.discard_hold_cleared, true);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
