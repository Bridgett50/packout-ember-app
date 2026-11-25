// PackOut Ember API server. Default mode is replay: it serves recorded/MOCK data and cannot call Muse Ember.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join, extname } from "node:path";
import { resolveStatic } from "./static.ts";
import { readSettings, HARD_STOP_USD, LIVE_DEMO_CAP_USD, EMBER_MODEL } from "./config.ts";
import { Ledger } from "./ledger.ts";
import { toCsv } from "./export.ts";

const settings = readSettings();
const ledger = new Ledger(settings.ledgerPath);
const ROOT = process.cwd();
const fixture = (name: string) => JSON.parse(readFileSync(join(ROOT, "data/fixtures", `${name}.json`), "utf8"));
// Review decisions are kept in memory only (replay mode never writes to disk).
const decisions = new Map<string, "approved" | "rejected">();

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".json": "application/json" };

export function handle(method: string, url: string): { status: number; type: string; body: string | Buffer } {
  const path = url.split("?")[0];
  const json = (status: number, data: unknown) => ({ status, type: "application/json", body: JSON.stringify(data) });
  if (path === "/api/status") return json(200, {
    mode: settings.mode, liveEnabled: settings.mode === "private" && settings.liveEnabled, model: EMBER_MODEL,
    hardStopUsd: HARD_STOP_USD, liveDemoCapUsd: LIVE_DEMO_CAP_USD, spentUsd: ledger.totalUsd(), liveCalls: ledger.entries().length,
  });
  if (path === "/api/job") return json(200, fixture("job"));
  if (path === "/api/run" || path === "/api/review") {
    const run = fixture("run");
    run.items = run.items.map((i: any) => ({ ...i, status: decisions.get(i.id) ?? i.status }));
    if (path === "/api/review") run.items = run.items.filter((i: any) => i.needs_review);
    return json(200, run);
  }
  const m = path.match(/^\/api\/review\/(item-\d+)\/(approve|reject)$/);
  if (m && method === "POST") { decisions.set(m[1], m[2] === "approve" ? "approved" : "rejected"); return json(200, { id: m[1], status: decisions.get(m[1]) }); }
  if (path === "/api/review/approve-confident" && method === "POST") {
    for (const i of fixture("run").items) if (!i.needs_review && !decisions.has(i.id)) decisions.set(i.id, "approved");
    return json(200, { ok: true });
  }
  if (path === "/api/pack") return json(200, fixture("pack"));
  if (path === "/api/export.csv") {
    const items = fixture("run").items.map((i: any) => ({ ...i, status: decisions.get(i.id) ?? i.status }));
    return { status: 200, type: "text/csv", body: toCsv(items) };
  }
  if (path === "/api/trace") return json(200, { live: ledger.entries(), mock: fixture("trace") });
  if (path.startsWith("/api/live/")) {
    if (settings.mode !== "private") return json(403, { error: "Replay mode: live Muse Ember calls are disabled on this deployment." });
    return json(503, { error: "Live calls are not wired in Gate 1." });
  }
  // Static: photos/ and web/dist/ only (server/static.ts). Traversal, dotfiles, and anything else get 404.
  const file = resolveStatic(path, ROOT);
  if (file) return { status: 200, type: TYPES[extname(file)] ?? "application/octet-stream", body: readFileSync(file) };
  // Single-page app fallback only for plain page paths (no dots, no encoded characters, not /api or /photos).
  const index = resolveStatic("/index.html", ROOT);
  if (index && /^\/[a-z0-9/_-]*$/i.test(path) && !path.startsWith("/api/") && !path.startsWith("/photos/")) return { status: 200, type: "text/html", body: readFileSync(index) };
  return json(404, { error: "not found" });
}

if (process.argv[1]?.endsWith("server.ts")) {
  const port = Number(process.env.PORT || 8787);
  createServer((req, res) => {
    const r = handle(req.method || "GET", req.url || "/");
    res.writeHead(r.status, { "Content-Type": r.type });
    res.end(r.body);
  }).listen(port, () => console.log(`PackOut Ember (${settings.mode} mode) on http://localhost:${port}`));
}
