// Server-issued sign-in. Passwords and one-time codes are stored as hashes.
// The emailed code is stubbed until PR 4's mailer is connected. This module
// never reads a .env file and never logs a password, code, or session token.
import { randomBytes, scryptSync, timingSafeEqual, createHash, randomInt } from "node:crypto";
import type { Role } from "./rbac.ts";

const ROLES: Role[] = ["Owner", "Admin", "Office", "Field lead", "Crew", "Read-only"];

export type AuthSession = {
  token: string;
  user_id: string;
  email: string;
  name: string;
  company_id: string;
  role: Role;
  expires_at: string;
};

export function requireAuthEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.PACKOUT_REQUIRE_AUTH ?? "").trim().toLowerCase();
  return v === "yes" || v === "1" || v === "true";
}

export function sessionTtlSeconds(env: Record<string, string | undefined> = process.env): number {
  const raw = Number(env.PACKOUT_AUTH_SESSION_TTL_SECONDS);
  if (Number.isFinite(raw) && raw > 0 && raw <= 60 * 60 * 24 * 30) return Math.floor(raw);
  return 12 * 60 * 60;
}

export function isBusinessEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isRole(value: string): value is Role {
  return (ROLES as string[]).includes(value);
}

export function hashPassword(password: string, salt = randomBytes(16).toString("hex")): { salt: string; hash: string } {
  const hash = scryptSync(password, salt, 32).toString("hex");
  return { salt, hash };
}

export function verifyPassword(password: string, salt: string, hash: string): boolean {
  const next = scryptSync(password, salt, 32);
  const prev = Buffer.from(hash, "hex");
  if (next.length !== prev.length) return false;
  return timingSafeEqual(next, prev);
}

export function hashOtp(email: string, code: string): string {
  return createHash("sha256").update(`${normalizeEmail(email)}:${code}`).digest("hex");
}

export function randomOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function newSessionToken(): string {
  return randomBytes(32).toString("hex");
}

export function parseAuthToken(headers: Record<string, string | string[] | undefined>): string | null {
  const raw = headers.cookie ?? headers.Cookie;
  const cookie = Array.isArray(raw) ? raw.join("; ") : String(raw ?? "");
  for (const part of cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === "pe_auth") {
      const val = part.slice(idx + 1).trim();
      if (/^[a-f0-9]{64}$/.test(val)) return val;
    }
  }
  return null;
}

export function authCookie(token: string, maxAge = sessionTtlSeconds()): string {
  return `pe_auth=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.PACKOUT_DATABASE_URL?.trim() ? "; Secure" : ""}`;
}

export function clearAuthCookie(): string {
  return authCookie("", 0);
}

export function isPublicApiPath(path: string, method: string): boolean {
  if (path === "/api/status") return true;
  if (path === "/api/auth/register" && method === "POST") return true;
  if (path === "/api/auth/login" && method === "POST") return true;
  if (path === "/api/auth/request-otp" && method === "POST") return true;
  if (path === "/api/auth/verify-otp" && method === "POST") return true;
  if (/^\/api\/portal\/v\/[a-f0-9]{64}(\/upload|\/inventory\.csv)?$/.test(path)) return true;
  if (path === "/api/keep-warm" && method === "GET") return true;
  if (path === "/api/webhooks/zoho-mail" && method === "POST") return true;
  return false;
}
