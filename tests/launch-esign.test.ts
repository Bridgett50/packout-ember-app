// Launch screens 1, 2, 9, 16, 33: offline e-sign engine, signed PDF, and the payment-instructions gate.
// Fictional MOCK claim only. No network, no Muse Ember calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  accessCode, addSignature, checkInk, docHash, giveConsent, missingSigners, newSignState, signedPdf, status, verifySigned, SignError,
  type InkStroke,
} from "../web/src/launch/logic/esign.ts";
import { DEMO_TENANT, changeOrderDoc, directPay, headerFromClaim, payInstructionsCheck, workAuthorization, NON_ASSIGNMENT_NOTICE } from "../web/src/launch/logic/agreements.ts";
import { BANNED_SAMPLE } from "../server/assignment-intake.ts";
import { buildPdf, wrap, pdfSafe } from "../web/src/launch/logic/pdf.ts";

const claim = JSON.parse(readFileSync("data/fixtures/claim.json", "utf8"));
const header = headerFromClaim(claim, DEMO_TENANT);
const NOW = "2026-11-29T10:00:00-06:00";
const UA = "node-test";

/** A believable signature: a wavy stroke plus a second stroke. */
function ink(offset = 0): InkStroke[] {
  const a = Array.from({ length: 40 }, (_, i) => ({ x: 30 + i * 8, y: 80 + Math.sin(i / 2) * 25 + offset }));
  const b = Array.from({ length: 10 }, (_, i) => ({ x: 120 + i * 10, y: 120 }));
  return [a, b];
}

async function consented(doc = workAuthorization(header)) {
  const h = await docHash(doc);
  return { doc, state: giveConsent(newSignState(h), { checked: true, typedCode: accessCode(h), name: "Jordan Ellery", now: NOW }) };
}

test("header comes from the MOCK claim with (MOCK) tags stripped, and never from a real client's data", () => {
  assert.equal(header.claim_number, "MOCK-CLM-2026-000417");
  assert.equal(header.insured_name, "Jordan Ellery");
  assert.doesNotMatch(JSON.stringify(header), BANNED_SAMPLE);
});

test("ink gate refuses empty, dots, straight lines, out-of-box, malformed, and oversized signatures", () => {
  assert.equal(checkInk([]).ok, false);
  assert.equal(checkInk(null).ok, false);
  assert.equal(checkInk([[{ x: 10, y: 10 }]]).ok, false, "a dot is not a signature");
  assert.equal(checkInk([Array.from({ length: 20 }, (_, i) => ({ x: 10 + i * 2, y: 50 }))]).ok, false, "short flat line");
  assert.equal(checkInk([[{ x: -5, y: 10 }, ...ink()[0]]]).ok, false, "outside the box");
  assert.equal(checkInk([[{ x: "1", y: 2 }]] as any).ok, false, "non-number coordinates");
  assert.equal(checkInk([[{ x: NaN, y: 2 }]]).ok, false);
  assert.equal(checkInk([Array.from({ length: 4100 }, (_, i) => ({ x: (i % 500) + 1, y: (i % 100) + 1 }))]).ok, false, "too many points");
  assert.equal(checkInk(ink()).ok, true);
});

test("consent needs the box, a name, and the access code typed back", async () => {
  const doc = workAuthorization(header);
  const h = await docHash(doc);
  const s = newSignState(h);
  assert.throws(() => giveConsent(s, { checked: false, typedCode: accessCode(h), name: "J", now: NOW }), SignError);
  assert.throws(() => giveConsent(s, { checked: true, typedCode: accessCode(h), name: "  ", now: NOW }), /name/);
  assert.throws(() => giveConsent(s, { checked: true, typedCode: "ZZZZ", name: "J", now: NOW }), /access code/);
  const ok = giveConsent(s, { checked: true, typedCode: accessCode(h).toLowerCase(), name: "J", now: NOW });
  assert.equal(ok.consent?.accessCodeConfirmed, true);
  assert.equal(ok.consent?.disclosureIds.length, 5);
});

test("signing order: no signature before consent, no duplicate lines, no unknown roles, completion locks", async () => {
  const doc = workAuthorization(header);
  const raw = newSignState(await docHash(doc));
  await assert.rejects(addSignature(doc, raw, { role: "insured", name: "J", email: "", verification: "in_person_device", strokes: ink(), now: NOW, userAgent: UA }), /Consent/);
  let { state } = await consented(doc);
  await assert.rejects(addSignature(doc, state, { role: "adjuster", name: "A", email: "", verification: "in_person_device", strokes: ink(), now: NOW, userAgent: UA }), /no adjuster line/);
  await assert.rejects(addSignature(doc, state, { role: "insured", name: "J", email: "bad", verification: "email_unverified", strokes: ink(), now: NOW, userAgent: UA }), /valid email/);
  await assert.rejects(addSignature(doc, state, { role: "insured", name: "J", email: "", verification: "in_person_device", strokes: [[{ x: 1, y: 1 }]], now: NOW, userAgent: UA }), /too short|small|narrow/);
  state = await addSignature(doc, state, { role: "insured", name: "Jordan Ellery", email: "", verification: "in_person_device", strokes: ink(), now: NOW, userAgent: UA });
  assert.equal(status(doc, state), "partially_signed");
  assert.deepEqual(missingSigners(doc, state), ["representative"]);
  await assert.rejects(addSignature(doc, state, { role: "insured", name: "Again", email: "", verification: "in_person_device", strokes: ink(3), now: NOW, userAgent: UA }), /already signed/);
  state = await addSignature(doc, state, { role: "representative", name: "Dana Whitfield", email: "dana@example.com", verification: "email_unverified", strokes: ink(5), now: NOW, userAgent: UA });
  assert.equal(status(doc, state), "completed");
  assert.equal(state.completedAt, NOW);
  await assert.rejects(addSignature(doc, state, { role: "representative", name: "X", email: "", verification: "in_person_device", strokes: ink(), now: NOW, userAgent: UA }), /complete/);
});

test("tamper checks: editing the document or the ink after signing is detected", async () => {
  let { doc, state } = await consented();
  state = await addSignature(doc, state, { role: "insured", name: "J", email: "", verification: "in_person_device", strokes: ink(), now: NOW, userAgent: UA });
  state = await addSignature(doc, state, { role: "representative", name: "R", email: "", verification: "in_person_device", strokes: ink(4), now: NOW, userAgent: UA });
  assert.deepEqual(await verifySigned(doc, state), { ok: true, problems: [] });
  const edited = { ...doc, clauses: doc.clauses.map((c, i) => (i === 5 ? { ...c, body: "We guarantee coverage." } : c)) };
  const v1 = await verifySigned(edited, state);
  assert.equal(v1.ok, false);
  assert.match(v1.problems[0], /no longer matches/);
  const forged = { ...state, signatures: state.signatures.map((s, i) => (i === 0 ? { ...s, strokes: ink(9) } : s)) };
  assert.match((await verifySigned(doc, forged)).problems.join(" "), /insured signature ink was altered/);
  // A document changed between consent and signing cannot be signed.
  const { state: s2 } = await consented();
  await assert.rejects(addSignature(edited, s2, { role: "insured", name: "J", email: "", verification: "in_person_device", strokes: ink(), now: NOW, userAgent: UA }), /changed after consent/);
});

test("signed PDF is a valid, deterministic PDF with ink paths and an honest certificate", async () => {
  let { doc, state } = await consented(directPay(header));
  state = await addSignature(doc, state, { role: "insured", name: "J", email: "", verification: "in_person_device", strokes: ink(), now: NOW, userAgent: UA });
  state = await addSignature(doc, state, { role: "representative", name: "R", email: "", verification: "in_person_device", strokes: ink(2), now: NOW, userAgent: UA });
  const a = await signedPdf(doc, state);
  const b = await signedPdf(doc, state);
  assert.equal(a.sha256, b.sha256, "same input, same bytes");
  assert.match(a.pdf, /^%PDF-1\.4\n/);
  assert.match(a.pdf, /%%EOF\n$/);
  assert.match(a.pdf, / l S/, "signature drawn as vector strokes");
  assert.match(a.pdf, /not an assignment of the insurance policy/);
  assert.match(a.pdf, /IP address: not recorded/);
  assert.match(a.pdf, /\(Property: [^)]*\) Tj/, "header lines keep their line breaks");
  assert.doesNotMatch(a.pdf, /Jordan Ellery\?Property/);
  assert.match(a.pdf, /not a third-party e-sign provider/);
  // xref offsets must point at "n 0 obj".
  const startxref = Number(/startxref\n(\d+)/.exec(a.pdf)![1]);
  assert.equal(a.pdf.slice(startxref, startxref + 4), "xref");
  const offs = [...a.pdf.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offs.forEach((o, i) => assert.ok(a.pdf.startsWith(`${i + 1} 0 obj`, o), `object ${i + 1} offset`));
  assert.match(NON_ASSIGNMENT_NOTICE, /not an assignment/);
});

test("PDF text escaping survives parentheses, backslashes, unicode, and very long words", () => {
  const pdf = buildPdf([{ kind: "text", text: "Tricky (paren) \\ back — dash “quotes” 日本 " + "x".repeat(300) }]);
  assert.match(pdf, /\\\(paren\\\)/);
  assert.match(pdf, /\\\\ back - dash "quotes" \?\?/);
  assert.ok(wrap("y".repeat(250), 95).every((l) => l.length <= 95));
  assert.equal(pdfSafe("§ 61"), "Sec. 61");
});

test("payment-instructions package is blocked until both docs are signed and the sender is verified", async () => {
  const wa = workAuthorization(header);
  const dp = directPay(header);
  const blocked = payInstructionsCheck({ workAuth: { doc: wa, state: null }, directPay: { doc: dp, state: null }, tenant: DEMO_TENANT, claimNumber: header.claim_number });
  assert.equal(blocked.ready, false);
  assert.equal(blocked.blockers.length, 3);
  assert.match(blocked.subject, /MOCK-CLM-2026-000417/);
  const sign = async (doc: typeof wa) => {
    let { state } = await consented(doc);
    for (const [i, r] of doc.requiredSigners.entries()) state = await addSignature(doc, state, { role: r, name: r, email: "", verification: "in_person_device", strokes: ink(i), now: NOW, userAgent: UA });
    return state;
  };
  const ready = payInstructionsCheck({ workAuth: { doc: wa, state: await sign(wa) }, directPay: { doc: dp, state: await sign(dp) }, tenant: { ...DEMO_TENANT, sender_verified: true }, claimNumber: "X" });
  assert.deepEqual(ready.blockers, []);
  const noPayee = payInstructionsCheck({ workAuth: { doc: wa, state: await sign(wa) }, directPay: { doc: dp, state: await sign(dp) }, tenant: { ...DEMO_TENANT, mailing_address: " ", sender_verified: true }, claimNumber: "X" });
  assert.match(noPayee.blockers[0], /payee/);
});

test("change orders are single-signer documents carrying the reason and amount", () => {
  const d = changeOrderDoc(header, { id: "CO-1", category: "Added storage days", reason: "Kitchen cabinets delayed", amountCents: 12345 });
  assert.deepEqual(d.requiredSigners, ["insured"]);
  assert.match(d.clauses[0].body, /Kitchen cabinets delayed/);
  assert.match(d.clauses[1].body, /\$123\.45/);
});
