import { useData } from "../useData.ts";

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
  const total = live.reduce((s: number, e: any) => s + e.cost_usd, 0);

  return (
    <section className="group-section">
      <div className="page-head">
        <div>
          <h1 className="page-title">Spend &amp; model trace</h1>
          <p className="page-desc">
            Every live Muse Ember call logs prompt hash, token counts, and USD cost here. Costs use Meta's published rates.
          </p>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">Live Ember calls</span>
          <strong className="kpi-value">{live.length}</strong>
          <span className="kpi-hint">{live.length === 0 ? "Replay mode active" : "Recorded in trace/ledger.jsonl"}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Total spend</span>
          <strong className="kpi-value">${total.toFixed(4)}</strong>
          <span className="kpi-hint">Hard stop at $6.00</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Sample preview rows</span>
          <strong className="kpi-value">{rows.length}</strong>
          <span className="kpi-hint">{live.length === 0 ? "Zero tokens billed" : "Live ledger"}</span>
        </div>
      </div>

      <div className="card card-pad group-section">
        <div className="gallery-head">
          <div>
            <h2 className="room-name">{live.length ? "Live call timeline" : "Trace timeline (sample layout)"}</h2>
            <p className="room-sub">
              {live.length === 0
                ? "No live Muse Ember calls have been made yet. Rows below show the audit schema at $0.00."
                : "Ordered as recorded in trace/ledger.jsonl (Central Time)."}
            </p>
          </div>
          <span className={`badge ${live.length ? "badge-success" : "badge-neutral"}`}>
            {live.length ? "Live ledger" : "Sample schema · $0"}
          </span>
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
