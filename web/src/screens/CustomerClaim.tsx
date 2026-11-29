// Customer & Claim: one read-only screen of fictional MOCK customer, claim, adjuster, schedule, and crew fields (R10).
// No actual cash value or depreciation fields. Signing and live links are separate launch screens (web/src/launch/screens/Signing.tsx and Portals.tsx).
import type { ReactNode } from "react";
import { useData } from "../useData.ts";
import { STATUS_BADGE, clean, fmtDate, fmtDateTime, fmtTimeRange, type ClaimData } from "../claim.ts";
import type { OpsData } from "../ops.ts";
import { IconBriefcase, IconCalendar, IconClipboard, IconPin, IconShield, IconUser, IconUsers } from "../components/Icons.tsx";
import MockSignaturePad from "../components/MockSignaturePad.tsx";

function Field({ label, value, isNew }: { label: string; value: ReactNode; isNew?: boolean }) {
  return (
    <div className="field">
      <dt className="field-label">
        {label}
        {isNew && <span className="new-tag" title="Not stored in the Lovable app today">NEW</span>}
      </dt>
      <dd className="field-value">{value}</dd>
    </div>
  );
}

function InfoCard({ title, Icon, children }: { title: string; Icon: typeof IconUser; children: ReactNode }) {
  return (
    <section className="card info-card" aria-label={title}>
      <header className="info-card-head">
        <span className="info-card-icon"><Icon size={17} /></span>
        <h2 className="info-card-title">{title}</h2>
      </header>
      <dl className="field-grid">{children}</dl>
    </section>
  );
}

const chips = (xs: string[], tone = "badge-neutral") => (
  <span className="chip-row">{xs.map((x) => <span key={x} className={`badge ${tone}`}>{x}</span>)}</span>
);

export default function CustomerClaim() {
  const { data } = useData<ClaimData>("/api/claim");
  const { data: ops } = useData<OpsData>("/api/ops");
  if (!data) {
    return (
      <section className="skeleton-stack" aria-label="Loading customer and claim">
        <div className="skeleton-card" />
        <div className="skeleton-card" />
      </section>
    );
  }
  const { customer: cu, claim: cl, adjuster: ad, schedule: sc, job } = data;
  const isNew = (k: string) => (data.new_fields ?? []).includes(k);

  return (
    <section className="group-section">
      <div className="page-head">
        <div>
          <h1 className="page-title">Customer &amp; claim</h1>
          <p className="page-desc">
            Who the job is for, the claim it belongs to, the inspection appointment, and the Lovable consent packet. Work, Packout, Discard, Offsite Storage, and Final Review / Completion Signoff are MOCK e-signed here, with a recorded send-to-carrier. Carrier rules are shown and never auto-applied. Read-only sample job.
          </p>
        </div>
      </div>

      <div className="mock-banner" role="note">
        <span className="mock-tag">MOCK</span>
        <span>Fictional sample data. Every name, number, phone, email, and address is made up; no real client or claim.</span>
      </div>

      <div className="info-grid">
        <InfoCard title="Customer" Icon={IconUser}>
          <Field label="Insured name" value={clean(cu.insured_name)} />
          <Field label="Co-insured" value={clean(cu.co_insured)} />
          <Field label="Phone" value={cu.phone} isNew={isNew("customer.phone")} />
          <Field label="Email" value={cu.email} />
          <Field label="Loss address" value={clean(cu.loss_address)} />
          <Field label="Return address" value={clean(cu.return_address)} />
        </InfoCard>

        <InfoCard title="Claim" Icon={IconClipboard}>
          <Field label="Claim number" value={cl.claim_number} />
          <Field label="Policy number" value={cl.policy_number} isNew={isNew("claim.policy_number")} />
          <Field label="Date of loss" value={fmtDate(cl.date_of_loss)} isNew={isNew("claim.date_of_loss")} />
          <Field label="Type of loss" value={cl.type_of_loss} isNew={isNew("claim.type_of_loss")} />
          <Field label="Carrier" value={clean(cl.carrier)} />
          <Field label="Carrier claim-portal ref." value={cl.carrier_portal_reference} />
          <Field label="Mortgage / loss-draft payee" value={clean(cl.mortgage_payee)} />
          <Field label="Invoice total to bill" value={clean(cl.invoice_total_to_bill)} />
        </InfoCard>

        <InfoCard title="Adjuster" Icon={IconBriefcase}>
          <Field label="Name" value={clean(ad.name)} />
          <Field label="Email" value={ad.email} />
          <Field label="Phone" value={ad.phone} isNew={isNew("adjuster.phone")} />
        </InfoCard>

        <InfoCard title="Company & crew" Icon={IconUsers}>
          <Field label="Job status" value={<span className={`badge ${STATUS_BADGE[job.status]}`}>{job.status}</span>} />
          <Field label="Company" value={clean(job.company)} />
          <Field label="Project manager" value={clean(job.project_manager)} />
          <Field label="Field lead" value={clean(job.field_lead)} />
          <Field label="Crew" value={chips((job.crew ?? []).map(clean))} />
          <Field label="Rules profile" value={clean(job.rules_profile)} />
        </InfoCard>

        <div className="info-span">
          <InfoCard title="Schedule & scope" Icon={IconCalendar}>
            {sc.inspection_appointment && (
              <Field
                label="Inspection appointment"
                value={
                  <span>
                    <span className="badge badge-teal">{sc.inspection_appointment.status}</span>
                    {" "}
                    {fmtTimeRange(sc.inspection_appointment.starts_at, sc.inspection_appointment.ends_at)}
                    {" · "}
                    {clean(sc.inspection_appointment.with)}
                  </span>
                }
              />
            )}
            <Field label="Packout start" value={fmtDate(sc.packout_start)} />
            <Field label="Pack-back target" value={fmtDate(sc.packback_target)} />
            <Field label="Storage" value={clean(sc.storage)} />
            <Field label="Work authorization" value={<span className="badge badge-success">{sc.work_authorization_status}</span>} />
            <Field label="Direct pay" value={<span className="badge badge-neutral">{sc.direct_pay_status}</span>} />
            <Field label="Rooms in scope" value={chips(sc.rooms_in_scope ?? [], "badge-teal")} />
            <Field label="Rooms excluded" value={chips(sc.rooms_excluded ?? [])} />
            <Field
              label="Client instructions"
              value={
                <ul className="instruction-list">
                  {sc.client_instructions.map((ci) => (
                    <li key={ci.title} className={`instruction instruction-${ci.severity}`}>
                      <strong>{ci.title}</strong>
                      <span>{clean(ci.body)}</span>
                    </li>
                  ))}
                </ul>
              }
            />
          </InfoCard>
        </div>
      </div>

      {ops && (
        <div className="info-span" style={{ marginTop: 16 }}>
          <InfoCard title="Staging locations" Icon={IconPin}>
            <Field
              label="Assignment intake"
              value={`${ops.intake.status} · every field confirmed by ${clean(ops.intake.confirmed_by)}`}
            />
            {ops.staging.map((s) => (
              <Field
                key={s.id}
                label={clean(s.name)}
                value={`${clean(s.team_name)} · lead ${clean(s.lead)} · rooms ${s.rooms.join(", ")}`}
              />
            ))}
          </InfoCard>
        </div>
      )}

      {ops?.consent_packet && (
        <section className="card card-pad" aria-label="Consent packet" data-testid="consent-packet" style={{ marginTop: 20 }}>
          <header className="info-card-head">
            <span className="info-card-icon"><IconShield size={17} /></span>
            <h2 className="info-card-title">Consent packet</h2>
            <span className="mock-tag">MOCK e-sign</span>
          </header>
          <p className="page-desc" style={{ margin: 0 }}>
            Lovable authorizations required for this sample: Work Authorization, Packout Authorization, Discard Authorization, Offsite Storage Authorization, and Final Review / Completion Signoff. Direct Pay Authorization is optional and was not requested. These receipts are a MOCK SignaturePad demo, not a legal e-sign.
          </p>
          <div className="consent-stack">
            {(ops.consent_packet.entries ?? []).map((entry) => (
              <article key={entry.authorization_type} className="compare-pair">
                <div className="item-title-line">
                  <span className="item-name">{entry.label}</span>
                  <span className="badge badge-success">{entry.insured_signoff.status}</span>
                </div>
                <p className="materials-note">{entry.description}</p>
                <MockSignaturePad
                  label={`${entry.label} — insured`}
                  signer={entry.insured_signoff.signer}
                  signedAt={entry.insured_signoff.signed_at}
                  method={entry.insured_signoff.method}
                  status={entry.insured_signoff.status}
                />
              </article>
            ))}
          </div>
          <div className="card card-pad" style={{ marginTop: 16 }} data-testid="send-to-carrier">
            <h3 className="info-card-title">Send-to-carrier</h3>
            <p className="materials-note">{ops.consent_packet.send_to_carrier.sent ? "Recorded as sent" : "Not sent"} · {ops.consent_packet.send_to_carrier.confirmation_id}</p>
            <p className="materials-note">To {clean(ops.consent_packet.send_to_carrier.sent_to)}</p>
            <p className="materials-note">Subject: {ops.consent_packet.send_to_carrier.subject}</p>
            {ops.consent_packet.send_to_carrier.sent_at ? (
              <p className="materials-note">{fmtDateTime(ops.consent_packet.send_to_carrier.sent_at)} · {ops.consent_packet.send_to_carrier.method}</p>
            ) : null}
            <p className="muted small">{clean(ops.consent_packet.send_to_carrier.notes)}</p>
          </div>
          <div className="discard-warning" data-testid="carrier-rules-note" style={{ marginTop: 16 }}>
            <strong>{clean(ops.consent_packet.carrier_rules.profile)}</strong>
            <p style={{ margin: "6px 0 0" }}>{ops.consent_packet.carrier_rules.note}</p>
            <p className="muted small" style={{ margin: "6px 0 0" }}>Auto-applied: no.</p>
          </div>
        </section>
      )}

      <p className="fine-print">
        Status values: {data.status_options.join(", ")}. NEW marks fields the Lovable app does not store today. The inspection appointment, staging teams, consent packet, and send-to-carrier record are fictional MOCK data. There is no live mailbox and no legal e-sign. Pack-back lives on the Pack screen. A read-only tokenized adjuster share link is available from Export.
      </p>
    </section>
  );
}
