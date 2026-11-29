// B8: controls that claim to enforce something now do. Pure rules shared by the launch screens. Fictional people only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { actionBlock, packageSendBlock, createJob, holdChange, APPROVE_LABEL, type AccessContext } from "../web/src/launch/logic/access.ts";
import { removeUser, invite, type Member } from "../web/src/launch/logic/admin.ts";
import { preservationErrors, type PreservationItem } from "../web/src/launch/logic/programs.ts";

const owner: Member = { email: "owner@harborlane.example", role: "Owner", active: true, revokedAt: null };
const base = (over: Partial<AccessContext> = {}): AccessContext => ({
  members: [owner, { email: "crew@harborlane.example", role: "Crew", active: true, revokedAt: null }],
  actor: owner.email, rbacEnforced: true, payStatus: "active", holdPackageSend: false, ...over,
});

test("a removed user is refused at once on every gated action, even with role checks off", () => {
  let members = invite([owner], owner.email, "office@harborlane.example", "Office");
  assert.equal(actionBlock({ ...base(), members, actor: "office@harborlane.example" }, "send_packages"), null);
  members = removeUser(members, owner.email, "office@harborlane.example", "2026-11-29 08:00:00 CST");
  for (const perm of ["send_packages", "approve_items", "create_jobs", "capture"] as const) {
    assert.match(String(actionBlock({ ...base(), members, actor: "office@harborlane.example" }, perm)), /was removed on 2026-11-29 08:00:00 CST/);
    assert.match(String(actionBlock({ ...base({ rbacEnforced: false }), members, actor: "office@harborlane.example" }, perm)), /was removed/);
  }
  assert.match(String(actionBlock(base({ actor: "nobody@harborlane.example" }), "capture")), /not a member/);
  assert.match(String(actionBlock(base({ actor: "" }), "capture")), /Pick who is acting/);
});

test("Enforce role-based access on: a role without the permission is refused; off: only removal is checked", () => {
  const crew = base({ actor: "crew@harborlane.example" });
  assert.match(String(actionBlock(crew, "send_packages")), /Crew role cannot send packages/);
  assert.match(String(actionBlock(crew, "create_jobs")), /Crew role cannot create jobs/);
  assert.equal(actionBlock(crew, "capture"), null);
  assert.equal(actionBlock({ ...crew, rbacEnforced: false }, "send_packages"), null);
  assert.equal(actionBlock(base(), "send_packages"), null);
});

test("Hold package send blocks every package send until it is released", () => {
  assert.equal(packageSendBlock(base()), null);
  assert.match(String(packageSendBlock(base({ holdPackageSend: true }))), /Package send is on hold/);
  assert.match(String(packageSendBlock(base({ actor: "crew@harborlane.example" }))), /cannot send packages/);
});

test("a failed or missing payment blocks creating a new job; a removed user cannot create one either", () => {
  const jobs = createJob([], "Ellery contents (MOCK)", base(), "2026-11-29 08:00:00 CST");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].name, "Ellery contents (MOCK)");
  assert.equal(jobs[0].createdBy, owner.email);
  assert.throws(() => createJob(jobs, "Second (MOCK)", base({ payStatus: "failed" }), "t"), /Payment failed\. New jobs are blocked/);
  assert.throws(() => createJob(jobs, "Second (MOCK)", base({ payStatus: "none" }), "t"), /No active plan/);
  assert.throws(() => createJob(jobs, " ", base(), "t"), /Name the job/);
  const removed = removeUser(base().members, owner.email, "crew@harborlane.example", "t");
  assert.throws(() => createJob(jobs, "Third (MOCK)", { ...base({ rbacEnforced: false }), members: removed, actor: "crew@harborlane.example" }, "t"), /was removed/);
});

test("preservation items need real before/after photo files (hash and name), not a ticked box", () => {
  const photo = { id: "ph-1", name: "before.jpg", sha256: "a".repeat(64), takenAt: "2026-11-29T14:00:00.000Z" };
  const item: PreservationItem = { id: "pv-1", description: "Sofa (MOCK)", action: "move_secure", stateLawRef: "", beforePhoto: null, afterPhoto: null, done: false };
  assert.match(preservationErrors("fha_4000_1", item).join(), /before photo file is required/);
  assert.match(preservationErrors("fha_4000_1", { ...item, beforePhoto: true as any }).join(), /before photo file is required/, "an old ticked box is not a photo");
  assert.deepEqual(preservationErrors("fha_4000_1", { ...item, beforePhoto: photo }), []);
  assert.match(preservationErrors("fha_4000_1", { ...item, beforePhoto: photo, done: true }).join(), /after photo file is required/);
  assert.deepEqual(preservationErrors("fha_4000_1", { ...item, beforePhoto: photo, afterPhoto: { ...photo, id: "ph-2", name: "after.jpg" }, done: true }), []);
});

test("the screens read these rules: hold, role switch, removal, payment, and preservation photos are wired", () => {
  const src = (f: string) => readFileSync(new URL(`../web/src/launch/screens/${f}`, import.meta.url), "utf8");
  assert.match(src("Packages.tsx"), /packageSendBlock\(/);
  assert.match(src("Signing.tsx"), /packageSendBlock\(/);
  assert.match(src("Signing.tsx"), /actionBlock\(/);
  assert.match(src("Portals.tsx"), /actionBlock\(/);
  assert.match(src("ProjectHome.tsx"), /createJob\(/);
  assert.match(src("Programs.tsx"), /PhotoPick/);
  assert.doesNotMatch(src("Programs.tsx"), /photo taken" checked=/);
  const hook = readFileSync(new URL("../web/src/launch/access.ts", import.meta.url), "utf8");
  for (const key of ['"members"', '"acting-as"', '"government"', '"subscription"', '"hold-package-send"']) assert.ok(hook.includes(key), key);
});

test("v2.1 leftover: Hold on the package screens sets the same hold that blocks sending, and Release lifts it", () => {
  const on = holdChange(false, "owner@harborlane.example", "Nov 29, 2026, 9:00 AM CT");
  assert.equal(on.hold, true);
  assert.match(on.entry.action, /hold on: package send blocked by owner@harborlane\.example/);
  assert.match(packageSendBlock(base({ holdPackageSend: on.hold })) ?? "", /on hold/);
  const off = holdChange(true, "owner@harborlane.example", "Nov 29, 2026, 9:05 AM CT");
  assert.equal(off.hold, false);
  assert.match(off.entry.action, /hold released/);
  assert.equal(packageSendBlock(base({ holdPackageSend: off.hold })), null);
});

test("v2.1 leftover: both package screens use the shared hold and an honest approve label", () => {
  assert.equal(APPROVE_LABEL, "Approve (you send the email yourself)");
  for (const f of ["web/src/launch/screens/Packages.tsx", "web/src/launch/screens/Signing.tsx"]) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, />Approve and send</, f);
    assert.doesNotMatch(src, /action: "held"/, f);
    assert.match(src, /useLaunch<boolean>\("hold-package-send", false\)/, f);
    assert.match(src, /holdChange\(/, f);
    assert.match(src, /\{APPROVE_LABEL\}/, f);
  }
  assert.doesNotMatch(readFileSync(new URL("../web/src/launch/screens/ProjectHome.tsx", import.meta.url), "utf8"), /Approve and send/);
});
