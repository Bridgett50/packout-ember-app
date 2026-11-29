// Launch shell: per-company storage isolation and App Map coverage (all 41 numbered screens reachable).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// Minimal in-memory browser storage so the store module runs under node --test.
const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
};
(globalThis as any).window = { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} };
const store = await import("../web/src/launch/store.ts");

test("each company's launch data is stored under its own key; one company never reads another's", () => {
  store.writeStore("rates", { a: 1 }, "harbor-lane-demo");
  store.writeStore("rates", { a: 2 }, "other-co");
  assert.deepEqual(store.readStore("rates", null, "harbor-lane-demo"), { a: 1 });
  assert.deepEqual(store.readStore("rates", null, "other-co"), { a: 2 });
  assert.deepEqual(store.readStore("rates", "fallback", "third-co"), "fallback");
  assert.equal(store.storeKey("other-co", "rates"), "packout.launch.other-co.rates");
});

test("adversarial tenant or module ids cannot escape the key prefix", () => {
  for (const bad of ["../x", "a.b", "", "A", "x".repeat(61), "harbor-lane-demo.rates", "a b"]) {
    assert.throws(() => store.storeKey(bad, "rates"), /bad tenant/);
    assert.throws(() => store.storeKey("ok", bad), /bad module/);
  }
  mem.set("packout.launch.harbor-lane-demo.broken", "{not json");
  assert.equal(store.readStore("broken", "safe", "harbor-lane-demo"), "safe");
});

test("active company falls back to the demo company and switching persists", () => {
  mem.delete(store.TENANT_KEY);
  assert.equal(store.activeTenant(), store.DEFAULT_TENANT);
  store.setActiveTenant("other-co");
  assert.equal(store.activeTenant(), "other-co");
  store.writeStore("x", 5);
  assert.equal(store.readStore("x", 0, "other-co"), 5);
  assert.equal(store.readStore("x", 0, store.DEFAULT_TENANT), 0);
});

test("every App Map screen 1-41 is wired to a launch screen or one of the seven hackathon screens", () => {
  const src = readFileSync(new URL("../web/src/launch/registry.tsx", import.meta.url), "utf8");
  const launch = [...src.matchAll(/mapIds: \[([\d, ]+)\]/g)].flatMap((m) => m[1].split(",").map((n) => Number(n.trim())));
  const hack = [...src.matchAll(/\{ id: (\d+), name: "[^"]+", screen: "([^"]+)" \}/g)].map((m) => ({ id: Number(m[1]), screen: m[2] }));
  const covered = new Set([...launch, ...hack.map((h) => h.id)]);
  const missing = Array.from({ length: 41 }, (_, i) => i + 1).filter((id) => !covered.has(id));
  assert.deepEqual(missing, []);
  assert.equal(new Set(launch).size, launch.length, "a map screen is listed twice");
  const seven = ["Job", "Customer & Claim", "Run", "Review", "Pack", "Export", "Trace"];
  for (const h of hack) assert.ok(seven.includes(h.screen), `${h.screen} is not a hackathon screen`);
  // Every component the registry imports exists as an export in its screen file.
  for (const m of src.matchAll(/import \{([^}]+)\} from "\.\/screens\/(\w+)\.tsx"/g)) {
    const file = readFileSync(new URL(`../web/src/launch/screens/${m[2]}.tsx`, import.meta.url), "utf8");
    for (const name of m[1].split(",").map((s) => s.trim()).filter(Boolean)) assert.match(file, new RegExp(`export function ${name}\\b`), `${name} missing in ${m[2]}.tsx`);
  }
  // The hackathon screen folder is still exactly the seven originals.
  assert.equal(readdirSync(new URL("../web/src/screens/", import.meta.url)).length, 7);
});

test("every launch screen file shows an honest works-now / not-connected label", () => {
  const dir = new URL("../web/src/launch/screens/", import.meta.url);
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".tsx") && f !== "Hub.tsx")) {
    assert.match(readFileSync(new URL(f, dir), "utf8"), /<Honest/, `${f} has no Honest label`);
  }
});

test("B2/B3: no doc calls the merged 41-screen app a draft, and the app never says no live Muse Ember call was made", () => {
  const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  for (const f of ["README.md", "docs/launch-screens.md", "docs/full-product-demo-notes.md"]) {
    const text = read(f);
    assert.doesNotMatch(text, /draft until/i, f);
    assert.doesNotMatch(text, /branch `full-product`/i, f);
  }
  assert.match(read("README.md"), /41 App Map screens are on `main`/);
  const app = read("web/src/App.tsx");
  assert.doesNotMatch(app, /no live Muse Ember call/i);
  assert.match(app, /fictional sample data/);
  assert.match(app, /replay of recorded Muse Ember calls/);
});

test("B11: npm test needs only Node packages; no test shells out to Python, and the README says so", () => {
  const dir = new URL("./", import.meta.url);
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".test.ts") && f !== "launch-shell.test.ts")) {
    const src = readFileSync(new URL(f, dir), "utf8");
    assert.doesNotMatch(src, /python3?["'\s]|openpyxl/, `${f} must not need Python`);
  }
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  assert.match(readme, /No Python is needed/);
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.ok(pkg.devDependencies.xlsx, "tests read workbooks with the xlsx package");
});

test("B12: the README links the demo video and no longer says the video does not exist", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  assert.match(readme, /^Demo video: https:\/\/drive\.google\.com\/file\/d\/[\w-]+\/view/m);
  assert.doesNotMatch(readme, /a deployment, and the demo video/);
  assert.match(readme, /^Demo video: https:\/\/drive\.google\.com\/file\/d\/1xOZXjUTGzwlo5vKTEp7htt5yiAeOV3RQ\/view$/m);
  assert.doesNotMatch(readme, /recorded before the v2\.1 review fixes|1rLSpjl90kroe5nrXuq9rZmaBMYd92W83/);
});

test("v2.1 review small fixes: exact cost figures, plain signup checkbox, dated game plan, honest tamper wording", () => {
  const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  const ops = read("data/fixtures/ops.json");
  assert.doesNotMatch(ops, /\$0\.000663 |\$0\.001095 /);
  assert.match(ops, /\$0\.0006626 of a \$0\.0010949 two-call run/);
  assert.doesNotMatch(read("web/src/launch/screens/Admin.tsx"), /\(Verify\)/);
  assert.match(read("docs/game-plan.txt"), /plan as of Nov 24, updated in places/);
  assert.match(read("README.md"), /someone who rewrites both a signature and its stored fingerprint is not caught/);
});

test("v2.1 re-review leftovers: no stale comment, no vendor-format line in the script, damage lines say 'those tags', reviews stay out of the repo", () => {
  const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  assert.doesNotMatch(read("web/src/screens/CustomerClaim.tsx"), /not built here/);
  assert.doesNotMatch(read("docs/demo-script.md"), /intro text still names the format/);
  for (const f of ["README.md", "data/gate2-run/damage-results.json", "scripts/export-gate2-run.ts"]) assert.doesNotMatch(read(f), /our own labels/i, f);
  assert.match(read(".gitignore"), /^REVIEW-\*\.md$/m);
  assert.deepEqual(readdirSync(new URL("../", import.meta.url)).filter((f) => /REVIEW-.*\.md$/i.test(f)), []);
});
