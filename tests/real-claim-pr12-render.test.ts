// PR 12: the same store can use PACKOUT_DATABASE_URL from the process
// environment. The URL is never read from a committed file. No Render service
// is created in this PR.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

async function startServer(dir: string, extraEnv: Record<string, string> = {}): Promise<{ base: string; stop: () => Promise<void>; log: () => string }> {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let log = "";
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
    try { if ((await fetch(`${base}/api/status`)).ok) return { base, stop, log: () => log }; } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  await stop();
  throw new Error(`Server did not become ready: ${log}`);
}

async function api(base: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: ROLE,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text };
}

test("PR12: PACKOUT_DATABASE_URL is read from the process environment, never from a .env file", async () => {
  const { databaseUrlFromEnv, storeBackend } = await import("../server/persist/store.ts");
  const dir = await mkdtemp(join(tmpdir(), "packout-pr12-env-"));
  try {
    await writeFile(join(dir, ".env"), "PACKOUT_DATABASE_URL=postgres://file-only.example/db\n", "utf8");
    const empty = databaseUrlFromEnv({ PATH: process.env.PATH }, dir);
    assert.equal(empty, null);
    assert.equal(storeBackend({ PATH: process.env.PATH }, dir), "pglite");
    const fromEnv = databaseUrlFromEnv({ PACKOUT_DATABASE_URL: "postgres://env-only.example/db" }, dir);
    assert.equal(fromEnv, "postgres://env-only.example/db");
    assert.equal(storeBackend({ PACKOUT_DATABASE_URL: "postgres://env-only.example/db" }, dir), "postgres");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR12: keep-warm still answers, and /api/status names the store backend without printing a database URL", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "packout-pr12-http-"));
  try {
    const srv = await startServer(dir);
    try {
      const warm = await api(srv.base, "GET", "/api/keep-warm");
      assert.equal(warm.status, 200, warm.text);
      const status = await api(srv.base, "GET", "/api/status");
      assert.equal(status.status, 200, status.text);
      assert.equal(status.json.store, "pglite");
      const blob = status.text + srv.log();
      assert.equal(blob.includes("postgres://"), false);
    } finally {
      await srv.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("PR12: render.yaml is a blueprint only, and the README does not claim a hosted Render database has been created", async () => {
  const root = join(ROOT, "..");
  const yaml = await readFile(join(root, "render.yaml"), "utf8");
  assert.match(yaml, /PACKOUT_DATABASE_URL/);
  assert.match(yaml, /autoDeploy:\s*false/);
  assert.doesNotMatch(yaml, /postgres:\/\/|PASSWORD|password:/);
  const readme = await readFile(join(root, "README.md"), "utf8");
  assert.match(readme, /PACKOUT_DATABASE_URL/);
  assert.match(readme, /process environment/);
  assert.doesNotMatch(readme, /Render database has been created|hosted Postgres is already live/i);
});
