// Cursor 6/10 stack review: failing tests for the six blockers and the notes.
// No live mailbox, no live Square, no .env file, $0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import sharp from "sharp";
import { REQUIRED_EXTERIOR_STILLS } from "../web/src/exterior-stills.ts";

const ROOT = dirname(fileURLToPath(import.meta.url));
const ops = JSON.parse(readFileSync(join(ROOT, "../data/fixtures/ops.json"), "utf8"));
const SAMPLE = ops.intake.raw_email as string;
const WHEN = "2026-11-29T10:00:00.000-06:00";
const ROLE = { "content-type": "application/json", "x-packout-role": "Owner", "x-packout-rbac": "true", "x-packout-actor": "owner@example.test" };
const SIGNERS = [
  { id: "sig-insured", role: "insured", name: "Alex Rivera (MOCK)", signed_at: "2026-11-29T11:00:00.000-06:00", signature: "AR" },
  { id: "sig-rep", role: "representative", name: "Pat Lee (MOCK)", signed_at: "2026-11-29T11:05:00.000-06:00", signature: "PL" },
];
const HOOK_SECRET = "test-hook-secret-not-real";
const LOVING_GRACE_COMPANY_ID = "co-loving-grace";
const OWNER_EMAIL = "bridgettsanders50@lovinggracetechnologies.com";
const OWNER_PASSWORD = "correct-horse-battery";
const OWNER = {
  email: OWNER_EMAIL,
  password: OWNER_PASSWORD,
  name: "Bridgett Sanders (MOCK)",
  company_name: "Loving Grace Technologies (MOCK)",
};
const MAIL_ACCOUNT_ID = "111111111";
const MAIL_FOLDER_ID = "9000000002014";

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

function cookieFrom(headers: Headers, name: string): string {
  const raw = headers.get("set-cookie") ?? "";
  return raw.split(",").flatMap((c) => c.split(";")).map((p) => p.trim()).find((p) => p.startsWith(`${name}=`)) ?? "";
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
  return {
    status: res.status,
    json,
    text,
    headers: res.headers,
    authCookie: cookieFrom(res.headers, "pe_auth"),
    reviewCookie: cookieFrom(res.headers, "pe_session"),
  };
}

function signoff(signer: string, role: string) {
  return { status: "signed", signer, signed_at: WHEN, method: "MOCK SignaturePad", role };
}

async function tinyJpeg(): Promise<Buffer> {
  return sharp({ create: { width: 32, height: 24, channels: 3, background: { r: 80, g: 40, b: 20 } } }).jpeg({ quality: 80 }).toBuffer();
}

async function largeJpegAtLeast(minBytes: number): Promise<Buffer> {
  let width = 2800;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const height = width;
    const raw = Buffer.alloc(width * height * 3);
    for (let i = 0; i < raw.length; i += 1) raw[i] = (i * 31 + (i >> 8)) & 255;
    const buf = await sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
    if (buf.length >= minBytes) return buf;
    width += 600;
  }
  throw new Error(`Could not build a JPEG of at least ${minBytes} bytes`);
}

async function completeExterior(base: string, jobId: string, cookie?: string): Promise<void> {
  const hdr: Record<string, string> = { "x-packout-job": jobId };
  if (cookie) hdr.cookie = cookie;
  for (const still of REQUIRED_EXTERIOR_STILLS) {
    assert.equal((await api(base, "POST", "/api/job/exterior/photo", {
      photo_type: still.type, photo: still.photo, captured_at: WHEN, notes: "Licensed CC BY 2.0 stand-in still (MOCK).",
    }, hdr)).status, 200);
  }
  assert.equal((await api(base, "POST", "/api/job/exterior/confirm-address", {
    confirmed_by: "owner@example.test", confirmed_at: WHEN, notes: "Address confirmed against the fictional claim record (MOCK). GPS is fictional.",
  }, hdr)).status, 200);
}

async function startMailApi(messages: { messageId: string; html: string }[]): Promise<{ base: string; stop: () => Promise<void>; pages: { start: number; limit: number }[]; contentIds: string[] }> {
  const pages: { start: number; limit: number }[] = [];
  const contentIds: string[] = [];
  const port = await freePort();
  const server = createHttpServer((req, res) => {
    const auth = String(req.headers.authorization ?? "");
    if (auth !== "Zoho-oauthtoken mail-token-test") {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const viewPath = `/api/accounts/${MAIL_ACCOUNT_ID}/messages/view`;
    const contentMatch = url.pathname.match(/^\/api\/accounts\/([^/]+)\/folders\/([^/]+)\/messages\/([^/]+)\/content$/);
    if (req.method === "GET" && url.pathname === viewPath) {
      const start = Number(url.searchParams.get("start") ?? 1);
      const limit = Number(url.searchParams.get("limit") ?? 10);
      pages.push({ start, limit });
      const from = Math.max(0, start - 1);
      const slice = messages.slice(from, from + limit).map((m) => ({ messageId: m.messageId, folderId: MAIL_FOLDER_ID }));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: { code: 200, description: "success" }, data: slice }));
      return;
    }
    if (req.method === "GET" && contentMatch) {
      const messageId = contentMatch[3];
      contentIds.push(messageId);
      const found = messages.find((m) => m.messageId === messageId);
      if (!found) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "unknown message" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: { code: 200, description: "success" }, data: { messageId, content: found.html } }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    base: `http://127.0.0.1:${port}`,
    pages,
    contentIds,
    stop: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

test("blocker 1 HTTP: the invoice, CPaaS send log, and Square payment record survive a process restart", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-stack-inv-"));
  try {
    const first = await startServer(dir);
    let jobId = "";
    let total = 0;
    try {
      const created = await api(first.base, "POST", "/api/jobs", { name: "Invoice persist (MOCK)", job_type: "not_insurance" });
      assert.equal(created.status, 200, created.text);
      jobId = String(created.json.id);
      const hdr = { "x-packout-job": jobId };
      assert.equal((await api(first.base, "POST", "/api/direct-pay/waiver", {
        decided_by: "owner@example.test", decided_at: WHEN, reason: "Cash job, not an insurance claim (MOCK).",
      }, hdr)).status, 200);
      const draft = await api(first.base, "POST", "/api/invoice/draft", {
        usage: [
          { lineId: "mat-box-md", qty: 2 },
          { lineId: "st-vault", qty: 3 },
          { lineId: "lab-packback", qty: 1 },
        ],
        insurer: "",
        insured: "Jordan Ellery (MOCK)",
      }, hdr);
      assert.equal(draft.status, 200, draft.text);
      total = Number(draft.json.total_cents);
      const sent = await api(first.base, "POST", "/api/invoice/send", { to: "payer@example.test" }, hdr);
      assert.equal(sent.status, 200, sent.text);
      const pay = await api(first.base, "POST", "/api/invoice/pay", { method: "square_sandbox" }, hdr);
      assert.equal(pay.status, 200, pay.text);
    } finally {
      await first.stop();
    }
    const second = await startServer(dir);
    try {
      const read = await api(second.base, "GET", "/api/invoice", undefined, { "x-packout-job": jobId });
      assert.equal(read.status, 200, read.text);
      assert.equal(read.json.total_cents, total);
      assert.equal(read.json.sent?.to, "payer@example.test");
      assert.match(String(read.json.sent?.channel ?? ""), /cpaas|zoho/i);
      assert.equal(read.json.payment?.ok, true);
      assert.equal(read.json.payment?.sandbox, true);
      assert.notEqual(read.json.payment?.live, true);
    } finally {
      await second.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("blocker 2 HTTP: a 10+ MB phone photo reaches ingest, and an oversize body is refused clearly", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-stack-photo-"));
  try {
    const srv = await startServer(dir);
    try {
      const created = await api(srv.base, "POST", "/api/jobs", { name: "Large photo (MOCK)", rooms_in_scope: ["Kitchen"] });
      assert.equal(created.status, 200, created.text);
      const jobId = String(created.json.id);
      await completeExterior(srv.base, jobId);
      const hdr = { "x-packout-job": jobId };
      const photo = await largeJpegAtLeast(10 * 1024 * 1024);
      assert.ok(photo.length >= 10 * 1024 * 1024, `expected a 10+ MB JPEG, got ${photo.length}`);
      const uploaded = await api(srv.base, "POST", "/api/job/photos", {
        kind: "room",
        room: "Kitchen",
        captured_at: WHEN,
        content_type: "image/jpeg",
        filename: "phone-photo.jpg",
        data_base64: photo.toString("base64"),
      }, hdr);
      assert.equal(uploaded.status, 200, uploaded.text);
      assert.ok(uploaded.json.id, uploaded.text);

      const oversize = "A".repeat(30 * 1024 * 1024);
      let over: { status: number; text: string };
      try {
        const res = await fetch(`${srv.base}/api/job/photos`, {
          method: "POST",
          headers: { ...ROLE, "x-packout-job": jobId },
          body: JSON.stringify({
            kind: "room",
            room: "Kitchen",
            captured_at: WHEN,
            content_type: "image/jpeg",
            filename: "too-big.jpg",
            data_base64: oversize,
          }),
        });
        over = { status: res.status, text: await res.text() };
      } catch (e) {
        over = { status: 0, text: (e as Error).message };
      }
      assert.equal(over.status, 413, over.text);
      assert.match(over.text, /too large|too big|over \d+ ?MB/i);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("blocker 3 HTTP: keep-warm polls a fake Mail API (paged, HTML to text) and does not fake polled when mail is not configured", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-stack-mail-"));
  try {
    const bare = await startServer(dir);
    try {
      const warm = await api(bare.base, "GET", "/api/keep-warm");
      assert.equal(warm.status, 200, warm.text);
      assert.equal(warm.json.mail_not_configured, true);
      assert.notEqual(warm.json.polled, true);
    } finally {
      await bare.stop();
    }

    const messages = Array.from({ length: 11 }, (_, i) => {
      const claim = i === 10 ? "MOCK-CLM-2026-000418" : `MOCK-CLM-2026-0004${String(10 + i).padStart(2, "0")}`;
      const text = SAMPLE.replace("MOCK-CLM-2026-000417", claim);
      const html = text.split("\n").map((line) => `<p>${line}</p>`).join("");
      return { messageId: `msg-stack-mail-${i + 1}`, html };
    });
    const mail = await startMailApi(messages);
    try {
      const srv = await startServer(dir, {
        PACKOUT_MAIL_API_BASE: mail.base,
        PACKOUT_ZOHO_MAIL_HOST: "mail.test.example",
        PACKOUT_ZOHO_MAIL_TOKEN: "mail-token-test",
        PACKOUT_ZOHO_MAIL_ACCOUNT_ID: MAIL_ACCOUNT_ID,
      });
      try {
        const warm = await api(srv.base, "GET", "/api/keep-warm");
        assert.equal(warm.status, 200, warm.text);
        assert.equal(warm.json.polled, true);
        assert.equal(warm.json.mail_not_configured, undefined);
        assert.ok((warm.json.imported ?? 0) >= 1, warm.text);
        assert.ok(mail.pages.some((p) => p.start >= 10), `poll must page past 10 on the Zoho view URL, pages=${JSON.stringify(mail.pages)}`);
        assert.equal(mail.pages[0]?.start, 1, "Zoho list start is 1-based");
        assert.ok(mail.contentIds.length >= 1, "keep-warm must fetch each message body from the content URL");
        const zohoSrc = await readFile(join(ROOT, "../server/mail/zoho.ts"), "utf8");
        assert.match(zohoSrc, /https:\/\/www\.zoho\.com\/mail\/help\/api\/get-emails-list\.html/);
        assert.match(zohoSrc, /https:\/\/www\.zoho\.com\/mail\/help\/api\/get-email-content\.html/);
        assert.match(zohoSrc, /\/api\/accounts\/\{accountId\}\/messages\/view/);
        assert.match(zohoSrc, /\/api\/accounts\/\{accountId\}\/folders\/\{folderId\}\/messages\/\{messageId\}\/content/);
      } finally {
        await srv.stop();
      }
    } finally {
      await mail.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("blocker 4: Zoho x-hook-signature is verified as base64 HMAC-SHA256, not hex", async () => {
  const { verifyHookSignature } = await import("../server/mail/zoho.ts");
  const body = JSON.stringify({ html: "<p>assignment</p>", messageId: "msg-sig-1" });
  const b64 = createHmac("sha256", HOOK_SECRET).update(body).digest("base64");
  const hex = createHmac("sha256", HOOK_SECRET).update(body).digest("hex");
  assert.equal(verifyHookSignature(body, b64, HOOK_SECRET), true);
  assert.equal(verifyHookSignature(body, hex, HOOK_SECRET), false);
  assert.equal(verifyHookSignature(body, "deadbeef", HOOK_SECRET), false);
  const src = await readFile(join(ROOT, "../server/mail/zoho.ts"), "utf8");
  assert.match(src, /https:\/\/www\.zoho\.com\/mail\/help\/dev-platform\/webhook\.html/);
  assert.match(src, /base 64 digest of an HMAC SHA256 hash|digest\(["']base64["']\)/s);
});

test("blocker 5 HTTP: imported jobs carry the Loving Grace company id, and a job with no company is refused to a signed-in user", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-stack-co-"));
  try {
    const first = await startServer(dir);
    let importedId = "";
    let orphanId = "";
    try {
      const imported = await api(first.base, "POST", "/api/intake/import", { message_id: "msg-stack-co-1", raw_text: SAMPLE, received_at: WHEN });
      assert.equal(imported.status, 200, imported.text);
      importedId = String(imported.json.job_id);
      assert.equal(imported.json.company_id, LOVING_GRACE_COMPANY_ID);
      const orphan = await api(first.base, "POST", "/api/jobs", { name: "Orphan job (MOCK)" });
      assert.equal(orphan.status, 200, orphan.text);
      orphanId = String(orphan.json.id);
      assert.ok(!orphan.json.companyId && !orphan.json.company_id);
    } finally {
      await first.stop();
    }

    const second = await startServer(dir, { PACKOUT_REQUIRE_AUTH: "yes", PACKOUT_RETURN_DEV_CODE: "yes" });
    try {
      const registered = await api(second.base, "POST", "/api/auth/register", {
        email: "owner-stack@lovinggrace.example",
        password: "correct-horse-battery",
        name: "Owner Stack (MOCK)",
        company_name: "Harbor Lane Stack (MOCK)",
      });
      assert.equal(registered.status, 200, registered.text);
      const cookie = registered.authCookie;
      assert.match(cookie, /^pe_auth=/);
      const blocked = await api(second.base, "GET", "/api/run", undefined, { cookie, "x-packout-job": orphanId });
      assert.equal(blocked.status, 404, blocked.text);
      assert.match(blocked.text, /unknown job|no company|company/i);
    } finally {
      await second.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("blocker 6: dev_code is returned only with an explicit test-only flag and no database URL", { timeout: 60_000 }, async () => {
  const { shouldReturnDevCode } = await import("../server/persist/auth-routes.ts");
  assert.equal(shouldReturnDevCode({ APP_MODE: "replay" }), false);
  assert.equal(shouldReturnDevCode({ APP_MODE: "replay", PACKOUT_RETURN_DEV_CODE: "yes" }), true);
  assert.equal(shouldReturnDevCode({ PACKOUT_RETURN_DEV_CODE: "yes", PACKOUT_DATABASE_URL: "postgres://example/db" }), false);
  const yaml = await readFile(join(ROOT, "../render.yaml"), "utf8");
  assert.match(yaml, /^\s*plan:\s*free\s*$/m);
  assert.match(yaml, /PACKOUT_REQUIRE_AUTH/);
  assert.doesNotMatch(yaml, /APP_MODE:\s*\n\s*value:\s*replay/);

  const dir = await mkdtemp(join(tmpdir(), "packout-stack-devcode-"));
  try {
    const hidden = await startServer(dir, { APP_MODE: "replay" });
    try {
      await api(hidden.base, "POST", "/api/auth/register", {
        email: "otp-stack@lovinggrace.example",
        password: "correct-horse-battery",
        name: "OTP Stack (MOCK)",
        company_name: "OTP Stack Co (MOCK)",
      });
      const requested = await api(hidden.base, "POST", "/api/auth/request-otp", { email: "otp-stack@lovinggrace.example" });
      assert.equal(requested.status, 200, requested.text);
      assert.equal(requested.json.dev_code, undefined);
      assert.equal("dev_code" in (requested.json ?? {}), false);
    } finally {
      await hidden.stop();
    }

    const shown = await startServer(dir, { PACKOUT_RETURN_DEV_CODE: "yes" });
    try {
      const requested = await api(shown.base, "POST", "/api/auth/request-otp", { email: "otp-stack@lovinggrace.example" });
      assert.equal(requested.status, 200, requested.text);
      assert.match(String(requested.json.dev_code ?? ""), /^\d{6}$/);
    } finally {
      await shown.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("note HTTP: a review session cookie still works after a process restart", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-stack-review-"));
  try {
    const first = await startServer(dir);
    let jobId = "";
    let cookie = "";
    let token = "";
    try {
      const created = await api(first.base, "POST", "/api/jobs", { name: "Review session (MOCK)", rooms_in_scope: ["Kitchen"] });
      assert.equal(created.status, 200, created.text);
      jobId = String(created.json.id);
      await completeExterior(first.base, jobId);
      const jpeg = await tinyJpeg();
      const hdr = { "x-packout-job": jobId };
      assert.equal((await api(first.base, "POST", "/api/job/photos", {
        kind: "room", room: "Kitchen", captured_at: WHEN, content_type: "image/jpeg", filename: "kitchen.jpg", data_base64: jpeg.toString("base64"),
      }, hdr)).status, 200);
      const ran = await api(first.base, "POST", "/api/run/inventory", {}, hdr);
      assert.equal(ran.status, 200, ran.text);
      const review = await api(first.base, "GET", "/api/review", undefined, hdr);
      assert.equal(review.status, 200, review.text);
      cookie = review.reviewCookie;
      token = String(review.json.reviewToken ?? "");
      assert.match(cookie, /^pe_session=/);
      assert.match(token, /\S/);
    } finally {
      await first.stop();
    }
    const second = await startServer(dir);
    try {
      const review = await api(second.base, "GET", "/api/review", undefined, { "x-packout-job": jobId, cookie });
      assert.equal(review.status, 200, review.text);
      assert.equal(String(review.json.reviewToken ?? ""), token);
    } finally {
      await second.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("blocker HTTP: the configured owner email joins co-loving-grace and can open an imported job; a different email cannot", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-stack-owner-"));
  try {
    const srv = await startServer(dir, {
      PACKOUT_REQUIRE_AUTH: "yes",
      PACKOUT_OWNER_EMAIL: OWNER_EMAIL,
    });
    try {
      const owner = await api(srv.base, "POST", "/api/auth/register", OWNER);
      assert.equal(owner.status, 200, owner.text);
      assert.equal(owner.json.company_id, LOVING_GRACE_COMPANY_ID);
      const ownerCookie = owner.authCookie;
      const imported = await api(srv.base, "POST", "/api/intake/import", { message_id: "msg-owner-1", raw_text: SAMPLE, received_at: WHEN }, { cookie: ownerCookie });
      assert.equal(imported.status, 200, imported.text);
      const jobId = String(imported.json.job_id);
      const listed = await api(srv.base, "GET", "/api/jobs", undefined, { cookie: ownerCookie });
      assert.equal(listed.status, 200, listed.text);
      assert.deepEqual(listed.json.jobs.map((job: { id: string }) => job.id), [jobId]);
      assert.equal(listed.json.jobs[0].humanJobNumber, imported.json.human_job_number);
      assert.equal((await api(srv.base, "GET", "/api/jobs")).status, 401);
      const opened = await api(srv.base, "GET", "/api/run", undefined, { cookie: ownerCookie, "x-packout-job": jobId });
      assert.equal(opened.status, 200, opened.text);

      const other = await api(srv.base, "POST", "/api/auth/register", {
        email: "other-owner@harborlane.example",
        password: "battery-correct-horse",
        name: "Other Owner (MOCK)",
        company_name: "Harbor Lane (MOCK)",
      });
      assert.equal(other.status, 200, other.text);
      assert.notEqual(other.json.company_id, LOVING_GRACE_COMPANY_ID);
      const otherJobs = await api(srv.base, "GET", "/api/jobs", undefined, { cookie: other.authCookie, "x-packout-job": jobId });
      assert.equal(otherJobs.status, 200, otherJobs.text);
      assert.deepEqual(otherJobs.json.jobs, []);
      const blocked = await api(srv.base, "GET", "/api/run", undefined, { cookie: other.authCookie, "x-packout-job": jobId });
      assert.equal(blocked.status, 404, blocked.text);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("private mode protects configured owner provisioning and refuses simulated inventory", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-private-bootstrap-"));
  const bootstrap = "test-only-bootstrap-not-a-real-secret";
  try {
    const srv = await startServer(dir, {
      APP_MODE: "private",
      PACKOUT_REQUIRE_AUTH: "yes",
      PACKOUT_OWNER_EMAIL: OWNER_EMAIL,
      PACKOUT_OWNER_BOOTSTRAP_TOKEN: bootstrap,
    });
    try {
      const status = await api(srv.base, "GET", "/api/status");
      assert.equal(status.json.authRequired, true);
      assert.equal(status.json.inventoryReplayEnabled, false);
      assert.equal((await api(srv.base, "POST", "/api/auth/register", OWNER)).status, 403);
      const owner = await api(srv.base, "POST", "/api/auth/register", OWNER, { "x-packout-owner-bootstrap": bootstrap });
      assert.equal(owner.status, 200, owner.text);
      const created = await api(srv.base, "POST", "/api/jobs", { name: "Private test job (MOCK)" }, { cookie: owner.authCookie });
      assert.equal(created.status, 200, created.text);
      const result = await api(srv.base, "POST", "/api/run/inventory", {}, { cookie: owner.authCookie, "x-packout-job": created.json.id });
      assert.equal(result.status, 409, result.text);
      assert.match(result.text, /only in local replay/);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("note HTTP: rooms come from the assignment email or an Owner sets them; a room not in scope is refused", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-stack-rooms-"));
  const withRooms = `${SAMPLE.trim()}\nRooms in scope: Living room, Dining room\n`;
  try {
    const srv = await startServer(dir);
    try {
      const parsedImport = await api(srv.base, "POST", "/api/intake/import", { message_id: "msg-rooms-1", raw_text: withRooms, received_at: WHEN });
      assert.equal(parsedImport.status, 200, parsedImport.text);
      assert.deepEqual(parsedImport.json.rooms_in_scope, ["Living room", "Dining room"]);
      assert.equal(parsedImport.json.needs_rooms, false);
      const parsedId = String(parsedImport.json.job_id);
      await completeExterior(srv.base, parsedId);
      const jpeg = await tinyJpeg();
      const hdr = { "x-packout-job": parsedId };
      const refused = await api(srv.base, "POST", "/api/job/photos", {
        kind: "room", room: "Kitchen", captured_at: WHEN, content_type: "image/jpeg", filename: "kitchen.jpg", data_base64: jpeg.toString("base64"),
      }, hdr);
      assert.ok(refused.status >= 400, refused.text);
      assert.match(refused.text, /not in scope|needs rooms/i);
      const ok = await api(srv.base, "POST", "/api/job/photos", {
        kind: "room", room: "Living room", captured_at: WHEN, content_type: "image/jpeg", filename: "living.jpg", data_base64: jpeg.toString("base64"),
      }, hdr);
      assert.equal(ok.status, 200, ok.text);

      const empty = await api(srv.base, "POST", "/api/intake/import", { message_id: "msg-rooms-2", raw_text: SAMPLE, received_at: WHEN });
      assert.equal(empty.status, 200, empty.text);
      assert.deepEqual(empty.json.rooms_in_scope ?? [], []);
      assert.equal(empty.json.needs_rooms, true);
      const emptyId = String(empty.json.job_id);
      await completeExterior(srv.base, emptyId);
      const emptyHdr = { "x-packout-job": emptyId };
      const early = await api(srv.base, "POST", "/api/job/photos", {
        kind: "room", room: "Kitchen", captured_at: WHEN, content_type: "image/jpeg", filename: "kitchen.jpg", data_base64: jpeg.toString("base64"),
      }, emptyHdr);
      assert.ok(early.status >= 400, early.text);
      assert.match(early.text, /needs rooms/i);
      const set = await api(srv.base, "POST", "/api/job/rooms", { rooms_in_scope: ["Kitchen"] }, emptyHdr);
      assert.equal(set.status, 200, set.text);
      assert.deepEqual(set.json.rooms_in_scope, ["Kitchen"]);
      assert.equal(set.json.needs_rooms, false);
      const later = await api(srv.base, "POST", "/api/job/photos", {
        kind: "room", room: "Kitchen", captured_at: WHEN, content_type: "image/jpeg", filename: "kitchen.jpg", data_base64: jpeg.toString("base64"),
      }, emptyHdr);
      assert.equal(later.status, 200, later.text);
      const stillOut = await api(srv.base, "POST", "/api/job/photos", {
        kind: "room", room: "Attic", captured_at: WHEN, content_type: "image/jpeg", filename: "attic.jpg", data_base64: jpeg.toString("base64"),
      }, emptyHdr);
      assert.ok(stillOut.status >= 400, stillOut.text);
      assert.match(stillOut.text, /not in scope/i);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("optional HTTP: when auth is required, POST /api/jobs cannot create a job with no company", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-stack-jobco-"));
  try {
    const srv = await startServer(dir, {
      PACKOUT_REQUIRE_AUTH: "yes",
      PACKOUT_OWNER_EMAIL: OWNER_EMAIL,
    });
    try {
      const owner = await api(srv.base, "POST", "/api/auth/register", OWNER);
      assert.equal(owner.status, 200, owner.text);
      const created = await api(srv.base, "POST", "/api/jobs", { name: "Authed job (MOCK)" }, { cookie: owner.authCookie });
      assert.equal(created.status, 200, created.text);
      assert.equal(created.json.companyId ?? created.json.company_id, LOVING_GRACE_COMPANY_ID);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("note HTTP: one release walk from email intake through invoice, then a restart, then HTTP read-back", { timeout: 120_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-stack-walk-"));
  const authEnv = { PACKOUT_REQUIRE_AUTH: "yes", PACKOUT_OWNER_EMAIL: OWNER_EMAIL };
  try {
    const first = await startServer(dir, authEnv);
    let jobId = "";
    let photoUrl = "";
    let itemId = "";
    let total = 0;
    let reviewCookie = "";
    let reviewToken = "";
    let human = "";
    let ownerCookie = "";
    try {
      const owner = await api(first.base, "POST", "/api/auth/register", OWNER);
      assert.equal(owner.status, 200, owner.text);
      assert.equal(owner.json.company_id, LOVING_GRACE_COMPANY_ID);
      ownerCookie = owner.authCookie;
      const imported = await api(first.base, "POST", "/api/intake/import", { message_id: "msg-stack-walk-1", raw_text: SAMPLE, received_at: WHEN }, { cookie: ownerCookie });
      assert.equal(imported.status, 200, imported.text);
      jobId = String(imported.json.job_id);
      human = String(imported.json.human_job_number ?? "");
      assert.match(human, /^LG-\d{4}-\d{4}$/);
      assert.equal(imported.json.company_id, LOVING_GRACE_COMPANY_ID);
      assert.equal(imported.json.needs_rooms, true);
      const hdr = { "x-packout-job": jobId, cookie: ownerCookie };
      const contact = await api(first.base, "POST", "/api/contact/attempt", { channel: "call", body: "Please confirm the inspection (MOCK)." }, hdr);
      assert.equal(contact.status, 200, contact.text);
      assert.equal((await api(first.base, "POST", "/api/jobs/assign", {}, hdr)).status, 200);
      assert.equal((await api(first.base, "POST", "/api/inspection/set", { contacted_by: "call" }, hdr)).status, 200);
      const confirm = await api(first.base, "GET", "/api/confirmations", undefined, hdr);
      assert.equal(confirm.status, 200, confirm.text);
      const kinds = (confirm.json.outbox ?? []).map((row: { kind?: string }) => row.kind);
      assert.ok(kinds.includes("confirmation_one"), confirm.text);
      assert.ok(kinds.includes("confirmation_two"), confirm.text);
      assert.ok(kinds.includes("confirmation_three"), confirm.text);
      const rooms = await api(first.base, "POST", "/api/job/rooms", { rooms_in_scope: ["Kitchen"] }, hdr);
      assert.equal(rooms.status, 200, rooms.text);
      await completeExterior(first.base, jobId, ownerCookie);
      const jpeg = await tinyJpeg();
      const uploaded = await api(first.base, "POST", "/api/job/photos", {
        kind: "room", room: "Kitchen", captured_at: WHEN, content_type: "image/jpeg", filename: "kitchen.jpg", data_base64: jpeg.toString("base64"),
      }, hdr);
      assert.equal(uploaded.status, 200, uploaded.text);
      photoUrl = String(uploaded.json.url);
      const ran = await api(first.base, "POST", "/api/run/inventory", {}, hdr);
      assert.equal(ran.status, 200, ran.text);
      assert.equal(Number(ran.json.cost_usd ?? 0), 0);
      const items = ran.json.items ?? [];
      assert.ok(items.length >= 1, ran.text);
      itemId = String(items[0].id ?? items[0].item_id ?? "item-walk-1");
      const review = await api(first.base, "GET", "/api/review", undefined, hdr);
      reviewCookie = review.reviewCookie;
      reviewToken = String(review.json.reviewToken ?? "");
      const discarded = await api(first.base, "POST", "/api/discard/approve", {
        item: { id: itemId, room: "Kitchen", description: "Non-salvageable fixture (MOCK).", photo: photoUrl },
        photo: photoUrl,
        customer_signoff: signoff("Jordan Ellery (MOCK)", "customer"),
        carrier_signoff: signoff("Avery Quinlan (MOCK)", "carrier"),
      }, hdr);
      assert.equal(discarded.status, 200, discarded.text);
      const stored = await api(first.base, "POST", "/api/packback", {
        box_id: "BOX-WALK-1",
        current_status: "at_storage",
        payload: { box_label: "Kitchen 1 (MOCK)", paper_label_id: "LBL-WALK-1", room: "Kitchen" },
      }, hdr);
      assert.equal(stored.status, 200, stored.text);
      assert.equal((await api(first.base, "POST", "/api/packback/advance", {
        box_id: "BOX-WALK-1", photo: photoUrl, advanced_at: WHEN, advanced_by: "crew@example.test",
      }, hdr)).status, 200);
      assert.equal((await api(first.base, "POST", "/api/packback/signature", {
        id: "pb-sig-d", box_id: "BOX-WALK-1", kind: "delivery", signer: "Jordan Ellery (MOCK)", signed_at: WHEN, method: "drawn", status: "signed",
      }, hdr)).status, 200);
      assert.equal((await api(first.base, "POST", "/api/packback/signature", {
        id: "pb-sig-c", box_id: "BOX-WALK-1", kind: "close", signer: "Jordan Ellery (MOCK)", signed_at: WHEN, method: "drawn", status: "signed",
      }, hdr)).status, 200);
      const signoffRes = await api(first.base, "POST", "/api/final-signoff", {
        id: "fs-walk-1",
        status: "complete",
        payload: { gate: "final_review_completion_signoff" },
        signers: [{ id: "fs-cust", role: "customer", name: "Jordan Ellery (MOCK)", signed_at: WHEN, payload: { method: "drawn" } }],
      }, hdr);
      assert.equal(signoffRes.status, 200, signoffRes.text);
      const dp = await api(first.base, "POST", "/api/direct-pay", {
        id: "dp-walk-1", title: "Direct Pay Authorization", status: "signed", signers: SIGNERS,
      }, hdr);
      assert.equal(dp.status, 200, dp.text);
      const draft = await api(first.base, "POST", "/api/invoice/draft", {
        usage: [
          { lineId: "mat-box-md", qty: 2 },
          { lineId: "st-vault", qty: 3 },
          { lineId: "lab-packback", qty: 1 },
        ],
        insurer: "Northwind Mutual (MOCK)",
        insured: "Jordan Ellery (MOCK)",
      }, hdr);
      assert.equal(draft.status, 200, draft.text);
      assert.equal(draft.json.addressed_to, "insurer");
      total = Number(draft.json.total_cents);
      assert.equal((await api(first.base, "POST", "/api/invoice/send", { to: "insurer@example.test" }, hdr)).status, 200);
      const pay = await api(first.base, "POST", "/api/invoice/pay", { method: "square_sandbox" }, hdr);
      assert.equal(pay.status, 200, pay.text);
      assert.equal(pay.json.sandbox, true);
    } finally {
      await first.stop();
    }

    const second = await startServer(dir, authEnv);
    try {
      const hdr = { "x-packout-job": jobId, cookie: ownerCookie };
      const photos = await api(second.base, "GET", "/api/job/photos", undefined, hdr);
      assert.equal(photos.status, 200, photos.text);
      assert.ok((photos.json.photos ?? []).length >= 1, photos.text);
      const run = await api(second.base, "GET", "/api/run", undefined, hdr);
      assert.ok((run.json.items ?? []).length >= 1, run.text);
      const opsRes = await api(second.base, "GET", "/api/ops", undefined, hdr);
      assert.equal(opsRes.json.discard_hold_cleared, true, opsRes.text);
      const pb = await api(second.base, "GET", "/api/packback?box_id=BOX-WALK-1", undefined, hdr);
      assert.equal(pb.status, 200, pb.text);
      assert.equal(pb.json.box_id, "BOX-WALK-1");
      const fs = await api(second.base, "GET", "/api/final-signoff", undefined, hdr);
      assert.equal(fs.status, 200, fs.text);
      const dp = await api(second.base, "GET", "/api/direct-pay/status", undefined, hdr);
      assert.equal(dp.json.can_invoice ?? dp.json.document_completed ?? true, true, dp.text);
      const invoice = await api(second.base, "GET", "/api/invoice", undefined, hdr);
      assert.equal(invoice.status, 200, invoice.text);
      assert.equal(invoice.json.total_cents, total);
      assert.equal(invoice.json.addressed_to, "insurer");
      assert.equal(invoice.json.sent?.to, "insurer@example.test");
      assert.equal(invoice.json.payment?.ok, true);
      const confirm = await api(second.base, "GET", "/api/confirmations", undefined, hdr);
      assert.equal(confirm.status, 200, confirm.text);
      assert.equal(confirm.json.human_job_number, human);
      const kinds = (confirm.json.outbox ?? []).map((row: { kind?: string }) => row.kind);
      assert.ok(kinds.includes("confirmation_one"), confirm.text);
      assert.ok(kinds.includes("confirmation_two"), confirm.text);
      assert.ok(kinds.includes("confirmation_three"), confirm.text);
      if (reviewCookie && reviewToken) {
        const review = await api(second.base, "GET", "/api/review", undefined, { ...hdr, cookie: `${ownerCookie}; ${reviewCookie}` });
        assert.equal(review.status, 200, review.text);
        assert.equal(String(review.json.reviewToken ?? ""), reviewToken);
      }
    } finally {
      await second.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
