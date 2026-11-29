// Committed spend figures for the Trace screen. data/gate2-run/summary.json
// is the 150-call export (including later Job/Run/Review flow calls and the
// later same-room-type packout-day call). lovable-flow-results.json lists the
// two earlier flow calls; same-room-packout-day-results.json lists the later one.
import { readFileSync, existsSync } from "node:fs";

const SUMMARY = "data/gate2-run/summary.json";
const LATER = "data/gate2-run/lovable-flow-results.json";
const SAME_ROOM = "data/gate2-run/same-room-packout-day-results.json";
const EXCERPT = "data/fixtures/trace.json";

export function excerptFloor(entries: { cost_usd?: number }[] = []) {
  const calls = entries.length;
  const floor_usd = entries.reduce((sum, e) => sum + Number(e.cost_usd ?? 0), 0);
  return {
    source: EXCERPT,
    calls,
    floor_usd,
    of_calls: 150,
    note: `${calls} of 150 calls. These reservation-floor row costs add to $${floor_usd.toFixed(9)}. That sum is not the 150-call measured total or the 150-call floor. Do not add later-flow or same-room badges to this excerpt total; those calls are already in the 150-call export.`,
  };
}

type TraceCallRow = {
  feature: string;
  model: string;
  response_id: string;
  measured_usd: number;
  input_tokens: number;
  output_tokens: number;
  prompt_file: string;
  time: string;
};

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
    rows: Array<TraceCallRow>;
  };
  same_room_packout: {
    source: string;
    ok: boolean;
    calls: number;
    measured_usd_from_usage: number;
    note: string;
    rows: Array<TraceCallRow>;
  };
  excerpt: ReturnType<typeof excerptFloor>;
} {
  if (!existsSync(SUMMARY) || !existsSync(LATER) || !existsSync(SAME_ROOM)) {
    throw new Error("Committed Gate 2 summary or later-flow or same-room packout-day results file is missing.");
  }
  const summary = JSON.parse(readFileSync(SUMMARY, "utf8"));
  const later = JSON.parse(readFileSync(LATER, "utf8"));
  const sameRoom = JSON.parse(readFileSync(SAME_ROOM, "utf8"));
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
  const sameCall = sameRoom.call ?? {};
  const sameUsage = (sameCall.usage ?? {}) as Record<string, number>;
  const sameRows: TraceCallRow[] = sameCall.response_id ? [{
    feature: String(sameCall.feature ?? "packout-day-match"),
    model: "muse-ember-1.0",
    response_id: String(sameCall.response_id),
    measured_usd: Number(sameCall.measured_usd),
    input_tokens: Number(sameUsage.input_tokens ?? 0),
    output_tokens: Number(sameUsage.output_tokens ?? 0),
    prompt_file: promptByFeature[String(sameCall.feature ?? "packout-day-match")] ?? "prompts/packout-day-match.md",
    time: toCentralIso(String(sameCall.time ?? sameRoom.finished_at ?? sameRoom.started_at ?? "")),
  }] : [];
  return {
    committed: {
      source: SUMMARY,
      calls: Number(summary.calls),
      measured_usd_from_usage: Number(summary.measured_usd_from_usage),
      ledger_floor_usd: Number(summary.ledger_floor_usd),
      hard_stop_usd: Number(summary.hard_stop_usd),
      note: "150-call export including the two later Job/Run/Review flow calls and the later same-room-type packout-day call. Do not add later_flow or same_room_packout measured spend on top of these totals.",
    },
    later_flow: {
      source: LATER,
      ok: later.ok === true,
      calls: rows.length,
      measured_usd_from_usage: Number(later.measured_usd_from_usage),
      note: "Two recorded muse-ember-1.0 calls on Nov 27, 2026 (CT) for the room-scan and packout-day compare. These rows are included in the 150-call export; per-call times come from the ledger.",
      rows,
    },
    same_room_packout: {
      source: SAME_ROOM,
      ok: sameRoom.ok === true,
      calls: sameRows.length,
      measured_usd_from_usage: Number(sameRoom.measured_usd_from_usage),
      note: "One recorded muse-ember-1.0 packout-day compare on Nov 27, 2026, 5:22:26 PM CT of two licensed tune-set bedroom stills. Ember's flag is in data/fixtures/ops.json. This row is included in the 150-call export; do not add its measured spend twice. This call used the current packout-day schema, which includes different_room_check_pairing; the earlier packout-day call in lovable-flow-results.json was answered under the four-flag schema.",
      rows: sameRows,
    },
    excerpt: excerptFloor(
      existsSync(EXCERPT) ? (JSON.parse(readFileSync(EXCERPT, "utf8")).entries ?? []) : [],
    ),
  };
}
