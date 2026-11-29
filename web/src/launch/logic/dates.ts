// Calendar-day math on plain YYYY-MM-DD dates (no timezone drift). Used by deadline trackers.
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = ISO.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

function toUtc(iso: string): number {
  const m = ISO.exec(iso)!;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function addDays(iso: string, days: number): string {
  if (!isIsoDate(iso)) throw new Error(`not a date: ${iso}`);
  return new Date(toUtc(iso) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Whole days from a to b (b - a). Negative when b is before a. */
export function daysBetween(a: string, b: string): number {
  if (!isIsoDate(a) || !isIsoDate(b)) throw new Error("both dates must be YYYY-MM-DD");
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
}

/** Today's date in America/Chicago as YYYY-MM-DD. */
export function todayCentral(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return parts;
}

export interface Deadline { due: string; daysLeft: number; state: "open" | "due_soon" | "overdue" }

/** A deadline `windowDays` after `start`, optionally replaced by a later official extension date. */
export function deadline(start: string, windowDays: number, today: string, extension?: string | null): Deadline {
  let due = addDays(start, windowDays);
  if (extension) {
    if (!isIsoDate(extension)) throw new Error("extension must be YYYY-MM-DD");
    if (daysBetween(due, extension) > 0) due = extension;
  }
  const daysLeft = daysBetween(today, due);
  return { due, daysLeft, state: daysLeft < 0 ? "overdue" : daysLeft <= 10 ? "due_soon" : "open" };
}
