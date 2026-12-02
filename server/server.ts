// PackOut Ember API server. Default mode is replay: it serves recorded/MOCK data and cannot call Muse Ember.
import { appPackBoxes, boxLines, padWrappedLines } from "./pack-items.ts";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join, extname } from "node:path";
import { randomBytes } from "node:crypto";
import { resolveStatic } from "./static.ts";
import { readSettings, assertLiveDemoStorage, listenAddress, HARD_STOP_USD, LIVE_DEMO_CAP_USD, EMBER_MODEL } from "./config.ts";
import { Ledger } from "./ledger.ts";
import { toCsv } from "./export.ts";
import { buildContentsImportWorkbook, claimFromFixture } from "./contents-import.ts";
import { buildProductLinksWorkbook, productLinksToCsv } from "./product-links.ts";
import { ReviewState, ApprovalError, type DraftItem } from "./review.ts";
import { ShareStore, isShareToken, renderSharePage, renderShareMissing } from "./share.ts";
import { PortalStore, isPortalToken } from "./portal-links.ts";
import { buildPortalView, portalInventoryCsv } from "./portal-view.ts";
import { checkSenderDns } from "./sender-dns.ts";
import { EmberClient } from "./ember-client.ts";
import { countSerperCredits, liveProductLookupEnabled, serperEnabled, bestBuyEnabled } from "./product-lookup.ts";
import { reserveLookup, dailyLookupCap, sessionLookupCap, lookupsUsedToday } from "./lookup-cap.ts";
import { lookupProductMatch, type MatchLookupOptions } from "./product-match.ts";
import { describeUploadedPhoto, photoDescribeEnabled, museRelay, withFallback, fakeDescribeClient, describeUsageToday, dailyDescribeCap, dailyDescribeUsd, photoBytesToDataUrl, type DescribeClient } from "./photo-describe.ts";
import sharp from "sharp";
import { placardRemainsOnRecord, renderPlacardSvg, type RoomPlacard } from "./field-ops.ts";
import { renderPaperQrSvg, type PaperQrLabel } from "./pack-labels.ts";
import { loadCommittedTrace } from "./trace-summary.ts";
import { assembleOpsPayload } from "./ops-payload.ts";

const settings = readSettings();
assertLiveDemoStorage(settings);
const ledger = new Ledger(settings.ledgerPath);
const ROOT = process.cwd();
const fixture = (name: string) => JSON.parse(readFileSync(join(ROOT, "data/fixtures", `${name}.json`), "utf8"));

// Per-visitor review and export state kept in memory only (replay mode never writes to disk).
const sessions = new Map<string, ReviewState>();
const shares = new ShareStore();
const portals = new PortalStore<ReviewState>();
const MAX_SESSIONS = 1000;
const SESSION_CREATES_PER_MIN = 20;
const SESSION_CREATE_WINDOW_MS = 60_000;
const createsByIp = new Map<string, number[]>();

export type HeaderMap = Record<string, string | string[] | undefined>;
export interface HandleResult {
  status: number;
  type: string;
  body: string | Buffer;
  headers?: Record<string, string>;
}

function headerValue(headers: HeaderMap, name: string): string {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
  }
  return "";
}

function parseSessionId(headers: HeaderMap): string | null {
  const raw = headerValue(headers, "cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === "pe_session") {
      const val = part.slice(idx + 1).trim();
      if (val && sessions.has(val)) return val;
    }
  }
  return null;
}

// LRU: move a used session to the back so evictions drop the oldest unused one.
function touchSession(sid: string): ReviewState | undefined {
  const review = sessions.get(sid);
  if (!review) return undefined;
  sessions.delete(sid);
  sessions.set(sid, review);
  return review;
}

function lookupSession(headers: HeaderMap): ReviewState | null {
  const existing = parseSessionId(headers);
  if (!existing) return null;
  return touchSession(existing) ?? null;
}

function trustProxyEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.TRUST_PROXY ?? "").trim().toLowerCase();
  return v !== "" && v !== "0" && v !== "false" && v !== "no" && v !== "off";
}

// Rate-limit key: the socket remote address by default. X-Forwarded-For / X-Real-IP are
// honored only when TRUST_PROXY is explicitly set, and then the rightmost untrusted hop is used.
function clientIp(headers: HeaderMap, remoteAddress = "", env: Record<string, string | undefined> = process.env): string {
  const socket = remoteAddress || "unknown";
  if (!trustProxyEnabled(env)) return socket;
  const xff = headerValue(headers, "x-forwarded-for");
  if (xff) {
    const hops = xff.split(",").map((s) => s.trim()).filter(Boolean);
    if (hops.length) return hops[hops.length - 1];
  }
  const real = headerValue(headers, "x-real-ip").trim();
  if (real) return real;
  return socket;
}

function allowNewSession(ip: string, now = Date.now()): boolean {
  const start = now - SESSION_CREATE_WINDOW_MS;
  const times = (createsByIp.get(ip) ?? []).filter((t) => t > start);
  if (times.length >= SESSION_CREATES_PER_MIN) {
    createsByIp.set(ip, times);
    return false;
  }
  times.push(now);
  createsByIp.set(ip, times);
  return true;
}

// Never evict a session that has acks or approvals while an idle, unreviewed session exists.
function evictIdleSession(): boolean {
  for (const [sid, state] of sessions) {
    if (!state.hasReviewActivity()) {
      sessions.delete(sid);
      return true;
    }
  }
  return false;
}

// Sessions are created only on GET /api/review. Other /api routes never create one.
function createSession(): { review: ReviewState; setCookie: string } {
  const sid = randomBytes(16).toString("hex");
  const review = new ReviewState();
  sessions.set(sid, review);
  return { review, setCookie: `pe_session=${sid}; Path=/; HttpOnly; SameSite=Lax` };
}

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".json": "application/json" };

// Company (tenant) ids match the browser store's slug rule (web/src/launch/store.ts storeKey).
function companyId(v: unknown): string | null {
  return typeof v === "string" && /^[a-z0-9-]{1,60}$/.test(v) ? v : null;
}

export function handle(method: string, url: string, body = "", headers: HeaderMap = {}, remoteAddress = ""): HandleResult {
  const path = url.split("?")[0];
  const query = new URLSearchParams(url.includes("?") ? url.slice(url.indexOf("?") + 1) : "");

  if (path.startsWith("/api/")) {
    let review = lookupSession(headers);
    let setCookie: string | undefined;
    // Only GET /api/review may create a session (and set the cookie). Other routes never do.
    if (!review && path === "/api/review" && method === "GET") {
      const ip = clientIp(headers, remoteAddress);
      const jsonEarly = (status: number, data: unknown): HandleResult => ({
        status,
        type: "application/json",
        body: JSON.stringify(data),
      });
      if (!allowNewSession(ip)) {
        return jsonEarly(429, { error: "Too many new review sessions from this address. Try again in a minute." });
      }
      if (sessions.size >= MAX_SESSIONS && !evictIdleSession()) {
        return jsonEarly(503, { error: "Review session capacity is full." });
      }
      const created = createSession();
      review = created.review;
      setCookie = created.setCookie;
    }
    const state = review ?? new ReviewState();
    const outHeaders: Record<string, string> | undefined = setCookie ? { "Set-Cookie": setCookie } : undefined;
    const json = (status: number, data: unknown): HandleResult => ({
      status,
      type: "application/json",
      body: JSON.stringify(data),
      ...(outHeaders ? { headers: outHeaders } : {}),
    });

    if (method === "POST") {
      const ct = headerValue(headers, "content-type").split(";")[0].trim().toLowerCase();
      if (ct !== "application/json") {
        return json(415, { error: "Content-Type must be application/json." });
      }
    }

    let parsedBody: Record<string, any> = {};
    if (method === "POST" && body.trim() !== "") {
      try {
        const v = JSON.parse(body);
        if (!v || typeof v !== "object" || Array.isArray(v)) return json(400, { error: "JSON body must be an object." });
        parsedBody = v;
      } catch {
        return json(400, { error: "Malformed JSON body." });
      }
    }

    if (path === "/api/status") return json(200, {
      mode: settings.mode, liveEnabled: settings.mode !== "replay" && settings.liveEnabled, model: EMBER_MODEL,
      hardStopUsd: HARD_STOP_USD, liveDemoCapUsd: LIVE_DEMO_CAP_USD, spentUsd: ledger.totalUsd(), liveCalls: ledger.entries().length,
      productLookup: liveProductLookupEnabled(),
      serperEnabled: serperEnabled(),
      bestBuyEnabled: bestBuyEnabled(),
      serperCreditsUsed: countSerperCredits(),
      productLookupDailyCap: dailyLookupCap(),
      productLookupSessionCap: sessionLookupCap(),
      productLookupUsedToday: lookupsUsedToday(),
      photoDescribe: photoDescribeEnabled() || process.env.PHOTO_DESCRIBE_FAKE === "yes",
      photoDescribeDailyCap: dailyDescribeCap(),
      photoDescribeDailyUsd: dailyDescribeUsd(),
      photoDescribeUsedToday: describeUsageToday().count,
    });
    if (path === "/api/job") return json(200, fixture("job"));
    if (path === "/api/claim") return json(200, fixture("claim"));
    if (path === "/api/ops") {
      const ops = fixture("ops");
      const claim = fixture("claim");
      const assembled = assembleOpsPayload(ops, claim);
      if (!assembled.ok) return json(500, { error: "Ops safety checks failed.", errors: assembled.errors });
      const body = assembled.body as typeof ops;
      const jobStatus = String(claim.job?.status ?? "active");
      const packoutComplete = Boolean(claim.schedule?.packout_complete);
      body.placards = (body.placards ?? []).map((p: RoomPlacard) => ({
        ...p,
        svg: renderPlacardSvg(p),
        on_record: placardRemainsOnRecord(p, { status: jobStatus, packout_complete: packoutComplete }),
      }));
      body.paper_labels = (body.paper_labels ?? []).map((l: PaperQrLabel) => ({
        ...l,
        svg: renderPaperQrSvg(l),
      }));
      return json(200, body);
    }
    if (path === "/api/run") {
      const run = fixture("run");
      run.items = run.items.map((i: any) => ({ ...i, status: state.status(i.id, i.status) }));
      return json(200, run);
    }

    // Review lists every drafted line and issues a per-session reviewToken; lines require shown-ack before approval.
    if (path === "/api/review" && method === "GET") {
      const run = fixture("run");
      run.items = review!.withUploaded(run.items);
      const reviewToken = review!.markListed(run.items);
      run.items = run.items.map((i: any) => ({
        ...i,
        status: review!.status(i.id, i.status),
        product_match: review!.productMatchFor(i),
      }));
      return json(200, { ...run, reviewToken });
    }

    const checkReviewToken = (): HandleResult | null => {
      const expected = review?.getReviewToken();
      const provided = typeof parsedBody.reviewToken === "string" ? parsedBody.reviewToken : headerValue(headers, "x-review-token");
      if (!review || !expected || !provided || provided !== expected) return json(403, { error: "Missing or invalid review token." });
      return null;
    };

    try {
      if (path === "/api/review/shown" && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        if (typeof parsedBody.id !== "string" || !parsedBody.id) return json(400, { error: "Body must include string id." });
        review!.ackShown(parsedBody.id);
        return json(200, { id: parsedBody.id, shown: true });
      }
      const m = path.match(/^\/api\/review\/(item-\d+)\/(approve|reject)$/);
      if (m && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        review!.decide(review!.withUploaded(fixture("run").items).find((i: any) => i.id === m[1]), m[2] as "approve" | "reject");
        return json(200, { id: m[1], status: review!.status(m[1]) });
      }
      if (path === "/api/review/approve-listed" && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        const ids = parsedBody.ids;
        if (!Array.isArray(ids)) return json(400, { error: "Body must be JSON: {\"ids\": [...], \"reviewToken\": \"...\"}" });
        return json(200, { approved: review!.approveListed(ids, review!.withUploaded(fixture("run").items)) });
      }
      if (path === "/api/review/product-match" && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        if (typeof parsedBody.id !== "string" || !parsedBody.id) return json(400, { error: "Body must include string id." });
        const action = parsedBody.action;
        if (action !== "approve" && action !== "reject" && action !== "edit" && action !== "retry" && action !== "lookup") {
          return json(400, { error: "Body must include action: reject, edit, retry, lookup, or approve." });
        }
        const item = review!.withUploaded(fixture("run").items).find((i: any) => i.id === parsedBody.id);
        const product_match = review!.decideProductMatch(item, action, {
          product_name: parsedBody.product_name,
          model: parsedBody.model,
          link_url: parsedBody.link_url,
          link_kind: parsedBody.link_kind,
          price: parsedBody.price,
          price_source: parsedBody.price_source,
          price_date: parsedBody.price_date,
          store: parsedBody.store,
        });
        return json(200, { id: parsedBody.id, product_match });
      }
      if (path === "/api/review/product-lookup" && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        if (typeof parsedBody.id !== "string" || !parsedBody.id) return json(400, { error: "Body must include string id." });
        const item = fixture("run").items.find((i: any) => i.id === parsedBody.id);
        const product_match = review!.decideProductMatch(item, "lookup");
        return json(200, { id: parsedBody.id, product_match });
      }
      const bm = path.match(/^\/api\/pack\/box\/([A-Za-z0-9_-]+)\/approve$/);
      if (bm && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        review!.approveBox(appPackBoxes(fixture("pack"), fixture("run").items).find((b) => b.box_id === bm[1]));
        return json(200, { box_id: bm[1], status: review!.boxStatus(bm[1]) });
      }
      if (path === "/api/export/confirm" && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        const run = fixture("run");
        const pack = fixture("pack");
        review!.confirmExport(run.items);
        return json(200, { ...review!.exportStats(run.items, appPackBoxes(pack, run.items)), reviewToken: review!.getReviewToken() });
      }
      // Launch: role-split live portal links (customer 14, adjuster 13) and the insured-upload review queue (18).
      if (path === "/api/portal/links" && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        const role = parsedBody.role;
        if (role !== "customer" && role !== "adjuster") return json(400, { error: "role must be customer or adjuster." });
        const company = companyId(parsedBody.company);
        if (!company) return json(400, { error: "company (the active company id) is required." });
        const ttl = typeof parsedBody.ttlHours === "number" ? parsedBody.ttlHours : 72;
        try {
          const link = portals.create(review!, role, ttl, typeof parsedBody.createdBy === "string" ? parsedBody.createdBy : "staff", company);
          return json(200, { token: link.token, role: link.role, path: `/portal/${link.token}`, expiresAt: link.expiresAt });
        } catch (e) {
          return json(400, { error: (e as Error).message });
        }
      }
      if (path === "/api/portal/revoke" && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        if (!isPortalToken(parsedBody.token)) return json(400, { error: "A portal token is required." });
        const company = companyId(parsedBody.company);
        if (!company) return json(400, { error: "company (the active company id) is required." });
        const link = portals.revoke(review!, parsedBody.token, company);
        if (!link) return json(404, { error: "Portal link not found." });
        return json(200, { token: link.token, revokedAt: link.revokedAt });
      }
      if (path === "/api/portal/queue/decide" && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        const decision = parsedBody.decision;
        if (typeof parsedBody.id !== "string" || (decision !== "approve" && decision !== "send_back")) return json(400, { error: "Body needs id and decision (approve or send_back)." });
        const company = companyId(parsedBody.company);
        if (!company) return json(400, { error: "company (the active company id) is required." });
        try {
          const u = portals.decide(review!, parsedBody.id, decision, typeof parsedBody.note === "string" ? parsedBody.note : "", company);
          if (!u) return json(404, { error: "Upload not found." });
          return json(200, { id: u.id, status: u.status });
        } catch (e) {
          return json(409, { error: (e as Error).message });
        }
      }
      if (path === "/api/share" && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        const rows = review!.adjusterShareRows(fixture("run").items);
        if (rows.length === 0) return json(409, { error: "Approve at least one inventory line before creating an adjuster share link." });
        const snapshot = shares.create(rows, "Fictional PackOut Ember demo claim (MOCK)", review!);
        review!.setShareToken(snapshot.token);
        return json(200, { token: snapshot.token, path: `/share/${snapshot.token}`, revoked: false });
      }
      if (path === "/api/share/revoke" && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        const token = typeof parsedBody.token === "string" ? parsedBody.token : review!.getShareToken();
        if (!token || !isShareToken(token)) return json(400, { error: "A share token is required to revoke a link." });
        const snapshot = shares.revoke(token, review!);
        if (!snapshot) return json(404, { error: "Share link not found." });
        return json(200, { token, path: `/share/${token}`, revoked: true });
      }
    } catch (e) {
      if (e instanceof ApprovalError) return json(409, { error: e.message });
      throw e;
    }

    if (path === "/api/portal/links" && method === "GET") {
      if (!review) return json(200, { links: [], audit: [] });
      const company = companyId(query.get("company"));
      if (!company) return json(400, { error: "company (the active company id) is required." });
      const now = Date.now();
      return json(200, {
        links: portals.listFor(review, company).map((l) => ({ token: l.token, role: l.role, path: `/portal/${l.token}`, createdAt: l.createdAt, expiresAt: l.expiresAt, revokedAt: l.revokedAt, live: !l.revokedAt && Date.parse(l.expiresAt) > now })),
        audit: portals.auditFor(review, company).slice(-100),
        reviewToken: review.getReviewToken(),
      });
    }
    if (path === "/api/portal/queue" && method === "GET") {
      if (!review) return json(200, { uploads: [] });
      const company = companyId(query.get("company"));
      if (!company) return json(400, { error: "company (the active company id) is required." });
      return json(200, { uploads: portals.queueFor(review, company), reviewToken: review.getReviewToken() });
    }
    const pv = path.match(/^\/api\/portal\/v\/([a-f0-9]{64})(\/upload|\/inventory\.csv)?$/);
    if (pv) {
      const action = pv[2] === "/upload" ? "upload" : pv[2] === "/inventory.csv" ? "download inventory.csv" : "view";
      if ((action === "upload") !== (method === "POST") || (action !== "upload" && method !== "GET")) return json(405, { error: "Method not allowed." });
      const acc = portals.access(pv[1], action);
      if (!acc.ok) return json(acc.status, { error: acc.reason });
      const fx = { claim: fixture("claim"), job: fixture("job"), run: fixture("run"), pack: { boxes: appPackBoxes(fixture("pack"), fixture("run").items) }, ops: fixture("ops") };
      if (action === "upload") {
        const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
        const r = portals.submitUpload(acc.link, parsedBody, fx.claim.schedule.rooms_in_scope, today);
        if (!r.ok) return json(r.errors[0]?.startsWith("Only the customer") ? 403 : 400, { error: r.errors[0], errors: r.errors });
        return json(200, { id: r.upload.id, status: r.upload.status });
      }
      if (action === "download inventory.csv") {
        if (acc.link.role !== "adjuster") return json(403, { error: "Downloads are on the adjuster link only." });
        return { status: 200, type: "text/csv", body: portalInventoryCsv(acc.link, fx), headers: { "Content-Disposition": "attachment; filename=\"approved-inventory.csv\"", "Cache-Control": "no-store" } };
      }
      return { status: 200, type: "application/json", body: JSON.stringify(buildPortalView(acc.link, fx, portals.uploadsVisibleTo(acc.link))), headers: { "Cache-Control": "no-store" } };
    }

    if (path === "/api/pack" && method === "GET") {
      // Box cards list the pack log's own items, each tied to the Review line for the same photo (server/pack-items.ts).
      const pack = fixture("pack");
      const runItems = fixture("run").items;
      state.markBoxesShown(appPackBoxes(pack, runItems));
      pack.boxes = pack.boxes.map((b: any) => {
        const app = appPackBoxes({ ...pack, boxes: [b] }, runItems)[0];
        return { ...app, source_items: b.items, status: state.boxStatus(b.box_id), lines: boxLines(pack, runItems, b).map((l) => ({ ...l, status: state.status(l.id) })) };
      });
      return json(200, { ...pack, padWrappedLines: padWrappedLines(pack, runItems), reviewToken: state.getReviewToken() });
    }
    if (path === "/api/export" && method === "GET") {
      const run = fixture("run");
      const pack = fixture("pack");
      const shareToken = state.getShareToken();
      const share = shareToken ? shares.get(shareToken) : undefined;
      return json(200, {
        ...state.exportStats(run.items, appPackBoxes(pack, run.items)),
        reviewToken: state.getReviewToken(),
        adjusterShare: state.adjusterShareRows(run.items),
        shareLink: share ? { token: share.token, path: `/share/${share.token}`, revoked: share.revoked } : null,
      });
    }
    if (path === "/api/export.csv" && method === "GET") {
      if (!state.isExportConfirmed()) {
        return json(409, { error: "Export must be confirmed on the Export screen before downloading CSV." });
      }
      return {
        status: 200,
        type: "text/csv",
        body: toCsv(state.exportRows<any>(fixture("run").items, appPackBoxes(fixture("pack"), fixture("run").items))),
        ...(outHeaders ? { headers: outHeaders } : {}),
      };
    }
    if (path === "/api/export.contents.xlsx" && method === "GET") {
      if (!state.isExportConfirmed()) {
        return json(409, { error: "Export must be confirmed on the Export screen before downloading the contents workbook." });
      }
      const rows = state.exportRows<any>(fixture("run").items, appPackBoxes(fixture("pack"), fixture("run").items));
      const body = buildContentsImportWorkbook(claimFromFixture(fixture("claim")), rows);
      return {
        status: 200,
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        body,
        headers: {
          "Content-Disposition": 'attachment; filename="packout-ember-contents.xlsx"',
          ...(outHeaders ?? {}),
        },
      };
    }
    if (path === "/api/export.product-links.xlsx" && method === "GET") {
      if (!state.isExportConfirmed()) {
        return json(409, { error: "Export must be confirmed on the Export screen before downloading the product links report." });
      }
      const rows = state.exportRows<any>(fixture("run").items, appPackBoxes(fixture("pack"), fixture("run").items));
      return {
        status: 200,
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        body: buildProductLinksWorkbook(rows),
        headers: {
          "Content-Disposition": 'attachment; filename="packout-ember-product-links.xlsx"',
          ...(outHeaders ?? {}),
        },
      };
    }
    if (path === "/api/export.product-links.csv" && method === "GET") {
      if (!state.isExportConfirmed()) {
        return json(409, { error: "Export must be confirmed on the Export screen before downloading the product links report." });
      }
      const rows = state.exportRows<any>(fixture("run").items, appPackBoxes(fixture("pack"), fixture("run").items));
      return {
        status: 200,
        type: "text/csv",
        body: productLinksToCsv(rows),
        headers: {
          "Content-Disposition": 'attachment; filename="packout-ember-product-links.csv"',
          ...(outHeaders ?? {}),
        },
      };
    }
    if (path === "/api/trace") return json(200, { live: ledger.entries(), mock: fixture("trace"), ...loadCommittedTrace() });
    if (path.startsWith("/api/live/")) {
      if (settings.mode === "replay") return json(403, { error: "Replay mode: live Muse Ember calls are disabled on this deployment." });
      return json(503, { error: "Live calls are not wired in Gate 1." });
    }
    return json(404, { error: "not found" });
  }

  const sharePath = path.match(/^\/share\/([a-f0-9]{64})$/);
  if (method === "GET" && sharePath) {
    const snapshot = shares.get(sharePath[1]);
    if (!snapshot) {
      const missing = renderShareMissing("missing");
      return { status: missing.status, type: "text/html", body: missing.body };
    }
    if (snapshot.revoked) {
      const missing = renderShareMissing("revoked");
      return { status: missing.status, type: "text/html", body: missing.body };
    }
    return { status: 200, type: "text/html", body: renderSharePage(snapshot) };
  }

  // Static: photos/ and web/dist/ only (server/static.ts). Traversal, dotfiles, and anything else get 404.
  const file = resolveStatic(path, ROOT);
  if (file) return { status: 200, type: TYPES[extname(file)] ?? "application/octet-stream", body: readFileSync(file) };
  // Single-page app fallback only for plain page paths (no dots, no encoded characters, not /api or /photos).
  const index = resolveStatic("/index.html", ROOT);
  if (index && /^\/[a-z0-9/_-]*$/i.test(path) && !path.startsWith("/api/") && !path.startsWith("/photos/")) return { status: 200, type: "text/html", body: readFileSync(index) };
  return { status: 404, type: "application/json", body: JSON.stringify({ error: "not found" }) };
}

let describeClientForTests: DescribeClient | null | undefined;
export function setDescribeClientForTests(client: DescribeClient | null | undefined): void {
  describeClientForTests = client;
}

// The same Muse Ember client the offline run script uses. Only built when PHOTO_DESCRIBE=muse and a key is set.
function describeClient(): DescribeClient | null {
  if (describeClientForTests !== undefined) return describeClientForTests;
  if (process.env.PHOTO_DESCRIBE_FAKE === "yes") return fakeDescribeClient();
  if (!photoDescribeEnabled()) return null;
  const build = (apiBase: string, apiKey: string | undefined): DescribeClient | null => {
    try {
      return new EmberClient({
        mode: "private", // tags the ledger entry only; the real limits are the caps in photo-describe.ts and the $6 ledger stop
        liveEnabled: true,
        apiKey,
        apiBase,
        ledger,
      });
    } catch {
      return null;
    }
  };
  // Optional relay (cf-relay/, a Cloudflare Worker) first, then the direct call as the fallback.
  const direct = process.env.MODEL_API_KEY ? build(settings.apiBase, process.env.MODEL_API_KEY) : null;
  const relay = museRelay();
  const viaRelay = relay ? build(relay.apiBase, relay.secret) : null;
  return viaRelay ? withFallback(viaRelay, direct) : direct;
}

const MAX_UPLOADED_LINES = 10;

// POST /api/review/photo: Muse describes the photo, the line is added to this session's Review, and the store lookup runs on it.
async function handlePhotoUpload(headers: HeaderMap, body: string): Promise<HandleResult> {
  const json = (status: number, data: unknown): HandleResult => ({ status, type: "application/json", body: JSON.stringify(data) });
  const review = lookupSession(headers);
  if (!review) return json(403, { error: "Missing or invalid review token." });
  const ct = headerOf(headers, "content-type").split(";")[0].trim().toLowerCase();
  if (ct !== "application/json") return json(415, { error: "Content-Type must be application/json." });
  let parsed: Record<string, any> = {};
  try {
    const v = JSON.parse(body);
    if (!v || typeof v !== "object" || Array.isArray(v)) return json(400, { error: "JSON body must be an object." });
    parsed = v;
  } catch {
    return json(400, { error: "Malformed JSON body." });
  }
  const expected = review.getReviewToken();
  const provided = typeof parsed.reviewToken === "string" ? parsed.reviewToken : headerOf(headers, "x-review-token");
  if (!expected || !provided || provided !== expected) return json(403, { error: "Missing or invalid review token." });
  const client = describeClient();
  if (!client) return json(409, { error: "Photo descriptions are off on this server." });
  if (review.uploadedLines().length >= MAX_UPLOADED_LINES) return json(429, { error: "This session already has 10 photo lines. Start a new session to add more." });
  let bytes: Buffer;
  try {
    bytes = Buffer.from(String(parsed.data_base64 ?? ""), "base64");
    if (bytes.length === 0 || bytes.length > 1_300_000) return json(400, { error: "The photo is empty or too large. Use a photo under 1 MB." });
    await sharp(bytes).metadata();
  } catch {
    return json(400, { error: "The photo could not be read. Use a JPEG, PNG, or WebP." });
  }
  const jpeg = await sharp(bytes, { failOn: "none" }).rotate().resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
  const photoId = `photo-${randomBytes(6).toString("hex")}`;
  const outcome = await describeUploadedPhoto(
    { photoId, room: String(parsed.room ?? "").slice(0, 80), bytes: jpeg },
    {
      client,
      loadSpend: async () => ledger.entries().map((e) => ({ feature: String(e.feature), recorded_at: String(e.time), cost_usd: Number(e.cost_usd) })),
      nextLineId: () => `item-${100 + review.uploadedLines().length + 1}`,
      lookup: liveProductLookupEnabled()
        ? async (item) => {
            const gate = reserveLookup(expected ?? "anonymous");
            if (!gate.ok) return null;
            return lookupProductMatch(item, productLookupOptions());
          }
        : undefined,
    },
  );
  if (outcome.status !== "described") return json(200, { status: outcome.status, message: outcome.message });
  const thumb = await photoBytesToDataUrl(jpeg);
  const line = { ...outcome.line, photo: "", photo_data_url: thumb };
  review.addUploadedLine(line as unknown as DraftItem);
  return json(200, { status: "described", message: outcome.message, line, cost_usd: outcome.cost_usd });
}

function productLookupOptions(): MatchLookupOptions {
  const enabled = liveProductLookupEnabled();
  let ember: EmberClient | null = null;
  if (enabled && settings.mode !== "replay" && settings.liveEnabled && settings.hasKey) {
    try {
      ember = new EmberClient({
        mode: settings.mode,
        liveEnabled: settings.liveEnabled,
        hasPasscode: settings.hasPasscode,
        apiKey: process.env.MODEL_API_KEY,
        apiBase: settings.apiBase,
        ledger,
      });
    } catch {
      ember = null;
    }
  }
  return {
    allowLive: enabled,
    fetchImpl: enabled ? fetch : undefined,
    ember,
    // No Muse Ember client (replay demo, no model key): pick with a plain word-match rule instead of AI.
    heuristicPick: enabled && !ember,
  };
}

function headerOf(headers: HeaderMap, name: string): string {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
  }
  return "";
}

export async function handleRequest(method: string, url: string, body = "", headers: HeaderMap = {}, remoteAddress = ""): Promise<HandleResult> {
  const path = url.split("?")[0];
  if (path === "/api/launch/sender-dns" && method === "GET") {
    const q = new URLSearchParams(url.split("?")[1] ?? "");
    const result = await checkSenderDns((q.get("domain") ?? "").trim().toLowerCase(), (q.get("selector") ?? "").trim());
    return { status: result.error ? 400 : 200, type: "application/json", body: JSON.stringify(result) };
  }
  if (method === "POST" && path === "/api/review/photo") return handlePhotoUpload(headers, body);
  const liveRoute = method === "POST" && (path === "/api/review/product-match" || path === "/api/review/product-lookup");
  if (!liveRoute || !liveProductLookupEnabled()) return handle(method, url, body, headers, remoteAddress);

  const review = lookupSession(headers);
  const json = (status: number, data: unknown): HandleResult => ({ status, type: "application/json", body: JSON.stringify(data) });
  if (!review) return json(403, { error: "Missing or invalid review token." });
  let parsedBody: Record<string, any> = {};
  const ct = headerOf(headers, "content-type").split(";")[0].trim().toLowerCase();
  if (ct !== "application/json") return json(415, { error: "Content-Type must be application/json." });
  if (body.trim() !== "") {
    try {
      const v = JSON.parse(body);
      if (!v || typeof v !== "object" || Array.isArray(v)) return json(400, { error: "JSON body must be an object." });
      parsedBody = v;
    } catch {
      return json(400, { error: "Malformed JSON body." });
    }
  }
  const expected = review.getReviewToken();
  const provided = typeof parsedBody.reviewToken === "string" ? parsedBody.reviewToken : headerOf(headers, "x-review-token");
  if (!expected || !provided || provided !== expected) return json(403, { error: "Missing or invalid review token." });
  if (typeof parsedBody.id !== "string" || !parsedBody.id) return json(400, { error: "Body must include string id." });
  const action = path === "/api/review/product-lookup" ? "lookup" : parsedBody.action;
  if (action !== "approve" && action !== "reject" && action !== "edit" && action !== "retry" && action !== "lookup") {
    return json(400, { error: "Body must include action: reject, edit, retry, lookup, or approve." });
  }
  const item = review.withUploaded(fixture("run").items).find((i: any) => i.id === parsedBody.id);
  // Only actions that really call Serper count against the caps (lookup, retry, and reject, which looks up a replacement).
  if (action === "lookup" || action === "retry" || action === "reject") {
    const gate = reserveLookup(expected ?? "anonymous");
    if (!gate.ok) return json(429, { error: gate.error, limit: gate.reason });
  }
  try {
    const product_match = await review.decideProductMatchAsync(item, action, {
      product_name: parsedBody.product_name,
      model: parsedBody.model,
      link_url: parsedBody.link_url,
      link_kind: parsedBody.link_kind,
      price: parsedBody.price,
      price_source: parsedBody.price_source,
      price_date: parsedBody.price_date,
      store: parsedBody.store,
    }, productLookupOptions());
    return json(200, { id: parsedBody.id, product_match });
  } catch (e) {
    if (e instanceof ApprovalError) return json(409, { error: e.message });
    throw e;
  }
}

if (process.argv[1]?.endsWith("server.ts")) {
  const { host, port } = listenAddress();
  createServer((req, res) => {
    let body = "";
    const bodyLimit = (req.url || "").split("?")[0] === "/api/review/photo" ? 1_800_000 : 65_536;
    req.on("data", (c) => { body += c; if (body.length > bodyLimit) req.destroy(); });
    req.on("end", () => {
      void handleRequest(req.method || "GET", req.url || "/", body, req.headers, req.socket.remoteAddress || "").then((r) => {
        res.writeHead(r.status, { "Content-Type": r.type, ...(r.headers ?? {}) });
        res.end(r.body);
      }).catch(() => {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Internal error." }));
      });
    });
  }).listen(port, host, () => console.log(`PackOut Ember (${settings.mode} mode) on http://${host}:${port}`));
}
