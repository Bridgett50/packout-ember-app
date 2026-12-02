// PR 5: contact the client to set the inspection. Calls use a fake Twilio
// trial client and recorded fixtures. No live dial, no live SMS, no .env file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";

const ROOT = dirname(fileURLToPath(import.meta.url));
const ops = JSON.parse(readFileSync(join(ROOT, "../data/fixtures/ops.json"), "utf8"));
const SAMPLE = ops.intake.raw_email as string;
const WHEN = "2026-11-29T10:00:00.000-06:00";
const APPOINTMENT = {
  status: "confirmed",
  starts_at: "2026-11-30T10:00:00.000-06:00",
  ends_at: "2026-11-30T11:00:00.000-06:00",
  with: "Adjuster (MOCK)",
  location: "Loss address (MOCK)",
  notes: "Initial inspection (MOCK)",
};
const ROLE = { "content-type": "application/json", "x-packout-role": "Owner", "x-packout-rbac": "true", "x-packout-actor": "owner@example.test" };
const US_NUMBER = "+15550100142";
const NON_US_NUMBER = "+447700900123";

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
      PACKOUT_TWILIO_FAKE: "yes",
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

async function importAndAssign(base: string, raw = SAMPLE, messageId = `msg-pr5-${Date.now()}`): Promise<string> {
  const imported = await api(base, "POST", "/api/intake/import", { message_id: messageId, raw_text: raw, received_at: WHEN });
  assert.equal(imported.status, 200, imported.text);
  const jobId = imported.json.job_id as string;
  const assigned = await api(base, "POST", "/api/jobs/assign", {}, { "x-packout-job": jobId });
  assert.equal(assigned.status, 200, assigned.text);
  return jobId;
}

test("PR5: the dial vendor is Twilio, named in the README", async () => {
  const { DIAL_VENDOR } = await import("../server/voice/twilio.ts");
  assert.equal(DIAL_VENDOR, "Twilio");
  const readme = await readFile(join(ROOT, "../README.md"), "utf8");
  assert.match(readme, /Twilio/);
  assert.match(readme, /trial/i);
});

test("PR5: a preferred method of call places a call with Say or Play TwiML, and does not email or text", async () => {
  const { contactClient, createMemoryTransport } = await import("../server/client-contact.ts");
  const transport = createMemoryTransport();
  const result = await contactClient({
    method: "call",
    to: US_NUMBER,
    twiml: "<Response><Say>This is a MOCK inspection offer.</Say></Response>",
    appointment: APPOINTMENT,
  }, transport);
  assert.equal(result.ok, true);
  assert.equal(result.called, true);
  assert.equal(result.emailed, false);
  assert.equal(result.texted, false);
  assert.equal(transport.calls.length, 1);
  assert.equal(transport.calls[0].to, US_NUMBER);
  assert.match(transport.calls[0].twiml, /<(Say|Play)\b/);
  assert.equal(transport.emails.length, 0);
  assert.equal(transport.texts.length, 0);
  assert.equal(result.appointment?.starts_at, APPOINTMENT.starts_at);
});

test("PR5: a preferred method of email sends email and does not call or text", async () => {
  const { contactClient, createMemoryTransport } = await import("../server/client-contact.ts");
  const transport = createMemoryTransport();
  const result = await contactClient({
    method: "email",
    to: "insured@example.test",
    appointment: APPOINTMENT,
    body: "MOCK inspection offer by email.",
  }, transport);
  assert.equal(result.ok, true);
  assert.equal(result.emailed, true);
  assert.equal(result.called, false);
  assert.equal(result.texted, false);
  assert.equal(transport.emails.length, 1);
  assert.equal(transport.calls.length, 0);
  assert.equal(transport.texts.length, 0);
});

test("PR5: a custom SMS body is refused on the trial path", async () => {
  const { assertTrialSms } = await import("../server/voice/twilio.ts");
  assert.throws(
    () => assertTrialSms({ to: US_NUMBER, body: "Please confirm your inspection time.", trial: true, verifiedUs: true }),
    /custom|template|trial/i,
  );
});

test("PR5: a trial SMS, if sent at all, is a named template to a verified US number", async () => {
  const { assertTrialSms, sendTrialSms, createMemorySms } = await import("../server/voice/twilio.ts");
  assert.throws(
    () => assertTrialSms({ to: NON_US_NUMBER, template: "sms_appointment_reminders", trial: true, verifiedUs: false }),
    /verified US/i,
  );
  const ok = assertTrialSms({ to: US_NUMBER, template: "sms_appointment_reminders", trial: true, verifiedUs: true });
  assert.equal(ok.template, "sms_appointment_reminders");
  const sms = createMemorySms();
  const sent = await sendTrialSms({ to: US_NUMBER, template: "sms_appointment_reminders", trial: true, verifiedUs: true }, sms);
  assert.equal(sent.ok, true);
  assert.equal(sms.texts[0].to, US_NUMBER);
  assert.equal(sms.texts[0].template, "sms_appointment_reminders");
  assert.equal(sms.texts[0].body ?? "", "");
});

test("PR5: a text preference on the $0 path is stored and flagged and does not complete the contacted step by custom text", async () => {
  const { canCompleteContactedStep } = await import("../server/intake-pipeline.ts");
  assert.equal(canCompleteContactedStep({ method: "text", channel: "text", smsUpgraded: false }), false);
  const { contactClient, createMemoryTransport } = await import("../server/client-contact.ts");
  const transport = createMemoryTransport();
  const result = await contactClient({
    method: "text",
    to: US_NUMBER,
    body: "custom body",
    appointment: APPOINTMENT,
    smsUpgraded: false,
  }, transport);
  assert.equal(result.ok, false);
  assert.equal(result.contacted, false);
  assert.equal(result.flagged_text_unproven, true);
  assert.equal(result.appointment, null);
  assert.equal(transport.texts.length, 0);
});

test("PR5 HTTP: a successful call writes the appointment and trips confirmation three", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr5-ok-"));
  try {
    const srv = await startServer(dir);
    try {
      const jobId = await importAndAssign(srv.base);
      const contacted = await api(srv.base, "POST", "/api/client-contact", {
        channel: "call",
        to: US_NUMBER,
        twiml: "<Response><Say>This is a MOCK inspection offer.</Say></Response>",
        appointment: APPOINTMENT,
      }, { "x-packout-job": jobId });
      assert.equal(contacted.status, 200, contacted.text);
      assert.equal(contacted.json.ok, true);
      assert.equal(contacted.json.called, true);
      assert.ok(contacted.json.appointment);
      assert.equal(contacted.json.appointment.starts_at, APPOINTMENT.starts_at);
      const confirm = await api(srv.base, "GET", "/api/confirmations", undefined, { "x-packout-job": jobId });
      assert.equal(confirm.status, 200, confirm.text);
      assert.ok(confirm.json.confirmation_three_at, "confirmation three must trip after a successful contact");
      const claim = await api(srv.base, "GET", "/api/claim", undefined, { "x-packout-job": jobId });
      assert.equal(claim.status, 200, claim.text);
      assert.equal(claim.json.schedule?.inspection_appointment?.starts_at, APPOINTMENT.starts_at);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR5 HTTP: a failed contact is logged and does not pretend the inspection is set", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr5-fail-"));
  try {
    const srv = await startServer(dir, { PACKOUT_TWILIO_FAIL: "yes" });
    try {
      const jobId = await importAndAssign(srv.base, SAMPLE, `msg-pr5-fail-${Date.now()}`);
      const contacted = await api(srv.base, "POST", "/api/client-contact", {
        channel: "call",
        to: US_NUMBER,
        twiml: "<Response><Say>This is a MOCK inspection offer.</Say></Response>",
        appointment: APPOINTMENT,
      }, { "x-packout-job": jobId });
      assert.ok(contacted.status >= 400 || contacted.json?.ok === false, contacted.text);
      assert.equal(contacted.json.logged, true);
      assert.equal(contacted.json.appointment ?? null, null);
      const confirm = await api(srv.base, "GET", "/api/confirmations", undefined, { "x-packout-job": jobId });
      assert.equal(confirm.status, 200, confirm.text);
      assert.equal(confirm.json.confirmation_three_at, null);
      const log = await api(srv.base, "GET", "/api/contact/log", undefined, { "x-packout-job": jobId });
      assert.equal(log.status, 200, log.text);
      const entries = log.json.attempts ?? log.json;
      assert.ok(Array.isArray(entries) && entries.some((e: { status?: string }) => e.status === "failed"), log.text);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR5: muse-ember-1.0 remains the only model in the app's own AI contact script log", async () => {
  const { contactScriptModel, draftInspectionScript } = await import("../server/client-contact.ts");
  assert.equal(contactScriptModel, "muse-ember-1.0");
  const draft = draftInspectionScript({ appointment: APPOINTMENT });
  assert.equal(draft.model, "muse-ember-1.0");
  assert.equal(draft.live, false);
});

test("PR5: Zoho CPaaS Voice is not the $0 call path", async () => {
  const twilio = await readFile(join(ROOT, "../server/voice/twilio.ts"), "utf8");
  const contact = await readFile(join(ROOT, "../server/client-contact.ts"), "utf8");
  assert.doesNotMatch(twilio + "\n" + contact, /CPaaS Voice/);
  assert.match(twilio, /Twilio/);
});
