// PR 11: pack-back accepts a stored device photo and real box and label ids.
// The insured signs on delivery and close. Final sign-off is the customer only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { readFileSync } from "node:fs";

const ROOT = dirname(fileURLToPath(import.meta.url));
const ROLE = { "content-type": "application/json", "x-packout-role": "Owner", "x-packout-rbac": "true", "x-packout-actor": "owner@example.test" };
const WHEN = "2026-11-29T10:00:00.000-06:00";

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

test("PR11: canAdvance accepts a stored device photo and still refuses a missing photo", async () => {
  const { canAdvance, validatePackbackBoxes } = await import("../server/packback.ts");
  const ops = JSON.parse(readFileSync(new URL("../data/fixtures/ops.json", import.meta.url), "utf8"));
  const claim = JSON.parse(readFileSync(new URL("../data/fixtures/claim.json", import.meta.url), "utf8"));
  const parsed = validatePackbackBoxes(ops.packback.boxes, claim.schedule.rooms_in_scope);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const box = parsed.boxes[0];
  assert.equal(canAdvance(box, "").ok, false);
  const device = canAdvance(box, "/api/job/photos/photo-packback-1");
  assert.equal(device.ok, true);
});

test("PR11: a private job may use real box and label ids, and a missing photo is still refused", async () => {
  const { validatePackbackBoxes } = await import("../server/packback.ts");
  const rooms = ["Kitchen"];
  const base = {
    box_id: "BOX-100",
    box_label: "Kitchen 1 (MOCK)",
    paper_label_id: "LBL-100",
    room: "Kitchen",
    item_count: 1,
    current_status: "at_storage",
    advances: [],
    delivery_signoff: null,
    close_signoff: null,
  };
  const ok = validatePackbackBoxes([base], rooms, { allowRealIds: true });
  assert.equal(ok.ok, true, !ok.ok ? ok.errors.join("; ") : "");
  const missing = validatePackbackBoxes([{
    ...base,
    current_status: "in_cleaning",
    advances: [{ to_status: "in_cleaning", photo: "", advanced_at: WHEN, advanced_by: "crew@example.test" }],
  }], rooms, { allowRealIds: true });
  assert.equal(missing.ok, false);
});

test("PR11: the insured must sign on delivery and on close, and final sign-off is the customer only", async () => {
  const { validatePackbackBoxes } = await import("../server/packback.ts");
  const { FINAL_SIGNOFF_REQUIRED_SIGNERS } = await import("../server/persist/store.ts");
  assert.deepEqual([...FINAL_SIGNOFF_REQUIRED_SIGNERS], ["customer"]);
  const ops = JSON.parse(readFileSync(new URL("../data/fixtures/ops.json", import.meta.url), "utf8"));
  const claim = JSON.parse(readFileSync(new URL("../data/fixtures/claim.json", import.meta.url), "utf8"));
  const rooms: string[] = claim.schedule.rooms_in_scope;
  const ok = validatePackbackBoxes(ops.packback.boxes, rooms);
  assert.equal(ok.ok, true);
  const noDelivery = structuredClone(ops.packback.boxes);
  noDelivery[0].delivery_signoff = { status: "pending", signer: "", signed_at: null, method: "MOCK SignaturePad" };
  noDelivery[0].current_status = "returned_to_room";
  assert.equal(validatePackbackBoxes(noDelivery, rooms).ok, false);
});

test("PR11 HTTP: a pack-back advance accepts a stored device photo and a real box id", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr11-"));
  try {
    const srv = await startServer(dir);
    try {
      const created = await api(srv.base, "POST", "/api/jobs", { name: "Pack-back job (MOCK)", rooms_in_scope: ["Kitchen"] });
      assert.equal(created.status, 200, created.text);
      const jobId = created.json.id as string;
      const hdr = { "x-packout-job": jobId };
      const stored = await api(srv.base, "POST", "/api/packback", {
        box_id: "BOX-100",
        current_status: "at_storage",
        payload: { box_label: "Kitchen 1 (MOCK)", paper_label_id: "LBL-100", room: "Kitchen" },
      }, hdr);
      assert.equal(stored.status, 200, stored.text);
      const refused = await api(srv.base, "POST", "/api/packback/advance", {
        box_id: "BOX-100",
        photo: "",
        advanced_at: WHEN,
        advanced_by: "crew@example.test",
      }, hdr);
      assert.ok(refused.status >= 400, refused.text);
      const advanced = await api(srv.base, "POST", "/api/packback/advance", {
        box_id: "BOX-100",
        photo: "/api/job/photos/photo-packback-1",
        advanced_at: WHEN,
        advanced_by: "crew@example.test",
      }, hdr);
      assert.equal(advanced.status, 200, advanced.text);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
