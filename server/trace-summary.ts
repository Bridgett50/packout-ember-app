// Committed spend figures for the Trace screen. data/gate2-run/summary.json
// is the 149-call export (including later Job/Run/Review flow calls).
// lovable-flow-results.json still lists those two calls with per-call times.
import { readFileSync, existsSync } from "node:fs";

const SUMMARY = "data/gate2-run/summary.json";
const LATER = "data/gate2-run/lovable-flow-results.json";

export function loadCommittedTrace(): {
  committed: {
    source: string;
    calls: number;
    measured_usd_from_usage: number;
    ledger_floor_usd: number;
    hard_stop_usd: number;
    note: string;
  };
  later_flow: {
    source: string;
    ok: boolean;
    calls: number;
    measured_usd_from_usage: number;
    note: string;
    rows: Array<{
      feature: string;
      model: string;
      response_id: string;
      measured_usd: number;
      input_tokens: number;
      output_tokens: number;
      prompt_file: string;
      time: string;
    }>;
  };
} {
  if (!existsSync(SUMMARY) || !existsSync(LATER)) {
    throw new Error("Committed Gate 2 summary or later-flow results file is missing.");
  }
  const summary = JSON.parse(readFileSync(SUMMARY, "utf8"));
  const later = JSON.parse(readFileSync(LATER, "utf8"));
  const promptByFeature: Record<string, string> = {
    "room-scan-materials": "prompts/room-scan-materials.md",
    "packout-day-match": "prompts/packout-day-match.md",
  };
  const toCentralIso = (iso: string): string => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Chicago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(d);
    const v = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    const offset = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", timeZoneName: "shortOffset" })
      .formatToParts(d)
      .find((p) => p.type === "timeZoneName")?.value ?? "GMT-6";
    const m = offset.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
    const sign = m?.[1] ?? "-";
    const hh = String(m?.[2] ?? "6").padStart(2, "0");
    const mm = String(m?.[3] ?? "0").padStart(2, "0");
    return `${v("year")}-${v("month")}-${v("day")}T${v("hour")}:${v("minute")}:${v("second")}${sign}${hh}:${mm}`;
  };
  const rows = (later.calls ?? []).map((c: Record<string, unknown>) => {
    const usage = (c.usage ?? {}) as Record<string, number>;
    return {
      feature: String(c.feature),
      model: "muse-ember-1.0",
      response_id: String(c.response_id),
      measured_usd: Number(c.measured_usd),
      input_tokens: Number(usage.input_tokens ?? 0),
      output_tokens: Number(usage.output_tokens ?? 0),
      prompt_file: promptByFeature[String(c.feature)] ?? "",
      time: toCentralIso(String(c.time ?? later.finished_at ?? later.started_at ?? "")),
    };
  });
  return {
    committed: {
      source: SUMMARY,
      calls: Number(summary.calls),
      measured_usd_from_usage: Number(summary.measured_usd_from_usage),
      ledger_floor_usd: Number(summary.ledger_floor_usd),
      hard_stop_usd: Number(summary.hard_stop_usd),
      note: "149-call export including the two later Job/Run/Review flow calls. Do not add later_flow measured spend on top of these totals.",
    },
    later_flow: {
      source: LATER,
      ok: later.ok === true,
      calls: rows.length,
      measured_usd_from_usage: Number(later.measured_usd_from_usage),
      note: "Two recorded muse-ember-1.0 calls on Nov 27, 2026 (CT) for the room-scan and packout-day compare. These rows are included in the 149-call export; per-call times come from the ledger.",
      rows,
    },
  };
}
