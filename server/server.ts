// PackOut Ember API server. Default mode is replay: it serves recorded/MOCK data and cannot call Muse Ember.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join, extname } from "node:path";
import { resolveStatic } from "./static.ts";
import { readSettings, HARD_STOP_USD, LIVE_DEMO_CAP_USD, EMBER_MODEL } from "./config.ts";
import { Ledger } from "./ledger.ts";
import { toCsv } from "./export.ts";
import { ReviewState, ApprovalError } from "./review.ts";

const settings = readSettings();
const ledger = new Ledger(settings.ledgerPath);
const ROOT = process.cwd();
const fixture = (name: string) => JSON.parse(readFileSync(join(ROOT, "data/fixtures", `${name}.json`), "utf8"));
// Review and box decisions are kept in memory only (replay mode never writes to disk).
export const review = new ReviewState();

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".json": "application/json" };

export function handle(method: string, url: string, body = ""): { status: number; type: string; body: string | Buffer } {
  const path = url.split("?")[0];
  const json = (status: number, data: unknown) => ({ status, type: "application/json", body: JSON.stringify(data) });
  if (path === "/api/status") return json(200, {
    mode: settings.mode, liveEnabled: settings.mode !== "replay" && settings.liveEnabled, model: EMBER_MODEL,
    hardStopUsd: HARD_STOP_USD, liveDemoCapUsd: LIVE_DEMO_CAP_USD, spentUsd: ledger.totalUsd(), liveCalls: ledger.entries().length,
  });
  if (path === "/api/job") return json(200, fixture("job"));
  if (path === "/api/run") {
    const run = fixture("run");
    run.items = run.items.map((i: any) => ({ ...i, status: review.status(i.id, i.status) }));
    return json(200, run);
  }
  // Review lists every drafted line: lines that need a closer look, then confident lines. Listing marks them shown.
  if (path === "/api/review" && method === "GET") {
    const run = fixture("run");
    review.markShown(run.items);
    run.items = run.items.map((i: any) => ({ ...i, status: review.status(i.id, i.status) }));
    return json(200, run);
  }
  try {
    const m = path.match(/^\/api\/review\/(item-\d+)\/(approve|reject)$/);
    if (m && method === "POST") {
      review.decide(fixture("run").items.find((i: any) => i.id === m[1]), m[2] as "approve" | "reject");
      return json(200, { id: m[1], status: review.status(m[1]) });
    }
    if (path === "/api/review/approve-listed" && method === "POST") {
      let ids: string[] = [];
      try { ids = JSON.parse(body || "{}").ids; } catch { return json(400, { error: "Body must be JSON: {\"ids\": [...]}" }); }
      return json(200, { approved: review.approveListed(ids, fixture("run").items) });
    }
    const bm = path.match(/^\/api\/pack\/box\/([A-Z]{2}-\d{2})\/approve$/);
    if (bm && method === "POST") {
      review.approveBox(fixture("pack").boxes.find((b: any) => b.box_id === bm[1]));
      return json(200, { box_id: bm[1], status: review.boxStatus(bm[1]) });
    }
  } catch (e) {
    if (e instanceof ApprovalError) return json(409, { error: e.message });
    throw e;
  }
  if (path === "/api/pack" && method === "GET") {
    const pack = fixture("pack");
    review.markBoxesShown(pack.boxes);
    const items = new Map(fixture("run").items.map((i: any) => [i.id, i]));
    pack.boxes = pack.boxes.map((b: any) => ({ ...b, status: review.boxStatus(b.box_id), lines: b.items.map((id: string) => ({ id, description: (items.get(id) as any)?.description, status: review.status(id) })) }));
    return json(200, pack);
  }
  if (path === "/api/export.csv") {
    return { status: 200, type: "text/csv", body: toCsv(review.exportRows<any>(fixture("run").items, fixture("pack").boxes)) };
  }
  if (path === "/api/trace") return json(200, { live: ledger.entries(), mock: fixture("trace") });
  if (path.startsWith("/api/live/")) {
    if (settings.mode === "replay") return json(403, { error: "Replay mode: live Muse Ember calls are disabled on this deployment." });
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
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 65_536) req.destroy(); });
    req.on("end", () => {
      const r = handle(req.method || "GET", req.url || "/", body);
      res.writeHead(r.status, { "Content-Type": r.type });
      res.end(r.body);
    });
  }).listen(port, () => console.log(`PackOut Ember (${settings.mode} mode) on http://localhost:${port}`));
}
