// Local e-sign engine: ESIGN-style consumer consent, visible ink signatures, document and PDF SHA-256, and a
// completion certificate. It runs fully offline in the browser. It does NOT send email or one-time codes:
// signer identity is "in person on the crew device" or "email typed by signer (not verified)". That limit is
// shown on screen and printed on the certificate. Sample clause wording must be replaced by the company's own
// attorney-reviewed template before real use.
import { canonicalJson, sha256Hex } from "./hash.ts";
import { buildPdf, pdfBytes, type InkStroke, type PdfBlock } from "./pdf.ts";
export type { InkStroke } from "./pdf.ts";

export interface JobHeader {
  insured_name: string;
  property_address: string;
  claim_number: string;
  policy_number: string;
  carrier: string;
  type_of_loss: string;
  date_of_loss: string;
  start_date: string;
  target_date: string;
  tenant_legal_name: string;
  tenant_mailing_address: string;
}

export interface Clause { id: string; title: string; body: string }

export type DocKind = "work_authorization" | "direct_pay" | "change_order" | "satisfaction";
export type SignerRole = "insured" | "representative" | "adjuster";

export interface SignableDoc {
  kind: DocKind;
  title: string;
  version: string;
  header: JobHeader;
  clauses: Clause[];
  requiredSigners: SignerRole[];
  optionalSigners: SignerRole[];
}

export const PAD_W = 560;
export const PAD_H = 160;

/** Our own plain-language summary of the 15 U.S.C. 7001(c) consumer disclosures. Not legal advice. */
export const ESIGN_DISCLOSURES: { id: string; text: string }[] = [
  { id: "paper", text: "You may ask for a paper copy of anything you sign here. Ask the crew lead or the company office; there is no fee from PackOut for a paper copy." },
  { id: "withdraw", text: "You may withdraw your consent to sign electronically at any time before you sign by telling the crew lead. Withdrawing means the company will use paper forms instead; it does not cancel any signature already given." },
  { id: "scope", text: "Your consent covers only the document shown on this screen for this job, not other jobs or other documents." },
  { id: "update", text: "To update your email or contact details, tell the company office. Your copy is downloaded to this device as a PDF and can be emailed to you by the company." },
  { id: "system", text: "To view and keep these records you need a device that can open PDF files and enough storage to save them. If that changes, you can still ask for paper." },
];

export const ACCESS_CODE_LENGTH = 4;

/** A short code shown inside the disclosure. Typing it back reasonably shows the signer can open the electronic record. */
export function accessCode(docHash: string): string {
  return docHash.slice(0, ACCESS_CODE_LENGTH).toUpperCase();
}

export function docCanonical(doc: SignableDoc): string {
  return canonicalJson({ kind: doc.kind, title: doc.title, version: doc.version, header: doc.header, clauses: doc.clauses, requiredSigners: doc.requiredSigners });
}

export function docHash(doc: SignableDoc): Promise<string> {
  return sha256Hex(docCanonical(doc));
}

export interface InkCheck { ok: boolean; reasons: string[]; points: number; length: number }

/** Visible-signature gate: real ink, inside the pad, big enough to be a mark, small enough to store. */
export function checkInk(strokes: unknown, padW = PAD_W, padH = PAD_H): InkCheck {
  const reasons: string[] = [];
  if (!Array.isArray(strokes) || strokes.length === 0) return { ok: false, reasons: ["Draw your signature in the box."], points: 0, length: 0 };
  let points = 0;
  let length = 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const st of strokes) {
    if (!Array.isArray(st)) return { ok: false, reasons: ["Signature data is malformed."], points, length };
    for (let i = 0; i < st.length; i++) {
      const p = st[i];
      if (!p || typeof p.x !== "number" || typeof p.y !== "number" || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        return { ok: false, reasons: ["Signature data is malformed."], points, length };
      }
      if (p.x < 0 || p.y < 0 || p.x > padW || p.y > padH) return { ok: false, reasons: ["Signature ink is outside the signing box."], points, length };
      points++;
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
      if (i > 0) length += Math.hypot(p.x - st[i - 1].x, p.y - st[i - 1].y);
    }
  }
  if (points > 4000) reasons.push("Signature has too many points; clear it and sign again.");
  if (points < 8) reasons.push("Signature is too short. Sign your name, not a dot.");
  if (length < 60) reasons.push("Signature is too small to be a visible mark.");
  if (maxX - minX < 40) reasons.push("Signature is too narrow.");
  if (maxY - minY < 8 && maxX - minX < 120) reasons.push("Signature looks like a straight line.");
  return { ok: reasons.length === 0, reasons, points, length: Math.round(length) };
}

export type VerificationMethod = "in_person_device" | "email_unverified";
export const VERIFICATION_LABEL: Record<VerificationMethod, string> = {
  in_person_device: "Signed in person on the crew device (identity checked by the crew lead)",
  email_unverified: "Email typed by signer (not verified: email one-time codes need a mail provider, which is not connected)",
};

export interface SignatureRecord {
  role: SignerRole;
  name: string;
  email: string;
  verification: VerificationMethod;
  signedAt: string;
  userAgent: string;
  strokes: InkStroke[];
  inkHash: string;
}

export interface ConsentRecord { consentedAt: string; disclosureIds: string[]; accessCodeConfirmed: true; name: string }

export interface SignState {
  docHash: string;
  consent: ConsentRecord | null;
  signatures: SignatureRecord[];
  completedAt: string | null;
}

export function newSignState(hash: string): SignState {
  return { docHash: hash, consent: null, signatures: [], completedAt: null };
}

export class SignError extends Error {}

export function giveConsent(state: SignState, input: { checked: boolean; typedCode: string; name: string; now: string }): SignState {
  if (state.completedAt) throw new SignError("This document is already complete.");
  if (!input.checked) throw new SignError("Check the consent box to sign electronically.");
  if (!input.name.trim()) throw new SignError("Enter the name of the person consenting.");
  if (input.typedCode.trim().toUpperCase() !== accessCode(state.docHash)) throw new SignError("The access code does not match the one shown in the disclosure.");
  return { ...state, consent: { consentedAt: input.now, disclosureIds: ESIGN_DISCLOSURES.map((d) => d.id), accessCodeConfirmed: true, name: input.name.trim() } };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function addSignature(doc: SignableDoc, state: SignState, input: {
  role: SignerRole; name: string; email: string; verification: VerificationMethod; strokes: InkStroke[]; now: string; userAgent: string;
}): Promise<SignState> {
  if (state.completedAt) throw new SignError("This document is already complete; signatures are locked.");
  if (!state.consent) throw new SignError("Consent to sign electronically comes first.");
  if (state.docHash !== (await docHash(doc))) throw new SignError("The document changed after consent. Start a new signing.");
  if (![...doc.requiredSigners, ...doc.optionalSigners].includes(input.role)) throw new SignError(`This document has no ${input.role} line.`);
  if (state.signatures.some((s) => s.role === input.role)) throw new SignError(`The ${input.role} line is already signed.`);
  if (!input.name.trim()) throw new SignError("Signer name is required.");
  if (input.verification === "email_unverified" && !EMAIL.test(input.email.trim())) throw new SignError("Enter a valid email for the signer.");
  const ink = checkInk(input.strokes);
  if (!ink.ok) throw new SignError(ink.reasons[0]);
  const inkHash = await sha256Hex(canonicalJson(input.strokes));
  const sig: SignatureRecord = {
    role: input.role, name: input.name.trim(), email: input.email.trim(), verification: input.verification,
    signedAt: input.now, userAgent: input.userAgent.slice(0, 300), strokes: input.strokes, inkHash,
  };
  const signatures = [...state.signatures, sig];
  const complete = doc.requiredSigners.every((r) => signatures.some((s) => s.role === r));
  return { ...state, signatures, completedAt: complete ? input.now : null };
}

export function status(doc: SignableDoc, state: SignState | null): "not_started" | "consented" | "partially_signed" | "completed" {
  if (!state) return "not_started";
  if (state.completedAt) return "completed";
  if (state.signatures.length > 0) return "partially_signed";
  return state.consent ? "consented" : "not_started";
}

export function missingSigners(doc: SignableDoc, state: SignState | null): SignerRole[] {
  return doc.requiredSigners.filter((r) => !state?.signatures.some((s) => s.role === r));
}

/** Re-check a saved signing against the current document: catches edits after signing and altered ink. */
export async function verifySigned(doc: SignableDoc, state: SignState): Promise<{ ok: boolean; problems: string[] }> {
  const problems: string[] = [];
  if (state.docHash !== (await docHash(doc))) problems.push("Document text no longer matches the signed version.");
  for (const s of state.signatures) {
    if ((await sha256Hex(canonicalJson(s.strokes))) !== s.inkHash) problems.push(`${s.role} signature ink was altered.`);
    if (!checkInk(s.strokes).ok) problems.push(`${s.role} signature is not a visible mark.`);
  }
  if (state.completedAt && missingSigners(doc, state).length) problems.push("Marked complete but a required signer is missing.");
  return { ok: problems.length === 0, problems };
}

const ROLE_LABEL: Record<SignerRole, string> = { insured: "Insured", representative: "Authorized company representative", adjuster: "Adjuster acknowledgment (optional)" };

export function signedPdfBlocks(doc: SignableDoc, state: SignState): PdfBlock[] {
  const h = doc.header;
  const blocks: PdfBlock[] = [
    { kind: "title", text: doc.title },
    { kind: "text", text: `Template version ${doc.version}. Sample wording for a fictional demo job; replace with your company's attorney-reviewed template before real use.`, size: 8 },
    { kind: "heading", text: "Job" },
    { kind: "text", text: `Insured: ${h.insured_name}\nProperty: ${h.property_address}\nClaim: ${h.claim_number}   Policy: ${h.policy_number}\nInsurance company: ${h.carrier}\nType of loss: ${h.type_of_loss}   Date of loss: ${h.date_of_loss}\nStart: ${h.start_date}   Target completion: ${h.target_date}\nCompany: ${h.tenant_legal_name}, ${h.tenant_mailing_address}` },
  ];
  for (const c of doc.clauses) blocks.push({ kind: "heading", text: c.title }, { kind: "text", text: c.body });
  blocks.push({ kind: "heading", text: "Signatures" });
  for (const r of [...doc.requiredSigners, ...doc.optionalSigners]) {
    const s = state.signatures.find((x) => x.role === r);
    if (s) blocks.push({ kind: "signature", label: ROLE_LABEL[r], strokes: s.strokes, padWidth: PAD_W, padHeight: PAD_H, caption: `${s.name} - signed ${s.signedAt}` });
    else blocks.push({ kind: "text", text: `${ROLE_LABEL[r]}: not signed` });
  }
  blocks.push({ kind: "pagebreak" }, { kind: "title", text: "Completion certificate" });
  blocks.push({ kind: "text", text: `Document SHA-256: ${state.docHash}` });
  if (state.consent) blocks.push({ kind: "text", text: `Electronic-records consent: ${state.consent.name}, ${state.consent.consentedAt}. Disclosures shown: ${state.consent.disclosureIds.join(", ")}. Access code typed back: yes.` });
  for (const s of state.signatures) {
    blocks.push({ kind: "text", text: `${ROLE_LABEL[s.role]}: ${s.name}${s.email ? ` <${s.email}>` : ""}\nVerification: ${VERIFICATION_LABEL[s.verification]}\nSigned: ${s.signedAt}\nDevice: ${s.userAgent || "not recorded"}\nIP address: not recorded (offline signing on this device)\nInk SHA-256: ${s.inkHash}` });
  }
  blocks.push({ kind: "text", text: state.completedAt ? `Completed: ${state.completedAt}` : "Status: NOT COMPLETE - required signatures missing." });
  blocks.push({ kind: "text", text: "Signed with PackOut's built-in offline signing. This is not a third-party e-sign provider. The PDF SHA-256 is shown in the app next to the download.", size: 8 });
  return blocks;
}

export async function signedPdf(doc: SignableDoc, state: SignState): Promise<{ pdf: string; bytes: Uint8Array; sha256: string }> {
  const pdf = buildPdf(signedPdfBlocks(doc, state), `${doc.title} | ${doc.header.claim_number}`);
  const bytes = pdfBytes(pdf);
  return { pdf, bytes, sha256: await sha256Hex(bytes) };
}
