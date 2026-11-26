// Pack-agent turn policy: detect a cut-off model answer and retry it,
// instead of treating a truncated response as "the model stopped calling tools."

export const PACK_MAX_OUTPUT_TOKENS = 2000;
export const PACK_TRUNCATION_MAX_RETRIES = 2;

const LENGTH_REASONS = new Set(["length", "max_output_tokens", "max_tokens"]);

function reasonOf(value: unknown): string {
  return typeof value === "string" ? value.toLowerCase() : "";
}

/** True when the API reports the answer was cut off at the output-token limit. */
export function isTruncatedResponse(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const j = raw as Record<string, any>;
  const reasons: string[] = [
    reasonOf(j.finish_reason),
    reasonOf(j.stop_reason),
    reasonOf(j.incomplete_details?.reason),
  ];
  if (Array.isArray(j.choices)) {
    for (const c of j.choices) reasons.push(reasonOf(c?.finish_reason), reasonOf(c?.stop_reason));
  }
  if (Array.isArray(j.output)) {
    for (const o of j.output) reasons.push(reasonOf(o?.finish_reason), reasonOf(o?.status) === "incomplete" ? reasonOf(o?.incomplete_details?.reason) : "");
  }
  if (reasons.some((r) => LENGTH_REASONS.has(r))) return true;
  if (reasonOf(j.status) === "incomplete") {
    const reason = reasonOf(j.incomplete_details?.reason);
    return !reason || LENGTH_REASONS.has(reason);
  }
  return false;
}

export type PackTurnAction = "retry" | "apply" | "fail";

/** A truncated answer is a failure to retry (bounded). It is not the end of the tool loop. */
export function packTurnAction(
  truncated: boolean,
  retriesUsed: number,
  maxRetries = PACK_TRUNCATION_MAX_RETRIES,
): PackTurnAction {
  if (!truncated) return "apply";
  return retriesUsed < maxRetries ? "retry" : "fail";
}
