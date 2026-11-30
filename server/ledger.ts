// Token and cost trace. One JSON line per live Ember call. Enforces the hard stop with reservations.
import { appendFileSync, existsSync, readFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";
import { HARD_STOP_USD, LIVE_DEMO_CAP_USD, EMBER_MODEL } from "./config.ts";
import { costUsd, type Usage } from "./pricing.ts";

export interface LedgerEntry extends Usage {
  time: string; // ISO with CT offset
  feature: string;
  model: string;
  reasoning_effort: string;
  cost_usd: number;
  max_output_tokens?: number;
  reserved_usd?: number;
  usage_missing?: boolean;
  usage_suspect?: boolean;
  send_failed?: boolean;
  error?: string;
  prompt_file: string;
  prompt_sha256: string;
  response_id: string;
  live_demo?: boolean;
}

export class BudgetExceededError extends Error {}

type SpendSink = (entry: LedgerEntry) => void | Promise<void>;
let spendSink: SpendSink | null = null;
const spendWrites: Promise<void>[] = [];

export function setLedgerSpendSink(sink: SpendSink | null): void {
  spendSink = sink;
}

export async function flushLedgerSpend(): Promise<void> {
  await Promise.all(spendWrites.splice(0));
}

export interface Reservation { id: number; usd: number; liveDemo: boolean }

// One Ledger per process. The server builds exactly one; reservations live in memory, so two requests
// in flight at once cannot both pass the check. Running several processes on one ledger is not supported.
export class Ledger {
  path: string;
  #hardStopUsd: number;
  #liveDemoCapUsd: number;
  #pending = new Map<number, Reservation>();
  #nextId = 1;
  constructor(path: string, hardStopUsd = HARD_STOP_USD, liveDemoCapUsd = LIVE_DEMO_CAP_USD) {
    if (!Number.isFinite(hardStopUsd) || hardStopUsd <= 0 || hardStopUsd > HARD_STOP_USD) {
      throw new BudgetExceededError(`Refused: hardStopUsd must be > 0 and <= $${HARD_STOP_USD.toFixed(2)} (got ${hardStopUsd}).`);
    }
    if (!Number.isFinite(liveDemoCapUsd) || liveDemoCapUsd <= 0 || liveDemoCapUsd > LIVE_DEMO_CAP_USD) {
      throw new BudgetExceededError(`Refused: liveDemoCapUsd must be > 0 and <= $${LIVE_DEMO_CAP_USD.toFixed(2)} (got ${liveDemoCapUsd}).`);
    }
    this.path = path;
    this.#hardStopUsd = hardStopUsd;
    this.#liveDemoCapUsd = liveDemoCapUsd;
    Object.freeze(this);
  }
  // Readonly views; reserve() always applies min(field, published constant) so mutation cannot raise the cap.
  get hardStopUsd() { return this.#hardStopUsd; }
  get liveDemoCapUsd() { return this.#liveDemoCapUsd; }
  private effectiveHardStop() { return Math.min(this.#hardStopUsd, HARD_STOP_USD); }
  private effectiveLiveDemoCap() { return Math.min(this.#liveDemoCapUsd, LIVE_DEMO_CAP_USD); }
  entries(): LedgerEntry[] {
    if (!existsSync(this.path)) return [];
    return readFileSync(this.path, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  }
  totalUsd(filter?: (e: LedgerEntry) => boolean): number {
    return this.entries().filter(filter ?? (() => true)).reduce((s, e) => s + e.cost_usd, 0);
  }
  pendingUsd(liveDemoOnly = false): number {
    let s = 0;
    for (const r of this.#pending.values()) if (!liveDemoOnly || r.liveDemo) s += r.usd;
    return s;
  }
  // Called BEFORE every live request, synchronously, so concurrent calls are serialized here.
  // Refuses a missing, zero, negative, or non-finite worst-case cost, and any call whose worst case
  // does not fit in what is left under the $6.00 hard stop (and the $0.50 cap in live-demo mode).
  reserve(worstCaseUsd: number, liveDemo: boolean): Reservation {
    if (typeof worstCaseUsd !== "number" || !Number.isFinite(worstCaseUsd) || worstCaseUsd <= 0) {
      throw new BudgetExceededError(`Refused: the worst-case estimate must be a positive number (got ${worstCaseUsd}). No call made.`);
    }
    const hardStop = this.effectiveHardStop();
    const spent = this.totalUsd() + this.pendingUsd();
    if (spent + worstCaseUsd >= hardStop) {
      throw new BudgetExceededError(`Hard stop: spent and reserved $${spent.toFixed(4)} + worst case $${worstCaseUsd.toFixed(4)} reaches the $${hardStop.toFixed(2)} cap. No call made.`);
    }
    if (liveDemo) {
      const liveCap = this.effectiveLiveDemoCap();
      const demo = this.totalUsd((e) => Boolean(e.live_demo)) + this.pendingUsd(true);
      if (demo + worstCaseUsd >= liveCap) {
        throw new BudgetExceededError(`Live-demo cap: spent and reserved $${demo.toFixed(4)} + worst case $${worstCaseUsd.toFixed(4)} reaches the $${liveCap.toFixed(2)} cap. No call made.`);
      }
    }
    const r = { id: this.#nextId++, usd: worstCaseUsd, liveDemo };
    this.#pending.set(r.id, r);
    return r;
  }
  // Releases a reservation only when failure happened BEFORE any request was sent.
  release(r: Reservation) {
    this.#pending.delete(r.id);
  }
  record(args: {
    feature: string;
    reasoning_effort: string;
    usage: Usage;
    prompt_file: string;
    prompt_text: string;
    response_id: string;
    live_demo?: boolean;
    max_output_tokens?: number;
    reservation?: Reservation;
    cost_usd_override?: number;
    usage_missing?: boolean;
    usage_suspect?: boolean;
    send_failed?: boolean;
    error?: string;
    now?: Date;
  }): LedgerEntry {
    const entry: LedgerEntry = {
      time: centralIso(args.now ?? new Date()),
      feature: args.feature,
      model: EMBER_MODEL,
      reasoning_effort: args.reasoning_effort,
      ...args.usage,
      cost_usd: args.cost_usd_override !== undefined ? args.cost_usd_override : costUsd(args.usage),
      ...(args.max_output_tokens ? { max_output_tokens: args.max_output_tokens } : {}),
      ...(args.reservation ? { reserved_usd: args.reservation.usd } : {}),
      ...(args.usage_missing ? { usage_missing: true } : {}),
      ...(args.usage_suspect ? { usage_suspect: true } : {}),
      ...(args.send_failed ? { send_failed: true } : {}),
      ...(args.error ? { error: args.error } : {}),
      prompt_file: args.prompt_file,
      prompt_sha256: createHash("sha256").update(args.prompt_text).digest("hex"),
      response_id: args.response_id,
      ...(args.live_demo ? { live_demo: true } : {}),
    };
    mkdirSync(dirname(this.path), { recursive: true });
    appendFileSync(this.path, JSON.stringify(entry) + "\n");
    if (args.reservation) this.#pending.delete(args.reservation.id);
    if (spendSink) {
      const sink = spendSink;
      spendWrites.push(Promise.resolve().then(() => sink(entry)).catch((err) => {
        console.error("spend_log write after Ledger.record failed:", err);
      }));
    }
    return entry;
  }
}

// ISO timestamp in America/Chicago with its offset, e.g. 2026-11-25T09:15:00-06:00
export function centralIso(d: Date): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZoneName: "longOffset",
  }).formatToParts(d).map((p) => [p.type, p.value]));
  const off = (parts.timeZoneName || "GMT-06:00").replace("GMT", "") || "+00:00";
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}:${parts.second}${off}`;
}
