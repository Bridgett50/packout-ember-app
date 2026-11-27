// Assemble the GET /api/ops payload: run the discard, pack-back, consent, and
// export-view checks, and never ship raw internal notes to the browser.
import { validateDiscardHold } from "./discard-hold.ts";
import { validatePackbackBoxes } from "./packback.ts";
import { validateConsentPacket } from "./consent-packet.ts";
import { projectExportView, validateExportPreview } from "./export-views.ts";

export function assembleOpsPayload(
  ops: Record<string, unknown>,
  claim: Record<string, unknown>,
): { ok: true; body: Record<string, unknown> } | { ok: false; errors: string[] } {
  const schedule = (claim.schedule ?? {}) as Record<string, unknown>;
  const roomsInScope = Array.isArray(schedule.rooms_in_scope)
    ? (schedule.rooms_in_scope as string[])
    : [];
  const errors: string[] = [];

  const discard = validateDiscardHold(ops.discard_hold);
  if (!discard.ok) errors.push(...discard.errors);

  const packback = ops.packback as { boxes?: unknown } | undefined;
  const boxes = validatePackbackBoxes(packback?.boxes, roomsInScope);
  if (!boxes.ok) errors.push(...boxes.errors);

  const consent = validateConsentPacket(ops.consent_packet);
  if (!consent.ok) errors.push(...consent.errors);

  const preview = validateExportPreview(ops.export_preview, roomsInScope);
  if (!preview.ok) errors.push(...preview.errors);

  if (errors.length || !discard.ok || !boxes.ok || !consent.ok || !preview.ok) {
    return { ok: false, errors: errors.length ? errors : ["Ops safety checks failed."] };
  }

  const { export_preview: _omit, ...rest } = ops;
  return {
    ok: true,
    body: {
      ...rest,
      discard_hold_cleared: discard.cleared,
      consent_packet_complete: consent.complete,
      export_views: {
        carrier: projectExportView(preview.lines, "carrier"),
        insured: projectExportView(preview.lines, "insured"),
      },
    },
  };
}
