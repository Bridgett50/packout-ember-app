// PR 2: real sign-in, roles, and company access. People sign in with a business
// email and a password or an emailed one-time code (the send is a stub until
// PR 4). Sessions are cookies the server issues. When PACKOUT_REQUIRE_AUTH is
// set, the server uses the session, not a browser-chosen role header, and a
// person in Company A cannot open Company B's jobs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { requiredPerm } from "../server/rbac.ts";

const WHEN = "2026-11-29T19:40:00.000-06:00";
const JSON_HDR = { "content-type": "application/json" };
const OWNER_A = {
  email: "owner-a@lovinggrace.example",
  password: "correct-horse-battery",
  name: "Owner A (MOCK)",
  company_name: "Loving Grace A (MOCK)",
};
const OWNER_B = {
  email: "owner-b@harborlane.example",
  password: "battery-correct-horse",
  name: "Owner B (MOCK)",
  company_name: "Harbor Lane B (MOCK)",
};
const CREW_A = {
  email: "crew-a@lovinggrace.example",
  password: "crew-password-ok",
  name: "Crew A (MOCK)",
  role: "Crew",
};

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

async function waitForStatus(base: string, child: ChildProcess, timeoutMs = 20_000): Promise<void> {
  const start = Date.now();
  let last = "";
  while (Date.now() - start < timeoutMs) {
    if (child.exitCode != null) throw new Error(`Server exited early (${child.exitCode}): ${last}`);
    try {
      const res = await fetch(`${base}/api/status`);
      if (res.ok) return;
      last = await res.text();
    } catch (e) {
      last = (e as Error).message;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Server did not become ready: ${last}`);
}

async function startServer(dir: string, extraEnv: Record<string, string> = {}): Promise<{ base: string; child: ChildProcess; stop: () => Promise<void> }> {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["server/server.ts"], {
    cwd: join(import.meta.dirname, ".."),
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      APP_MODE: "replay",
      EMBER_LIVE_ENABLED: "no",
      PACKOUT_DATA_DIR: dir,
      PACKOUT_REQUIRE_AUTH: "yes",
      PACKOUT_RETURN_DEV_CODE: "yes",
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
  try {
    await waitForStatus(base, child);
  } catch (e) {
    await stop();
    throw new Error(`${(e as Error).message}\n${log}`);
  }
  return { base, child, stop };
}

function cookieFrom(headers: Headers): string {
  const raw = headers.get("set-cookie") ?? "";
  return raw.split(";").map((p) => p.trim()).find((p) => p.startsWith("pe_auth=")) ?? "";
}

async function api(base: string, method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<{ status: number; json: any; text: string; headers: Headers; cookie: string }> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...JSON_HDR, ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text, headers: res.headers, cookie: cookieFrom(res.headers) };
}

function sess(cookie: string, extra: Record<string, string> = {}): Record<string, string> {
  return { cookie, ...extra };
}

test("PR2: requiredPerm treats discard approval like other item approvals", () => {
  assert.equal(requiredPerm("/api/discard/approve", "POST"), "approve_items");
  assert.equal(requiredPerm("/api/review/line-1/approve", "POST"), "approve_items");
  assert.equal(requiredPerm("/api/pack/box/BOX-1/approve", "POST"), "approve_items");
  assert.equal(requiredPerm("/api/share", "POST"), "send_packages");
});

test("PR2: the browser cannot switch the acting role once a server session exists", async () => {
  const src = await readFile(join(import.meta.dirname, "../web/src/access-headers.ts"), "utf8");
  assert.match(src, /packout\.auth\.session|\/api\/auth\/me/);
  assert.match(src, /signedIn|sessionActive|auth session/i);
  const admin = await readFile(join(import.meta.dirname, "../web/src/launch/screens/Admin.tsx"), "utf8");
  assert.match(admin, /server[- ]issued session|cannot switch roles|hosted sign-in/i);
});

test("PR2 HTTP: sign-in, /api/auth/me, and sign-out", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr2-auth-"));
  try {
    const srv = await startServer(dir);
    try {
      const registered = await api(srv.base, "POST", "/api/auth/register", OWNER_A);
      assert.equal(registered.status, 200, registered.text);
      assert.equal(registered.json.email, OWNER_A.email);
      assert.equal(registered.json.role, "Owner");
      assert.match(String(registered.json.company_id ?? ""), /\S/);
      assert.match(registered.cookie, /^pe_auth=/);

      const me = await api(srv.base, "GET", "/api/auth/me", undefined, sess(registered.cookie));
      assert.equal(me.status, 200, me.text);
      assert.equal(me.json.email, OWNER_A.email);
      assert.equal(me.json.role, "Owner");
      assert.equal(me.json.company_id, registered.json.company_id);

      const out = await api(srv.base, "POST", "/api/auth/logout", {}, sess(registered.cookie));
      assert.equal(out.status, 200, out.text);
      const after = await api(srv.base, "GET", "/api/auth/me", undefined, sess(registered.cookie));
      assert.equal(after.status, 401, after.text);

      const login = await api(srv.base, "POST", "/api/auth/login", { email: OWNER_A.email, password: OWNER_A.password });
      assert.equal(login.status, 200, login.text);
      assert.match(login.cookie, /^pe_auth=/);
      const me2 = await api(srv.base, "GET", "/api/auth/me", undefined, sess(login.cookie));
      assert.equal(me2.json.email, OWNER_A.email);

      const bad = await api(srv.base, "POST", "/api/auth/login", { email: OWNER_A.email, password: "wrong-password-no" });
      assert.equal(bad.status, 401, bad.text);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR2 HTTP: an emailed one-time code can sign in (send is stubbed)", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr2-otp-"));
  try {
    const srv = await startServer(dir);
    try {
      const registered = await api(srv.base, "POST", "/api/auth/register", OWNER_A);
      assert.equal(registered.status, 200, registered.text);
      await api(srv.base, "POST", "/api/auth/logout", {}, sess(registered.cookie));

      const requested = await api(srv.base, "POST", "/api/auth/request-otp", { email: OWNER_A.email });
      assert.equal(requested.status, 200, requested.text);
      const code = String(requested.json.dev_code ?? "");
      assert.match(code, /^\d{6}$/, "replay stub must return the one-time code so tests can verify without a mailer");

      const verified = await api(srv.base, "POST", "/api/auth/verify-otp", { email: OWNER_A.email, code });
      assert.equal(verified.status, 200, verified.text);
      assert.match(verified.cookie, /^pe_auth=/);
      const me = await api(srv.base, "GET", "/api/auth/me", undefined, sess(verified.cookie));
      assert.equal(me.json.email, OWNER_A.email);

      const reuse = await api(srv.base, "POST", "/api/auth/verify-otp", { email: OWNER_A.email, code });
      assert.equal(reuse.status, 401, reuse.text);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR2 HTTP: an expired session is refused", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr2-exp-"));
  try {
    const srv = await startServer(dir, { PACKOUT_AUTH_SESSION_TTL_SECONDS: "1" });
    try {
      const registered = await api(srv.base, "POST", "/api/auth/register", OWNER_A);
      assert.equal(registered.status, 200, registered.text);
      await new Promise((r) => setTimeout(r, 1600));
      const me = await api(srv.base, "GET", "/api/auth/me", undefined, sess(registered.cookie));
      assert.equal(me.status, 401, me.text);
      const job = await api(srv.base, "POST", "/api/jobs", { name: "Expired session job (MOCK)", id: "job-pr2-expired" }, sess(registered.cookie));
      assert.equal(job.status, 401, job.text);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR2 HTTP: Crew is refused on review approve, pack approve, discard approve, and share; Owner is allowed", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr2-crew-"));
  const jobId = "job-pr2-roles";
  try {
    const srv = await startServer(dir);
    try {
      const owner = await api(srv.base, "POST", "/api/auth/register", OWNER_A);
      assert.equal(owner.status, 200, owner.text);
      const ownerSess = sess(owner.cookie);

      const created = await api(srv.base, "POST", "/api/jobs", { name: "Role check job (MOCK)", id: jobId }, ownerSess);
      assert.equal(created.status, 200, created.text);

      const invited = await api(srv.base, "POST", "/api/auth/members", CREW_A, ownerSess);
      assert.equal(invited.status, 200, invited.text);
      assert.equal(invited.json.role, "Crew");

      const crewLogin = await api(srv.base, "POST", "/api/auth/login", { email: CREW_A.email, password: CREW_A.password });
      assert.equal(crewLogin.status, 200, crewLogin.text);
      const crewSess = sess(crewLogin.cookie, { "x-packout-job": jobId });
      const ownerJob = sess(owner.cookie, { "x-packout-job": jobId });

      const line = await api(srv.base, "POST", "/api/inventory/lines", {
        line_id: "line-pr2-1",
        body: { id: "line-pr2-1", description: "Floor lamp (MOCK)", category: "Lamps", qty: 1, room: "Living room", needs_review: true, status: "draft" },
      }, ownerJob);
      assert.equal(line.status, 200, line.text);

      const review = await api(srv.base, "GET", "/api/review", undefined, ownerJob);
      assert.equal(review.status, 200, review.text);
      const reviewToken = review.json.reviewToken;
      const ownerReview = { ...ownerJob, cookie: [owner.cookie, String(review.headers.get("set-cookie") ?? "").split(";")[0]].filter(Boolean).join("; ") };
      const shown = await api(srv.base, "POST", "/api/review/shown", { id: "line-pr2-1", reviewToken }, ownerReview);
      assert.equal(shown.status, 200, shown.text);

      const crewReviewGet = await api(srv.base, "GET", "/api/review", undefined, crewSess);
      const crewToken = crewReviewGet.json?.reviewToken ?? reviewToken;
      const crewCookie = [crewLogin.cookie, String(crewReviewGet.headers.get("set-cookie") ?? "").split(";")[0]].filter(Boolean).join("; ");
      const crewReview = { ...crewSess, cookie: crewCookie };
      await api(srv.base, "POST", "/api/review/shown", { id: "line-pr2-1", reviewToken: crewToken }, crewReview);

      const crewApprove = await api(srv.base, "POST", "/api/review/line-pr2-1/approve", { reviewToken: crewToken }, { ...crewReview, "x-packout-role": "Owner", "x-packout-rbac": "true" });
      assert.equal(crewApprove.status, 403, crewApprove.text);
      assert.match(crewApprove.text, /Crew/i);

      const ownerApprove = await api(srv.base, "POST", "/api/review/line-pr2-1/approve", { reviewToken }, ownerReview);
      assert.equal(ownerApprove.status, 200, ownerApprove.text);

      const crewShare = await api(srv.base, "POST", "/api/share", { reviewToken: crewToken }, crewReview);
      assert.equal(crewShare.status, 403, crewShare.text);

      const ownerShare = await api(srv.base, "POST", "/api/share", { reviewToken }, ownerReview);
      assert.equal(ownerShare.status, 200, ownerShare.text);

      const crewPack = await api(srv.base, "POST", "/api/pack/box/BOX-1/approve", { reviewToken: crewToken }, crewReview);
      assert.equal(crewPack.status, 403, crewPack.text);

      const crewDiscard = await api(srv.base, "POST", "/api/discard/approve", { reviewToken: crewToken, item_id: "line-pr2-1" }, crewReview);
      assert.equal(crewDiscard.status, 403, crewDiscard.text);

      const ownerDiscard = await api(srv.base, "POST", "/api/discard/approve", { reviewToken, item_id: "line-pr2-1" }, ownerReview);
      assert.ok(ownerDiscard.status === 200 || ownerDiscard.status === 409, ownerDiscard.text);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR2 HTTP: a person in Company A cannot open Company B's jobs, even with a spoofed role header", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr2-co-"));
  try {
    const srv = await startServer(dir);
    try {
      const a = await api(srv.base, "POST", "/api/auth/register", OWNER_A);
      assert.equal(a.status, 200, a.text);
      const job = await api(srv.base, "POST", "/api/jobs", { name: "Company A job (MOCK)", id: "job-pr2-co-a" }, sess(a.cookie));
      assert.equal(job.status, 200, job.text);

      const b = await api(srv.base, "POST", "/api/auth/register", OWNER_B);
      assert.equal(b.status, 200, b.text);
      assert.notEqual(b.json.company_id, a.json.company_id);

      const spoof = sess(b.cookie, { "x-packout-job": "job-pr2-co-a", "x-packout-role": "Owner", "x-packout-rbac": "true" });
      const claim = await api(srv.base, "GET", "/api/claim", undefined, spoof);
      assert.ok(claim.status === 403 || claim.status === 404, claim.text);
      const intake = await api(srv.base, "POST", "/api/intake", {
        id: "intake-pr2-x",
        message_id: "msg-pr2-x",
        received_at: WHEN,
        raw_text: "Sample (MOCK)",
        parsed: {},
      }, spoof);
      assert.ok(intake.status === 403 || intake.status === 404, intake.text);

      const own = await api(srv.base, "GET", "/api/claim", undefined, sess(a.cookie, { "x-packout-job": "job-pr2-co-a" }));
      assert.equal(own.status, 200, own.text);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR2 HTTP: a password sign-in still works after a process restart", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr2-restart-"));
  try {
    const first = await startServer(dir);
    try {
      const registered = await api(first.base, "POST", "/api/auth/register", OWNER_A);
      assert.equal(registered.status, 200, registered.text);
      const job = await api(first.base, "POST", "/api/jobs", { name: "Restart auth job (MOCK)", id: "job-pr2-restart" }, sess(registered.cookie));
      assert.equal(job.status, 200, job.text);
    } finally {
      await first.stop();
    }
    const second = await startServer(dir);
    try {
      const login = await api(second.base, "POST", "/api/auth/login", { email: OWNER_A.email, password: OWNER_A.password });
      assert.equal(login.status, 200, login.text);
      const me = await api(second.base, "GET", "/api/auth/me", undefined, sess(login.cookie));
      assert.equal(me.json.email, OWNER_A.email);
      const claim = await api(second.base, "GET", "/api/claim", undefined, sess(login.cookie, { "x-packout-job": "job-pr2-restart" }));
      assert.equal(claim.status, 200, claim.text);
    } finally {
      await second.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR2: replay without PACKOUT_REQUIRE_AUTH still uses the browser role header", async () => {
  const { handle } = await import("../server/server.ts");
  const { OWNER_ROLE_HDR } = await import("./owner-headers.ts");
  const created = handle("POST", "/api/jobs", JSON.stringify({ name: "Replay header job (MOCK)", id: "job-pr2-replay" }), { "content-type": "application/json", ...OWNER_ROLE_HDR });
  assert.equal(created.status, 200, String(created.body));
});
