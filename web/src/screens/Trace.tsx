import { useData } from "../useData.ts";
import { fmtDateTime, fmtDateTimeWithSeconds } from "../claim.ts";

export default function Trace() {
  const { data } = useData("/api/trace");
  if (!data) {
    return (
      <section className="skeleton-stack" aria-label="Loading trace">
        <div className="skeleton-card" />
        <div className="skeleton-card" />
      </section>
    );
  }

  const live = data.live ?? [];
  const rows = live.length ? live : (data.mock?.entries ?? []);
  const committed = data.committed;
  const later = data.later_flow;
  const sameRoom = data.same_room_packout;
  const excerptFloorSum = rows.reduce((sum: number, e: { cost_usd?: number }) => sum + Number(e.cost_usd ?? 0), 0);
  const excerpt = data.excerpt;

  return (
    <section className="group-section">
      <div className="page-head">
        <div>
          <h1 className="page-title">Spend &amp; model trace</h1>
          <p className="page-desc">
            Every live Muse Ember call logs prompt hash, token counts, and USD cost. Costs use Meta's published rates.
            The committed export in data/gate2-run/summary.json has 150 calls, including the two later Job/Run/Review flow calls and the later same-room-type packout-day call. Those calls are also listed below with their per-call times from the ledger. Do not add their measured spend on top of the 150-call total. The timeline is a reservation-floor excerpt; its visible row costs add to the excerpt sum, which is not the 150-call measured total or floor.
          </p>
        </div>
      </div>

      {committed && (
        <div className="kpi-grid">
          <div className="kpi-card" data-testid="trace-committed">
            <span className="kpi-label">Committed export</span>
            <strong className="kpi-value">{committed.calls} calls</strong>
            <span className="kpi-hint">Measured ${Number(committed.measured_usd_from_usage).toFixed(9)} · floor ${Number(committed.ledger_floor_usd).toFixed(9)} · hard stop ${Number(committed.hard_stop_usd).toFixed(2)} (data/gate2-run/summary.json)</span>
          </div>
          {later && (
            <div className="kpi-card" data-testid="trace-later-flow">
              <span className="kpi-label">Later Job/Run/Review flow</span>
              <strong className="kpi-value">{later.calls} calls</strong>
              <span className="kpi-hint">Measured ${Number(later.measured_usd_from_usage).toFixed(7)} · already included in the 150-call export (data/gate2-run/lovable-flow-results.json)</span>
            </div>
          )}
          {sameRoom && (
            <div className="kpi-card" data-testid="trace-same-room-packout">
              <span className="kpi-label">Later same-room-type packout-day</span>
              <strong className="kpi-value">{sameRoom.calls} call</strong>
              <span className="kpi-hint">Measured ${Number(sameRoom.measured_usd_from_usage).toFixed(7)} · already included in the 150-call export (data/gate2-run/same-room-packout-day-results.json)</span>
            </div>
          )}
          <div className="kpi-card" data-testid="trace-excerpt-sum">
            <span className="kpi-label">Excerpt shown below</span>
            <strong className="kpi-value">{rows.length} of {committed.calls} calls</strong>
            <span className="kpi-hint">Reservation-floor row sum ${excerptFloorSum.toFixed(9)}{excerpt?.note ? `. ${excerpt.note}` : ". This is not the 150-call measured total or floor. Do not add later-flow badges to this sum; those calls are already in the 150-call export."}</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">This machine's ledger</span>
            <strong className="kpi-value">{live.length}</strong>
            <span className="kpi-hint">{live.length ? "Rows in the local gitignored ledger, including later calls if they were run here" : "Replay mode: no local ledger loaded"}</span>
          </div>
        </div>
      )}

      {later?.rows && (
        <section className="card card-pad" aria-label="Later flow calls" style={{ marginBottom: 20 }}>
          <h2 className="info-card-title">Later flow calls</h2>
          <p className="page-desc" style={{ margin: "6px 0 12px" }}>{later.note}</p>
          <ol className="timeline">
            {later.rows.map((e: { feature: string; model: string; response_id: string; measured_usd: number; input_tokens: number; output_tokens: number; prompt_file: string; time: string }) => (
              <li key={e.response_id} className="timeline-item">
                <span className="timeline-dot" />
                <div className="timeline-card">
                  <div className="timeline-top">
                    <div className="item-title-line">
                      <strong>{e.feature}</strong>
                      <span className="badge badge-teal">{e.model}</span>
                    </div>
                    <span className="badge badge-success mono" title="Already in the 150-call total (do not add)">${Number(e.measured_usd).toFixed(7)} · already in the 150-call total (do not add)</span>
                  </div>
                  <div className="item-fields">
                    <span><span className="item-field-label">Input:</span> {e.input_tokens}</span>
                    <span><span className="item-field-label">Output:</span> {e.output_tokens}</span>
                    <span><span className="item-field-label">Prompt:</span> <span className="mono">{e.prompt_file}</span></span>
                    <span><span className="item-field-label">Response:</span> <span className="mono">{e.response_id}</span></span>
                    <span><span className="item-field-label">Time:</span> {e.time ? fmtDateTimeWithSeconds(e.time) : ""}</span>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {sameRoom?.rows && (
        <section className="card card-pad" aria-label="Same-room packout-day call" style={{ marginBottom: 20 }}>
          <h2 className="info-card-title">Later same-room-type packout-day call</h2>
          <p className="page-desc" style={{ margin: "6px 0 12px" }}>{sameRoom.note}</p>
          <ol className="timeline">
            {sameRoom.rows.map((e: { feature: string; model: string; response_id: string; measured_usd: number; input_tokens: number; output_tokens: number; prompt_file: string; time: string }) => (
              <li key={e.response_id} className="timeline-item">
                <span className="timeline-dot" />
                <div className="timeline-card">
                  <div className="timeline-top">
                    <div className="item-title-line">
                      <strong>{e.feature}</strong>
                      <span className="badge badge-teal">{e.model}</span>
                      <span className="badge badge-teal">Ember's result</span>
                    </div>
                    <span className="badge badge-success mono" title="Already in the 150-call total (do not add)">${Number(e.measured_usd).toFixed(7)} · already in the 150-call total (do not add)</span>
                  </div>
                  <div className="item-fields">
                    <span><span className="item-field-label">Input:</span> {e.input_tokens}</span>
                    <span><span className="item-field-label">Output:</span> {e.output_tokens}</span>
                    <span><span className="item-field-label">Prompt:</span> <span className="mono">{e.prompt_file}</span></span>
                    <span><span className="item-field-label">Response:</span> <span className="mono">{e.response_id}</span></span>
                    <span><span className="item-field-label">Time:</span> {e.time ? fmtDateTimeWithSeconds(e.time) : ""}</span>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      <div className="card card-pad group-section">
        <div className="gallery-head">
          <div>
            <h2 className="room-name">{live.length ? "This machine's ledger timeline" : `Trace timeline (committed excerpt, ${rows.length} of 150 calls)`}</h2>
            <p className="room-sub">
              {live.length
                ? `Ordered as recorded in the local ledger (Central Time). Reservation-floor cost_usd is shown on each row; the visible row costs add to $${excerptFloorSum.toFixed(9)}. Measured usage for later flow calls is in the card above and is already in the 150-call total (do not add).`
                : `Replay excerpt from data/fixtures/trace.json: ${rows.length} of 150 calls. The visible reservation-floor row costs add to $${excerptFloorSum.toFixed(9)}. That sum is not the 150-call measured total or floor. Audit the committed export in data/gate2-run/summary.json and ledger.csv.`}
            </p>
          </div>
        </div>

        <ol className="timeline">
          {rows.map((e: any, k: number) => (
            <li key={k} className="timeline-item">
              <span className="timeline-dot" />
              <div className="timeline-card">
                <div className="timeline-top">
                  <div className="item-title-line">
                    <strong>{e.feature}</strong>
                    <span className="badge badge-teal">{e.model}</span>
                    <span className="badge badge-neutral">effort: {e.reasoning_effort}</span>
                  </div>
                  <span className="badge badge-success mono">${e.cost_usd.toFixed(6)}</span>
                </div>
                <div className="item-fields">
                  <span><span className="item-field-label">Input:</span> {e.input_tokens} (cached {e.cached_tokens})</span>
                  <span><span className="item-field-label">Output:</span> {e.output_tokens} (reasoning {e.reasoning_tokens})</span>
                  <span><span className="item-field-label">Prompt:</span> <span className="mono">{e.prompt_file}</span></span>
                  <span><span className="item-field-label">Response:</span> <span className="mono">{e.response_id}</span></span>
                  <span><span className="item-field-label">Time:</span> {e.time}</span>
                </div>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
