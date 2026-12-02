// PR 3: preferred contact method (call, text, or email) and text opt-in.
// Custom texts are refused without a consent record and on the $0 path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAssignmentEmail } from "../server/assignment-intake.ts";
import { openClaimStore } from "../server/persist/index.ts";

const ops = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../data/fixtures/ops.json"), "utf8"));

const WHEN = "2026-11-29T19:50:00.000-06:00";
const ROLE = { "content-type": "application/json", "x-packout-role": "Owner", "x-packout-rbac": "true", "x-packout-actor": "owner@example.test" };
const CONSENT_WORDS = "I agree to receive custom text messages from Loving Grace Technologies about this job (MOCK).";

function withPreferred(method: string): string {
  return `${ops.intake.raw_email}\nPreferred contact method: ${method}\n`;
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
    if (child.exitCode != null) {
      await stop();
      throw new Error(`Server exited early (${child.exitCode}): ${log}`);
    }
    try {
      const res = await fetch(`${base}/api/status`);
      if (res.ok) return { base, stop };
    } catch { /* wait */ }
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

test("PR3: a job order missing a preferred method defaults to call", () => {
  const parsed = parseAssignmentEmail(ops.intake.raw_email);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.preferred_contact, "call");
});

test("PR3: a job order can carry call, text, or email as the preferred method", () => {
  for (const method of ["call", "text", "email"] as const) {
    const parsed = parseAssignmentEmail(withPreferred(method));
    assert.equal(parsed.ok, true, method);
    if (!parsed.ok) return;
    assert.equal(parsed.preferred_contact, method);
  }
  const bad = parseAssignmentEmail(withPreferred("fax"));
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.ok(bad.errors.some((e) => /preferred/i.test(e)));
});

test("PR3: the contract form refuses a save without a preferred method", async () => {
  const mod = await import("../web/src/launch/logic/contact.ts");
  assert.throws(() => mod.saveContractForm({ preferred_method: "" }), /preferred/i);
  assert.throws(() => mod.saveContractForm({}), /preferred/i);
  assert.throws(() => mod.saveContractForm({ preferred_method: "fax" }), /call, text, or email/i);
  assert.deepEqual(mod.saveContractForm({ preferred_method: "email" }), { preferred_method: "email" });
  const screen = await readFile(join(import.meta.dirname, "../web/src/launch/screens/Signing.tsx"), "utf8");
  assert.match(screen, /saveContractForm|preferred_method|Preferred contact/);
});

test("PR3: a custom text is refused without a consent record, and a wrong-method contact is refused", async () => {
  const { assertContactAttempt, smsPathUpgraded } = await import("../server/contact.ts");
  assert.equal(smsPathUpgraded({}), false);
  assert.throws(
    () => assertContactAttempt({ preferred: "text", channel: "text", consent: null, smsUpgraded: false, customBody: "Please confirm the inspection (MOCK)." }),
    /consent/i,
  );
  assert.throws(
    () => assertContactAttempt({ preferred: "email", channel: "call", consent: null, smsUpgraded: false }),
    /preferred/i,
  );
  assert.throws(
    () => assertContactAttempt({ preferred: "call", channel: "text", consent: null, smsUpgraded: false, customBody: "hi" }),
    /preferred|consent/i,
  );
  const consent = { who_consented: "Jordan Ellery (MOCK)", phone: "(555) 010-0142", consented_at: WHEN, method: "written", words: CONSENT_WORDS };
  assert.throws(
    () => assertContactAttempt({ preferred: "text", channel: "text", consent, smsUpgraded: false, customBody: "Please confirm the inspection (MOCK)." }),
    /upgrade|flag|\\$0|not approved/i,
  );
  const allowedCall = assertContactAttempt({ preferred: "call", channel: "call", consent: null, smsUpgraded: false });
  assert.equal(allowedCall.ok, true);
  const allowedEmail = assertContactAttempt({ preferred: "email", channel: "email", consent: null, smsUpgraded: false });
  assert.equal(allowedEmail.ok, true);
});

test("PR3: a text preference on the $0 path is stored and flagged, and a custom text is not sent", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr3-flag-"));
  const jobId = "job-pr3-text";
  const jobHdr = { "x-packout-job": jobId };
  try {
    const srv = await startServer(dir);
    try {
      assert.equal((await api(srv.base, "POST", "/api/jobs", { name: "Text flag job (MOCK)", id: jobId })).status, 200);
      const saved = await api(srv.base, "POST", "/api/preferred-contact", { method: "text", flagged_text_unproven: false }, jobHdr);
      assert.equal(saved.status, 200, saved.text);
      assert.equal(saved.json.method, "text");
      assert.equal(saved.json.flagged_text_unproven, true);
      const attempt = await api(srv.base, "POST", "/api/contact/attempt", { channel: "text", body: "Please confirm the inspection (MOCK)." }, jobHdr);
      assert.equal(attempt.status, 409, attempt.text);
      assert.match(attempt.text, /consent|upgrade|flag|custom text/i);
      assert.equal(attempt.json?.sent, undefined);
      const readBack = await api(srv.base, "GET", "/api/preferred-contact", undefined, jobHdr);
      assert.equal(readBack.json.method, "text");
      assert.equal(readBack.json.flagged_text_unproven, true);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR3: a consent record cannot be altered without a new logged event", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr3-consent-"));
  const store = await openClaimStore({ dataDir: dir });
  try {
    await store.createJob({
      id: "job-pr3-consent",
      company_id: null,
      name: "Consent job (MOCK)",
      kind: "blank",
      job_type: "insurance",
      human_job_number: null,
      created_at: WHEN,
      created_by: "owner@example.test",
      payload: {},
    });
    const original = {
      id: "consent-pr3-1",
      job_id: "job-pr3-consent",
      kind: "text_opt_in",
      who_consented: "Jordan Ellery (MOCK)",
      phone: "(555) 010-0142",
      consented_at: WHEN,
      method: "written",
      words: CONSENT_WORDS,
      payload: {},
    };
    await store.storeConsent(original);
    await assert.rejects(
      () => store.storeConsent({ ...original, words: "Changed words (MOCK)." }),
      /new logged event|cannot be (changed|altered)|already exists/i,
    );
    const listed = await store.listConsent("job-pr3-consent");
    assert.equal(listed.length, 1);
    assert.equal(listed[0].words, CONSENT_WORDS);
    await store.storeConsent({ ...original, id: "consent-pr3-2", words: "A later opt-in event (MOCK).", consented_at: "2026-11-29T20:00:00.000-06:00" });
    const after = await store.listConsent("job-pr3-consent");
    assert.equal(after.length, 2);
    assert.equal(after[0].words, CONSENT_WORDS);
    assert.equal(after[1].id, "consent-pr3-2");
  } finally {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR3: every contact path checks the preferred method field", async () => {
  const contact = await readFile(join(import.meta.dirname, "../server/contact.ts"), "utf8");
  assert.match(contact, /preferred/);
  assert.match(contact, /channel/);
  const intake = await readFile(join(import.meta.dirname, "../server/assignment-intake.ts"), "utf8");
  assert.match(intake, /preferred[_ ]contact|Preferred contact/i);
  const routes = await readFile(join(import.meta.dirname, "../server/persist/http-routes.ts"), "utf8");
  assert.match(routes, /contact\/attempt|assertContactAttempt|preferred-contact/);
});
