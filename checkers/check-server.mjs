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
  "/server/server.ts", "/photos/../server/static.ts", "/web/dist/../../package.json", "/photos/openimages/ok.jpg::$DATA", "/photos/openimages/ok.jpg%3A%3A%24DATA"];
for (const a of ATTACKS) {
  const r = handle("GET", a);
  if (r.status !== 404 || SECRETS.test(String(r.body))) problems.push(`GET ${a} returned ${r.status} (expected 404 with no repo content) (R15)`);
}
notes.push(`${ATTACKS.length} traversal and dotfile probes`);

const run = JSON.parse(read("data/fixtures/run.json"));
const box = JSON.parse(read("data/fixtures/pack.json")).boxes?.[0];
const JSON_HDR = { "content-type": "application/json" };
const expect = (label, r, status) => { if (r.status !== status) problems.push(`${label} returned ${r.status}, expected ${status} (R9)`); };

expect("POST without Content-Type: application/json", handle("POST", `/api/review/${run.items[0].id}/approve`, "{}"), 415);
expect("POST approve without a review token", handle("POST", `/api/review/${run.items[0].id}/approve`, "{}", JSON_HDR), 403);
expect("POST approve-listed without a review token", handle("POST", "/api/review/approve-listed", JSON.stringify({ ids: [run.items[0].id] }), JSON_HDR), 403);
expect("POST /api/review/approve-confident (bulk route must not exist)", handle("POST", "/api/review/approve-confident", "{}", JSON_HDR), 404);
if (box) expect("POST box approve without a review token", handle("POST", `/api/pack/box/${box.box_id}/approve`, "{}", JSON_HDR), 403);
else problems.push("data/fixtures/pack.json has no boxes to approve (R9)");
expect("POST /api/export/confirm without a review token", handle("POST", "/api/export/confirm", "{}", JSON_HDR), 403);
expect("GET /api/export.csv before confirm-export", handle("GET", "/api/export.csv"), 409);

const revRes = handle("GET", "/api/review");
const cookie = revRes.headers?.["Set-Cookie"]?.split(";")[0] || "";
const reviewToken = JSON.parse(String(revRes.body)).reviewToken;
const sessHdr = { "content-type": "application/json", cookie };
expect("POST approve after GET /api/review but before shown-ack", handle("POST", `/api/review/${run.items[0].id}/approve`, JSON.stringify({ reviewToken }), sessHdr), 409);
if (box) expect("POST box approve with token before Pack listed it", handle("POST", `/api/pack/box/${box.box_id}/approve`, JSON.stringify({ reviewToken }), sessHdr), 409);
expect("POST /api/export/confirm with token but no approved lines", handle("POST", "/api/export/confirm", JSON.stringify({ reviewToken }), sessHdr), 409);

const needs = run.items.find((i) => i.needs_review);
if (needs) {
  handle("POST", "/api/review/shown", JSON.stringify({ id: needs.id, reviewToken }), sessHdr);
  expect("POST approve-listed with a line that needs a closer look", handle("POST", "/api/review/approve-listed", JSON.stringify({ ids: [needs.id], reviewToken }), sessHdr), 409);
}
notes.push("approval probes: 415 non-JSON POST, missing review token (403), shown-ack required, bulk route, unlisted box, unconfirmed export, needs-a-closer-look line");

report("check-server (R9 approvals, R15 static confinement)", problems, notes);
