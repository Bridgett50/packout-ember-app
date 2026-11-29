// Launch screens 30, 31, 32, 35, 39, 40: tenant signup, billing policy, users and roles, legal hold,
// cancellation export window, support contact. Fictional companies only.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LEGAL_DOCS, canCreateJob, canDeleteAccount, canExport, can, deletionBlocked, exportDaysLeft, invite, placeHold, releaseHold, removeUser,
  signupErrors, slugId, DEFAULT_SUPPORT, startCancellation, supportGaps, DEFAULT_RETENTION, type Hold, type Member,
} from "../web/src/launch/logic/admin.ts";

const acceptAll = LEGAL_DOCS.map((d) => ({ doc: d.id, version: d.version, at: "t" }));
const good = { legalName: "Harbor Lane Restoration LLC", dba: "Harbor Lane", businessEmail: "owner@harborlane.example", emailConfirmed: true, states: ["MS", "TN"], licenses: "MS-0000 (sample)", acceptances: acceptAll };

test("signup requires a business domain, confirmed mailbox, real states, and every legal acceptance at the current version", () => {
  assert.deepEqual(signupErrors(good, []), []);
  assert.match(signupErrors({ ...good, businessEmail: "me@yahoo.com" }, []).join(), /own domain/);
  assert.match(signupErrors({ ...good, emailConfirmed: false }, []).join(), /Confirm/);
  assert.match(signupErrors({ ...good, states: ["XX"] }, []).join(), /XX is not/);
  assert.match(signupErrors({ ...good, states: [] }, []).join(), /operating state/);
  assert.match(signupErrors({ ...good, acceptances: [{ doc: "tos", version: "old", at: "t" }] }, []).join(), /Terms of Service/);
  assert.match(signupErrors(good, [slugId(good.legalName)]).join(), /already exists/);
  assert.equal(slugId("  Ünïcode & Co!! "), "n-code-co");
  assert.equal(slugId("!!!"), "company");
});

test("failed payment blocks new jobs but never blocks export; auto-purge is off by default", () => {
  assert.equal(canCreateJob("active").ok, true);
  assert.match(canCreateJob("failed").reason, /always be exported/);
  assert.equal(canCreateJob("none").ok, false);
  assert.equal(canExport("failed"), true);
  assert.equal(DEFAULT_RETENTION.autoPurge, false);
});

test("roles: only Owner/Admin manage users, only an Owner adds or removes Owners, last Owner stays, removal revokes at once", () => {
  let m: Member[] = [{ email: "owner@x.example", role: "Owner", active: true, revokedAt: null }];
  m = invite(m, "owner@x.example", "admin@x.example", "Admin");
  m = invite(m, "admin@x.example", "crew@x.example", "Crew");
  assert.throws(() => invite(m, "crew@x.example", "z@x.example", "Crew"), /Only an Owner or Admin/);
  assert.throws(() => invite(m, "admin@x.example", "boss@x.example", "Owner"), /Only an Owner can add/);
  assert.throws(() => invite(m, "admin@x.example", "CREW@x.example", "Crew"), /already a member/);
  assert.throws(() => invite(m, "admin@x.example", "bad", "Crew"), /valid email/);
  assert.equal(can(m, "crew@x.example", "capture"), true);
  assert.equal(can(m, "crew@x.example", "approve_items"), false);
  assert.throws(() => removeUser(m, "admin@x.example", "owner@x.example", "t"), /Only an Owner can remove/);
  assert.throws(() => removeUser(m, "owner@x.example", "owner@x.example", "t"), /at least one Owner/);
  m = removeUser(m, "admin@x.example", "crew@x.example", "2026-11-29T10:00");
  assert.equal(can(m, "crew@x.example", "view"), false, "revoked immediately");
  assert.equal(m.find((x) => x.email === "crew@x.example")!.revokedAt, "2026-11-29T10:00");
  assert.equal(can(m, "stranger@x.example", "view"), false);
  m = invite(m, "admin@x.example", "crew@x.example", "Read-only");
  assert.equal(can(m, "crew@x.example", "capture"), false, "re-invite gets the new role only");
});

test("legal hold blocks deletion for everyone and must be released with a reason", () => {
  let h: Hold = { jobId: "job-1", onHold: false, reason: "", effective: "", history: [] };
  assert.equal(deletionBlocked([h], "job-1"), null);
  assert.throws(() => placeHold(h, "x", "2026-11-29", "Dana", "t"), /reason/);
  assert.throws(() => placeHold(h, "Litigation notice received", "soon", "Dana", "t"), /YYYY-MM-DD/);
  h = placeHold(h, "Litigation notice received", "2026-11-29", "Dana", "t");
  assert.match(deletionBlocked([h], "job-1")!, /cannot be deleted|Nothing on this job/);
  assert.throws(() => placeHold(h, "Again please", "2026-11-29", "Dana", "t"), /already/);
  assert.throws(() => releaseHold(h, "Dana", "t", ""), /why/);
  h = releaseHold(h, "Dana", "t2", "Case closed by counsel");
  assert.equal(deletionBlocked([h], "job-1"), null);
  assert.equal(h.history.length, 2);
});

test("cancellation keeps a 30-day export window and still refuses deletion of held jobs", () => {
  const c = startCancellation("2026-11-29");
  assert.equal(c.windowEnds, "2026-12-29");
  assert.equal(exportDaysLeft(c, "2026-11-29"), 30);
  assert.equal(exportDaysLeft(c, "2027-02-01"), 0);
  assert.match(canDeleteAccount(null, "2026-11-29", [])!, /Start cancellation/);
  assert.match(canDeleteAccount(c, "2026-12-01", [])!, /export window is open/);
  const held: Hold = { jobId: "j", onHold: true, reason: "r", effective: "2026-11-01", history: [] };
  assert.match(canDeleteAccount(c, "2026-12-30", [held])!, /legal hold/);
  assert.equal(canDeleteAccount(c, "2026-12-30", []), null);
});

test("support card reports every unset field instead of inventing a support owner", () => {
  assert.equal(supportGaps({ owner: "", hours: "", incidentEmail: "", backupPath: "" }).length, 4);
  assert.equal(DEFAULT_SUPPORT.owner, "Bridgett Sanders");
  assert.deepEqual(Object.values({ ...DEFAULT_SUPPORT, owner: "" }), ["", "", "", ""], "default carries a name only, no contact details");
  assert.ok(!supportGaps(DEFAULT_SUPPORT).some((g) => /owner/i.test(g)));
  assert.equal(supportGaps(DEFAULT_SUPPORT).length, 3);
  assert.equal(supportGaps({ ...DEFAULT_SUPPORT, owner: "   " }).length, 4);
  assert.deepEqual(supportGaps({ owner: "Named person", hours: "Mon-Fri 9-5 CT", incidentEmail: "security@company.example", backupPath: "Printed packet by courier" }), []);
});

test("B9: the cancellation export lists only the file it creates; other downloads are named with where they live", async () => {
  const { LEAVING_EXPORT_LABEL, LEAVING_ALSO_DOWNLOAD, leavingExport } = await import("../web/src/launch/logic/admin.ts");
  const { readFileSync } = await import("node:fs");
  assert.equal(LEAVING_EXPORT_LABEL, "Download this company's saved form data (JSON)");
  const out = leavingExport([
    ["packout.launch.harbor-lane-demo.rates", '{"a":1}'],
    ["packout.launch.harbor-lane-demo.members", "[]"],
    ["packout.launch.other-co.rates", '{"a":2}'],
    ["packout.platform.tenants", "[]"],
    ["packout.launch.harbor-lane-demo.broken", "{not json"],
  ], "harbor-lane-demo", "2026-11-29 08:00:00 CST");
  assert.equal(out.company, "harbor-lane-demo");
  assert.deepEqual(Object.keys(out.data).sort(), ["broken", "members", "rates"]);
  assert.deepEqual(out.data.rates, { a: 1 });
  assert.equal(out.data.broken, "{not json", "unreadable values are kept as text, not dropped");
  assert.deepEqual(out.files, ["packout-export-harbor-lane-demo.json (this company's saved launch-screen form data)"]);
  for (const item of LEAVING_ALSO_DOWNLOAD) assert.match(item, /\((Export screen|screen \d+)/, item);
  const all = [...LEAVING_ALSO_DOWNLOAD, ...out.files].join(" ");
  assert.doesNotMatch(all, /photo ZIP|Photo ZIP|Invoices/);
  const screen = readFileSync(new URL("../web/src/launch/screens/Admin.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(screen, /What the export includes/);
  assert.doesNotMatch(screen, /photo ZIP/i);
  assert.match(screen, /What you should also download/);
});
