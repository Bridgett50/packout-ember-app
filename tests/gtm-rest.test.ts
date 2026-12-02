// GTM-6 through GTM-18: remaining Group 1 go-to-market fixes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { OWNER_ROLE_HDR } from "./owner-headers.ts";

const src = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

test("GTM-6: a new company's owner is the signup email, not the Harbor Lane default", async () => {
  const { ownerMembers } = await import("../web/src/launch/logic/admin.ts");
  const members = ownerMembers("newco@fairhaven.example");
  assert.equal(members.length, 1);
  assert.equal(members[0].email, "newco@fairhaven.example");
  assert.equal(members[0].role, "Owner");
  assert.equal(members[0].active, true);
  assert.doesNotMatch(members[0].email, /harborlane/);
  const signup = src("web/src/launch/screens/Admin.tsx");
  assert.match(signup, /ownerMembers\(/);
  assert.match(signup, /writeStore\("members"/);
  assert.match(signup, /writeStore\("acting-as"/);
});

test("GTM-7: Crew cannot approve Review lines or Pack boxes on the server, and the UI checks the role", async () => {
  const { handle } = await import("../server/server.ts");
  const listed = handle("GET", "/api/review");
  const review = JSON.parse(String(listed.body));
  const cookie = listed.headers!["Set-Cookie"].split(";")[0];
  const id = review.items[0].id;
  const crew = {
    cookie,
    "x-review-token": review.reviewToken,
    "content-type": "application/json",
    "x-packout-actor": "crew@fairhaven.example",
    "x-packout-role": "Crew",
    "x-packout-rbac": "true",
  };
  handle("POST", "/api/review/shown", JSON.stringify({ id, reviewToken: review.reviewToken }), crew);
  const denied = handle("POST", `/api/review/${id}/approve`, JSON.stringify({ reviewToken: review.reviewToken }), crew);
  assert.equal(denied.status, 403);
  assert.match(String(denied.body), /Crew role cannot approve/i);
  const ui = src("web/src/screens/Review.tsx") + src("web/src/screens/Pack.tsx") + src("web/src/screens/Export.tsx");
  assert.match(ui, /approve_items/);
  assert.match(src("web/src/screens/Export.tsx"), /actionBlock|cannot approve|cannot send/i);
});

test("GTM-8: Back button routing uses a hash history the browser can pop", async () => {
  const { parseHash, hashFor } = await import("../web/src/route.ts");
  assert.equal(parseHash("#/review").screen, "Review");
  assert.equal(parseHash("#/review").launch, null);
  assert.equal(parseHash("#/launch/30").launch, "30");
  assert.equal(hashFor("Review", null), "#/review");
  assert.equal(hashFor("Job", "24"), "#/launch/24");
  const app = src("web/src/App.tsx");
  assert.match(app, /parseHash|hashFor/);
  assert.match(app, /popstate/);
  assert.match(app, /pushState/);
});

test("GTM-9: Campus Save mode persists a saved timestamp with the campus record", async () => {
  const { campusSavedAt } = await import("../web/src/launch/logic/programs.ts");
  const saved = campusSavedAt({ institutionRuleRef: "Policy 12.4 (MOCK)", items: [], savedAt: "2026-11-29 15:00:00 CST" });
  assert.equal(saved, "2026-11-29 15:00:00 CST");
  assert.equal(campusSavedAt({ institutionRuleRef: "Policy 12.4 (MOCK)", items: [] }), null);
  const ui = src("web/src/launch/screens/Programs.tsx");
  assert.match(ui, /savedAt/);
  assert.match(ui, /campus-saved|Saved mode/);
});

test("GTM-10: Custody Add entry refuses a date before the date of loss", async () => {
  const { addCustodyEntry } = await import("../web/src/launch/logic/field.ts");
  const entry = { id: "cu-1", date: "2026-01-01", kind: "at_property" as const, location: "Site", method: "", by: "Alex Rivera (MOCK)", condition: "", handoffPhoto: null, notes: "" };
  const denied = addCustodyEntry([], entry, "2026-03-15");
  assert.equal(denied.ok, false);
  if (denied.ok) throw new Error("expected refusal");
  assert.match(denied.error, /before the date of loss/);
  const ok = addCustodyEntry([], { ...entry, date: "2026-03-15" }, "2026-03-15");
  assert.equal(ok.ok, true);
  assert.match(src("web/src/launch/screens/Field.tsx"), /addCustodyEntry\(/);
});

test("GTM-11: Look up store match tells the reviewer when lookup is off", async () => {
  const { handle } = await import("../server/server.ts");
  const listed = handle("GET", "/api/review");
  const review = JSON.parse(String(listed.body));
  const cookie = listed.headers!["Set-Cookie"].split(";")[0];
  const id = review.items[0].id;
  const r = handle("POST", "/api/review/product-lookup", JSON.stringify({ id, reviewToken: review.reviewToken }), {
    cookie,
    "content-type": "application/json",
    "x-review-token": review.reviewToken,
    ...OWNER_ROLE_HDR,
  });
  assert.equal(r.status, 409);
  assert.match(String(r.body), /Store lookup is off/i);
  const ui = src("web/src/screens/Review.tsx");
  assert.match(ui, /lookup-off|Store lookup is off/);
  assert.match(ui, /productLookup/);
});

test("GTM-12: Review MOCK badge and claim header wrap on a narrow phone width", () => {
  const css = src("web/src/styles.css");
  assert.match(css, /max-width:\s*400px/);
  assert.match(css, /claim-header-main/);
  assert.match(css, /\.mock-tag[\s\S]{0,200}flex-wrap|\.claim-header[\s\S]{0,400}flex-wrap/);
});

test("GTM-13: Create company switches to the new tenant", () => {
  const signup = src("web/src/launch/screens/Admin.tsx");
  assert.match(signup, /setActiveTenant\(rec\.id\)/);
  assert.match(signup, /switched to it|is now the active company/);
});

test("GTM-14: Acting as is available without leaving the current screen", () => {
  assert.match(src("web/src/App.tsx"), /ActingAs/);
  assert.match(src("web/src/launch/ActingAs.tsx"), /Acting as/);
  assert.match(src("web/src/launch/ActingAs.tsx"), /setActor|acting-as/);
});

test("GTM-15: the seeded claim is labeled as a demo wherever recorded capture opens", () => {
  const home = src("web/src/launch/screens/ProjectHome.tsx");
  const run = src("web/src/screens/Run.tsx");
  assert.match(home, /Open recorded capture/);
  assert.match(run, /[Ss]eeded demo|demo claim/);
  assert.match(run, /DEMO_JOB_ID|useActiveJob|isDemo/);
});

test("GTM-16: Pack and Review show a clear label, not only the raw box or item id", async () => {
  const { displayBoxLabel, displayLineLabel } = await import("../web/src/labels.ts");
  assert.equal(displayBoxLabel("box-fragile-1"), "Fragile 1");
  assert.equal(displayLineLabel("item-001"), "Line 001");
  assert.match(src("web/src/screens/Pack.tsx"), /displayBoxLabel/);
  assert.match(src("web/src/screens/Review.tsx"), /displayLineLabel/);
});

test("GTM-17: shortening a long job name is shown to the person who typed it", async () => {
  const { jobNameSaved } = await import("../web/src/launch/logic/access.ts");
  const long = "A".repeat(130) + " contents (MOCK)";
  const result = jobNameSaved(long);
  assert.equal(result.name.length, 120);
  assert.equal(result.shortened, true);
  assert.equal(jobNameSaved("Fairhaven contents (MOCK)").shortened, false);
  assert.match(src("web/src/launch/screens/ProjectHome.tsx"), /shortened|120 character/);
});

test("GTM-18: Check readiness shows why a package is not ready", async () => {
  const { packageReadiness, packageNotReadyReasons } = await import("../web/src/launch/logic/packages.ts");
  const r = packageReadiness({
    approvedPhotos: 0, spreadsheetReady: false, templateVerified: false, invoiceReady: false,
    workAuthSigned: false, directPaySigned: false, senderVerified: false, tooLarge: 1,
  });
  const reasons = packageNotReadyReasons(r);
  assert.ok(reasons.length >= 5);
  assert.match(reasons.join(" | "), /Approved photos/);
  assert.match(src("web/src/launch/screens/Packages.tsx"), /packageNotReadyReasons/);
  assert.match(src("web/src/launch/screens/Packages.tsx"), /why-not-ready|not ready because/i);
});
