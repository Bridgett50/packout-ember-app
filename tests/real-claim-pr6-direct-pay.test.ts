// PR 6: Direct Pay is required on insurance claims and waived, with a logged
// decision, on non-insurance jobs. No live billing, no .env file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";

const ROOT = dirname(fileURLToPath(import.meta.url));
const ROLE = { "content-type": "application/json", "x-packout-role": "Owner", "x-packout-rbac": "true", "x-packout-actor": "owner@example.test" };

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

const SIGNERS = [
  { id: "sig-insured", role: "insured", name: "Alex Rivera (MOCK)", signed_at: "2026-11-29T11:00:00.000-06:00", signature: "AR" },
  { id: "sig-rep", role: "representative", name: "Pat Lee (MOCK)", signed_at: "2026-11-29T11:05:00.000-06:00", signature: "PL" },
];

test("PR6: an insurance job cannot advance to packout or invoicing without a completed Direct Pay", async () => {
  const { canAdvancePackout, canAdvanceInvoice, invoiceAddressee } = await import("../server/direct-pay-gate.ts");
  const blocked = { jobType: "insurance" as const, documentCompleted: false, waiver: null };
  assert.equal(canAdvancePackout(blocked).ok, false);
  assert.equal(canAdvanceInvoice(blocked).ok, false);
  assert.match(canAdvancePackout(blocked).reason, /Direct Pay/i);
  const payee = invoiceAddressee({ jobType: "insurance", insurer: "Northwind Mutual (MOCK)", insured: "Alex Rivera (MOCK)" });
  assert.equal(payee.addressed_to, "insurer");
  assert.match(payee.payee, /Northwind Mutual/);
  const signed = { jobType: "insurance" as const, documentCompleted: true, waiver: null };
  assert.equal(canAdvancePackout(signed).ok, true);
  assert.equal(canAdvanceInvoice(signed).ok, true);
});

test("PR6: a non-insurance job can advance with a logged waiver and does not require Direct Pay", async () => {
  const { canAdvancePackout, canAdvanceInvoice, invoiceAddressee, directPayRequired } = await import("../server/direct-pay-gate.ts");
  assert.equal(directPayRequired("not_insurance"), false);
  const noWaiver = { jobType: "not_insurance" as const, documentCompleted: false, waiver: null };
  assert.equal(canAdvancePackout(noWaiver).ok, false);
  assert.match(canAdvancePackout(noWaiver).reason, /waiver/i);
  const waived = { jobType: "not_insurance" as const, documentCompleted: false, waiver: { decided_by: "owner@example.test", decided_at: "2026-11-29T11:00:00.000-06:00", reason: "Cash job, not an insurance claim (MOCK)." } };
  assert.equal(canAdvancePackout(waived).ok, true);
  assert.equal(canAdvanceInvoice(waived).ok, true);
  const payee = invoiceAddressee({ jobType: "not_insurance", insurer: "Northwind Mutual (MOCK)", insured: "Alex Rivera (MOCK)" });
  assert.equal(payee.addressed_to, "insured");
});

test("PR6: the catalog and screens no longer call Direct Pay optional for insurance work", async () => {
  const hold = await readFile(join(ROOT, "../server/discard-hold.ts"), "utf8");
  assert.doesNotMatch(hold, /Optional\. Direct pay from carrier to restorer/);
  assert.match(hold, /Required on insurance claims/i);
  const claim = await readFile(join(ROOT, "../web/src/screens/CustomerClaim.tsx"), "utf8");
  assert.doesNotMatch(claim, /Direct Pay Authorization is optional/);
  assert.match(claim, /required on insurance claims/i);
  const notice = await readFile(join(ROOT, "../web/src/launch/logic/agreements.ts"), "utf8");
  assert.match(notice, /This is a direction to pay, not an assignment of the insurance policy/);
});

test("PR6: a repo-wide search finds no leftover optional Direct Pay copy for insurance claims", async () => {
  const { leftoverOptionalDirectPayHits } = await import("../server/direct-pay-gate.ts");
  const hits = leftoverOptionalDirectPayHits();
  assert.deepEqual(hits, [], hits.join("\n"));
});

test("PR6 HTTP: insurance packout and invoice stay blocked until Direct Pay is signed; a waiver is refused on an insurance job", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr6-ins-"));
  try {
    const srv = await startServer(dir);
    try {
      const created = await api(srv.base, "POST", "/api/jobs", { name: "Insurance job (MOCK)", job_type: "insurance" });
      assert.equal(created.status, 200, created.text);
      const jobId = created.json.id as string;
      const hdr = { "x-packout-job": jobId };
      const status = await api(srv.base, "GET", "/api/direct-pay/status", undefined, hdr);
      assert.equal(status.status, 200, status.text);
      assert.equal(status.json.required, true);
      assert.equal(status.json.can_packout, false);
      assert.equal(status.json.can_invoice, false);
      assert.equal(status.json.invoice_payee?.addressed_to, "insurer");
      const pack = await api(srv.base, "POST", "/api/packout/advance", {}, hdr);
      assert.ok(pack.status >= 400, pack.text);
      const invoice = await api(srv.base, "POST", "/api/invoice/draft", {}, hdr);
      assert.ok(invoice.status >= 400, invoice.text);
      const waiver = await api(srv.base, "POST", "/api/direct-pay/waiver", { decided_by: "owner@example.test", reason: "Trying to waive an insurance claim (MOCK)." }, hdr);
      assert.ok(waiver.status >= 400, waiver.text);
      const signed = await api(srv.base, "POST", "/api/direct-pay", { id: "dp-pr6-1", title: "Direct Pay Authorization", status: "signed", signers: SIGNERS }, hdr);
      assert.equal(signed.status, 200, signed.text);
      const ready = await api(srv.base, "GET", "/api/direct-pay/status", undefined, hdr);
      assert.equal(ready.json.can_packout, true);
      assert.equal(ready.json.can_invoice, true);
      const packOk = await api(srv.base, "POST", "/api/packout/advance", {}, hdr);
      assert.equal(packOk.status, 200, packOk.text);
      const invOk = await api(srv.base, "POST", "/api/invoice/draft", {}, hdr);
      assert.equal(invOk.status, 200, invOk.text);
      assert.equal(invOk.json.addressed_to, "insurer");
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR6 HTTP: a Direct Pay document or waiver is still there after a process restart", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr6-restart-"));
  try {
    const first = await startServer(dir);
    let insId = "";
    let cashId = "";
    try {
      insId = (await api(first.base, "POST", "/api/jobs", { name: "Insurance restart (MOCK)", job_type: "insurance" })).json.id;
      cashId = (await api(first.base, "POST", "/api/jobs", { name: "Cash restart (MOCK)", job_type: "not_insurance" })).json.id;
      assert.equal((await api(first.base, "POST", "/api/direct-pay", { id: "dp-pr6-restart", title: "Direct Pay Authorization", status: "signed", signers: SIGNERS }, { "x-packout-job": insId })).status, 200);
      assert.equal((await api(first.base, "POST", "/api/direct-pay/waiver", { decided_by: "owner@example.test", decided_at: "2026-11-29T11:00:00.000-06:00", reason: "Cash job, not an insurance claim (MOCK)." }, { "x-packout-job": cashId })).status, 200);
    } finally {
      await first.stop();
    }
    const second = await startServer(dir);
    try {
      const doc = await api(second.base, "GET", "/api/direct-pay", undefined, { "x-packout-job": insId });
      assert.equal(doc.status, 200, doc.text);
      assert.equal(doc.json.title, "Direct Pay Authorization");
      const ins = await api(second.base, "GET", "/api/direct-pay/status", undefined, { "x-packout-job": insId });
      assert.equal(ins.json.can_packout, true);
      const waiver = await api(second.base, "GET", "/api/direct-pay/waiver", undefined, { "x-packout-job": cashId });
      assert.equal(waiver.status, 200, waiver.text);
      assert.match(String(waiver.json.reason ?? ""), /Cash job/i);
      const cash = await api(second.base, "GET", "/api/direct-pay/status", undefined, { "x-packout-job": cashId });
      assert.equal(cash.json.can_packout, true);
      assert.equal(cash.json.required, false);
    } finally {
      await second.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
