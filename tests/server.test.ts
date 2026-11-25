// Server tests: static file confinement (path traversal, dotfiles). No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveStatic } from "../server/static.ts";

const ATTACKS = [
  "/photos/../package.json", "/photos/%2e%2e/package.json", "/photos/%2E%2E/package.json", "/photos/..%2fpackage.json",
  "/photos/..%2Fpackage.json", "/photos/%2e%2e%2fpackage.json", "/photos/%252e%252e/package.json", "/photos/..%5cpackage.json",
  "/../package.json", "/%2e%2e/package.json", "/web/dist/../../package.json", "/.env", "/photos/.env", "/%2eenv", "/.env.local",
  "/photos/../.env", "/photos/%2e%2e/.env", "/.git/config", "/photos/../.git/config", "/photos/%00../package.json", "/photos/%zz",
  "/server/server.ts", "/photos/../server/server.ts", "/photos/manifest.csv/../../package.json",
];

test("traversal and dotfile requests resolve to nothing", () => {
  for (const a of ATTACKS) assert.equal(resolveStatic(a, process.cwd()), null, a);
});

test("server returns 404, never repo files, for traversal attempts (plain and encoded)", async () => {
  const { handle } = await import("../server/server.ts");
  for (const a of ATTACKS) {
    const r = handle("GET", a);
    assert.equal(r.status, 404, a);
    assert.doesNotMatch(String(r.body), /"name": "packout-ember"|EMBER_LIVE_ENABLED|\[core\]/, a);
  }
});

test("a real photo is served from photos/", async () => {
  const { handle } = await import("../server/server.ts");
  const job = JSON.parse(String(handle("GET", "/api/job").body));
  const photo = job.job.rooms[0].photos[0];
  const r = handle("GET", `/${photo}`);
  assert.equal(r.status, 200);
  assert.equal(r.type, "image/jpeg");
});

test("a symlink inside photos/ that points outside is refused", () => {
  const root = mkdtempSync(join(tmpdir(), "pe-static-"));
  mkdirSync(join(root, "photos"));
  writeFileSync(join(root, "secret.txt"), "secret");
  writeFileSync(join(root, "photos", "ok.jpg"), "x");
  symlinkSync(join(root, "secret.txt"), join(root, "photos", "link.jpg"));
  assert.equal(resolveStatic("/photos/link.jpg", root), null);
  assert.ok(resolveStatic("/photos/ok.jpg", root));
});
