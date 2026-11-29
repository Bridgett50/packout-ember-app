// Follow-up to the Cursor PR #5 review: failing-first tests for the 4 blockers and 10 notes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

test("GTM-4b: Create job on a fresh company uses the default MOCK trial plan and passes the plan check", async () => {
  const { DEFAULT_SUBSCRIPTION, DEFAULT_MEMBERS, DEFAULT_ACTOR } = await import("../web/src/launch/access.ts");
  const { createJob } = await import("../web/src/launch/logic/access.ts");
  const { canCreateJob } = await import("../web/src/launch/logic/admin.ts");
  assert.equal(DEFAULT_SUBSCRIPTION.status, "active");
  assert.match(DEFAULT_SUBSCRIPTION.plan, /Starter/i);
  assert.match(JSON.stringify(DEFAULT_SUBSCRIPTION), /MOCK/);
  assert.equal(canCreateJob(DEFAULT_SUBSCRIPTION.status).ok, true);
  const ctx = {
    members: DEFAULT_MEMBERS,
    actor: DEFAULT_ACTOR,
    rbacEnforced: true,
    payStatus: DEFAULT_SUBSCRIPTION.status,
    holdPackageSend: false,
  };
  const jobs = createJob([], "Fairhaven contents (MOCK)", ctx, "2026-11-29 16:00:00 CST");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].name, "Fairhaven contents (MOCK)");
  const home = src("web/src/launch/screens/ProjectHome.tsx");
  assert.match(home, /createJob\(jobs, jobName, access/);
  assert.match(home, /useAccess\(/);
  assert.match(src("web/src/launch/screens/Admin.tsx"), /writeStore\("subscription"/);
});

test("GTM-5b: Trace excerpt total equals the sum of the rendered row badge strings", async () => {
  const { sumRenderedBadgeStrings, formatTraceBadge } = await import("../web/src/trace-display.ts");
  const fixture = JSON.parse(src("data/fixtures/trace.json"));
  const badges = fixture.entries.map((e: { cost_usd: number }) => formatTraceBadge(e.cost_usd));
  assert.equal(badges[0], "$0.000646");
  const summed = badges.reduce((sum: number, badge: string) => sum + Number(badge.replace("$", "")), 0);
  const { label, badges: fromHelper } = sumRenderedBadgeStrings(fixture.entries);
  assert.deepEqual(fromHelper, badges);
  assert.equal(label, `$${summed.toFixed(6)}`);
  assert.equal(label, "$0.109566");
  const ui = src("web/src/screens/Trace.tsx");
  assert.match(ui, /formatTraceBadge\(/);
  assert.match(ui, /sumRenderedBadgeStrings\(/);
  assert.doesNotMatch(ui, /excerptFloorSum\.toFixed\(9\)/);
  assert.doesNotMatch(ui, /excerpt\?\.note/);
});

test("GTM-7b: inviting Crew and switching Acting as updates same-tab consumers; missing role is denied; Owner demo path still works", async () => {
  const { STORE_EVENT, writeStore, readStore, DEFAULT_TENANT } = await import("../web/src/launch/store.ts");
  const { DEFAULT_MEMBERS, DEFAULT_ACTOR } = await import("../web/src/launch/access.ts");
  const { actionBlock } = await import("../web/src/launch/logic/access.ts");
  const { invite } = await import("../web/src/launch/logic/admin.ts");
  const { accessHeaders } = await import("../web/src/access-headers.ts");
  const { handle } = await import("../server/server.ts");

  const mem = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    setItem: (k: string, v: string) => { mem.set(k, String(v)); },
    removeItem: (k: string) => { mem.delete(k); },
    clear: () => { mem.clear(); },
    key: (i: number) => [...mem.keys()][i] ?? null,
    get length() { return mem.size; },
  };
  const target = new EventTarget();
  (globalThis as any).localStorage = localStorage;
  (globalThis as any).window = target;

  let latestMembers = DEFAULT_MEMBERS;
  let latestActor = DEFAULT_ACTOR;
  const on = () => {
    latestMembers = readStore("members", DEFAULT_MEMBERS, DEFAULT_TENANT);
    latestActor = readStore("acting-as", DEFAULT_ACTOR, DEFAULT_TENANT);
  };
  (globalThis as any).window.addEventListener(STORE_EVENT, on);

  const storeSrc = src("web/src/launch/store.ts");
  assert.match(storeSrc, /addEventListener\(\s*STORE_EVENT/);

  const members = invite(DEFAULT_MEMBERS, DEFAULT_ACTOR, "crew@fairhaven.example", "Crew");
  writeStore("members", members, DEFAULT_TENANT);
  assert.ok(latestMembers.some((m) => m.email === "crew@fairhaven.example"), "invited Crew must appear without a reload");

  writeStore("acting-as", "crew@fairhaven.example", DEFAULT_TENANT);
  const ctx = {
    members: latestMembers,
    actor: latestActor,
    rbacEnforced: true,
    payStatus: "active" as const,
    holdPackageSend: false,
  };
  assert.match(String(actionBlock(ctx, "approve_items")), /Crew role cannot approve/);
  const switched = accessHeaders();
  assert.equal(switched["X-PackOut-Role"], "Crew");

  const listed = handle("GET", "/api/review");
  const review = JSON.parse(String(listed.body));
  const cookie = listed.headers!["Set-Cookie"].split(";")[0];
  const id = review.items[0].id;
  const token = review.reviewToken;
  handle("POST", "/api/review/shown", JSON.stringify({ id, reviewToken: token }), { cookie, "content-type": "application/json", "x-review-token": token, "x-packout-role": "Owner", "x-packout-rbac": "true" });
  const denied = handle("POST", `/api/review/${id}/approve`, JSON.stringify({ reviewToken: token }), {
    cookie, "content-type": "application/json", "x-review-token": token, "x-packout-rbac": "true",
  });
  assert.equal(denied.status, 403);
  assert.match(String(denied.body), /Acting role is required|role is required/i);

  const omitted = handle("POST", `/api/review/${id}/approve`, JSON.stringify({ reviewToken: token }), {
    cookie, "content-type": "application/json", "x-review-token": token,
  });
  assert.equal(omitted.status, 403, "role checks default to on; a missing role header is denied");

  const allowed = handle("POST", `/api/review/${id}/approve`, JSON.stringify({ reviewToken: token }), {
    cookie, "content-type": "application/json", "x-review-token": token,
    "x-packout-role": "Owner", "x-packout-rbac": "true", "x-packout-actor": "owner@harborlane.example",
  });
  assert.equal(allowed.status, 200, String(allowed.body));
});

test("GTM-11b: Look up store match posts to /api/review/product-lookup and a 409 leaves an existing match in place", async () => {
  const ui = src("web/src/screens/Review.tsx");
  assert.match(ui, /post\("\/api\/review\/product-lookup"/);
  assert.match(ui, /onClick=\{\(\) => onLookup\(item\.id\)\}[\s\S]{0,120}Look up store match/);
  const click = ui.slice(ui.indexOf("Look up store match") - 200, ui.indexOf("Look up store match") + 40);
  assert.match(click, /onLookup\(item\.id\)/);
  assert.doesNotMatch(click, /product-match/);

  const { handle } = await import("../server/server.ts");
  const { ReviewState } = await import("../server/review.ts");
  const listed = handle("GET", "/api/review");
  const review = JSON.parse(String(listed.body));
  const cookie = listed.headers!["Set-Cookie"].split(";")[0];
  const item = review.items.find((i: { product_match?: { status?: string } }) => i.product_match && i.product_match.status && i.product_match.status !== "unmatched") ?? review.items[0];
  const token = review.reviewToken;
  const owner = { cookie, "content-type": "application/json", "x-review-token": token, "x-packout-role": "Owner", "x-packout-rbac": "true" };
  handle("POST", "/api/review/shown", JSON.stringify({ id: item.id, reviewToken: token }), owner);
  const seed = handle("POST", "/api/review/product-match", JSON.stringify({
    id: item.id, reviewToken: token, action: "edit",
    product_name: "QA Kept Match (MOCK)", link_url: "https://store.example/kept", link_kind: "manual", price: "$12.00", price_source: "Reviewer-entered sample", price_date: "2026-11-29", store: "Reviewer-entered store",
  }), owner);
  assert.equal(seed.status, 200, String(seed.body));
  const before = JSON.parse(String(seed.body)).product_match;
  assert.equal(before.product_name, "QA Kept Match (MOCK)");
  const looked = handle("POST", "/api/review/product-lookup", JSON.stringify({ id: item.id, reviewToken: token }), owner);
  assert.equal(looked.status, 409);
  assert.match(String(looked.body), /Store lookup is off/i);
  assert.equal(JSON.parse(String(looked.body)).product_match, undefined);
  const after = JSON.parse(String(handle("GET", "/api/review", "", owner).body));
  const line = after.items.find((i: { id: string }) => i.id === item.id);
  assert.equal(line.product_match.product_name, "QA Kept Match (MOCK)");
  void ReviewState;
});

test("GTM note: Pack pad-wrapped lines use display labels, not raw item ids", () => {
  const pack = src("web/src/screens/Pack.tsx");
  assert.match(pack, /padWrappedLines[\s\S]*displayLineLabel/);
  assert.doesNotMatch(pack, /pack \$\{l\.source_id\} · Review \$\{l\.id\}/);
});

test("GTM note: Campus Save with an invalid rule is refused and the error is shown", async () => {
  const { saveCampusMode } = await import("../web/src/launch/logic/programs.ts");
  const denied = saveCampusMode({ institutionRuleRef: "", items: [] }, "2026-11-29 16:00:00 CST");
  assert.equal(denied.ok, false);
  if (denied.ok) throw new Error("expected refusal");
  assert.ok(denied.errors.some((e) => /institution/i.test(e)));
  const ok = saveCampusMode({ institutionRuleRef: "Policy 12.4 (MOCK)", items: [] }, "2026-11-29 16:00:00 CST");
  assert.equal(ok.ok, true);
  if (!ok.ok) throw new Error("expected save");
  assert.equal(ok.mode.savedAt, "2026-11-29 16:00:00 CST");
  const ui = src("web/src/launch/screens/Programs.tsx");
  assert.match(ui, /saveCampusMode\(/);
});

test("GTM note: Review role banner does not append a Crew sentence for every role", () => {
  const ui = src("web/src/screens/Review.tsx");
  assert.doesNotMatch(ui, /\{approveBlock\} Crew cannot approve items on Review/);
  assert.match(ui, /\{approveBlock\}/);
});

test("GTM note: access.ts comment no longer says the server does not know who is acting", () => {
  const comment = src("web/src/launch/logic/access.ts").slice(0, 800);
  assert.doesNotMatch(comment, /the server\n\/\/ does not know who is acting/s);
  assert.doesNotMatch(comment, /single-reviewer demo path/);
  assert.match(comment, /acting role|role header/i);
});

test("GTM note: README no longer says the seven hackathon screens are unchanged", () => {
  const readme = src("README.md");
  assert.doesNotMatch(readme, /seven hackathon screens above are unchanged/);
});

test("GTM note: an unknown job id returns 404 and is not auto-created as New job (MOCK)", async () => {
  const { handle } = await import("../server/server.ts");
  const hdr = { "x-packout-job": "job-never-created-qa" };
  assert.equal(handle("GET", "/api/job", "", hdr).status, 404);
  assert.equal(handle("GET", "/api/claim", "", hdr).status, 404);
  const jobs = src("server/jobs.ts");
  assert.doesNotMatch(jobs, /Unknown ids still open as a blank job/);
  const home = src("web/src/launch/screens/ProjectHome.tsx");
  assert.match(home, /setActiveJob/);
  assert.doesNotMatch(home, /setActiveJob\(rec\.id\);\s*\n\s*setJobName/);
});

test("GTM note: Acting as is reachable at 960px and below", () => {
  const app = src("web/src/App.tsx");
  const css = src("web/src/styles.css");
  assert.match(app, /topbar-acting|ActingAs/);
  assert.match(app, /className="[^"]*topbar-acting/);
  assert.match(css, /max-width:\s*960px[\s\S]{0,800}topbar-acting|topbar-acting[\s\S]{0,400}max-width:\s*960px/);
  assert.match(css, /topbar-acting/);
});

test("GTM note: Check readiness invoiceReady follows Generate both totals, and is not hardcoded true", () => {
  const pkg = src("web/src/launch/screens/Packages.tsx");
  const money = src("web/src/launch/screens/Money.tsx");
  assert.match(money, /both-totals-generated/);
  assert.match(pkg, /both-totals-generated/);
  assert.doesNotMatch(pkg, /invoiceReady:\s*true/);
});
