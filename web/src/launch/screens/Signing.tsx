// Screens 1 (Work Authorization), 33 (Direct Pay), 2 (Payment-instructions package), 9 (Scope-change log).
import { useEffect, useState } from "react";
import { Card, Check, Errors, Honest, Ok, Page, Select, SignaturePad, Status, Text, download } from "../kit.tsx";
import { useJob, todayCT } from "../job.ts";
import { useLaunch, nowCentral, uid } from "../store.ts";
import { useAccess } from "../access.ts";
import { actionBlock, APPROVE_LABEL, holdChange, packageSendBlock } from "../logic/access.ts";
import {
  ESIGN_DISCLOSURES, VERIFICATION_LABEL, accessCode, addSignature, docHash, giveConsent, missingSigners, newSignState, signedPdf, status, verifySigned,
  type SignableDoc, type SignState, type SignerRole, type VerificationMethod,
} from "../logic/esign.ts";
import { changeOrderDoc, directPay, payInstructionsCheck, satisfactionDoc, workAuthorization, NON_ASSIGNMENT_NOTICE } from "../logic/agreements.ts";
import { saveContractForm } from "../logic/contact.ts";
import { CHANGE_CATEGORIES, canBillChange, validateChange, type ScopeChange } from "../logic/field.ts";
import { toCents } from "../logic/money.ts";
import type { InkStroke } from "../logic/pdf.ts";

const ROLE_LABEL: Record<SignerRole, string> = { insured: "Insured", representative: "Company representative", adjuster: "Adjuster acknowledgment (optional)" };
const STATUS_LABEL = { not_started: "Not started", consented: "Consent given", partially_signed: "Partly signed", completed: "Signed" } as const;

export function DocSigner({ doc, storeId }: { doc: SignableDoc; storeId: string }) {
  const [saved, setSaved] = useLaunch<SignState | null>(storeId, null);
  const [hash, setHash] = useState("");
  const [err, setErr] = useState<string[]>([]);
  const [consentName, setConsentName] = useState("");
  const [checked, setChecked] = useState(false);
  const [code, setCode] = useState("");
  const [pdfHash, setPdfHash] = useState("");
  const [verify, setVerify] = useState<{ ok: boolean; problems: string[] } | null>(null);

  useEffect(() => { void docHash(doc).then(setHash); }, [doc]);
  useEffect(() => { if (saved) void verifySigned(doc, saved).then(setVerify); else setVerify(null); }, [doc, saved]);

  const state = saved && saved.docHash === hash ? saved : null;
  const stale = saved && hash && saved.docHash !== hash;
  const st = status(doc, state);

  const roles = [...doc.requiredSigners, ...doc.optionalSigners];
  return (
    <>
      <Card title="Status" actions={<span className={`badge ${st === "completed" ? "badge-success" : "badge-warn"}`}>{STATUS_LABEL[st]}</span>}>
        <p className="small muted mono">Document SHA-256 {hash || "…"}</p>
        {stale && <Errors list={["The document changed since it was signed (for example the claim or company details were edited). The old signing no longer matches; start a new one."]} />}
        {verify && !verify.ok && !stale && <Errors list={verify.problems} />}
        {stale && <button type="button" className="btn btn-sm" onClick={() => setSaved(null)}>Start a new signing</button>}
        {state && missingSigners(doc, state).length > 0 && <p className="small">Still needed: {missingSigners(doc, state).map((r) => ROLE_LABEL[r]).join(", ")}</p>}
      </Card>

      <Card title={doc.title}>
        <dl className="launch-kv">
          <div><dt>Insured</dt><dd>{doc.header.insured_name}</dd></div>
          <div><dt>Property</dt><dd>{doc.header.property_address}</dd></div>
          <div><dt>Claim / policy</dt><dd>{doc.header.claim_number} · {doc.header.policy_number}</dd></div>
          <div><dt>Insurance company</dt><dd>{doc.header.carrier}</dd></div>
          <div><dt>Type of loss</dt><dd>{doc.header.type_of_loss} · {doc.header.date_of_loss}</dd></div>
          <div><dt>Start / target</dt><dd>{doc.header.start_date} → {doc.header.target_date}</dd></div>
        </dl>
        {doc.clauses.map((c) => (<div key={c.id} className="launch-clause"><strong>{c.title}</strong><p>{c.body}</p></div>))}
        <p className="fine-print">Sample wording for a fictional demo job (template {doc.version}). Replace with your company's attorney-reviewed template before real use.</p>
      </Card>

      {!state?.consent && !stale && (
        <Card title="Review disclosures and consent">
          <ol className="launch-list">{ESIGN_DISCLOSURES.map((d) => <li key={d.id}>{d.text}</li>)}</ol>
          <p>To show you can open electronic records on this device, type this access code: <strong className="mono launch-code">{hash ? accessCode(hash) : "…"}</strong></p>
          <div className="launch-form">
            <Text label="Name of person consenting" value={consentName} onChange={setConsentName} required />
            <Text label="Access code" value={code} onChange={setCode} required />
          </div>
          <Check label="I agree to use electronic records and signatures for this document." checked={checked} onChange={setChecked} />
          <Errors list={err} />
          <button type="button" className="btn btn-primary" disabled={!hash} onClick={() => {
            try { setSaved(giveConsent(newSignState(hash), { checked, typedCode: code, name: consentName, now: nowCentral() })); setErr([]); } catch (e) { setErr([(e as Error).message]); }
          }}>Consent</button>
        </Card>
      )}

      {state?.consent && roles.map((r) => <SignLine key={r} doc={doc} role={r} state={state} onSigned={setSaved} />)}

      {state && state.signatures.length > 0 && (
        <Card title="Signed PDF">
          <p>{st === "completed" ? "All required signatures are in." : "Partial PDF: required signatures are still missing and the certificate says so."}</p>
          <button type="button" className="btn btn-primary" onClick={async () => {
            const r = await signedPdf(doc, state);
            setPdfHash(r.sha256);
            download(`${doc.kind}-${doc.header.claim_number}.pdf`, r.bytes as BlobPart, "application/pdf");
          }}>Download signed PDF</button>
          {pdfHash && <p className="small mono">PDF SHA-256 {pdfHash}</p>}
        </Card>
      )}
    </>
  );
}

function SignLine({ doc, role, state, onSigned }: { doc: SignableDoc; role: SignerRole; state: SignState; onSigned: (s: SignState) => void }) {
  const done = state.signatures.find((s) => s.role === role);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [method, setMethod] = useState<VerificationMethod>("in_person_device");
  const [ink, setInk] = useState<InkStroke[]>([]);
  const [err, setErr] = useState<string[]>([]);
  const access = useAccess();
  // The insured and adjuster sign for themselves; the company representative must be an active member allowed to approve.
  const staffBlock = role === "representative" ? actionBlock(access, "approve_items") : null;
  if (done) return <Card title={ROLE_LABEL[role]} actions={<Status ok yes="Signed" no="" />}><p className="small">{done.name} · {done.signedAt} · {VERIFICATION_LABEL[done.verification]}</p></Card>;
  return (
    <Card title={ROLE_LABEL[role]}>
      <div className="launch-form">
        <Text label="Signer name" value={name} onChange={setName} required />
        <Select label="How identity is checked" value={method} onChange={setMethod} options={[{ value: "in_person_device", label: "In person on this device" }, { value: "email_unverified", label: "Email typed by signer (not verified)" }]} />
        {method === "email_unverified" && <Text label="Signer email" value={email} onChange={setEmail} type="email" />}
      </div>
      <SignaturePad label={`${ROLE_LABEL[role]} signature`} onChange={setInk} disabled={Boolean(state.completedAt)} />
      <Errors list={staffBlock ? [`Company signature blocked: ${staffBlock}`, ...err] : err} />
      <button type="button" className="btn btn-primary" disabled={Boolean(staffBlock)} onClick={async () => {
        if (role === "representative" && actionBlock(access, "approve_items")) return;
        try { onSigned(await addSignature(doc, state, { role, name, email, verification: method, strokes: ink, now: nowCentral(), userAgent: navigator.userAgent })); setErr([]); } catch (e) { setErr([(e as Error).message]); }
      }}>Sign</button>
    </Card>
  );
}

const SIGN_HONEST = { works: "Consent, visible-ink signatures, a tamper check for edits to the document or ink after signing (on this device only), and a signed PDF with a completion certificate, all on this device.", notYet: "Email one-time codes and IP capture need a mail provider and hosted server; the certificate states this." };

export function WorkAuthScreen() {
  const { header } = useJob();
  const [preferred, setPreferred] = useLaunch<string>("preferred-contact-method", "");
  const [contactErr, setContactErr] = useState("");
  if (!header) return <div className="skeleton-card" />;
  const setMethod = (value: string) => {
    try {
      const saved = saveContractForm({ preferred_method: value });
      setPreferred(saved.preferred_method);
      setContactErr("");
    } catch (e) {
      setPreferred(value);
      setContactErr((e as Error).message);
    }
  };
  return (
    <Page id={1} title="Work Authorization signing" desc="The insured and the company representative sign the Work Authorization after reading the electronic-records disclosures." gate="Claim workflow">
      <Honest {...SIGN_HONEST} />
      <Card title="Preferred contact method">
        <Select label="Preferred contact" value={preferred} onChange={setMethod} options={[{ value: "", label: "Select a method" }, { value: "call", label: "Call" }, { value: "text", label: "Text" }, { value: "email", label: "Email" }]} />
        {contactErr && <Errors list={[contactErr]} />}
        {!preferred && <Errors list={["Preferred contact method must be call, text, or email."]} />}
      </Card>
      <DocSigner doc={workAuthorization(header)} storeId="sign-work-auth" />
    </Page>
  );
}

export function DirectPayScreen() {
  const { header } = useJob();
  if (!header) return <div className="skeleton-card" />;
  return (
    <Page id={33} title="Direct Pay signing" desc={`Directs claim payment to the company for its invoiced charges. ${NON_ASSIGNMENT_NOTICE}`} gate="Claim workflow">
      <Honest {...SIGN_HONEST} />
      <DocSigner doc={directPay(header)} storeId="sign-direct-pay" />
    </Page>
  );
}

export function PayInstructionsScreen() {
  const { header, tenant } = useJob();
  const [wa] = useLaunch<SignState | null>("sign-work-auth", null);
  const [dp] = useLaunch<SignState | null>("sign-direct-pay", null);
  const [log, setLog] = useLaunch<{ at: string; action: string; by: string }[]>("pay-instructions-log", []);
  const [hold, setHold] = useLaunch<boolean>("hold-package-send", false);
  const [by, setBy] = useState("");
  const access = useAccess();
  const sendBlock = packageSendBlock(access);
  if (!header) return <div className="skeleton-card" />;
  const check = payInstructionsCheck({ workAuth: { doc: workAuthorization(header), state: wa }, directPay: { doc: directPay(header), state: dp }, tenant, claimNumber: header.claim_number });
  return (
    <Page id={2} title="Payment-instructions package" desc="Bundles the signed Direct Pay, signed Work Authorization, and the company's payee address for carrier billing after a person approves." gate="Claim workflow">
      <Honest works="Readiness gate, package contents, and an approval log." notYet="Sending email: the app prepares the package; you send it from your verified business mailbox." />
      <Card title="Package">
        <ul className="launch-checklist">
          <li><Status ok={Boolean(dp?.completedAt)} yes="Signed" no="Missing" /> Direct Pay Authorization PDF (visible signatures)</li>
          <li><Status ok={Boolean(wa?.completedAt)} yes="Signed" no="Missing" /> Work Authorization PDF (visible signatures)</li>
          <li><Status ok={Boolean(tenant.legal_name && tenant.mailing_address)} yes="Set" no="Missing" /> Payee: {tenant.legal_name}, {tenant.mailing_address}</li>
          <li><Status ok={tenant.sender_verified} yes="Verified" no="Not verified" /> Sender: {tenant.sender_email || "not set"}</li>
        </ul>
        <p>Subject: <strong>{check.subject}</strong></p>
        <Errors list={sendBlock ? [...check.blockers, sendBlock] : check.blockers} />
        <div className="launch-form"><Text label="Approved by" value={by} onChange={setBy} /></div>
        <div className="launch-actions">
          <button type="button" className="btn btn-primary" disabled={!check.ready || !by.trim() || Boolean(sendBlock)} onClick={() => !packageSendBlock(access) && setLog([...log, { at: nowCentral(), action: "approved", by: by.trim() }])}>{APPROVE_LABEL}</button>
          <button type="button" className="btn" disabled={!by.trim()} onClick={() => { const c = holdChange(hold, by, nowCentral()); setHold(c.hold); setLog([...log, { at: c.entry.at, action: c.entry.action, by: by.trim() }]); }}>{hold ? "Release hold" : "Hold sending"}</button>
        </div>
        {log.length > 0 && <ul className="launch-log">{log.map((l, i) => <li key={i}>{l.at} · {l.action}{l.action === "approved" ? ` by ${l.by}` : ""}{l.action === "approved" ? " · ready to send from your business mailbox" : ""}</li>)}</ul>}
      </Card>
    </Page>
  );
}

export function ScopeLogScreen() {
  const { header } = useJob();
  const [changes, setChanges] = useLaunch<ScopeChange[]>("scope-log", []);
  const [draft, setDraft] = useState<ScopeChange>({ id: "", at: "", category: CHANGE_CATEGORIES[0], reason: "", amount: "", signed: false, billed: false });
  const [err, setErr] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [signStates] = useLaunch<Record<string, boolean>>("scope-log-signed", {});
  if (!header) return <div className="skeleton-card" />;
  return (
    <Page id={9} title="Scope-change log" desc="Every added room, hidden contents, or extra storage day is logged with a reason, and the change order is e-signed before extras are billed." gate="Claim workflow">
      <Honest works="Change log with required reasons, per-change e-signed change orders, and a billing block until signed." />
      <Card title="Log a change">
        <div className="launch-form">
          <Select label="Change category" value={draft.category} onChange={(v) => setDraft({ ...draft, category: v })} options={CHANGE_CATEGORIES.map((c) => ({ value: c, label: c }))} />
          <Text label="Estimated added charge ($)" value={draft.amount} onChange={(v) => setDraft({ ...draft, amount: v })} />
        </div>
        <Text label="Reason (required)" value={draft.reason} onChange={(v) => setDraft({ ...draft, reason: v })} area />
        <Errors list={err} />
        <button type="button" className="btn btn-primary" onClick={() => {
          const c = { ...draft, id: uid("CO"), at: todayCT() };
          const e = validateChange(c);
          setErr(e);
          if (!e.length) { setChanges([...changes, c]); setDraft({ ...draft, reason: "", amount: "" }); }
        }}>Log a change</button>
      </Card>
      {changes.map((c) => {
        const signed = Boolean(signStates[c.id]) || c.signed;
        const cur = { ...c, signed };
        const block = canBillChange(cur);
        return (
          <Card key={c.id} title={`${c.id} · ${c.category}`} actions={<Status ok={signed} yes="Change order signed" no="Awaiting e-sign" />}>
            <p>{c.reason}</p>
            <p className="small muted">Logged {c.at} · ${((toCents(c.amount) ?? 0) / 100).toFixed(2)}{c.billed ? " · billed" : ""}</p>
            <div className="launch-actions">
              <button type="button" className="btn btn-sm" onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? "Close" : "Send change order for e-sign"}</button>
              <button type="button" className="btn btn-sm btn-primary" disabled={Boolean(block)} title={block ?? ""} onClick={() => setChanges(changes.map((x) => (x.id === c.id ? { ...x, signed: true, billed: true } : x)))}>Mark billed</button>
            </div>
            {block && <p className="small muted">{block}</p>}
            {open === c.id && <ChangeOrderSigner header={header} change={c} />}
          </Card>
        );
      })}
    </Page>
  );
}

function ChangeOrderSigner({ header, change }: { header: NonNullable<ReturnType<typeof useJob>["header"]>; change: ScopeChange }) {
  const doc = changeOrderDoc(header, { id: change.id, category: change.category, reason: change.reason, amountCents: toCents(change.amount) ?? 0 });
  const [state] = useLaunch<SignState | null>(`co-${change.id.toLowerCase()}`, null);
  const [, setSigned] = useLaunch<Record<string, boolean>>("scope-log-signed", {});
  useEffect(() => { if (state?.completedAt) setSigned((m) => ({ ...m, [change.id]: true })); }, [state?.completedAt, change.id, setSigned]);
  return <div className="launch-nested"><DocSigner doc={doc} storeId={`co-${change.id.toLowerCase()}`} />{state?.completedAt && <Ok>Change order signed. Extras can be billed.</Ok>}</div>;
}

export function SatisfactionScreen() {
  const { header } = useJob();
  if (!header) return <div className="skeleton-card" />;
  return (
    <Page id={16} title="Certificate of Satisfaction" desc="The insured signs when contents are back in the rooms. Exceptions on the return checklist stay open; signing does not waive them." gate="Pack-back">
      <Honest {...SIGN_HONEST} />
      <DocSigner doc={satisfactionDoc(header)} storeId="sign-satisfaction" />
    </Page>
  );
}
