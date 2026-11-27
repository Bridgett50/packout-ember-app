import { useState } from "react";
import { useData } from "../useData.ts";
import { post } from "../api.ts";
import { IconCheck, IconDownload, IconShield } from "../components/Icons.tsx";

export default function Export() {
  const { data, reload } = useData("/api/export");
  const [confirmOpen, setConfirmOpen] = useState(false);

  if (!data) {
    return (
      <section className="skeleton-stack" aria-label="Loading export status">
        <div className="skeleton-card" />
        <div className="skeleton-card" />
      </section>
    );
  }

  const canConfirm = data.approvedCount > 0;

  return (
    <section className="group-section">
      <div className="page-head">
        <div>
          <h1 className="page-title">Export inventory</h1>
          <p className="page-desc">
            The CSV contains only lines approved on Review. A box ID appears only for boxes approved on Pack. Approved product matches (name, model, link, and a price with its source and date) are included as CSV columns. A separate Excel workbook follows the official XactContents Import Template v4.2 so an adjuster can upload it in Xactimate Desktop. A live import into Xactimate has not been run here, and this repository never builds an ESX file.
          </p>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">Approved lines ready</span>
          <strong className="kpi-value">{data.approvedCount}</strong>
          <span className="kpi-hint">Included as CSV rows</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Approved boxes</span>
          <strong className="kpi-value">{data.approvedBoxesCount}</strong>
          <span className="kpi-hint">Box IDs stamped on export</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Export gate</span>
          <strong className="kpi-value">{data.exportConfirmed ? "Unlocked" : "Locked"}</strong>
          <span className="kpi-hint">{data.exportConfirmed ? "Ready for CSV download" : "Requires confirmation"}</span>
        </div>
      </div>

      <div className="card card-pad" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div className="empty-icon" style={{ marginBottom: 0 }}>
            {data.exportConfirmed ? <IconDownload size={22} /> : <IconShield size={22} />}
          </div>
          <div>
            <h2 className="room-name">
              {data.exportConfirmed ? "CSV export confirmed" : "Human confirmation required before download"}
            </h2>
            <p className="room-sub">
              {data.exportConfirmed
                ? `${data.approvedCount} approved line(s) and ${data.approvedBoxesCount} approved box(es) ready.`
                : canConfirm
                  ? "Review the totals above and confirm export to unlock the CSV file."
                  : "Approve at least one line on the Review screen before exporting."}
            </p>
          </div>
        </div>

        {!data.exportConfirmed ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canConfirm}
            onClick={() => setConfirmOpen(true)}
          >
            <IconCheck size={16} />
            {canConfirm ? "Confirm export" : "Approve a line on Review first"}
          </button>
        ) : (
          <div className="item-actions">
            <a className="btn btn-primary" href="/api/export.csv" download="packout-ember-export.csv">
              <IconDownload size={16} />
              Download CSV
            </a>
            <a
              className="btn btn-primary"
              href="/api/export.contents-import.xlsx"
              download="packout-ember-contents-import.xlsx"
            >
              <IconDownload size={16} />
              Download contents import (.xlsx)
            </a>
          </div>
        )}
      </div>

      <div className="card card-pad" data-testid="adjuster-share">
        <div className="page-head" style={{ marginBottom: 8 }}>
          <div>
            <h2 className="room-name">Adjuster share preview</h2>
            <p className="room-sub">
              What the adjuster can see for approved inventory lines. Product links and prices appear only after a person approves that match on Review. This is an in-app preview, not a live public adjuster link.
            </p>
          </div>
        </div>
        {(!data.adjusterShare || data.adjusterShare.length === 0) ? (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>Approve at least one inventory line on Review to preview the adjuster share.</p>
        ) : (
          <div className="share-table-wrap">
            <table className="share-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Room</th>
                  <th>Product</th>
                  <th>Model</th>
                  <th>Link</th>
                  <th>Price</th>
                </tr>
              </thead>
              <tbody>
                {data.adjusterShare.map((row: any) => (
                  <tr key={row.id} data-testid={`adjuster-row-${row.id}`}>
                    <td>{row.description}</td>
                    <td>{row.room}</td>
                    <td>{row.product_name || "No approved product match"}</td>
                    <td>{row.product_model || "—"}</td>
                    <td>
                      {row.product_link ? (
                        <a href={row.product_link} target="_blank" rel="noreferrer">Open link</a>
                      ) : "—"}
                    </td>
                    <td>
                      {row.product_price ? (
                        <span>
                          {row.product_price}
                          <span className="muted"> ({row.product_price_source}, {row.product_price_date})</span>
                        </span>
                      ) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {confirmOpen && (
        <div className="backdrop" role="dialog" aria-modal="true" aria-label="Confirm export dialog" onClick={() => setConfirmOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <div className="empty-icon" style={{ marginBottom: 0 }}>
                <IconShield size={20} />
              </div>
              <div>
                <h2 className="room-name">Confirm CSV export</h2>
                <p className="room-sub">Final check before generating download</p>
              </div>
            </div>

            <div className="box-lines">
              <div className="box-line">
                <span>Approved inventory lines</span>
                <strong>{data.approvedCount}</strong>
              </div>
              <div className="box-line">
                <span>Approved boxes</span>
                <strong>{data.approvedBoxesCount}</strong>
              </div>
            </div>

            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Unapproved lines remain excluded. If you reject a line later, export confirmation resets automatically.
            </p>

            <div className="item-actions" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn" onClick={() => setConfirmOpen(false)}>Cancel</button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  post("/api/export/confirm", { reviewToken: data.reviewToken }).then(() => {
                    setConfirmOpen(false);
                    reload();
                  });
                }}
              >
                <IconCheck size={16} />
                Confirm &amp; unlock CSV
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
