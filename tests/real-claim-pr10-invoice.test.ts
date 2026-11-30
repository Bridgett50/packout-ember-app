// PR 10: invoice in cents from the rate card; Square sandbox and Zoho CPaaS are faked.
// No live card is charged. A failed payment does not block export.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";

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

test("PR10: amounts are whole cents and a Math.round drift is refused", async () => {
  const { centsAmount } = await import("../server/invoice.ts");
  assert.equal(centsAmount(2, 450), 900);
  assert.equal(centsAmount(1, 18500), 18500);
  assert.throws(() => centsAmount(0.15, 10), /fractional cent|Math\.round/i);
  assert.throws(() => centsAmount(1, 10.5), /whole cents|Math\.round/i);
});

test("PR10: an insurance invoice is addressed to the insurer; a waived non-insurance invoice is addressed to the payer", async () => {
  const { invoicePayee } = await import("../server/invoice.ts");
  const insurer = invoicePayee({ jobType: "insurance", insurer: "Sample Mutual (MOCK)", insured: "Jordan Ellery (MOCK)", waived: false });
  assert.equal(insurer.addressed_to, "insurer");
  assert.equal(insurer.payee, "Sample Mutual (MOCK)");
  const payer = invoicePayee({ jobType: "not_insurance", insurer: "", insured: "Jordan Ellery (MOCK)", waived: true });
  assert.equal(payer.addressed_to, "insured");
  assert.equal(payer.payee, "Jordan Ellery (MOCK)");
});

test("PR10: the pack-back amount is the rate-card pack-back line and does not wait for delivery signatures", async () => {
  const { packbackAmountCents, INVOICE_RATE_CARD } = await import("../server/invoice.ts");
  const line = INVOICE_RATE_CARD.lines.find((l: { id: string }) => l.id === "lab-packback");
  assert.ok(line, "rate card must include a pack-back line");
  const amount = packbackAmountCents({ deliverySigned: false, closeSigned: false });
  assert.equal(amount, line.rateCents);
});

test("PR10 HTTP: invoice in cents, faked CPaaS send, Square sandbox, and a failed payment does not block export", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr10-"));
  try {
    const failDir = await mkdtemp(join(tmpdir(), "packout-pr10-fail-"));
    const srv = await startServer(dir);
    const failSrv = await startServer(failDir, { PACKOUT_SQUARE_FAIL: "yes" });
    try {
      const created = await api(srv.base, "POST", "/api/jobs", { name: "Invoice job (MOCK)", job_type: "not_insurance" });
      assert.equal(created.status, 200, created.text);
      const jobId = created.json.id as string;
      const hdr = { "x-packout-job": jobId };
      const waiver = await api(srv.base, "POST", "/api/direct-pay/waiver", {
        decided_by: "owner@example.test", decided_at: WHEN, reason: "Not an insurance claim.",
      }, hdr);
      assert.equal(waiver.status, 200, waiver.text);
      const draft = await api(srv.base, "POST", "/api/invoice/draft", {
        usage: [
          { lineId: "mat-box-md", qty: 2 },
          { lineId: "st-vault", qty: 3 },
          { lineId: "lab-packback", qty: 1 },
        ],
        insurer: "",
        insured: "Jordan Ellery (MOCK)",
      }, hdr);
      assert.equal(draft.status, 200, draft.text);
      assert.equal(typeof draft.json.total_cents, "number");
      assert.equal(draft.json.total_cents, 2 * 450 + 3 * 650 + 18500);
      assert.equal(draft.json.packback_cents, 18500);
      assert.equal(draft.json.addressed_to, "insured");
      const sent = await api(srv.base, "POST", "/api/invoice/send", { to: "payer@example.test" }, hdr);
      assert.equal(sent.status, 200, sent.text);
      assert.equal(sent.json.mock ?? sent.json.faked, true);
      assert.match(JSON.stringify(sent.json), /cpaas|zoho/i);
      const pay = await api(srv.base, "POST", "/api/invoice/pay", { method: "square_sandbox" }, hdr);
      assert.equal(pay.status, 200, pay.text);
      assert.equal(pay.json.sandbox, true);
      assert.notEqual(pay.json.live, true);

      const failJob = await api(failSrv.base, "POST", "/api/jobs", { name: "Fail pay (MOCK)", job_type: "not_insurance" });
      const failHdr = { "x-packout-job": failJob.json.id as string };
      assert.equal((await api(failSrv.base, "POST", "/api/direct-pay/waiver", {
        decided_by: "owner@example.test", decided_at: WHEN, reason: "Not an insurance claim.",
      }, failHdr)).status, 200);
      assert.equal((await api(failSrv.base, "POST", "/api/invoice/draft", {
        usage: [{ lineId: "lab-packback", qty: 1 }],
        insured: "Jordan Ellery (MOCK)",
      }, failHdr)).status, 200);
      const failed = await api(failSrv.base, "POST", "/api/invoice/pay", { method: "square_sandbox" }, failHdr);
      assert.ok(failed.status >= 400 || failed.json.ok === false, failed.text);
      const exp = await api(failSrv.base, "GET", "/api/export", undefined, failHdr);
      assert.equal(exp.status, 200, exp.text);
    } finally {
      await srv.stop();
      await failSrv.stop();
    }
    await rm(failDir, { recursive: true, force: true });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
