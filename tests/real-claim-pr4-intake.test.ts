// PR 4: email intake, human job number, three confirmation emails, and
// a fake Zoho Mail poll. No live mailbox, no CPaaS send, no .env file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { parseAssignmentEmail, confirmAssignmentFields, confirmationsForDraft } from "../server/assignment-intake.ts";

const ROOT = dirname(fileURLToPath(import.meta.url));
const ops = JSON.parse(readFileSync(join(ROOT, "../data/fixtures/ops.json"), "utf8"));
const SAMPLE = ops.intake.raw_email as string;
const WHEN = "2026-11-29T10:00:00.000-06:00";
const LATER = "2026-11-29T12:05:00.000-06:00"; // 2 hours 5 minutes later
const ROLE = { "content-type": "application/json", "x-packout-role": "Owner", "x-packout-rbac": "true", "x-packout-actor": "owner@example.test" };
const INBOX = "bridgettsanders50@lovinggracetechnologies.com";
const SECRET = "test-hook-secret-not-real";

function labeledHtml(text: string): string {
  return text.split("\n").map((line) => `<p>${line}</p>`).join("");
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
      PACKOUT_ZOHO_HOOK_SECRET: SECRET,
      PACKOUT_JOB_INBOX: INBOX,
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

test("PR4: the approved job inbox is the Loving Grace email", async () => {
  const { JOB_INBOX } = await import("../server/intake-pipeline.ts");
  assert.equal(JOB_INBOX, INBOX);
});

test("PR4: private-intake mode accepts a real claim number; replay still requires MOCK-", () => {
  const real = SAMPLE.replace(/^Claim number:.*$/m, "Claim number: CLM-2026-000417").replace(/^Policy number:.*$/m, "Policy number: POL-88-1024");
  const replay = parseAssignmentEmail(real);
  assert.equal(replay.ok, false);
  const priv = parseAssignmentEmail(real, { privateIntake: true });
  assert.equal(priv.ok, true);
  const draft = parseAssignmentEmail(SAMPLE);
  assert.equal(draft.ok, true);
  if (!draft.ok) return;
  const confirm = confirmAssignmentFields(draft.draft, confirmationsForDraft(draft.draft), { privateIntake: true });
  assert.equal(confirm.ok, true);
});

test("PR4: HTML-only bodies become labeled plain text before parse", async () => {
  const { htmlToPlainText } = await import("../server/mail/html-to-text.ts");
  const plain = htmlToPlainText(labeledHtml(SAMPLE));
  const parsed = parseAssignmentEmail(plain);
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  if (!parsed.ok) return;
  assert.equal(parsed.draft.claim_number, "MOCK-CLM-2026-000417");
});

test("PR4 HTTP: posting a sample assignment creates a job and a human job number, and a second copy does not", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr4-import-"));
  try {
    const srv = await startServer(dir);
    try {
      const first = await api(srv.base, "POST", "/api/intake/import", { message_id: "msg-pr4-1", raw_text: SAMPLE, received_at: WHEN });
      assert.equal(first.status, 200, first.text);
      assert.match(String(first.json.job_id), /^job-\d+-/);
      assert.match(String(first.json.human_job_number), /^LG-\d{4}-\d+/);
      const confirm = await api(srv.base, "GET", `/api/confirmations?job=${first.json.job_id}`, undefined, { "x-packout-job": first.json.job_id });
      assert.equal(confirm.status, 200, confirm.text);
      assert.ok(confirm.json.confirmation_one_at, "confirmation one must be sent on import");
      assert.match(String(confirm.json.confirmation_one_body ?? confirm.json.outbox?.[0]?.body ?? ""), new RegExp(first.json.human_job_number));
      assert.equal(confirm.json.confirmation_two_at, null);
      assert.equal(confirm.json.confirmation_three_at, null);

      const dup = await api(srv.base, "POST", "/api/intake/import", { message_id: "msg-pr4-1", raw_text: SAMPLE, received_at: WHEN });
      assert.equal(dup.status, 200, dup.text);
      assert.equal(dup.json.job_id, first.json.job_id);
      assert.equal(dup.json.duplicate, true);

      const assign = await api(srv.base, "POST", "/api/jobs/assign", {}, { "x-packout-job": first.json.job_id });
      assert.equal(assign.status, 200, assign.text);
      const afterAssign = await api(srv.base, "GET", "/api/confirmations", undefined, { "x-packout-job": first.json.job_id });
      assert.ok(afterAssign.json.confirmation_two_at, "confirmation two is sent only after assign");
      assert.equal(afterAssign.json.confirmation_three_at, null);

      const inspect = await api(srv.base, "POST", "/api/inspection/set", { at: "2026-11-29T14:00:00-06:00", contacted_by: "call" }, { "x-packout-job": first.json.job_id });
      assert.equal(inspect.status, 200, inspect.text);
      const afterThree = await api(srv.base, "GET", "/api/confirmations", undefined, { "x-packout-job": first.json.job_id });
      assert.ok(afterThree.json.confirmation_three_at, "confirmation three is sent only after contact and inspection are set");
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR4: a call or email job more than two hours without confirmation three is past SLA; a flagged text job is not, until the method is switched", async () => {
  const { evaluateSla } = await import("../server/intake-pipeline.ts");
  const callPast = evaluateSla({ method: "call", receivedAt: WHEN, now: LATER, confirmationThreeAt: null, slaClockStartedAt: WHEN });
  assert.equal(callPast.past_sla, true);
  const emailPast = evaluateSla({ method: "email", receivedAt: WHEN, now: LATER, confirmationThreeAt: null, slaClockStartedAt: WHEN });
  assert.equal(emailPast.past_sla, true);
  const textFlagged = evaluateSla({ method: "text", receivedAt: WHEN, now: LATER, confirmationThreeAt: null, slaClockStartedAt: null, flaggedText: true });
  assert.equal(textFlagged.past_sla, false);
  const textSwitched = evaluateSla({ method: "call", receivedAt: WHEN, now: LATER, confirmationThreeAt: null, slaClockStartedAt: WHEN, flaggedText: false });
  assert.equal(textSwitched.past_sla, true);
  const onTime = evaluateSla({ method: "call", receivedAt: WHEN, now: "2026-11-29T11:00:00.000-06:00", confirmationThreeAt: null, slaClockStartedAt: WHEN });
  assert.equal(onTime.past_sla, false);
});

test("PR4 HTTP: intake and the clock survive a process restart", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr4-restart-"));
  let jobId = "";
  let number = "";
  try {
    const first = await startServer(dir);
    try {
      const imported = await api(first.base, "POST", "/api/intake/import", { message_id: "msg-pr4-restart", raw_text: SAMPLE, received_at: WHEN });
      assert.equal(imported.status, 200, imported.text);
      jobId = imported.json.job_id;
      number = imported.json.human_job_number;
    } finally {
      await first.stop();
    }
    const second = await startServer(dir);
    try {
      const intake = await api(second.base, "GET", "/api/intake", undefined, { "x-packout-job": jobId });
      assert.equal(intake.status, 200, intake.text);
      assert.equal(intake.json.message_id, "msg-pr4-restart");
      const confirm = await api(second.base, "GET", "/api/confirmations", undefined, { "x-packout-job": jobId });
      assert.equal(confirm.json.human_job_number, number);
      assert.ok(confirm.json.confirmation_one_at);
      assert.equal(confirm.json.clock_started_at, WHEN);
    } finally {
      await second.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR4: a non-200 first-save probe does not count as hook installed", async () => {
  const { recordHookProbe, hookInstalled } = await import("../server/mail/zoho.ts");
  recordHookProbe(401);
  assert.equal(hookInstalled(), false);
  recordHookProbe(200);
  assert.equal(hookInstalled(), true);
});

test("PR4: Limited Data List (body omitted) is incomplete and does not invent fields", async () => {
  const { importAssignment } = await import("../server/intake-pipeline.ts");
  const result = importAssignment({ message_id: "msg-limited", html: "", raw_text: "", received_at: WHEN, now: new Date(WHEN) });
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.errors.join(" "), /incomplete|empty|limited/i);
});

test("PR4: webhook html is converted, and x-hook-signature is verified", async () => {
  const { verifyHookSignature, webhookPlainText } = await import("../server/mail/zoho.ts");
  const body = JSON.stringify({ html: labeledHtml(SAMPLE), summary: "assignment" });
  const sig = createHmac("sha256", SECRET).update(body).digest("hex");
  assert.equal(verifyHookSignature(body, sig, SECRET), true);
  assert.equal(verifyHookSignature(body, "deadbeef", SECRET), false);
  const plain = webhookPlainText({ html: labeledHtml(SAMPLE), summary: "assignment" });
  const parsed = parseAssignmentEmail(plain);
  assert.equal(parsed.ok, true);
});

test("PR4: the Mail API poll pages past 10 and the keep-warm route runs a poll before 200", { timeout: 60_000 }, async () => {
  const { pollMail, htmlToMessages } = await import("../server/mail/zoho.ts");
  const pages: { start: number; limit: number }[] = [];
  const messages = Array.from({ length: 11 }, (_, i) => ({
    messageId: `msg-poll-${i + 1}`,
    content: i === 10 ? labeledHtml(SAMPLE.replace("MOCK-CLM-2026-000417", "MOCK-CLM-2026-000418")) : labeledHtml(SAMPLE.replace("MOCK-CLM-2026-000417", `MOCK-CLM-2026-0004${String(10 + i).padStart(2, "0")}`)),
  }));
  const fetched = await pollMail({
    host: "mail.test.example",
    list: async (start: number, limit: number) => {
      pages.push({ start, limit });
      return { messages: messages.slice(start, start + limit), total: 11 };
    },
  });
  assert.ok(pages.some((p) => p.start >= 10), "poll must page past the default limit of 10");
  assert.equal(fetched.length, 11);
  const eleventh = fetched[10];
  assert.ok(eleventh, "the eleventh message must not be missed");
  const { htmlToPlainText } = await import("../server/mail/html-to-text.ts");
  const parsed = parseAssignmentEmail(htmlToPlainText(String(eleventh.content)));
  assert.equal(parsed.ok, true, "an HTML-only body must not be treated as empty labeled lines");

  const dir = await mkdtemp(join(tmpdir(), "packout-pr4-warm-"));
  const fixture = join(dir, "mail-fixture.json");
  const { writeFile } = await import("node:fs/promises");
  await writeFile(fixture, JSON.stringify({ messages }), "utf8");
  try {
    const srv = await startServer(dir, { PACKOUT_MAIL_FIXTURE: fixture, PACKOUT_ZOHO_MAIL_HOST: "mail.test.example" });
    try {
      const warm = await api(srv.base, "GET", "/api/keep-warm");
      assert.equal(warm.status, 200, warm.text);
      assert.equal(warm.json.polled, true);
      assert.ok((warm.json.imported ?? 0) >= 1, "keep-warm must run a poll before it returns 200");
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR4: a custom text does not complete confirmation three on the $0 path", async () => {
  const { canCompleteContactedStep } = await import("../server/intake-pipeline.ts");
  assert.equal(canCompleteContactedStep({ method: "text", channel: "text", smsUpgraded: false }), false);
  assert.equal(canCompleteContactedStep({ method: "call", channel: "call", smsUpgraded: false }), true);
  assert.equal(canCompleteContactedStep({ method: "email", channel: "email", smsUpgraded: false }), true);
});

test("PR4: the Mail API host is not hard-coded to mail.zoho.com", async () => {
  const zoho = await readFile(join(ROOT, "../server/mail/zoho.ts"), "utf8");
  assert.doesNotMatch(zoho, /https:\/\/mail\.zoho\.com/);
  assert.match(zoho, /PACKOUT_ZOHO_MAIL_HOST|mailApiHost/);
});
