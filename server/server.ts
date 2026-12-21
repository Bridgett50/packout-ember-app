// PackOut Ember API server. Default mode is replay: it serves recorded/MOCK data and cannot call Muse Ember.
import { appPackBoxes, boxLines, padWrappedLines } from "./pack-items.ts";
import { createServer } from "node:http";
import { MAX_HTTP_BODY_BYTES, BODY_TOO_LARGE_MESSAGE } from "./http-body-limit.ts";
import { readFileSync } from "node:fs";
import { join, extname } from "node:path";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { resolveStatic } from "./static.ts";
import { readSettings, assertLiveDemoStorage, listenAddress, HARD_STOP_USD, LIVE_DEMO_CAP_USD, EMBER_MODEL } from "./config.ts";
import { Ledger } from "./ledger.ts";
import { toCsv } from "./export.ts";
import { approvedExportViews } from "./export-views.ts";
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
import { describeUploadedPhoto, photoDescribeEnabled, museRelay, withFallback, fakeDescribeClient, describeUsageToday, dailyDescribeCap, dailyDescribeUsd, photoDescribeClientPlan, photoBytesToDataUrl, type DescribeClient, type DescribeOutcome } from "./photo-describe.ts";
import { jobInventoryLines, setJobInventoryLines } from "./jobs.ts";
import { placardRemainsOnRecord, renderPlacardSvg, type RoomPlacard } from "./field-ops.ts";
import { renderPaperQrSvg, type PaperQrLabel } from "./pack-labels.ts";
import { loadCommittedTrace } from "./trace-summary.ts";
import { assembleOpsPayload } from "./ops-payload.ts";
import {
  catalogFor, createJobRecord, DEMO_JOB_ID, getJob, isDemoJob, isSampleJob, jobIdFrom,
  jobNeedsRooms, jobRoomPhotos, listJobRecords, setJobDiscardHold, setJobRoomsInScope,
} from "./jobs.ts";
import type { PackOutJob } from "./jobs.ts";
import { isDiscardPhoto, validateDiscardHold } from "./discard-hold.ts";
import { requiredPerm, roleAllows, roleDeniedMessage } from "./rbac.ts";
import { addExteriorPhoto, applyStoredExterior, clearJobExterior, confirmExteriorAddress, exteriorOptions, ExteriorError } from "./job-exterior.ts";
import { bindPersistTargets, bindReviewSessionRestore, persistDataDirFromEnv, persistDatabaseUrlFromEnv, persistStoreBackend, openServerStore, getClaimStore, persistJob, persistExterior, persistReview, persistReviewSession, persistShare, persistPortalLink, persistPortalUpload, reviewSnapshotFor, liveSpendEntries, liveSpendEntriesForJob, persistInventoryLines } from "./persist/wiring.ts";
import { handlePersistRoutes } from "./persist/http-routes.ts";
import { handleIntakeRoutes } from "./persist/intake-routes.ts";
import { handleClientContactRoutes } from "./persist/client-contact-routes.ts";
import { handleDevicePhotoRoutes } from "./persist/device-photo-routes.ts";
import { handleJobInventoryRoutes } from "./persist/job-inventory-routes.ts";
import { handleAuthRoutes, lookupAuthSession } from "./persist/auth-routes.ts";
import { isPublicApiPath, requireAuthEnabled } from "./auth.ts";

const settings = readSettings();
assertLiveDemoStorage(settings);
const ledger = new Ledger(settings.ledgerPath);
const ROOT = process.cwd();
const fixture = (name: string) => JSON.parse(readFileSync(join(ROOT, "data/fixtures", `${name}.json`), "utf8"));

// Per-visitor review and export state kept in memory only (replay mode never writes to disk).
const sessions = new Map<string, ReviewState>();

bindReviewSessionRestore((rows) => {
  sessions.clear();
  for (const row of rows) {
    const review = new ReviewState();
    review.applySnapshot(row.snapshot);
    sessions.set(row.sid, review);
  }
});

const shares = new ShareStore();
const portals = new PortalStore<ReviewState>();
bindPersistTargets(shares, portals);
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

function peSessionIdFromCookieHeader(raw: string): string | null {
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === "pe_session") {
      const val = part.slice(idx + 1).trim();
      if (val) return val;
    }
  }
  return null;
}

function peSessionIdFromHeaders(headers: HeaderMap): string | null {
  return peSessionIdFromCookieHeader(headerValue(headers, "cookie"));
}

function peSessionIdFromSetCookie(headers?: Record<string, string>): string | null {
  const raw = headers?.["Set-Cookie"] ?? "";
  return peSessionIdFromCookieHeader(raw);
}

function reviewFromResultCookie(result: HandleResult): ReviewState | undefined {
  const sid = peSessionIdFromSetCookie(result.headers);
  return sid ? sessions.get(sid) : undefined;
}

function parseSessionId(headers: HeaderMap): string | null {
  const val = peSessionIdFromHeaders(headers);
  if (val && sessions.has(val)) return val;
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

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".json": "application/json", ".webmanifest": "application/manifest+json" };

// Company (tenant) ids match the browser store's slug rule (web/src/launch/store.ts storeKey).
function companyId(v: unknown): string | null {
  return typeof v === "string" && /^[a-z0-9-]{1,60}$/.test(v) ? v : null;
}

export function handle(method: string, url: string, body = "", headers: HeaderMap = {}, remoteAddress = ""): HandleResult {
  const path = url.split("?")[0];
  const query = new URLSearchParams(url.includes("?") ? url.slice(url.indexOf("?") + 1) : "");
  const currentJobId = jobIdFrom({ "x-packout-job": headerValue(headers, "x-packout-job") }, query);
  const catalog = fixturesFor(currentJobId);
  const jobFx = () => catalog.kind === "blank" ? catalog.job : catalog.kind === "demo" ? catalog.job : fixture("job");
  const claimFx = () => catalog.kind === "blank" ? catalog.claim : catalog.kind === "demo" ? catalog.claim : fixture("claim");
  const opsFx = () => catalog.kind === "blank" ? catalog.ops : catalog.kind === "demo" ? catalog.ops : fixture("ops");
  const runFx = () => catalog.kind === "blank" ? catalog.run : catalog.kind === "demo" ? catalog.run : fixture("run");
  const packFx = () => catalog.kind === "blank" ? catalog.pack : catalog.kind === "demo" ? catalog.pack : fixture("pack");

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

    const role = headerValue(headers, "x-packout-role");
    const rbacOn = headerValue(headers, "x-packout-rbac").toLowerCase() !== "false";
    const perm = requiredPerm(path, method);
    if (perm && rbacOn && !role) {
      return json(403, { error: "Acting role is required when role checks are on." });
    }
    if (perm && rbacOn && role && !roleAllows(role, perm)) {
      return json(403, { error: roleDeniedMessage(role, perm) });
    }

    if (path === "/api/jobs" && method === "POST") {
      try {
        const companyId = headerValue(headers, "x-packout-company") || undefined;
        if (requireAuthEnabled() && !companyId) {
          return json(400, { error: "A company is required to create a job." });
        }
        const rec = createJobRecord({
          id: typeof parsedBody.id === "string" ? parsedBody.id : undefined,
          name: typeof parsedBody.name === "string" ? parsedBody.name : undefined,
          createdBy: typeof parsedBody.createdBy === "string" ? parsedBody.createdBy : (headerValue(headers, "x-packout-actor") || undefined),
          jobType: typeof parsedBody.job_type === "string" ? parsedBody.job_type : undefined,
          roomsInScope: parsedBody.rooms_in_scope,
          companyId,
        });
        clearJobExterior(rec.id);
        return json(200, rec);
      } catch (e) {
        return json(400, { error: (e as Error).message });
      }
    }
    if (path === "/api/job/rooms" && method === "POST") {
      try {
        const rec = setJobRoomsInScope(currentJobId, parsedBody.rooms_in_scope);
        return json(200, {
          job_id: rec.id,
          rooms_in_scope: rec.roomsInScope ?? [],
          needs_rooms: jobNeedsRooms(rec.id),
        });
      } catch (e) {
        return json(400, { error: (e as Error).message });
      }
    }
    if (path === "/api/discard/approve" && method === "POST") {
      if (catalog.kind === "missing") return json(404, { error: "Unknown job." });
      const photo = typeof parsedBody.photo === "string" ? parsedBody.photo : "";
      const item = parsedBody.item && typeof parsedBody.item === "object" ? parsedBody.item as Record<string, unknown> : {};
      const itemPhoto = typeof item.photo === "string" ? item.photo : "";
      if (catalog.kind === "blank") {
        const onJob = (ref: string) => {
          if (!isDiscardPhoto(ref)) return false;
          if (ref.startsWith("photos/")) return true;
          return jobRoomPhotos(currentJobId).some((p) => p.url === ref || `/api/job/photos/${p.id}` === ref);
        };
        if ((photo && !onJob(photo)) || (itemPhoto && !onJob(itemPhoto))) {
          return json(409, { error: "The discard photo must be a licensed still or a device photo stored on this job.", errors: ["photo not on this job"] });
        }
      }
      const checked = validateDiscardHold({
        authorization_type: "discard",
        item,
        photo,
        insured_signoff: parsedBody.insured_signoff ?? parsedBody.customer_signoff,
        carrier_signoff: parsedBody.carrier_signoff,
      });
      if (!checked.ok) {
        return json(409, { error: checked.errors.join(" "), errors: checked.errors });
      }
      if (!checked.cleared) {
        return json(409, { error: "The customer and the carrier must both sign, and a photo of the item on the job is required, before any discard.", errors: ["both signoffs and a photo are required"] });
      }
      if (catalog.kind === "blank") {
        setJobDiscardHold(currentJobId, checked.hold as unknown as Record<string, unknown>, true);
        const rec = getJob(currentJobId);
        if (rec) void persistJob(rec);
      }
      const itemId = typeof item.id === "string" ? item.id : (typeof parsedBody.item_id === "string" ? parsedBody.item_id : "");
      return json(200, { ok: true, recorded: true, cleared: true, id: itemId || null, hold: checked.hold });
    }
    if (
      catalog.kind === "missing"
      && path.startsWith("/api/")
      && path !== "/api/jobs"
      && path !== "/api/status"
      && path !== "/api/trace"
      && !path.startsWith("/api/launch/")
      && !path.startsWith("/api/live/")
    ) {
      return json(404, { error: "Unknown job." });
    }
    if (path === "/api/status") return json(200, {
      mode: settings.mode, liveEnabled: settings.mode !== "replay" && settings.liveEnabled, model: EMBER_MODEL,
      authRequired: requireAuthEnabled(),
      inventoryReplayEnabled: settings.mode === "replay" && !persistDatabaseUrlFromEnv(),
      hardStopUsd: HARD_STOP_USD, liveDemoCapUsd: LIVE_DEMO_CAP_USD, spentUsd: ledger.totalUsd(), liveCalls: ledger.entries().length,
      productLookup: liveProductLookupEnabled(),
      serperEnabled: serperEnabled(),
      bestBuyEnabled: bestBuyEnabled(),
      serperCreditsUsed: countSerperCredits(),
      productLookupDailyCap: dailyLookupCap(),
      productLookupSessionCap: sessionLookupCap(),
      productLookupUsedToday: lookupsUsedToday(),
      photoDescribe: process.env.PHOTO_DESCRIBE_FAKE === "yes" || (photoDescribeEnabled() && settings.liveEnabled),
      photoDescribeDailyCap: dailyDescribeCap(),
      photoDescribeDailyUsd: dailyDescribeUsd(),
      photoDescribeUsedToday: describeUsageToday().count,
      photoDescribeSpentUsd: ledger.totalUsd((e) => e.feature === "photo_describe"),
      store: persistStoreBackend(),
    });
    if (path === "/api/job") return json(200, jobFx());
    if (path === "/api/job/exterior/options" && method === "GET") return json(200, exteriorOptions());
    if (path === "/api/job/exterior/photo" && method === "POST") {
      try {
        return json(200, addExteriorPhoto(currentJobId, parsedBody));
      } catch (e) {
        if (e instanceof ExteriorError) return json(e.status, { error: e.message });
        throw e;
      }
    }
    if (path === "/api/job/exterior/confirm-address" && method === "POST") {
      try {
        return json(200, confirmExteriorAddress(currentJobId, parsedBody));
      } catch (e) {
        if (e instanceof ExteriorError) return json(e.status, { error: e.message });
        throw e;
      }
    }
    if (path === "/api/claim") return json(200, claimFx());
    if (path === "/api/ops") {
      const ops = opsFx();
      const claim = claimFx();
      if (catalog.kind === "blank" && !catalog.sample) return json(200, ops);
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
      const run = runFx();
      run.items = run.items.map((i: any) => ({ ...state.itemWithEdits(i), status: state.status(i.id, i.status) }));
      return json(200, run);
    }

    // Review lists every drafted line and issues a per-session reviewToken; lines require shown-ack before approval.
    if (path === "/api/review" && method === "GET") {
      const snap = reviewSnapshotFor(currentJobId);
      if (snap) review!.applySnapshot(snap);
      if (getClaimStore()) portals.rebindOwner(review!, undefined, currentJobId);
      const run = runFx();
      const items = review!.withUploaded(run.items);
      const reviewToken = review!.markListed(items);
      const listed = items.map((i: any) => {
        const edited = review!.itemWithEdits(i);
        return {
          ...edited,
          status: review!.status(i.id, i.status),
          product_match: review!.productMatchFor(edited),
        };
      });
      return json(200, { ...run, items: listed, reviewToken });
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
      const editMatch = path.match(/^\/api\/review\/([A-Za-z0-9_-]+)\/edit$/);
      if (editMatch && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        const item = runFx().items.find((i: any) => i.id === editMatch[1]);
        const saved = review!.editItem(item, parsedBody);
        return json(200, saved);
      }
      const m = path.match(/^\/api\/review\/([A-Za-z0-9_-]+)\/(approve|reject)$/);
      if (m && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        const item = review!.itemWithEdits(review!.withUploaded(runFx().items).find((i: any) => i.id === m[1]) ?? { id: m[1], needs_review: false, status: "draft" });
        review!.decide(item, m[2] as "approve" | "reject");
        return json(200, { id: m[1], status: review!.status(m[1]) });
      }
      if (path === "/api/review/product-match" && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        if (typeof parsedBody.id !== "string" || !parsedBody.id) return json(400, { error: "Body must include string id." });
        const action = parsedBody.action;
        if (action !== "approve" && action !== "reject" && action !== "edit" && action !== "retry" && action !== "lookup") {
          return json(400, { error: "Body must include action: reject, edit, retry, lookup, or approve." });
        }
        const item = runFx().items.find((i: any) => i.id === parsedBody.id);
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
        if (!liveProductLookupEnabled()) {
          return json(409, { error: "Store lookup is off in this session. Add a link yourself, or run with lookup enabled." });
        }
        if (typeof parsedBody.id !== "string" || !parsedBody.id) return json(400, { error: "Body must include string id." });
        const item = runFx().items.find((i: any) => i.id === parsedBody.id);
        const product_match = review!.decideProductMatch(item, "lookup");
        return json(200, { id: parsedBody.id, product_match });
      }
      const bm = path.match(/^\/api\/pack\/box\/([A-Za-z0-9_-]+)\/approve$/);
      if (bm && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        review!.approveBox(appPackBoxes(packFx(), runFx().items).find((b) => b.box_id === bm[1]));
        return json(200, { box_id: bm[1], status: review!.boxStatus(bm[1]) });
      }
      if (path === "/api/export/confirm" && method === "POST") {
        const tokErr = checkReviewToken();
        if (tokErr) return tokErr;
        const run = runFx();
        const pack = packFx();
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
          const link = portals.create(review!, role, ttl, typeof parsedBody.createdBy === "string" ? parsedBody.createdBy : "staff", company, currentJobId);
          return json(200, { token: link.token, role: link.role, path: `/portal/${link.token}`, expiresAt: link.expiresAt, jobId: link.jobId });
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
        const rows = review!.adjusterShareRows(runFx().items);
        if (rows.length === 0 && catalog.kind !== "blank") return json(409, { error: "Approve at least one inventory line before creating an adjuster share link." });
        const snapshot = shares.create(rows, shareClaimLabel(claimFx()), review!, currentJobId);
        review!.setShareToken(snapshot.token);
        return json(200, { token: snapshot.token, path: `/share/${snapshot.token}`, revoked: false, jobId: snapshot.jobId });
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
        links: portals.listFor(review, company).map((l) => ({ token: l.token, role: l.role, path: `/portal/${l.token}`, jobId: l.jobId, createdAt: l.createdAt, expiresAt: l.expiresAt, revokedAt: l.revokedAt, live: !l.revokedAt && Date.parse(l.expiresAt) > now })),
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
      const scoped = fixturesFor(acc.link.jobId || DEMO_JOB_ID);
      if (scoped.kind === "missing") return json(404, { error: "Unknown job." });
      const fx = { claim: scoped.claim, job: scoped.job, run: scoped.run, pack: { boxes: appPackBoxes(scoped.pack, scoped.run.items) }, ops: scoped.ops };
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
      const pack = packFx();
      const runItems = runFx().items;
      state.markBoxesShown(appPackBoxes(pack, runItems));
      pack.boxes = (pack.boxes ?? []).map((b: any) => {
        const app = appPackBoxes({ ...pack, boxes: [b] }, runItems)[0];
        return { ...app, source_items: b.items, status: state.boxStatus(b.box_id), lines: boxLines(pack, runItems, b).map((l) => ({ ...l, status: state.status(l.id) })) };
      });
      return json(200, { ...pack, padWrappedLines: padWrappedLines(pack, runItems), reviewToken: state.getReviewToken() });
    }
    if (path === "/api/export" && method === "GET") {
      const run = runFx();
      const pack = packFx();
      const shareToken = state.getShareToken();
      const share = shareToken ? shares.get(shareToken) : undefined;
      const boxes = appPackBoxes(pack, run.items);
      const approvedRows = state.exportRows(run.items, boxes);
      return json(200, {
        ...state.exportStats(run.items, boxes),
        reviewToken: state.getReviewToken(),
        adjusterShare: state.adjusterShareRows(run.items),
        export_views: approvedExportViews(approvedRows),
        shareLink: share ? { token: share.token, path: `/share/${share.token}`, revoked: share.revoked, jobId: share.jobId } : null,
        allowEmptyShare: catalog.kind === "blank",
      });
    }
    if (path === "/api/export.csv" && method === "GET") {
      if (!state.isExportConfirmed()) {
        return json(409, { error: "Export must be confirmed on the Export screen before downloading CSV." });
      }
      return {
        status: 200,
        type: "text/csv",
        body: toCsv(state.exportRows<any>(runFx().items, appPackBoxes(packFx(), runFx().items))),
        ...(outHeaders ? { headers: outHeaders } : {}),
      };
    }
    if (path === "/api/export.contents.xlsx" && method === "GET") {
      if (!state.isExportConfirmed()) {
        return json(409, { error: "Export must be confirmed on the Export screen before downloading the contents workbook." });
      }
      const rows = state.exportRows<any>(runFx().items, appPackBoxes(packFx(), runFx().items));
      const body = buildContentsImportWorkbook(claimFromFixture(claimFx()), rows);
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
      const rows = state.exportRows<any>(runFx().items, appPackBoxes(packFx(), runFx().items));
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
      const rows = state.exportRows<any>(runFx().items, appPackBoxes(packFx(), runFx().items));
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
      return json(404, { error: "Unknown live route." });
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


// Lines made from photos uploaded on a job sit above the recorded replay lines on a sample job.
function withUploadedLines(run: any, jobId: string) {
  const own = jobInventoryLines(jobId);
  if (!own.length) return run;
  return { ...run, items: [...own.map((item) => ({ ...item, image_id: item.image_id ?? item.id })), ...run.items] };
}

function fixturesFor(jobId: string) {
  const cat = catalogFor(jobId);
  if (cat.kind === "missing") return { kind: "missing" as const, sample: false, id: jobId, job: null as any, claim: null as any, ops: null as any, run: null as any, pack: null as any };
  if (cat.kind === "blank") {
    if (isSampleJob(cat.rec)) {
      // Fictional sample job (MOCK claim number): show the recorded replay with this job's saved intake on top.
      const job = fixture("job");
      job.job = { ...(job.job ?? {}), name: cat.rec.name };
      return { kind: "blank" as const, sample: true, id: cat.id, job, claim: sampleClaim(cat.rec), ops: applyStoredExterior(fixture("ops"), cat.id), run: withUploadedLines(fixture("run"), cat.id), pack: fixture("pack") };
    }
    return { kind: "blank" as const, sample: false, id: cat.id, job: cat.job, claim: withSavedIntake(cat.claim, cat.rec), ops: applyStoredExterior(cat.ops, cat.id), run: cat.run, pack: cat.pack };
  }
  return { kind: "demo" as const, sample: false, id: DEMO_JOB_ID, job: fixture("job"), claim: fixture("claim"), ops: fixture("ops"), run: fixture("run"), pack: fixture("pack") };
}

const CUSTOMER_FIELDS = ["insured_name", "co_insured", "phone", "email", "loss_address", "return_address"];
const CLAIM_FIELDS = ["claim_number", "policy_number", "date_of_loss", "type_of_loss", "carrier", "carrier_portal_reference", "mortgage_payee"];

// Copy saved intake, contact preference and Direct Pay status onto a claim payload. Empty saved values never erase.
function withSavedIntake(claim: any, rec: PackOutJob) {
  const out = JSON.parse(JSON.stringify(claim));
  const intake = rec.intake ?? {};
  const put = (target: Record<string, unknown>, key: string, value: unknown) => {
    if (typeof value === "string" && value.trim()) target[key] = value.trim();
  };
  out.customer = out.customer ?? {};
  out.claim = out.claim ?? {};
  out.adjuster = out.adjuster ?? {};
  out.schedule = out.schedule ?? {};
  for (const k of CUSTOMER_FIELDS) put(out.customer, k, intake[k]);
  for (const k of CLAIM_FIELDS) put(out.claim, k, intake[k]);
  put(out.adjuster, "name", intake.adjuster_name);
  put(out.adjuster, "email", intake.adjuster_email);
  put(out.adjuster, "phone", intake.adjuster_phone);
  put(out.customer, "preferred_contact", rec.preferredContact ?? intake.preferred_contact);
  if (rec.roomsInScope?.length) out.schedule.rooms_in_scope = rec.roomsInScope;
  if (rec.directPayStatus) out.schedule.direct_pay_status = rec.directPayStatus === "signed" ? "signed (MOCK e-sign)" : rec.directPayStatus;
  if (rec.humanJobNumber) out.job = { ...(out.job ?? {}), job_number: rec.humanJobNumber };
  return out;
}

function sampleClaim(rec: PackOutJob) {
  const base = fixture("claim");
  const replayRooms: string[] = base.schedule?.rooms_in_scope ?? [];
  const claim = withSavedIntake(base, rec);
  // The recorded replay packs boxes for its own rooms, so a sample job keeps those rooms in scope after its saved ones.
  claim.schedule.rooms_in_scope = [...new Set([...(rec.roomsInScope ?? []), ...replayRooms])];
  claim.sample = true;
  claim.label = "Fictional sample job (MOCK): saved intake shown over the recorded replay. Every name, number, phone, email, and address is made up.";
  return claim;
}

function shareClaimLabel(claim: { customer?: { insured_name?: string }; claim?: { claim_number?: string } }): string {
  const name = String(claim?.customer?.insured_name ?? "").trim();
  const num = String(claim?.claim?.claim_number ?? "").trim();
  const label = [name, num].filter(Boolean).join(" · ");
  return label || "Fictional PackOut Ember claim (MOCK)";
}

let describeClientForTests: DescribeClient | null | undefined;
export function setDescribeClientForTests(client: DescribeClient | null | undefined): void {
  describeClientForTests = client;
}

// The same Muse Ember client the offline run script uses. Built only when PHOTO_DESCRIBE=muse,
// EMBER_LIVE_ENABLED=yes, and a key or relay is set. Every call is charged against LIVE_DEMO_CAP_USD.
function describeClient(): DescribeClient | null {
  if (describeClientForTests !== undefined) return describeClientForTests;
  if (process.env.PHOTO_DESCRIBE_FAKE === "yes") return fakeDescribeClient();
  if (!photoDescribeEnabled()) return null;
  const plan = photoDescribeClientPlan(settings);
  if (!plan) return null;
  const build = (apiBase: string, apiKey: string | undefined): DescribeClient | null => {
    try {
      return new EmberClient({
        mode: plan.mode,
        liveEnabled: plan.liveEnabled,
        hasPasscode: plan.hasPasscode,
        enforceLiveDemoCap: plan.enforceLiveDemoCap,
        apiKey,
        apiBase,
        ledger,
      });
    } catch {
      return null;
    }
  };
  const direct = process.env.MODEL_API_KEY ? build(settings.apiBase, process.env.MODEL_API_KEY) : null;
  const relay = museRelay();
  const viaRelay = relay ? build(relay.apiBase, relay.secret) : null;
  return viaRelay ? withFallback(viaRelay, direct) : direct;
}

// After a room photo is stored: Muse describes it, the line is saved, then the store lookup runs on the description.
async function describeAfterUpload(method: string, path: string, body: string, result: HandleResult, jobId: string): Promise<HandleResult> {
  if (method !== "POST" || path !== "/api/job/photos" || result.status !== 200) return result;
  let req: Record<string, any> = {};
  try { req = JSON.parse(body); } catch { return result; }
  if (String(req.kind ?? "room") !== "room") return result;
  const client = describeClient();
  if (!client) return result;
  const store = getClaimStore();
  let saved: Record<string, any> = {};
  try { saved = JSON.parse(String(result.body)); } catch { return result; }
  const photo = store && typeof saved.id === "string" ? await store.getPhoto(saved.id) : null;
  if (!photo?.bytes) return result;
  const lookupEnabled = liveProductLookupEnabled();
  const outcome: DescribeOutcome = await describeUploadedPhoto(
    { photoId: saved.id, room: String(saved.room ?? req.room ?? ""), bytes: photo.bytes },
    {
      client,
      loadSpend: store ? () => store.listAllSpend() : undefined,
      nextLineId: () => `live-${String(jobInventoryLines(jobId).filter((l) => String(l.id).startsWith("live-")).length + 1).padStart(3, "0")}`,
      lookup: lookupEnabled
        ? async (item) => {
            const gate = reserveLookup(`photo-upload:${jobId}`);
            if (!gate.ok) return null;
            return lookupProductMatch(item, productLookupOptions());
          }
        : undefined,
    },
  );
  const view: Record<string, unknown> = { status: outcome.status, message: outcome.message };
  if (outcome.status === "described") {
    const existing = jobInventoryLines(jobId);
    let n = existing.filter((l) => String(l.id).startsWith("live-")).length + 1;
    while (existing.some((l) => l.id === outcome.line.id)) outcome.line.id = `live-${String(n++).padStart(3, "0")}`;
    setJobInventoryLines(jobId, [...existing, outcome.line]);
    await persistInventoryLines(jobId);
    view.line = outcome.line;
    view.cost_usd = outcome.cost_usd;
    view.usage = outcome.usage;
  }
  return { ...result, body: JSON.stringify({ ...saved, describe: view }) };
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
  const query = new URLSearchParams(url.includes("?") ? url.slice(url.indexOf("?") + 1) : "");
  if (getClaimStore()) {
    const authRouted = await handleAuthRoutes(method, url, body, headers);
    if (authRouted) return authRouted;
  }
  const session = await lookupAuthSession(headers);
  const authOn = requireAuthEnabled();
  let effective = headers;
  if (session) {
    effective = {
      ...headers,
      "x-packout-role": session.role,
      "x-packout-actor": session.email,
      "x-packout-rbac": "true",
      "x-packout-company": session.company_id,
    };
  } else if (authOn && path.startsWith("/api/") && !isPublicApiPath(path, method)) {
    return { status: 401, type: "application/json", body: JSON.stringify({ error: "Sign in required." }) };
  }
  if (path === "/api/jobs" && method === "GET") {
    if (!session) return { status: 401, type: "application/json", body: JSON.stringify({ error: "Sign in required." }) };
    const jobs = listJobRecords()
      .filter((job) => job.companyId === session.company_id)
      .map(({ id, name, humanJobNumber }) => ({ id, name, humanJobNumber }));
    return { status: 200, type: "application/json", body: JSON.stringify({ jobs }), headers: { "Cache-Control": "no-store" } };
  }
  const currentJobId = jobIdFrom({ "x-packout-job": headerOf(effective, "x-packout-job") }, query);
  if (session && path !== "/api/status" && currentJobId && !isDemoJob(currentJobId)) {
    const job = getJob(currentJobId);
    if (!job?.companyId || job.companyId !== session.company_id) {
      return { status: 404, type: "application/json", body: JSON.stringify({ error: "Unknown job." }) };
    }
  }
  const intakeRouted = await handleIntakeRoutes(method, url, body, effective, currentJobId);
  if (intakeRouted) return intakeRouted;
  const contactRouted = await handleClientContactRoutes(method, url, body, effective, currentJobId);
  if (contactRouted) return contactRouted;
  const photoRouted = await handleDevicePhotoRoutes(method, url, body, effective, currentJobId);
  if (photoRouted) return describeAfterUpload(method, path, body, photoRouted, currentJobId);
  const inventoryRouted = await handleJobInventoryRoutes(method, url, body, effective, currentJobId);
  if (inventoryRouted) return inventoryRouted;
  if (getClaimStore()) {
    const routed = await handlePersistRoutes(method, url, body, effective, currentJobId);
    if (routed) return routed;
  }
  if (path === "/api/launch/sender-dns" && method === "GET") {
    const q = new URLSearchParams(url.split("?")[1] ?? "");
    const result = await checkSenderDns((q.get("domain") ?? "").trim().toLowerCase(), (q.get("selector") ?? "").trim());
    return { status: result.error ? 400 : 200, type: "application/json", body: JSON.stringify(result) };
  }
  if (method === "POST" && path === "/api/review/photo") return handlePhotoUpload(headers, body);
  const liveRoute = method === "POST" && (path === "/api/review/product-match" || path === "/api/review/product-lookup");
  if (!liveRoute || !liveProductLookupEnabled()) {
    const result = handle(method, url, body, effective, remoteAddress);
    return afterHandle(method, path, effective, currentJobId, result);
  }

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
  const baseItem = (fixturesFor(currentJobId).run ?? fixture("run")).items.find((i: any) => i.id === parsedBody.id);
  // Use the line as the reviewer sees it, so an edited AI description feeds the search.
  const item = baseItem ? review.itemWithEdits(baseItem) : baseItem;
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
    const ok = json(200, { id: parsedBody.id, product_match });
    if (getClaimStore()) await persistReview(currentJobId, review);
    return ok;
  } catch (e) {
    if (e instanceof ApprovalError) return json(409, { error: e.message });
    throw e;
  }
}

async function afterHandle(method: string, path: string, headers: HeaderMap, currentJobId: string, result: HandleResult): Promise<HandleResult> {
  if (getClaimStore() && result.status < 400) {
    try {
      if (path === "/api/jobs" && method === "POST") {
        const rec = JSON.parse(String(result.body));
        const job = (await import("./jobs.ts")).getJob(rec.id);
        if (job && job.kind !== "demo") await persistJob(job);
      }
      if (path === "/api/job/rooms" && method === "POST") {
        const job = getJob(currentJobId);
        if (job && job.kind !== "demo") await persistJob(job);
      }
      if (method === "POST" && (path === "/api/job/exterior/photo" || path === "/api/job/exterior/confirm-address")) {
        await persistExterior(currentJobId);
      }
      if (method === "POST" && (
        path === "/api/review/shown"
        || path === "/api/review/product-match"
        || path === "/api/review/product-lookup"
        || path === "/api/export/confirm"
        || /^\/api\/review\/[A-Za-z0-9_-]+\/(approve|reject|edit)$/.test(path)
        || /^\/api\/pack\/box\/[^/]+\/approve$/.test(path)
      ) || (path === "/api/review" && method === "GET")) {
        const review = lookupSession(headers) ?? reviewFromResultCookie(result);
        if (review) {
          await persistReview(currentJobId, review);
          const sid = peSessionIdFromHeaders(headers) ?? peSessionIdFromSetCookie(result.headers);
          if (sid) await persistReviewSession(sid, currentJobId, review.toSnapshot());
        }
      }
      if (path === "/api/share" && (method === "POST") || path === "/api/share/revoke" && method === "POST") {
        const data = JSON.parse(String(result.body));
        const snap = typeof data.token === "string" ? shares.get(data.token) : undefined;
        if (snap) await persistShare(snap);
      }
      if (path === "/api/portal/links" && method === "POST") {
        const data = JSON.parse(String(result.body));
        const link = portals.allLinks().find((l) => l.token === data.token);
        if (link) await persistPortalLink(link);
      }
      if (path === "/api/portal/revoke" && method === "POST") {
        const data = JSON.parse(String(result.body));
        const link = portals.allLinks().find((l) => l.token === data.token);
        if (link) await persistPortalLink(link);
      }
      const uploadMatch = path.match(/^\/api\/portal\/v\/([a-f0-9]{64})\/upload$/);
      if (uploadMatch && method === "POST") {
        const up = portals.allUploads().find((u) => u.id === JSON.parse(String(result.body)).id);
        if (up) {
          const link = portals.allLinks().find((l) => l.token === up.token);
          await persistPortalUpload(up, link?.jobId ?? currentJobId);
        }
      }
      if (path === "/api/portal/queue/decide" && method === "POST") {
        const data = JSON.parse(String(result.body));
        const up = portals.allUploads().find((u) => u.id === data.id);
        if (up) {
          const link = portals.allLinks().find((l) => l.token === up.token);
          await persistPortalUpload(up, link?.jobId ?? currentJobId);
        }
      }
    } catch {
      // Persistence must not hide a successful response; the next request still retries from memory in this process.
    }
  }
  if (getClaimStore() && path === "/api/trace" && result.status === 200) {
    const data = JSON.parse(String(result.body));
    if (!isDemoJob(currentJobId) && getJob(currentJobId)) {
      data.live = await liveSpendEntriesForJob(currentJobId);
      data.job_id = currentJobId;
      data.job_calls = Array.isArray(data.live) ? data.live.length : 0;
      data.job_cost_usd = (data.live as { cost_usd?: number }[]).reduce((sum, row) => sum + Number(row.cost_usd ?? 0), 0);
      data.committed = {
        calls: 0,
        measured_usd_from_usage: 0,
        ledger_floor_usd: 0,
        hard_stop_usd: data.committed?.hard_stop_usd,
        note: "Trace is scoped to this job. Gate 2 150-call totals are not this job's spend.",
        source: "job",
      };
    } else {
      data.live = await liveSpendEntries();
    }
    return { ...result, body: JSON.stringify(data) };
  }
  return result;
}

if (process.argv[1]?.endsWith("server.ts")) {
  void (async () => {
    const dir = persistDataDirFromEnv();
    const url = persistDatabaseUrlFromEnv();
    if (url || dir) await openServerStore(dir);
    const { host, port } = listenAddress();
    createServer((req, res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let tooLarge = false;
      req.on("data", (c) => {
        if (tooLarge) return;
        const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
        size += buf.length;
        if (size > MAX_HTTP_BODY_BYTES) {
          tooLarge = true;
          chunks.length = 0;
          return;
        }
        chunks.push(buf);
      });
      req.on("end", () => {
        if (tooLarge) {
          res.writeHead(413, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: BODY_TOO_LARGE_MESSAGE }));
          return;
        }
        const body = Buffer.concat(chunks).toString("utf8");
        void handleRequest(req.method || "GET", req.url || "/", body, req.headers, req.socket.remoteAddress || "").then((r) => {
          res.writeHead(r.status, { "Content-Type": r.type, ...(r.headers ?? {}) });
          res.end(r.body);
        }).catch(() => {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Internal error." }));
        });
      });
    }).listen(port, host, () => console.log(`PackOut Ember (${settings.mode} mode) on http://${host}:${port}`));
  })();
}
