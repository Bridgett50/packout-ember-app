// Launch screens 4, 15, 19, 34, 36, 37: both totals, payment follow-up, return options, rules profiles,
// sender checks, company rate card. Fictional rates only.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEMO_PROFILES, DEMO_RATE_CARD, attachProfile, bothTotals, dueToday, editRate, followTransition, followUpErrors, returnOptionErrors,
  returnUsage, schedule, senderDnsStatus, senderDomainProblem, validateProfile, type FollowUp, type ReturnOption,
} from "../web/src/launch/logic/billing.ts";
import { checkSenderDns } from "../server/sender-dns.ts";
import { toCents, usd } from "../web/src/launch/logic/money.ts";

test("money helpers parse dollars to cents and format without float drift", () => {
  assert.equal(toCents("0.1"), 10);
  assert.equal(toCents("$1,234.56"), 123456);
  assert.equal(toCents("1e3"), null);
  assert.equal(toCents(""), null);
  assert.equal(usd(123456), "$1,234.56");
  assert.equal(usd(-5), "-$0.05");
});

test("rate card edits are versioned with an audit trail and reject bad input", () => {
  assert.throws(() => editRate(DEMO_RATE_CARD, "nope", "1", "Dana", "t"), /Unknown/);
  assert.throws(() => editRate(DEMO_RATE_CARD, "lab-packout", "abc", "Dana", "t"), /dollar/);
  assert.throws(() => editRate(DEMO_RATE_CARD, "lab-packout", "-4", "Dana", "t"), /dollar/);
  assert.throws(() => editRate(DEMO_RATE_CARD, "lab-packout", "70", " ", "t"), /who changed/);
  assert.equal(editRate(DEMO_RATE_CARD, "lab-packout", "65.00", "Dana", "t"), DEMO_RATE_CARD, "no-op edit is not a version");
  const next = editRate(DEMO_RATE_CARD, "lab-packout", "$70", "Dana", "2026-11-29T10:00");
  assert.equal(next.version, 2);
  assert.deepEqual(next.audit[0], { at: "2026-11-29T10:00", by: "Dana", lineId: "lab-packout", field: "rate", from: "65.00", to: "70.00" });
  assert.equal(DEMO_RATE_CARD.lines[0].rateCents, 6500, "original is not mutated");
});

test("profiles never auto-apply: a named person must attach, and a sample needs an unverified acknowledgment", () => {
  const p = DEMO_PROFILES[0];
  assert.equal(p.status, "sample");
  assert.throws(() => attachProfile(p, "", "t", true), /never auto-apply/);
  assert.throws(() => attachProfile(p, "Dana", "t", false), /unverified sample/);
  assert.match(validateProfile({ ...p, status: "official", sourceRef: "trust me" })[0], /source register link/);
  assert.match(validateProfile({ ...p, rates: { x: 1.5 } })[0], /whole cents/);
  const usage = [{ lineId: "lab-packout", qty: 10 }, { lineId: "lab-reassembly", qty: 2 }, { lineId: "mat-box-md", qty: 40 }];
  const none = bothTotals(DEMO_RATE_CARD, usage, p, null);
  assert.equal(none.profile, null, "unattached profile produces no second total");
  assert.equal(none.company.totalCents, 10 * 6500 + 2 * 7500 + 40 * 450);
  const att = attachProfile(p, "Dana", "t", true);
  const both = bothTotals(DEMO_RATE_CARD, usage, p, att);
  assert.equal(both.profile!.totalCents, 10 * 5800 + 40 * 400);
  assert.deepEqual(both.profile!.unmapped, ["Furniture reassembly"], "unmapped lines are listed, not silently priced");
  assert.throws(() => bothTotals(DEMO_RATE_CARD, [{ lineId: "ghost", qty: 1 }], null, null), /unknown line/);
  assert.throws(() => bothTotals(DEMO_RATE_CARD, [{ lineId: "lab-packout", qty: -1 }], null, null), /0 or more/);
  assert.equal(bothTotals(DEMO_RATE_CARD, usage, p, { ...att, profileId: "other" }).profile, null, "attachment for a different profile does not apply");
});

test("return options: pack-back must be in the contract, Gate 3 options refused, usage priced by both totals", () => {
  const o: ReturnOption = { mode: "full_unpack", contractIncludesPackback: true, alternateAddress: "", storageExtensionDays: 7, reassemblyHours: 3, debrisRemoval: true, boxes: 48, scheduledDate: "2026-12-10" };
  assert.deepEqual(returnOptionErrors(o), []);
  assert.match(returnOptionErrors({ ...o, contractIncludesPackback: false })[0], /change order/);
  assert.match(returnOptionErrors({ ...o, mode: "customer_pickup" })[0], /Gate 3/);
  assert.match(returnOptionErrors({ ...o, alternateAddress: "Somewhere else" })[0], /alternate address/);
  assert.equal(returnOptionErrors({ ...o, storageExtensionDays: 1.5, reassemblyHours: -1, boxes: -2, scheduledDate: "12/10" }).length, 4);
  const u = returnUsage(o);
  assert.deepEqual(u.find((x) => x.lineId === "lab-unpack"), { lineId: "lab-unpack", qty: 8 });
  assert.deepEqual(u.find((x) => x.lineId === "st-vault"), { lineId: "st-vault", qty: 7 });
  assert.ok(bothTotals(DEMO_RATE_CARD, u, null, null).company.totalCents > 0);
  assert.equal(returnUsage({ ...o, mode: "delivery_only", reassemblyHours: 0, storageExtensionDays: 0 }).some((x) => x.lineId === "lab-unpack"), false);
});

test("payment follow-up is blocked without a verified sender, needs human approval, and computes due dates", () => {
  const f: FollowUp = { invoiceRef: "INV-1001", recipients: ["avery.quinlan@example.com"], cadenceDays: [14, 7, 30], startDate: "2026-11-20", state: "draft", approvedBy: "", sentLog: [] };
  assert.match(followUpErrors(f, false)[0], /not verified/);
  assert.deepEqual(followUpErrors(f, true), []);
  assert.match(followUpErrors({ ...f, cadenceDays: [7, 7] }, true)[0], /unique/);
  assert.match(followUpErrors({ ...f, recipients: ["nope"] }, true)[0], /valid email/);
  assert.deepEqual(schedule(f), ["2026-11-27", "2026-12-04", "2026-12-20"]);
  assert.throws(() => followTransition(f, "armed", false, "Dana"), /not verified/);
  assert.throws(() => followTransition(f, "armed", true, ""), /must approve/);
  assert.throws(() => followTransition(f, "paused", true), /Only an armed/);
  const armed = followTransition(f, "armed", true, "Dana");
  assert.equal(armed.approvedBy, "Dana");
  assert.deepEqual(dueToday(armed, "2026-11-27"), ["2026-11-27"]);
  assert.deepEqual(dueToday({ ...armed, sentLog: [{ date: "2026-11-27", to: "x" }] }, "2026-11-27"), []);
  assert.deepEqual(dueToday({ ...armed, state: "paused" }, "2026-11-27"), []);
  const posted = followTransition(armed, "posted", true);
  assert.throws(() => followTransition(posted, "armed", true, "Dana"), /closed/);
});

test("sender setup refuses free mailboxes and the platform domain; DNS check needs SPF and DKIM", async () => {
  assert.match(senderDomainProblem("owner@gmail.com")!, /company's own domain/);
  assert.match(senderDomainProblem("x@lovinggracetechnologies.com")!, /platform notices only/);
  assert.match(senderDomainProblem("not-an-email")!, /valid/);
  assert.equal(senderDomainProblem("claims@harborlane.example"), null);
  const fake = async (name: string) => {
    if (name === "harborlane.example") return [["v=spf1 include:_spf.example.net ~all"], ["other"]];
    if (name === "s1._domainkey.harborlane.example") return [["v=DKIM1; k=rsa; p=MIIB", "AQAB"]];
    throw new Error("ENOTFOUND");
  };
  const r = await checkSenderDns("harborlane.example", "s1", fake);
  assert.equal(senderDnsStatus(r).ok, true);
  assert.equal(r.dmarc, null);
  assert.match(senderDnsStatus(r).notes[0], /DMARC/);
  const missing = await checkSenderDns("harborlane.example", "wrong", fake);
  assert.equal(senderDnsStatus(missing).ok, false);
  assert.match((await checkSenderDns("bad domain;rm", "s1", fake)).error!, /valid domain/);
  assert.match((await checkSenderDns("harborlane.example", "../x", fake)).error!, /selector/);
  const slow = (_: string) => new Promise<string[][]>(() => {});
  const timed = await checkSenderDns("harborlane.example", "s1", slow, 20);
  assert.equal(senderDnsStatus(timed).ok, false, "a hung resolver times out instead of hanging the request");
});
