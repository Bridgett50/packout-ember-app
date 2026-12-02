// Hard limits on live store lookups, so a public demo cannot burn through Serper's free credits.
// Counts live in memory: a server restart resets them, so the daily cap is a per-process-per-day cap.
// Limits come from env (never from a request). Defaults: 100 lookups a day, 15 per review session.

export const DEFAULT_DAILY_LOOKUP_CAP = 100;
export const DEFAULT_SESSION_LOOKUP_CAP = 15;

const daily = new Map<string, number>();
const sessions = new Map<string, number>();

function chicagoDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function capFrom(raw: string | undefined, fallback: number): number {
  const n = Number.parseInt((raw ?? "").trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function dailyLookupCap(env: NodeJS.ProcessEnv = process.env): number {
  return capFrom(env.PRODUCT_LOOKUP_DAILY_CAP, DEFAULT_DAILY_LOOKUP_CAP);
}

export function sessionLookupCap(env: NodeJS.ProcessEnv = process.env): number {
  return capFrom(env.PRODUCT_LOOKUP_SESSION_CAP, DEFAULT_SESSION_LOOKUP_CAP);
}

export function lookupsUsedToday(now: Date = new Date()): number {
  return daily.get(chicagoDay(now)) ?? 0;
}

export type LookupGate = { ok: true } | { ok: false; reason: "daily" | "session"; error: string };

/** Reserve one lookup. Call only when a live lookup is about to run. */
export function reserveLookup(sessionKey: string, env: NodeJS.ProcessEnv = process.env, now: Date = new Date()): LookupGate {
  const day = chicagoDay(now);
  for (const key of daily.keys()) if (key !== day) daily.delete(key);
  const usedToday = daily.get(day) ?? 0;
  if (usedToday >= dailyLookupCap(env)) {
    return { ok: false, reason: "daily", error: "Store lookup limit reached for today. You can still add a store link yourself, or try again tomorrow." };
  }
  const usedSession = sessions.get(sessionKey) ?? 0;
  if (usedSession >= sessionLookupCap(env)) {
    return { ok: false, reason: "session", error: "Store lookup limit reached for this session. You can still add a store link yourself." };
  }
  daily.set(day, usedToday + 1);
  sessions.set(sessionKey, usedSession + 1);
  if (sessions.size > 5000) sessions.delete(sessions.keys().next().value as string);
  return { ok: true };
}

export function resetLookupCapsForTests(): void {
  daily.clear();
  sessions.clear();
}
