// Server tests: static file confinement (path traversal, dotfiles, parent dot-dirs, symlinks/junctions) and cross-platform helpers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveStatic } from "../server/static.ts";
import { BANNED_SAMPLE } from "../server/assignment-intake.ts";
import { toPosixPath, stripCr } from "../checkers/lib.mjs";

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

test("a symlink or junction inside photos/ that points outside is refused", () => {
  const root = mkdtempSync(join(tmpdir(), "pe-static-"));
  mkdirSync(join(root, "photos"));
  mkdirSync(join(root, "outside"));
  writeFileSync(join(root, "outside", "secret.txt"), "secret");
  writeFileSync(join(root, "photos", "ok.jpg"), "x");
  symlinkSync(join(root, "outside"), join(root, "photos", "escape"), process.platform === "win32" ? "junction" : "dir");
  assert.equal(resolveStatic("/photos/escape/secret.txt", root), null);
  if (process.platform !== "win32") {
    symlinkSync(join(root, "outside", "secret.txt"), join(root, "photos", "link.jpg"));
    assert.equal(resolveStatic("/photos/link.jpg", root), null);
  }
  assert.ok(resolveStatic("/photos/ok.jpg", root));
});

test("finding 12: dot-segments in parent folders above allowed root are allowed, while dotfiles inside remain blocked", () => {
  const outer = mkdtempSync(join(tmpdir(), "pe-dot-"));
  const root = join(outer, ".deploy", "app");
  mkdirSync(join(root, "photos", "openimages"), { recursive: true });
  writeFileSync(join(root, "photos", "openimages", "ok.jpg"), "ok");
  writeFileSync(join(root, "photos", ".env"), "SECRET=1");
  assert.ok(resolveStatic("/photos/openimages/ok.jpg", root));
  assert.equal(resolveStatic("/photos/.env", root), null);
});

test("findings 2-3: cross-platform path separator and CRLF normalizers handle Windows inputs", () => {
  assert.equal(toPosixPath("photos\\openimages\\e916dd0b766b2f40.jpg"), "photos/openimages/e916dd0b766b2f40.jpg");
  assert.equal(stripCr("id,file\r\ne916dd0b766b2f40,photos/openimages/e916dd0b766b2f40.jpg\r\n"), "id,file\ne916dd0b766b2f40,photos/openimages/e916dd0b766b2f40.jpg\n");
});

test("C10: a colon in any path segment (NTFS ::$DATA) is refused", () => {
  const root = mkdtempSync(join(tmpdir(), "pe-ads-"));
  mkdirSync(join(root, "photos"));
  writeFileSync(join(root, "photos", "ok.jpg"), "x");
  assert.ok(resolveStatic("/photos/ok.jpg", root));
  assert.equal(resolveStatic("/photos/ok.jpg::$DATA", root), null);
  assert.equal(resolveStatic("/photos/ok.jpg::$DATA/../../ok.jpg", root), null);
  assert.equal(resolveStatic("/photos/ok.jpg%3A%3A%24DATA", root), null);
});

test("C10: server returns 404 for ::$DATA photo requests", async () => {
  const { handle } = await import("../server/server.ts");
  const job = JSON.parse(String(handle("GET", "/api/job").body));
  const photo = job.job.rooms[0].photos[0];
  assert.equal(handle("GET", `/${photo}`).status, 200);
  assert.equal(handle("GET", `/${photo}::$DATA`).status, 404);
  assert.equal(handle("GET", `/${photo}%3A%3A%24DATA`).status, 404);
});

test("R10/R6: GET /api/claim serves the MOCK Customer & Claim fixture with fictional contact data and no ACV or depreciation", async () => {
  const { handle } = await import("../server/server.ts");
  const r = handle("GET", "/api/claim");
  assert.equal(r.status, 200);
  const c = JSON.parse(String(r.body));
  assert.equal(c.mock, true);
  assert.match(c.label, /MOCK/);
  assert.deepEqual(c.status_options, ["active", "on hold", "completed", "archived"]);
  assert.ok(c.status_options.includes(c.job.status));
  for (const p of [c.customer.phone, c.adjuster.phone]) assert.match(p, /^\(555\) 010-01\d\d$/);
  for (const e of [c.customer.email, c.adjuster.email]) assert.match(e, /@example\.com$/);
  assert.match(c.claim.claim_number, /^MOCK-/);
  assert.match(c.claim.policy_number, /^MOCK-/);
  assert.doesNotMatch(String(r.body), /actual[_ ]cash|\bacv\b|depreciation/i);
  assert.doesNotMatch(String(r.body), BANNED_SAMPLE);
});

test("GET /api/ops serves the MOCK intake, materials, placards, and staging fixture", async () => {
  const { handle } = await import("../server/server.ts");
  const r = handle("GET", "/api/ops");
  assert.equal(r.status, 200);
  const ops = JSON.parse(String(r.body));
  assert.equal(ops.mock, true);
  assert.match(ops.label, /MOCK/);
  assert.equal(ops.intake.status, "confirmed");
  assert.ok(ops.intake.confirmations.every((row: { confirmed: boolean }) => row.confirmed === true));
  assert.equal(ops.materials.rooms.length, 5);
  const summedBoxes = ops.materials.rooms.reduce((n: number, r: { materials_needed: { boxes: number } }) => n + r.materials_needed.boxes, 0);
  assert.equal(ops.materials.totals.boxes, summedBoxes);
  assert.equal(ops.exterior.address_verification.gps_is_fictional, true);
  assert.equal(ops.exterior.photos.length, 6);
  assert.ok(ops.discard_hold.insured_signoff.status === "signed" && ops.discard_hold.carrier_signoff.status === "signed");
  assert.ok(ops.packout_day_match.flags.length >= 1);
  assert.equal(ops.placards.length, 5);
  for (const p of ops.placards) {
    assert.equal(p.on_record, true);
    assert.match(p.svg, /<svg /);
    assert.match(p.placard_id, /^MOCK-PLC-/);
  }
  assert.equal(ops.staging.length, 3);
  assert.equal(new Set(ops.staging.map((s: { name: string }) => s.name)).size, 3);
  assert.doesNotMatch(String(r.body), BANNED_SAMPLE);
});

test("GET /api/claim includes the confirmed fictional inspection appointment", async () => {
  const { handle } = await import("../server/server.ts");
  const r = handle("GET", "/api/claim");
  assert.equal(r.status, 200);
  const c = JSON.parse(String(r.body));
  assert.equal(c.schedule.inspection_appointment.status, "confirmed");
  assert.equal(c.schedule.inspection_appointment.starts_at, "2026-11-14T10:00:00-06:00");
  assert.equal(c.schedule.inspection_appointment.with, c.customer.insured_name);
  assert.doesNotMatch(JSON.stringify(c.schedule.inspection_appointment), BANNED_SAMPLE);
});
