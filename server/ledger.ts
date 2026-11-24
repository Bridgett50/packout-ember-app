// Token and cost trace. One JSON line per live Ember call. Enforces the hard stop.
import { appendFileSync, existsSync, readFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";
import { HARD_STOP_USD, EMBER_MODEL } from "./config.ts";
import { costUsd, type Usage } from "./pricing.ts";

export interface LedgerEntry extends Usage {
  time: string; // ISO with CT offset
  feature: string;
  model: string;
  reasoning_effort: string;
  cost_usd: number;
  prompt_file: string;
  prompt_sha256: string;
  response_id: string;
  live_demo?: boolean;
}

export class BudgetExceededError extends Error {}

export class Ledger {
  path: string;
  hardStopUsd: number;
  constructor(path: string, hardStopUsd = HARD_STOP_USD) {
    this.path = path;
    this.hardStopUsd = hardStopUsd;
  }
  entries(): LedgerEntry[] {
    if (!existsSync(this.path)) return [];
    return readFileSync(this.path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  }
  totalUsd(filter?: (e: LedgerEntry) => boolean): number {
    return this.entries().filter(filter ?? (() => true)).reduce((s, e) => s + e.cost_usd, 0);
  }
  // Called BEFORE every live request. Refuses if the estimate would cross the cap.
  assertCanSpend(estimateUsd: number, capUsd = this.hardStopUsd, filter?: (e: LedgerEntry) => boolean) {
    const spent = this.totalUsd(filter);
    if (spent + estimateUsd >= capUsd) {
      throw new BudgetExceededError(`Hard stop: spent $${spent.toFixed(4)} + estimate $${estimateUsd.toFixed(4)} reaches the $${capUsd.toFixed(2)} cap. No call made.`);
    }
  }
  record(args: { feature: string; reasoning_effort: string; usage: Usage; prompt_file: string; prompt_text: string; response_id: string; live_demo?: boolean; now?: Date }): LedgerEntry {
    const entry: LedgerEntry = {
      time: centralIso(args.now ?? new Date()),
      feature: args.feature,
      model: EMBER_MODEL,
      reasoning_effort: args.reasoning_effort,
      ...args.usage,
      cost_usd: costUsd(args.usage),
      prompt_file: args.prompt_file,
      prompt_sha256: createHash("sha256").update(args.prompt_text).digest("hex"),
      response_id: args.response_id,
      ...(args.live_demo ? { live_demo: true } : {}),
    };
    mkdirSync(dirname(this.path), { recursive: true });
    appendFileSync(this.path, JSON.stringify(entry) + "\n");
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
