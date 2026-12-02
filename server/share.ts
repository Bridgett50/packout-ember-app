import { randomBytes } from "node:crypto";

export interface ShareRow {
  id: string;
  room: string;
  description: string;
  category: string;
  photo: string;
  product_name: string;
  product_model: string;
  product_link: string;
  product_price: string;
  product_price_source: string;
  product_price_date: string;
  product_store: string;
  link_kind: string;
  match_label: string;
  match_reason?: string;
}

export interface ShareSnapshot {
  token: string;
  created_at: string;
  revoked: boolean;
  claim_label: string;
  /** Job the link was created for. Recipient views use this job, not the request's active job. */
  jobId: string;
  rows: ShareRow[];
  /** The review session that created the link. Only that session may revoke it. Never sent to the client. */
  owner?: unknown;
}

function escapeHtml(value: string): string {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch] ?? ch));
}

export function isShareToken(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value);
}

export class ShareStore {
  private shares = new Map<string, ShareSnapshot>();

  create(rows: ShareRow[], claimLabel = "Fictional PackOut Ember claim (MOCK)", owner?: unknown, jobId = ""): ShareSnapshot {
    const token = randomBytes(32).toString("hex");
    const snapshot: ShareSnapshot = {
      token,
      created_at: new Date().toISOString(),
      revoked: false,
      claim_label: claimLabel,
      jobId,
      rows: rows.map((row) => ({ ...row })),
      owner,
    };
    this.shares.set(token, snapshot);
    return snapshot;
  }

  get(token: string): ShareSnapshot | undefined {
    if (!isShareToken(token)) return undefined;
    return this.shares.get(token);
  }

  /** Revoke only from the session that created the link; any other caller gets "not found", like portal links. */
  revoke(token: string, owner?: unknown): ShareSnapshot | undefined {
    const existing = this.get(token);
    if (!existing || existing.owner !== owner) return undefined;
    existing.revoked = true;
    this.shares.set(token, existing);
    return existing;
  }

  clear(): void { this.shares.clear(); }

  listAll(): ShareSnapshot[] { return [...this.shares.values()].map((s) => ({ ...s, rows: s.rows.map((r) => ({ ...r })) })); }

  importSnapshot(snapshot: ShareSnapshot): void {
    this.shares.set(snapshot.token, snapshot);
  }
}

export function renderSharePage(snapshot: ShareSnapshot): string {
  const rows = snapshot.rows.map((row) => {
    const photo = row.photo && row.photo.startsWith("photos/")
      ? `<img class="thumb" src="/${escapeHtml(row.photo)}" alt="${escapeHtml(row.description || row.id)}" />`
      : `<div class="thumb missing">No photo</div>`;
    const link = row.product_link.startsWith("https://")
      ? `<a href="${escapeHtml(row.product_link)}" target="_blank" rel="noreferrer">${
          row.link_kind === "search" ? "Open search link (not a product page)" : "Open product page"
        }</a>`
      : "—";
    const price = row.product_price
      ? `${escapeHtml(row.product_price)} · ${escapeHtml(row.product_store || row.product_price_source)} · ${escapeHtml(row.product_price_date)}`
      : "No price on file";
    return `<article class="card" data-testid="share-row-${escapeHtml(row.id)}">
      ${photo}
      <div class="body">
        <h2>${escapeHtml(row.description || row.id)}</h2>
        <p class="meta">${escapeHtml(row.room)} · ${escapeHtml(row.category)} · ${escapeHtml(row.match_label || "Auto-matched: similar item")}${row.match_reason ? ` — ${escapeHtml(row.match_reason)}` : ""}</p>
        <p><strong>${escapeHtml(row.product_name || "No product match")}</strong>${row.product_model ? ` · ${escapeHtml(row.product_model)}` : ""}</p>
        <p>${link}</p>
        <p>${escapeHtml(price)}</p>
        ${row.product_price_source ? `<p class="source">${escapeHtml(row.product_price_source)}</p>` : ""}
      </div>
    </article>`;
  }).join("\n");
  const usesSerper = snapshot.rows.some((row) => /Serper/i.test(row.product_price_source || ""));
  const usesBestBuy = snapshot.rows.some((row) => /Best Buy/i.test(row.product_price_source || ""));
  const attribution = [
    usesSerper ? "Results via Serper (Google Shopping)." : "",
    usesBestBuy ? "Source: Best Buy. Best Buy prices are fetched live and are not kept longer than 72 hours." : "",
  ].filter(Boolean).join(" ");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>PackOut Ember adjuster share (MOCK)</title>
  <style>
    body { margin: 0; font-family: Georgia, "Times New Roman", serif; background: #f4f1ea; color: #1f1b16; }
    header { background: #1f1b16; color: #f4f1ea; padding: 20px 24px; }
    header p { margin: 6px 0 0; opacity: 0.85; }
    main { max-width: 880px; margin: 0 auto; padding: 24px; display: flex; flex-direction: column; gap: 16px; }
    .banner { background: #efe3c4; border: 1px solid #c9b27a; padding: 12px 14px; }
    .card { display: grid; grid-template-columns: 140px 1fr; gap: 16px; background: #fff; border: 1px solid #d9d1c3; padding: 16px; }
    .thumb { width: 140px; height: 140px; object-fit: cover; background: #eee; }
    .thumb.missing { display: flex; align-items: center; justify-content: center; color: #666; font-size: 13px; }
    h1, h2 { font-weight: 600; margin: 0; }
    .meta, p { margin: 8px 0 0; }
    .source, .attribution { font-size: 13px; color: #5a5348; }
    a { color: #1a4f73; }
    @media (max-width: 640px) { .card { grid-template-columns: 1fr; } .thumb { width: 100%; height: 200px; } }
  </style>
</head>
<body>
  <header>
    <h1>Adjuster share</h1>
    <p data-job-id="${escapeHtml(snapshot.jobId)}">${escapeHtml(snapshot.claim_label)}</p>
  </header>
  <main>
    <div class="banner">This is a read-only PackOut Ember demo page with fictional MOCK inventory. It is not a signed-in portal and not a live insurance claim.</div>
    ${rows || "<p>No approved inventory lines were shared.</p>"}
    ${attribution ? `<p class="attribution">${escapeHtml(attribution)}</p>` : ""}
  </main>
</body>
</html>
`;
}

export function renderShareMissing(kind: "missing" | "revoked"): { status: number; body: string } {
  const revoked = kind === "revoked";
  const title = revoked ? "This adjuster share link was revoked" : "Adjuster share not found";
  const body = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><title>${title}</title></head><body><h1>${title}</h1><p>This read-only link is not available.</p></body></html>`;
  return { status: revoked ? 410 : 404, body };
}
