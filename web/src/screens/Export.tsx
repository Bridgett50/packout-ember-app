import { useState } from "react";
import { useData } from "../useData.ts";
import { post } from "../api.ts";
import { useAccess } from "../launch/access.ts";
import { actionBlock } from "../launch/logic/access.ts";
import { IconCheck, IconDownload, IconShield } from "../components/Icons.tsx";
import { type ExportViewLine } from "../ops.ts";

export default function Export() {
  const { data, reload } = useData("/api/export");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [audience, setAudience] = useState<"carrier" | "insured">("carrier");
  const access = useAccess();
  const exportBlock = actionBlock(access, "approve_items");
  const shareBlock = actionBlock(access, "send_packages");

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
            The contents workbook uses PackOut's own column names; to bring it into an estimating system, download that system's own import template and paste the values in. Use Carrier Review (hides internal notes) for the adjuster packet; paid or Sponsored links are never included in that packet. The inventory CSV contains only lines approved on Review. A box ID appears only for boxes approved on Pack. Ordinary product links, prices, stores, and dates are in a separate Product Links report. This repository never builds an ESX file. A live import into Xactimate has not been run here.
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

      {data.export_views && (
        <section className="card card-pad" aria-label="Carrier and insured export views" data-testid="export-views" style={{ marginBottom: 20 }}>
          <header className="info-card-head">
            <span className="info-card-icon"><IconShield size={17} /></span>
            <h2 className="info-card-title">{data.export_views[audience].label}</h2>
          </header>
          <div className="tabs" role="tablist" aria-label="Export audience">
            <button type="button" role="tab" aria-selected={audience === "carrier"} className={`tab-btn${audience === "carrier" ? " active" : ""}`} onClick={() => setAudience("carrier")}>Carrier Review</button>
            <button type="button" role="tab" aria-selected={audience === "insured"} className={`tab-btn${audience === "insured" ? " active" : ""}`} onClick={() => setAudience("insured")}>Insured view</button>
          </div>
          <p className="page-desc" style={{ margin: "10px 0 0" }}>
            {data.export_views[audience].hidden_internal_notes} internal note(s) are hidden in this view.
            {data.export_views[audience].paid_links_note} There are no paid or Sponsored links in this demo (the money model is a roadmap, not built). Ordinary pricing-support links may appear in the Insured view and on the Product Links report; they are not tagged as paid.
          </p>
          {data.export_views[audience].lines.length === 0 && (
            <p className="page-desc">Approve a line on Review to preview what the carrier or the insured will see. This preview uses the same approved lines as the download.</p>
          )}
          <ul className="export-preview-list">
            {(data.export_views[audience].lines ?? []).map((line: ExportViewLine) => {
              return (
                <li key={line.id} className="compare-pair">
                  <div className="item-title-line">
                    <span className="item-name">{line.description}</span>
                    <span className="badge">{line.room}</span>
                    <span className="mono muted small">{line.id}</span>
                  </div>
                  <p className="muted small">Internal note: hidden in this view (crew-only notes are omitted on the server and are not in this payload).</p>
                  {line.product_link && audience === "insured" ? (
                    <p className="materials-note">Pricing support: {line.product_store} · {line.product_price} · {line.product_link}</p>
                  ) : line.product_link && audience === "carrier" ? (
                    <p className="materials-note">Pricing support stays on the Product Links report, not in this Carrier Review packet.</p>
                  ) : (
                    <p className="muted small">No store link on this line.</p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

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
          <>
          {exportBlock && <p className="page-desc" role="status">{exportBlock} Confirm export is limited to roles that can approve items.</p>}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canConfirm || Boolean(exportBlock)}
            onClick={() => setConfirmOpen(true)}
          >
            <IconCheck size={16} />
            {exportBlock ? exportBlock : canConfirm ? "Confirm export" : "Approve a line on Review first"}
          </button>
          </>
        ) : (
          <div className="item-actions">
            <a className="btn btn-primary" href="/api/export.csv" download="packout-ember-export.csv">
              <IconDownload size={16} />
              Download CSV
            </a>
            <a
              className="btn btn-primary"
              href="/api/export.contents.xlsx"
              download="packout-ember-contents.xlsx"
            >
              <IconDownload size={16} />
              Download contents workbook (.xlsx)
            </a>
            <a
              className="btn btn-primary"
              href="/api/export.product-links.xlsx"
              download="packout-ember-product-links.xlsx"
            >
              <IconDownload size={16} />
              Download product links (.xlsx)
            </a>
            <a className="btn" href="/api/export.product-links.csv" download="packout-ember-product-links.csv">
              <IconDownload size={16} />
              Download product links (.csv)
            </a>
          </div>
        )}
      </div>

      <div className="card card-pad" data-testid="adjuster-share">
        <div className="page-head" style={{ marginBottom: 8 }}>
          <div>
            <h2 className="room-name">Adjuster share</h2>
            <p className="room-sub">
              Create a read-only link the adjuster can open with no sign-in. It shows approved inventory lines and photos. Paid or Sponsored links are never included. Ordinary pricing-support links may appear as similar-item prices, not as paid placements. The token is unguessable and the link can be revoked. Demo data is fictional and labeled MOCK.
            </p>
          </div>
        </div>
        {(!data.adjusterShare || data.adjusterShare.length === 0) ? (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>Approve at least one inventory line on Review to create an adjuster share link.</p>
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
                    <td>{row.product_name || "No product match"}{row.match_label ? ` · ${row.match_label}` : ""}</td>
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
                          <span className="muted"> ({row.product_store || row.product_price_source}, {row.product_price_date})</span>
                        </span>
                      ) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {shareBlock && <p className="muted" style={{ marginTop: 12 }}>{shareBlock}</p>}
        <div className="item-actions" style={{ marginTop: 16 }} data-testid="adjuster-share-link">
          {data.shareLink && !data.shareLink.revoked ? (
            <>
              <a className="btn btn-primary" href={data.shareLink.path} target="_blank" rel="noreferrer" data-testid="adjuster-share-open">
                Open live adjuster link
              </a>
              <span className="muted" style={{ fontSize: 13 }}>{data.shareLink.path}</span>
              <button
                type="button"
                className="btn btn-sm btn-danger-soft"
                disabled={Boolean(shareBlock)}
                onClick={() => { if (shareBlock) return; void post("/api/share/revoke", { reviewToken: data.reviewToken, token: data.shareLink.token }).then(() => reload()); }}
              >
                Revoke link
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={Boolean(shareBlock) || (!(data.adjusterShare && data.adjusterShare.length > 0) && !data.allowEmptyShare)}
              onClick={() => { if (shareBlock) return; void post("/api/share", { reviewToken: data.reviewToken }).then(() => reload()); }}
            >
              Create adjuster share link
            </button>
          )}
          {data.shareLink?.revoked && <span className="muted" style={{ fontSize: 13 }}>The last share link was revoked.</span>}
        </div>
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
