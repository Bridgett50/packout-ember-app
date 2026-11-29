// Launch screens 3, 11, 12, 20, 25 and Gate 3 modules 26-29, 41. Fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  editAnswer, nfipCsv, nfipLineErrors, nfipPolDeadline, nfipTotals, packageReadiness, planSplit, polDateErrors, prefillCarrierAnswers,
  rawLimit, recordScan, resolveScan, returnSummary, type OutboundBox, type PackageFile,
} from "../web/src/launch/logic/packages.ts";
import {
  campusErrors, femaAppealWindow, femaErrors, femaPageStamp, govErrors, preservationErrors, sbaErrors, SBA_DOCS,
} from "../web/src/launch/logic/programs.ts";
import { addDays, daysBetween, deadline, isIsoDate } from "../web/src/launch/logic/dates.ts";

test("date helpers reject impossible dates and count calendar days across months and leap years", () => {
  assert.equal(isIsoDate("2028-02-29"), true);
  assert.equal(isIsoDate("2026-02-29"), false);
  assert.equal(isIsoDate("2026-13-01"), false);
  assert.equal(addDays("2026-11-09", 60), "2027-01-08");
  assert.equal(daysBetween("2026-12-31", "2027-01-01"), 1);
  assert.equal(deadline("2026-11-09", 60, "2027-01-10").state, "overdue");
  assert.equal(deadline("2026-11-09", 60, "2027-01-10", "2027-03-01").due, "2027-03-01");
  assert.equal(deadline("2026-11-09", 60, "2026-11-10", "2026-11-20").due, "2027-01-08", "an earlier 'extension' never shortens the window");
  assert.throws(() => deadline("2026-11-09", 60, "2026-11-10", "soon"));
});

test("carrier answers prefill from job state and staff edits are attributed", () => {
  const a = prefillCarrierAnswers({ jobStatus: "active", storageLocation: "Vault 12, Example Storage (MOCK)", xlsxTemplateVerified: false });
  assert.match(a[0].answer, /has not been tested/);
  assert.match(a[1].answer, /Not yet/);
  assert.match(a[2].answer, /Vault 12/);
  assert.match(prefillCarrierAnswers({ jobStatus: "active", storageLocation: null, xlsxTemplateVerified: true })[2].answer, /No storage entry/);
  assert.throws(() => editAnswer(a[1], "Yes", "", "t"), /who edited/);
  assert.throws(() => editAnswer(a[1], "   ", "Dana", "t"), /blank/);
  assert.equal(editAnswer(a[1], "Yes", "Dana", "t").source, "Edited by staff");
});

test("split planner keeps every email under the limit, uses few emails, and never links oversize files", () => {
  const mb = 1024 * 1024;
  const files: PackageFile[] = [
    ...Array.from({ length: 30 }, (_, i) => ({ name: `photo-${i}.jpg`, bytes: 4 * mb, kind: "photo" as const, compressible: true })),
    { name: "inventory.xlsx", bytes: 200_000, kind: "spreadsheet", compressible: false },
    { name: "huge-video-export.zip", bytes: 40 * mb, kind: "other", compressible: false },
  ];
  const plan = planSplit(files, 20);
  assert.equal(plan.tooLarge.map((f) => f.name).join(), "huge-video-export.zip");
  for (const p of plan.parts) assert.ok(p.bytes <= plan.limitBytes, `part ${p.index} under limit`);
  const placed = plan.parts.flatMap((p) => p.files.map((f) => f.name));
  assert.equal(placed.length, 31, "every other file placed exactly once");
  assert.equal(new Set(placed).size, 31);
  const total = plan.parts.reduce((s, p) => s + p.bytes, 0);
  assert.ok(plan.parts.length <= Math.ceil(total / plan.limitBytes) + 1, "first-fit decreasing stays near optimal");
  assert.ok(rawLimit(25) < 25 * mb * 0.76, "base64 overhead accounted for");
  assert.ok(planSplit(files, 20, false).parts.length > plan.parts.length, "compression reduces email count");
  assert.throws(() => planSplit(files, 0), /between 1 and 150/);
  assert.deepEqual(planSplit([], 20).parts, []);
  const r = packageReadiness({ approvedPhotos: 5, spreadsheetReady: true, templateVerified: false, invoiceReady: true, workAuthSigned: true, directPaySigned: true, senderVerified: true, tooLarge: plan.tooLarge.length });
  assert.equal(r.ready, false);
  assert.match(r.items.find((i) => !i.ok)!.note, /too large/);
});

test("Proof of Loss dates: never before request, never submitted without the insured's own signature date", () => {
  assert.deepEqual(polDateErrors({ requestDate: "2026-11-20", insuredSignatureDate: "2026-11-25", submissionDate: "2026-11-26" }), []);
  assert.match(polDateErrors({ requestDate: "2026-11-20", insuredSignatureDate: "2026-11-19", submissionDate: "" })[0], /before/);
  assert.match(polDateErrors({ requestDate: "2026-11-20", insuredSignatureDate: "", submissionDate: "2026-11-26" })[0], /never signs or swears/);
  assert.match(polDateErrors({ requestDate: "", insuredSignatureDate: "2026-11-25", submissionDate: "2026-11-24" })[0], /Submission cannot/);
  assert.match(polDateErrors({ requestDate: "11/20", insuredSignatureDate: "", submissionDate: "" })[0], /YYYY-MM-DD/);
});

test("NFIP schedule: person-entered ACV, loss capped at qty x ACV, 60-day countdown, CSV injection-safe", () => {
  const line = { id: "1", qty: 2, description: "Dining chair", acv: "40.00", loss: "80.00", receipt: true };
  assert.deepEqual(nfipLineErrors(line), []);
  assert.match(nfipLineErrors({ ...line, loss: "80.01" })[0], /cannot be more/);
  assert.equal(nfipLineErrors({ ...line, qty: 0, description: "", acv: "", loss: "" }).length, 4);
  assert.deepEqual(nfipTotals([line, { ...line, id: "2", qty: 1, acv: "10", loss: "5", receipt: false }]), { acvCents: 9000, lossCents: 8500, receipts: 1, lines: 2 });
  const d = nfipPolDeadline("2026-11-09", "2026-11-29");
  assert.deepEqual(d, { due: "2027-01-08", daysLeft: 40, state: "open" });
  const csv = nfipCsv([{ ...line, description: '=cmd|" /C calc"!A0, "big"' }], "MOCK-CLM-1");
  assert.match(csv, /"'=cmd\|"" \/C calc""!A0, ""big"""/);
  assert.equal(csv.split("\n")[0], "Claim,Line,Quantity,Description,Actual cash value (each),Amount of loss,Receipt attached");
});

test("return scan checks every box against outbound custody and logs exceptions with evidence", () => {
  const ops = JSON.parse(readFileSync("data/fixtures/ops.json", "utf8"));
  const outbound: OutboundBox[] = ops.packback.boxes;
  assert.ok(outbound.length >= 2);
  const first = outbound[0];
  assert.equal(resolveScan(first.paper_label_id.toLowerCase(), outbound)?.box_id, first.box_id);
  assert.equal(resolveScan("  ", outbound), null);
  assert.throws(() => recordScan([], outbound, { code: "BX-999", status: "returned", at: "t", notes: "", photo: null }), /not on this job/);
  assert.throws(() => recordScan([], outbound, { code: first.box_id, status: "damaged", at: "t", notes: "", photo: null }), /notes and a return condition photo/);
  assert.throws(() => recordScan([], outbound, { code: first.box_id, status: "missing", at: "t", notes: " ", photo: null }), /note/);
  let scans = recordScan([], outbound, { code: first.box_id, status: "returned", at: "t", notes: "", photo: null });
  assert.throws(() => recordScan(scans, outbound, { code: first.paper_label_id, status: "returned", at: "t", notes: "", photo: null }), /already marked/);
  scans = recordScan(scans, outbound, { code: first.box_id, status: "damaged", at: "t2", notes: "Corner crushed", photo: "p.jpg" });
  const s = returnSummary(scans, outbound);
  assert.equal(s.returned, 0);
  assert.equal(s.exceptions.length, 1);
  assert.equal(s.unscanned.length, outbound.length - 1);
  assert.equal(s.complete, false);
});

test("FEMA and SBA files: number formats, appeal window, page stamps, and never applying for anyone", () => {
  const f = { applicationNumber: "123456789", disasterNumber: "dr-4800-tx", decisionLetterDate: "2026-11-01", docs: {} };
  assert.deepEqual(femaErrors(f), []);
  assert.equal(femaErrors({ ...f, applicationNumber: "12345", disasterNumber: "4800" }).length, 2);
  assert.equal(femaAppealWindow(f, "2026-11-29")!.due, "2026-12-31");
  assert.equal(femaAppealWindow({ ...f, decisionLetterDate: "" }, "2026-11-29"), null);
  assert.equal(femaPageStamp(f, 2, 5), "FEMA application 123456789 | Disaster DR-4800-TX | Page 2 of 5");
  assert.equal(sbaErrors({ applicationNumber: "x", docs: {} }).length, 2);
  assert.deepEqual(sbaErrors({ applicationNumber: "SBA-2026-001", docs: Object.fromEntries(SBA_DOCS.map((d) => [d, true])) }), []);
});

test("preservation has no trash-out button; campus keeps lists separate with a required institution rule; government refuses certification claims", () => {
  const photo = { id: "ph-1", name: "before.jpg", sha256: "b".repeat(64), takenAt: "2026-11-29T14:00:00.000Z" };
  const item = { id: "i1", description: "Sofa", action: "" as const, stateLawRef: "", beforePhoto: null, afterPhoto: null, done: false };
  assert.equal(preservationErrors("", item).length, 3);
  assert.match(preservationErrors("freddie_1013", { ...item, action: "move_secure", beforePhoto: photo })[0], /not available/);
  assert.match(preservationErrors("fha_4000_1", { ...item, action: "remove_state_law", beforePhoto: photo })[0], /state law/);
  assert.match(preservationErrors("fha_4000_1", { ...item, action: "move_secure", beforePhoto: photo, done: true })[0], /after photo/);
  assert.deepEqual(preservationErrors("fannie_mae_2025_06", { ...item, action: "move_secure", beforePhoto: photo }), []);
  assert.match(campusErrors({ institutionRuleRef: "", items: [] })[0], /no default/i);
  assert.match(campusErrors({ institutionRuleRef: "Policy 7.2", items: [{ id: "a", description: "", owner: "student" }, { id: "a", description: "", owner: "institution" }] })[0], /twice/);
  assert.deepEqual(govErrors({ roleEnforcement: true, retentionScheduleName: "City records schedule", federalRecords: false, naraReference: "", notes: "" }), []);
  assert.match(govErrors({ roleEnforcement: true, retentionScheduleName: "X", federalRecords: true, naraReference: "", notes: "" })[0], /NARA/);
  assert.match(govErrors({ roleEnforcement: true, retentionScheduleName: "X", federalRecords: false, naraReference: "", notes: "We are FedRAMP ready" })[0], /makes none/);
});

test("B6 follow-up: the Xactimate FAQ answer says PackOut's own columns and no tested import", () => {
  const a = prefillCarrierAnswers({ jobStatus: "active", storageLocation: null, xlsxTemplateVerified: false }).find((x) => x.id === "xactimate")!;
  assert.match(a.answer, /PackOut's own columns/);
  assert.match(a.answer, /A live import has not been tested/);
  assert.doesNotMatch(a.answer, /built for import/);
});
