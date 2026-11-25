// R9/R15: the server serves only photos/ and web/dist/, and nothing is approved unless it was shown first.
// Read-only: loads the server in replay mode in this process (no port opened, no network, no writes) and probes it.
import { repoFiles, read, report, ROOT } from "./lib.mjs";

const problems = [];
const notes = [];

// Static scan: no bulk "approve all" route or button anywhere in the server or web app.
for (const f of repoFiles().filter((f) => /^(server|web\/src)\/.*\.(ts|tsx)$/.test(f))) {
  read(f).split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*|\{?\/\*)/.test(line)) return; // comments may name the rule
    if (/approve[-_ ]?(all|confident)/i.test(line)) problems.push(`${f}:${i + 1}: bulk approval route or button (R9)`);
  });
}
if (!/resolveStatic\(/.test(read("server/server.ts"))) problems.push("server/server.ts does not serve files through resolveStatic (R15)");
if (!/realpathSync/.test(read("server/static.ts"))) problems.push("server/static.ts does not use realpath (R15)");

// Dynamic probes against the request handler.
process.chdir(ROOT);
delete process.env.APP_MODE;
const { handle } = await import(new URL("../server/server.ts", import.meta.url).href);
const SECRETS = /"name": "packout-ember"|EMBER_LIVE_ENABLED|MODEL_API_KEY|\[core\]|BEGIN [A-Z ]*PRIVATE KEY/;
const ATTACKS = ["/photos/../package.json", "/photos/%2e%2e/package.json", "/photos/..%2fpackage.json", "/photos/%252e%252e/package.json",
  "/%2e%2e/package.json", "/.env", "/.env.example", "/photos/.env", "/photos/../.env.example", "/.git/config", "/photos/%2e%2e/.git/config",
  "/server/server.ts", "/photos/../server/static.ts", "/web/dist/../../package.json"];
for (const a of ATTACKS) {
  const r = handle("GET", a);
  if (r.status !== 404 || SECRETS.test(String(r.body))) problems.push(`GET ${a} returned ${r.status} (expected 404 with no repo content) (R15)`);
}
notes.push(`${ATTACKS.length} traversal and dotfile probes`);

const run = JSON.parse(read("data/fixtures/run.json"));
const box = JSON.parse(read("data/fixtures/pack.json")).boxes?.[0];
const expect = (label, r, status) => { if (r.status !== status) problems.push(`${label} returned ${r.status}, expected ${status} (R9)`); };
expect("POST approve before the line was listed", handle("POST", `/api/review/${run.items[0].id}/approve`), 409);
expect("POST approve-listed before the lines were listed", handle("POST", "/api/review/approve-listed", JSON.stringify({ ids: [run.items[0].id] })), 409);
expect("POST /api/review/approve-confident (bulk route must not exist)", handle("POST", "/api/review/approve-confident"), 404);
if (box) expect("POST box approve before Pack listed it", handle("POST", `/api/pack/box/${box.box_id}/approve`), 409);
else problems.push("data/fixtures/pack.json has no boxes to approve (R9)");
const csv = String(handle("GET", "/api/export.csv").body).trim().split("\n");
if (csv.length !== 1) problems.push(`export has ${csv.length - 1} line(s) before any approval (R9)`);
const needs = run.items.find((i) => i.needs_review);
handle("GET", "/api/review");
if (needs) expect("POST approve-listed with a line that needs a closer look", handle("POST", "/api/review/approve-listed", JSON.stringify({ ids: [needs.id] })), 409);
notes.push("approval probes: unlisted line, unlisted list, bulk route, unlisted box, empty export, needs-a-closer-look line");

report("check-server (R9 approvals, R15 static confinement)", problems, notes);
