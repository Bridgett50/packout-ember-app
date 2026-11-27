// Pack-back, paper QR labels, chain of custody, consent packet, estimate plan,
// export views, and committed Trace figures. Fictional MOCK data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { validatePaperQrLabels } from "../server/pack-labels.ts";
import { validateCustodyEvents } from "../server/custody.ts";
import { PACKBACK_STAGES, validatePackbackBoxes } from "../server/packback.ts";
import { consentPacketComplete, validateConsentPacket } from "../server/consent-packet.ts";
import { AUTHORIZATION_LABEL } from "../server/discard-hold.ts";
import { estimatePlanFromTakeoff, validateEstimatePlan } from "../server/estimate-plan.ts";
import { CARRIER_REVIEW_LABEL, projectExportView, validateExportPreview } from "../server/export-views.ts";
import { validateMaterialsTakeoff } from "../server/materials-takeoff.ts";
import { loadCommittedTrace } from "../server/trace-summary.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ops = JSON.parse(readFileSync(join(ROOT, "data/fixtures/ops.json"), "utf8"));
const claim = JSON.parse(readFileSync(join(ROOT, "data/fixtures/claim.json"), "utf8"));
const roomsInScope: string[] = claim.schedule.rooms_in_scope;

test("pack-back stages use Lovable's six labels in order, with a photo to advance and insured signatures on delivery and close", () => {
  assert.deepEqual(PACKBACK_STAGES.map((s) => s.label), [
    "In storage",
    "Cleaning",
    "Ready for pack-back",
    "On the truck",
    "Delivered to room",
    "Closed",
  ]);
  const result = validatePackbackBoxes(ops.packback.boxes, roomsInScope);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const byStatus = Object.fromEntries(result.boxes.map((b) => [b.current_status, b]));
  assert.ok(byStatus.at_storage);
  assert.ok(byStatus.in_cleaning);
  assert.ok(byStatus.ready_for_packback);
  assert.ok(byStatus.loaded_for_return);
  assert.ok(byStatus.returned_to_room);
  assert.ok(byStatus.closed);
  assert.equal(byStatus.returned_to_room.delivery_signoff?.status, "signed");
  assert.equal(byStatus.closed.close_signoff?.status, "signed");
  assert.ok(byStatus.closed.advances.every((a) => a.photo.startsWith("photos/")));
  assert.doesNotMatch(JSON.stringify(ops.packback), /the client|the client/i);

  const noPhoto = structuredClone(ops.packback.boxes);
  noPhoto[1].advances[0].photo = "";
  assert.equal(validatePackbackBoxes(noPhoto, roomsInScope).ok, false);

  const noDeliverySig = structuredClone(ops.packback.boxes);
  const delivered = noDeliverySig.find((b: { current_status: string }) => b.current_status === "returned_to_room");
  delivered.delivery_signoff = { status: "pending", signer: "", signed_at: null, method: "MOCK SignaturePad" };
  assert.equal(validatePackbackBoxes(noDeliverySig, roomsInScope).ok, false);
});

test("each pack-back box has an assigned paper QR label with a MOCK-LBL- id", () => {
  const boxIds = ops.packback.boxes.map((b: { box_id: string }) => b.box_id);
  const result = validatePaperQrLabels(ops.paper_labels, roomsInScope, boxIds);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.labels.length, boxIds.length);
  assert.ok(result.labels.every((l) => l.assignment_status === "assigned"));
  const voided = structuredClone(ops.paper_labels);
  voided[0].paper_label_id = "LBL-REAL";
  assert.equal(validatePaperQrLabels(voided, roomsInScope, boxIds).ok, false);
});

test("chain of custody events use Lovable event types and MOCK-CUST- ids", () => {
  const boxIds = ops.packback.boxes.map((b: { box_id: string }) => b.box_id);
  const result = validateCustodyEvents(ops.custody_events, boxIds);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.ok(result.events.some((e) => e.event_type === "sealed"));
  assert.ok(result.events.some((e) => e.event_type === "returned_to_room"));
  const bad = structuredClone(ops.custody_events);
  bad[0].event_type = "teleported";
  assert.equal(validateCustodyEvents(bad, boxIds).ok, false);
  assert.doesNotMatch(JSON.stringify(ops.custody_events), /the client|the client/i);
});

test("the consent packet has Work, Packout, Discard, Offsite Storage, and Final Signoff, a recorded send-to-carrier, and carrier rules that are never auto-applied", () => {
  assert.equal(AUTHORIZATION_LABEL.work, "Work Authorization");
  assert.equal(AUTHORIZATION_LABEL.final_signoff, "Final Review / Completion Signoff");
  const result = validateConsentPacket(ops.consent_packet);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.complete, true);
  assert.equal(consentPacketComplete(result.packet), true);
  assert.equal(result.packet.send_to_carrier.live_mailbox, false);
  assert.equal(result.packet.carrier_rules.auto_applied, false);
  assert.match(result.packet.carrier_rules.note, /never auto-applied/i);
  const pending = structuredClone(ops.consent_packet);
  pending.entries[0].insured_signoff = { status: "pending", signer: "", signed_at: null, method: "MOCK SignaturePad" };
  const blocked = validateConsentPacket(pending);
  assert.equal(blocked.ok, true);
  if (blocked.ok) assert.equal(blocked.complete, false);
  const auto = structuredClone(ops.consent_packet);
  auto.carrier_rules.auto_applied = true;
  assert.equal(validateConsentPacket(auto).ok, false);
});

test("the supplies, trucks, and storage plan matches the approved takeoff and is not a vendor order", () => {
  const takeoff = validateMaterialsTakeoff(ops.materials.rooms, roomsInScope);
  assert.equal(takeoff.ok, true);
  if (!takeoff.ok) return;
  const tools = ops.materials.rooms.flatMap((r: { materials_needed: { tools: string[] } }) => r.materials_needed.tools);
  const built = estimatePlanFromTakeoff(takeoff.takeoff, tools);
  const result = validateEstimatePlan(ops.estimate_plan, takeoff.takeoff.totals);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.plan.vendor_order, false);
  assert.equal(result.plan.supplies.boxes, built.supplies.boxes);
  assert.ok(result.plan.trucks.length >= 1);
  assert.ok(result.plan.storage[0].pallet_positions >= 1);
  const ordered = structuredClone(ops.estimate_plan);
  ordered.vendor_order = true;
  assert.equal(validateEstimatePlan(ordered, takeoff.takeoff.totals).ok, false);
});

test("Carrier Review hides internal notes and strips paid links from the adjuster packet", () => {
  const parsed = validateExportPreview(ops.export_preview, roomsInScope);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const carrier = projectExportView(parsed.lines, "carrier");
  assert.equal(carrier.label, CARRIER_REVIEW_LABEL);
  assert.equal(carrier.hidden_internal_notes, 2);
  assert.ok(carrier.lines.every((l) => l.internal_note === null));
  assert.ok(carrier.lines.some((l) => l.product_link && l.product_link.startsWith("https://")));

  const withPaid = parsed.lines.map((l, i) => (i === 0 ? { ...l, paid_or_sponsored: true } : l));
  const carrierPaid = projectExportView(withPaid, "carrier");
  assert.equal(carrierPaid.hidden_paid_links, 1);
  assert.equal(carrierPaid.lines[0].product_link, null);
  const insured = projectExportView(withPaid, "insured");
  assert.equal(insured.lines[0].product_link, withPaid[0].product_link);
  assert.equal(insured.lines[0].internal_note, null);
});

test("Trace committed figures keep the 147-call summary and add the two later flow calls from the results file", () => {
  const trace = loadCommittedTrace();
  assert.equal(trace.committed.calls, 147);
  assert.equal(trace.committed.measured_usd_from_usage, 0.056743996000000005);
  assert.equal(trace.committed.ledger_floor_usd, 0.223866813);
  assert.equal(trace.later_flow.ok, true);
  assert.equal(trace.later_flow.calls, 2);
  assert.equal(trace.later_flow.measured_usd_from_usage, 0.0010949);
  assert.deepEqual(trace.later_flow.rows.map((r) => r.feature), ["room-scan-materials", "packout-day-match"]);
  assert.equal(trace.later_flow.rows[0].response_id, "resp_6b09eb9fc9e8280cd4ec40a2");
  assert.equal(trace.later_flow.rows[1].response_id, "resp_6b09eba17407046286cf437f");
});

test("GET /api/ops includes paper QR SVGs, pack-back boxes, the consent packet, and the estimate plan", async () => {
  const { handle } = await import("../server/server.ts");
  const r = handle("GET", "/api/ops");
  assert.equal(r.status, 200);
  const body = JSON.parse(String(r.body));
  assert.equal(body.paper_labels.length, 6);
  assert.ok(body.paper_labels.every((l: { svg: string }) => /<svg /.test(l.svg)));
  assert.equal(body.packback.boxes.length, 6);
  assert.equal(body.consent_packet.send_to_carrier.confirmation_id, "MOCK-SEND-001");
  assert.equal(body.estimate_plan.vendor_order, false);
  assert.equal(body.carrier_rules ?? null, null);
});

test("GET /api/trace includes the committed 147-call export and the two later flow calls", async () => {
  const { handle } = await import("../server/server.ts");
  const r = handle("GET", "/api/trace");
  assert.equal(r.status, 200);
  const body = JSON.parse(String(r.body));
  assert.equal(body.committed.calls, 147);
  assert.equal(body.later_flow.calls, 2);
  assert.equal(body.later_flow.measured_usd_from_usage, 0.0010949);
});
