// Sign-in HTTP routes. One-time codes are stubbed (no mail send) until PR 4.
// request-otp returns dev_code only when PACKOUT_RETURN_DEV_CODE is set and no database URL is set.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { ensureLovingGraceCompany, getClaimStore } from "./wiring.ts";
import { isConfiguredOwnerEmail, LOVING_GRACE_COMPANY_ID } from "../company.ts";
import {
  authCookie,
  clearAuthCookie,
  hashOtp,
  hashPassword,
  isBusinessEmail,
  isRole,
  newSessionToken,
  normalizeEmail,
  parseAuthToken,
  randomOtp,
  sessionTtlSeconds,
  verifyPassword,
  type AuthSession,
} from "../auth.ts";
import type { Role } from "../rbac.ts";

export function shouldReturnDevCode(env: Record<string, string | undefined> = process.env): boolean {
  const flag = (env.PACKOUT_RETURN_DEV_CODE ?? "").trim().toLowerCase();
  if (flag !== "yes" && flag !== "true" && flag !== "1") return false;
  if ((env.PACKOUT_DATABASE_URL ?? "").trim()) return false;
  return true;
}

type HeaderMap = Record<string, string | string[] | undefined>;
interface HandleResult { status: number; type: string; body: string | Buffer; headers?: Record<string, string> }

function json(status: number, data: unknown, headers?: Record<string, string>): HandleResult {
  return { status, type: "application/json", body: JSON.stringify(data), headers: { "Cache-Control": "no-store", ...headers } };
}

function hostedOwnerBootstrapAllowed(headers: HeaderMap): boolean {
  if (!process.env.PACKOUT_DATABASE_URL?.trim() && process.env.APP_MODE !== "private") return true;
  const expected = Buffer.from(process.env.PACKOUT_OWNER_BOOTSTRAP_TOKEN ?? "");
  const presented = Buffer.from(headerValue(headers, "x-packout-owner-bootstrap"));
  return expected.length >= 32 && presented.length === expected.length && timingSafeEqual(expected, presented);
}

function headerValue(headers: HeaderMap, name: string): string {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
  }
  return "";
}

function parseJson(body: string): { ok: true; value: Record<string, any> } | { ok: false; result: HandleResult } {
  if (!body.trim()) return { ok: true, value: {} };
  try {
    const v = JSON.parse(body);
    if (!v || typeof v === "object" && !Array.isArray(v)) {
      if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, result: json(400, { error: "JSON body must be an object." }) };
      return { ok: true, value: v };
    }
    return { ok: false, result: json(400, { error: "JSON body must be an object." }) };
  } catch {
    return { ok: false, result: json(400, { error: "Malformed JSON body." }) };
  }
}

function companySlug(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "co";
  return `co-${slug}-${randomBytes(3).toString("hex")}`;
}

function userId(): string {
  return `user-${randomBytes(6).toString("hex")}`;
}

function expiresAt(seconds = sessionTtlSeconds()): string {
  return new Date(Date.now() + seconds * 1000).toISOString();
}

async function issueSession(user: { id: string; email: string; name: string }, companyId: string, role: Role): Promise<HandleResult> {
  const store = getClaimStore();
  if (!store) return json(503, { error: "A data directory is required for sign-in." });
  const token = newSessionToken();
  const created_at = new Date().toISOString();
  const exp = expiresAt();
  await store.createAuthSession({ token, user_id: user.id, company_id: companyId, role, created_at, expires_at: exp });
  return json(200, { email: user.email, name: user.name, role, company_id: companyId }, { "Set-Cookie": authCookie(token) });
}

export async function lookupAuthSession(headers: HeaderMap): Promise<AuthSession | null> {
  const store = getClaimStore();
  if (!store) return null;
  const token = parseAuthToken(headers);
  if (!token) return null;
  const row = await store.getAuthSession(token);
  if (!row) return null;
  if (!isRole(row.role)) return null;
  const member = await store.getCompanyMember(row.user_id, row.company_id);
  if (!member || !member.active) return null;
  return {
    token: row.token,
    user_id: row.user_id,
    email: row.email,
    name: row.name,
    company_id: row.company_id,
    role: row.role,
    expires_at: row.expires_at,
  };
}

export async function handleAuthRoutes(method: string, url: string, body: string, headers: HeaderMap): Promise<HandleResult | null> {
  const path = url.split("?")[0];
  if (!path.startsWith("/api/auth/")) return null;
  const store = getClaimStore();
  if (!store) return json(503, { error: "A data directory is required for sign-in." });

  if (path === "/api/auth/me" && method === "GET") {
    const session = await lookupAuthSession(headers);
    if (!session) return json(401, { error: "Sign in required." });
    return json(200, { email: session.email, name: session.name, role: session.role, company_id: session.company_id });
  }

  if (path === "/api/auth/logout" && method === "POST") {
    const token = parseAuthToken(headers);
    if (token) await store.deleteAuthSession(token);
    return json(200, { ok: true }, { "Set-Cookie": clearAuthCookie() });
  }

  if (method === "POST") {
    const ct = headerValue(headers, "content-type").split(";")[0].trim().toLowerCase();
    if (ct !== "application/json") return json(415, { error: "Content-Type must be application/json." });
  }

  const parsed = method === "GET" ? { ok: true as const, value: {} as Record<string, any> } : parseJson(body);
  if (!parsed.ok) return parsed.result;
  const input = parsed.value;

  if (path === "/api/auth/register" && method === "POST") {
    const email = normalizeEmail(String(input.email ?? ""));
    const password = String(input.password ?? "");
    const name = String(input.name ?? "").trim().slice(0, 120);
    const company_name = String(input.company_name ?? "").trim().slice(0, 120);
    if (!isBusinessEmail(email)) return json(400, { error: "A business email is required." });
    if (password.length < 10) return json(400, { error: "Password must be at least 10 characters." });
    if (!name || !company_name) return json(400, { error: "Name and company_name are required." });
    const joinLovingGrace = isConfiguredOwnerEmail(email);
    if (joinLovingGrace && !hostedOwnerBootstrapAllowed(headers)) {
      return json(403, { error: "The configured owner account must be provisioned by the deployment operator." });
    }
    if (await store.getUserByEmail(email)) return json(409, { error: "An account with that email already exists." });
    const now = new Date().toISOString();
    const hashed = hashPassword(password);
    const uid = userId();
    const cid = joinLovingGrace ? LOVING_GRACE_COMPANY_ID : companySlug(company_name);
    if (joinLovingGrace) {
      await ensureLovingGraceCompany();
    } else {
      await store.upsertCompany({ id: cid, legal_name: company_name, created_at: now, payload: {} });
    }
    await store.createUser({ id: uid, email, name, password_salt: hashed.salt, password_hash: hashed.hash, created_at: now });
    await store.addCompanyMember({ user_id: uid, company_id: cid, role: "Owner", active: true, created_at: now });
    return issueSession({ id: uid, email, name }, cid, "Owner");
  }

  if (path === "/api/auth/login" && method === "POST") {
    const email = normalizeEmail(String(input.email ?? ""));
    const password = String(input.password ?? "");
    const user = await store.getUserByEmail(email);
    if (!user || !verifyPassword(password, user.password_salt, user.password_hash)) {
      return json(401, { error: "Email or password is incorrect." });
    }
    const memberships = await store.listMembershipsForUser(user.id);
    const member = memberships[0];
    if (!member || !isRole(member.role)) return json(403, { error: "This account has no company membership." });
    return issueSession(user, member.company_id, member.role);
  }

  if (path === "/api/auth/request-otp" && method === "POST") {
    const email = normalizeEmail(String(input.email ?? ""));
    const user = await store.getUserByEmail(email);
    // Same 200 whether or not the email exists, except replay returns a code only for a real user.
    const now = new Date();
    const code = randomOtp();
    if (user) {
      await store.createOtp({
        id: `otp-${randomBytes(6).toString("hex")}`,
        email,
        code_hash: hashOtp(email, code),
        created_at: now.toISOString(),
        expires_at: new Date(now.getTime() + 10 * 60 * 1000).toISOString(),
        consumed_at: null,
      });
    }
    const bodyOut: Record<string, unknown> = { sent: true };
    if (user && shouldReturnDevCode()) bodyOut.dev_code = code;
    return json(200, bodyOut);
  }

  if (path === "/api/auth/verify-otp" && method === "POST") {
    const email = normalizeEmail(String(input.email ?? ""));
    const code = String(input.code ?? "").trim();
    const user = await store.getUserByEmail(email);
    if (!user || !/^\d{6}$/.test(code)) return json(401, { error: "The one-time code is not valid." });
    const ok = await store.consumeOtp(email, hashOtp(email, code));
    if (!ok) return json(401, { error: "The one-time code is not valid." });
    const memberships = await store.listMembershipsForUser(user.id);
    const member = memberships[0];
    if (!member || !isRole(member.role)) return json(403, { error: "This account has no company membership." });
    return issueSession(user, member.company_id, member.role);
  }

  if (path === "/api/auth/members" && method === "POST") {
    const session = await lookupAuthSession(headers);
    if (!session) return json(401, { error: "Sign in required." });
    if (session.role !== "Owner" && session.role !== "Admin") return json(403, { error: "Only an Owner or Admin can add members." });
    const email = normalizeEmail(String(input.email ?? ""));
    const password = String(input.password ?? "");
    const name = String(input.name ?? "").trim().slice(0, 120);
    const role = String(input.role ?? "");
    if (!isBusinessEmail(email) || !name) return json(400, { error: "A business email and name are required." });
    if (!isRole(role)) return json(400, { error: "Role is not recognized." });
    if (password.length < 10) return json(400, { error: "Password must be at least 10 characters." });
    if (await store.getUserByEmail(email)) return json(409, { error: "An account with that email already exists." });
    const now = new Date().toISOString();
    const hashed = hashPassword(password);
    const uid = userId();
    await store.createUser({ id: uid, email, name, password_salt: hashed.salt, password_hash: hashed.hash, created_at: now });
    await store.addCompanyMember({ user_id: uid, company_id: session.company_id, role, active: true, created_at: now });
    return json(200, { email, name, role, company_id: session.company_id });
  }

  return json(404, { error: "not found" });
}
