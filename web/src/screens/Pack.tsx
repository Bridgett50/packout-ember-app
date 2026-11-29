import { useData } from "../useData.ts";
import { post } from "../api.ts";
import { displayBoxLabel, displayLineLabel } from "../labels.ts";
import { useAccess } from "../launch/access.ts";
import { actionBlock } from "../launch/logic/access.ts";
import { IconBox, IconCheck, IconTag, IconPin } from "../components/Icons.tsx";
import { clean, fmtDateTime } from "../claim.ts";
import { placardDataUrl, type OpsData, type PackbackBoxView } from "../ops.ts";
import MockSignaturePad from "../components/MockSignaturePad.tsx";

const PACKBACK_LABEL: Record<string, string> = {
  at_storage: "In storage",
  in_cleaning: "Cleaning",
  ready_for_packback: "Ready for pack-back",
  loaded_for_return: "On the truck",
  returned_to_room: "Delivered to room",
  closed: "Closed",
};
const PACKBACK_NEXT: Record<string, string | null> = {
  at_storage: "Send to cleaning",
  in_cleaning: "Mark ready for pack-back",
  ready_for_packback: "Load for return",
  loaded_for_return: "Deliver + signature",
  returned_to_room: "Close / accept",
  closed: null,
};
const PACKBACK_ORDER = ["at_storage", "in_cleaning", "ready_for_packback", "loaded_for_return", "returned_to_room", "closed"];

export default function Pack() {
  const { data, reload } = useData("/api/pack");
  const { data: ops } = useData<OpsData>("/api/ops");
  const access = useAccess();
  const approveBlock = actionBlock(access, "approve_items");
  if (!data) {
    return (
      <section className="skeleton-stack" aria-label="Loading pack boxes">
        <div className="skeleton-card" />
        <div className="skeleton-card" />
      </section>
    );
  }

  const boxes = data.boxes ?? [];
  const approvedBoxes = boxes.filter((b: any) => b.status === "approved").length;
  const totalLines = boxes.reduce((s: number, b: any) => s + (b.lines?.length ?? 0), 0);

  return (
    <section className="group-section">
      <div className="page-head">
        <div>
          <h1 className="page-title">Pack plan: {data.room}</h1>
          <p className="page-desc">
            Paper QR box labels and chain of custody use Lovable names. Pack-back is its own later phase: In storage, Cleaning, Ready for pack-back, On the truck, Delivered to room, then Closed. A photo advances each stage; the insured signs on delivery and on close (MOCK SignaturePad). A box in the live pack plan still becomes final only after you approve it here, once every item inside it is approved on Review.
          </p>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">Active room</span>
          <strong className="kpi-value">{data.room}</strong>
          <span className="kpi-hint">Sample pack workspace</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Boxes approved</span>
          <strong className="kpi-value">{approvedBoxes} / {boxes.length}</strong>
          <span className="kpi-hint">{totalLines} assigned items</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Tool calls logged</span>
          <strong className="kpi-value">{data.tool_log?.length ?? 0}</strong>
          <span className="kpi-hint">Validated one-item-one-box</span>
        </div>
      </div>


      {ops?.estimate_plan && (
        <section className="card card-pad" aria-label="Supplies, trucks, and storage estimate plan" data-testid="estimate-plan" style={{ marginBottom: 20 }}>
          <header className="info-card-head">
            <span className="info-card-icon"><IconBox size={17} /></span>
            <h2 className="info-card-title">Supplies, trucks, and storage estimate plan</h2>
            <span className="mock-tag">PLAN ONLY</span>
          </header>
          <p className="page-desc" style={{ margin: 0 }}>{ops.estimate_plan.label} {ops.estimate_plan.source}</p>
          <div className="materials-counts" style={{ marginTop: 12 }}>
            {(["boxes", "wrap", "picture_boxes", "wardrobe_boxes", "dish_packs"] as const).map((key) => (
              <div key={key} className="materials-count">
                <span>{key.replace(/_/g, " ")}</span>
                <strong>{ops.estimate_plan!.supplies[key]}</strong>
              </div>
            ))}
          </div>
          {ops.estimate_plan.supplies.tools.length ? (
            <p className="materials-note"><span className="item-field-label">Tools:</span> {ops.estimate_plan.supplies.tools.join(", ")}</p>
          ) : null}
          <ul className="staging-list">
            {(ops.estimate_plan.trucks ?? []).map((truck) => (
              <li key={truck.id} className="staging-item">
                <h3>{clean(truck.type)} · {truck.id}</h3>
                <p className="materials-note">{clean(truck.purpose)}</p>
                <p className="muted small">{clean(truck.estimate_note)}</p>
              </li>
            ))}
            {(ops.estimate_plan.storage ?? []).map((stor) => (
              <li key={stor.id} className="staging-item">
                <h3>{clean(stor.name)} · aisle {clean(stor.aisle)} · {stor.pallet_positions} pallet position(s)</h3>
                <p className="muted small">{clean(stor.estimate_note)}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {ops?.paper_labels && (
        <section className="card card-pad" aria-label="Paper QR labels" data-testid="paper-qr-labels" style={{ marginBottom: 20 }}>
          <header className="info-card-head">
            <span className="info-card-icon"><IconTag size={17} /></span>
            <h2 className="info-card-title">Paper QR labels</h2>
            <span className="mock-tag">MOCK</span>
          </header>
          <p className="page-desc" style={{ margin: 0 }}>Generated MOCK paper QR labels with a paper_label_id and assignment_status, not a live printer stack.</p>
          <div className="label-grid">
            {(ops.paper_labels ?? []).map((lab) => (
              <figure className="label-tile" key={lab.paper_label_id}>
                {lab.svg ? <img src={placardDataUrl(lab.svg)} alt={`MOCK paper QR label ${lab.paper_label_id}`} width={200} height={240} /> : null}
                <figcaption>
                  <strong>{lab.box_label}</strong>
                  <span className="mono muted small">{lab.paper_label_id}</span>
                  <span className="muted small">{lab.assignment_status} · {fmtDateTime(lab.printed_at)}</span>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      <div className="box-grid">
        {boxes.map((b: any) => {
          const ready = b.lines.every((l: any) => l.status === "approved");
          const approved = b.status === "approved";
          return (
            <div key={b.box_id} className="card box-card">
              <div className="box-head">
                <div>
                  <div className="item-title-line">
                    <IconBox size={18} />
                    <h2 className="room-name">Box {displayBoxLabel(b.box_id)}</h2>
                  </div>
                  <p className="room-sub">Size: {b.size}{b.fragile ? " · Fragile handling" : ""} · <span className="mono muted">{b.box_id}</span></p>
                </div>
                <span className={`badge ${approved ? "badge-success" : "badge-neutral"}`}>{b.status}</span>
              </div>

              <ul className="box-lines">
                {b.lines.map((l: any) => (
                  <li key={l.id} className="box-line">
                    <span>
                      <strong>{l.category}</strong> · {String(l.description ?? "").replace(/^MOCK draft:\s*/i, "")}{" "}
                      <span className="mono muted small">pack {l.source_id} · Review {displayLineLabel(l.id)}</span>
                    </span>
                    <span className={`badge ${l.status === "approved" ? "badge-success" : l.status === "rejected" ? "badge-danger" : "badge-warn"}`}>
                      {l.status}
                    </span>
                  </li>
                ))}
              </ul>

              {!approved && (
                <button
                  type="button"
                  className={`btn ${ready && !approveBlock ? "btn-primary" : ""}`}
                  disabled={!ready || Boolean(approveBlock)}
                  onClick={() => post(`/api/pack/box/${b.box_id}/approve`, { reviewToken: data.reviewToken }).then(reload)}
                >
                  <IconCheck size={16} />
                  {approveBlock ? approveBlock : ready ? `Approve box ${displayBoxLabel(b.box_id)}` : "Approve every item in this box on Review first"}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {Array.isArray(data.padWrappedLines) && data.padWrappedLines.length > 0 && (
        <div className="card card-pad group-section" data-testid="pad-wrapped">
          <h2 className="room-name">Pad-wrapped, not boxed</h2>
          <p className="room-sub">
            {data.padWrappedLines.map((l: any) => `${l.category} (pack ${displayLineLabel(l.source_id)} · Review ${displayLineLabel(l.id)})`).join(", ")}. Box lines are the pack log's own items, each tied to the Review line for the same photo.
          </p>
        </div>
      )}

      <div className="card card-pad group-section">
        <div>
          <h2 className="room-name">Pack agent tool log (sample)</h2>
          <p className="room-sub">Step-by-step constraint checks recorded during box assignment.</p>
        </div>
        <ol className="timeline">
          {(Array.isArray(data.tool_log) ? data.tool_log : []).map((s: any) => {
            const bad = String(s.check).startsWith("rejected");
            return (
              <li key={s.step} className={`timeline-item${bad ? " bad" : ""}`}>
                <span className="timeline-dot" />
                <div className="timeline-card">
                  <div className="timeline-top">
                    <span className="mono">
                      #{s.step} {s.tool}({JSON.stringify(s.args)})
                    </span>
                    <span className={`badge ${bad ? "badge-danger" : "badge-success"}`}>{s.check}</span>
                  </div>
                  <span className="muted" style={{ fontSize: 13 }}>Result: {s.result}</span>
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      {ops?.custody_events && (
        <section className="card card-pad group-section" aria-label="Chain of custody" data-testid="chain-of-custody">
          <header className="info-card-head">
            <span className="info-card-icon"><IconPin size={17} /></span>
            <h2 className="info-card-title">Chain of custody</h2>
            <span className="mock-tag">MOCK</span>
          </header>
          <p className="page-desc" style={{ margin: 0 }}>Custody events use Lovable Module 10 event types. Fictional sample log only.</p>
          <ol className="timeline">
            {(ops.custody_events ?? []).map((e) => (
              <li key={e.event_id} className="timeline-item">
                <span className="timeline-dot" />
                <div className="timeline-card">
                  <div className="timeline-top">
                    <div className="item-title-line">
                      <strong>{e.event_type.replace(/_/g, " ")}</strong>
                      <span className="mono muted small">{e.event_id}</span>
                    </div>
                    <span className="muted small">{fmtDateTime(e.timestamp)}</span>
                  </div>
                  <p className="materials-note">{e.box_id} · {e.from_location ? `${clean(e.from_location)} → ` : ""}{clean(e.to_location)} · {clean(e.performed_by)}</p>
                  {e.notes ? <p className="muted small">{clean(e.notes)}</p> : null}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {ops?.packback && (
        <section className="card card-pad" aria-label="Pack-back / delivery" data-testid="packback" style={{ marginTop: 20 }}>
          <header className="info-card-head">
            <span className="info-card-icon"><IconBox size={17} /></span>
            <h2 className="info-card-title">Pack-back / delivery</h2>
          </header>
          <p className="page-desc" style={{ margin: 0 }}>{ops.packback.label}</p>
          {PACKBACK_ORDER.map((status) => {
            const list = (ops.packback!.boxes ?? []).filter((b: PackbackBoxView) => b.current_status === status);
            return (
              <div key={status} className="packback-stage">
                <div className="item-title-line">
                  <h3 className="info-card-title">{PACKBACK_LABEL[status]}</h3>
                  <span className="badge badge-teal">{list.length}</span>
                  {PACKBACK_NEXT[status] ? <span className="muted small">Next: {PACKBACK_NEXT[status]}</span> : null}
                </div>
                {list.length === 0 ? <p className="muted small">No boxes at this stage.</p> : list.map((b) => (
                  <article key={b.box_id} className="compare-pair">
                    <div className="item-title-line">
                      <span className="item-name">{b.box_label}</span>
                      <span className="mono muted small">{b.box_id} · {b.paper_label_id}</span>
                      <span className="badge">{b.item_count} items · {b.room}</span>
                    </div>
                    {b.advances.length ? (
                      <div className="compare-photos">
                        {b.advances.map((a) => (
                          <figure key={a.to_status}>
                            <img src={"/" + a.photo} alt={`${b.box_label} advance to ${PACKBACK_LABEL[a.to_status]} (licensed stand-in still)`} width={200} height={150} />
                            <figcaption>
                              Photo to {PACKBACK_LABEL[a.to_status]}
                              <span className="muted small">{fmtDateTime(a.advanced_at)} · {clean(a.advanced_by)}</span>
                            </figcaption>
                          </figure>
                        ))}
                      </div>
                    ) : <p className="muted small">Still in storage. A licensed still is required before this box can advance.</p>}
                    {(b.delivery_signoff || b.close_signoff) ? (
                      <div className="signature-row">
                        {b.delivery_signoff ? (
                          <MockSignaturePad
                            label="Insured signature on delivery"
                            signer={b.delivery_signoff.signer}
                            signedAt={b.delivery_signoff.signed_at}
                            method={b.delivery_signoff.method}
                            status={b.delivery_signoff.status}
                          />
                        ) : null}
                        {b.close_signoff ? (
                          <MockSignaturePad
                            label="Insured signature on close"
                            signer={b.close_signoff.signer}
                            signedAt={b.close_signoff.signed_at}
                            method={b.close_signoff.method}
                            status={b.close_signoff.status}
                          />
                        ) : null}
                      </div>
                    ) : null}
                  </article>
                ))}
              </div>
            );
          })}
        </section>
      )}

    </section>
  );
}
