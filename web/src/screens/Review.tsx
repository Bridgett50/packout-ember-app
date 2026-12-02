import { useEffect, useState, useCallback, useRef } from "react";
import { useData } from "../useData.ts";
import { post, postQuiet, postSilent } from "../api.ts";
import { pickAutoLookupIds } from "../lookup-auto.ts";

// Shrink a photo in the browser before upload: 1024 px longest side, JPEG.
async function photoToBase64(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL("image/jpeg", 0.8);
  return url.slice(url.indexOf(",") + 1);
}
import { IconAlert, IconCheck, IconCheckCircle, IconClose, IconEdit } from "../components/Icons.tsx";
import { clean, fmtDateTime } from "../claim.ts";
import { type OpsData, type PackoutDayFlagView } from "../ops.ts";
import MockSignaturePad from "../components/MockSignaturePad.tsx";

function cleanTitle(s: string) {
  const cleaned = String(s ?? "").replace(/^MOCK draft:\s*/i, "");
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : "Untitled item";
}

function cleanCondition(s: string) {
  return String(s ?? "").replace(/^MOCK:\s*/i, "");
}

// R9: every line is rendered and acked on screen before it can be approved. There is no "approve all".
// The list and review token are loaded once; approve/reject updates local state and does not reload
// /api/review (which would be chatty and, before token stability, could 403/409 on a fast second click).
function ReviewRow({ item, reviewToken, acked, onAck, onAct, onSaveEdit, onProductMatch, lookingUp }: {
  item: any;
  reviewToken: string;
  acked: boolean;
  onAck: (id: string) => void;
  onAct: (id: string, action: "approve" | "reject") => void;
  onSaveEdit: (id: string, patch: Record<string, unknown>) => void;
  onProductMatch: (id: string, body: Record<string, unknown>) => void;
  lookingUp?: boolean;
}) {
  const sent = useRef(false);
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(cleanTitle(item.description));
  const [draftCategory, setDraftCategory] = useState(item.category ?? "");
  const [draftCondition, setDraftCondition] = useState(cleanCondition(item.condition_observed ?? ""));
  const [draftQty, setDraftQty] = useState(String(item.qty ?? 1));
  const [draftValue, setDraftValue] = useState(item.est_value ?? "");
  const match = item.product_match ?? {};
  const [editingMatch, setEditingMatch] = useState(false);
  const [matchName, setMatchName] = useState(match.product_name ?? cleanTitle(item.description));
  const [matchModel, setMatchModel] = useState(match.model ?? item.model ?? "");
  const [matchKind, setMatchKind] = useState(match.link_kind === "manual" ? "manual" : match.link_kind === "product_page" ? "product_page" : "search");
  const [matchUrl, setMatchUrl] = useState(match.link_kind === "manual" ? (match.link_url ?? "") : "");
  const [matchPrice, setMatchPrice] = useState(match.price ?? "");
  const [matchSource, setMatchSource] = useState(match.price_source ?? "");
  const [matchDate, setMatchDate] = useState(match.price_date ?? "");

  useEffect(() => {
    let cancelled = false;
    if (!reviewToken || acked || sent.current) return;
    sent.current = true;
    postQuiet("/api/review/shown", { id: item.id, reviewToken }).then((ok) => {
      if (ok && !cancelled) onAck(item.id);
      else if (!cancelled) sent.current = false;
    });
    return () => { cancelled = true; };
  }, [item.id, reviewToken, acked, onAck]);

  const pct = Math.round((item.confidence ?? 0) * 100);
  const statusBadge =
    item.status === "approved" ? "badge-success" :
    item.status === "rejected" ? "badge-danger" : "badge-neutral";

  const saveEdit = () => {
    const qtyNum = Math.max(1, Number.parseInt(draftQty, 10) || 1);
    onSaveEdit(item.id, {
      description: draftName.trim() || cleanTitle(item.description),
      category: draftCategory.trim() || item.category,
      condition_observed: draftCondition.trim() || item.condition_observed,
      qty: qtyNum,
      est_value: draftValue.trim() || undefined,
    });
    setEditing(false);
  };

  return (
    <li className="item-row">
      <img className="item-thumb" src={item.photo_data_url ?? `/${item.photo}`} alt={cleanTitle(item.description)} loading="lazy" />
      <div className="item-main">
        <div className="item-title-line">
          <span className="item-name">{cleanTitle(item.description)}</span>
          <span className={`badge ${pct >= 80 ? "badge-teal" : "badge-warn"}`}>{pct}% conf</span>
          {item.high_value && <span className="badge badge-warn">High value</span>}
          {item.edited && <span className="badge badge-teal">Edited</span>}
        </div>
        <div className="item-fields">
          <span><span className="item-field-label">Room:</span> {item.room}</span>
          <span><span className="item-field-label">Category:</span> {item.category}</span>
          <span><span className="item-field-label">Condition:</span> {cleanCondition(item.condition_observed)}</span>
          <span><span className="item-field-label">Qty:</span> {item.qty ?? 1}</span>
          <span><span className="item-field-label">Est. value:</span> {item.est_value ?? (item.high_value ? "Confirm value" : "Pending live run")}</span>
        </div>
        {item.review_reason && (
          <div className="item-fields">
            <span className="badge badge-warn badge-wrap">
              <IconAlert size={13} style={{ flexShrink: 0 }} />
              {item.review_reason}
            </span>
          </div>
        )}
        <div className="product-match" data-testid={`product-match-${item.id}`}>
          <div className="product-match-head">
            <span className="item-field-label">Product match</span>
            <span className={`badge ${
              match.status === "rejected" ? "badge-danger" :
              match.status === "edited" ? "badge-teal" :
              match.status === "unmatched" || match.status === "search_fallback" ? "badge-warn" : "badge-success"
            }`} data-testid={`product-match-label-${item.id}`}>{
              match.status === "rejected" ? "Rejected" :
              match.status === "edited" ? (match.link_kind === "manual" ? "Manual URL" : "Edited match") :
              match.status === "unmatched" || !match.status ? "No store match yet, add a link" :
              match.status === "search_fallback" ? "Price shown on Google Shopping" :
              "Auto-matched: similar item"
            }</span>
            {match.pick_reason ? <span className="product-match-reason">{match.pick_reason}</span> : null}
          </div>
          <div className="item-fields">
            <span><span className="item-field-label">Product:</span> {match.product_name || "—"}</span>
            <span><span className="item-field-label">Model:</span> {match.model || "—"}</span>
            <span>
              <span className="item-field-label">Link:</span>{" "}
              {match.link_url ? (
                <a href={match.link_url} target="_blank" rel="noreferrer">
                  {match.link_kind === "search" ? "Open search link (not a product page)" : "Open product page"}
                </a>
              ) : "—"}
            </span>
            <span><span className="item-field-label">Price:</span> {match.price || "—"}</span>
            {match.store && <span><span className="item-field-label">Store:</span> {match.store}</span>}
            {(match.price_source || match.attribution) && <span><span className="item-field-label">Source:</span> {match.attribution || match.price_source}</span>}
            {match.price && <span><span className="item-field-label">Price as of:</span> {match.price_date || "—"}</span>}
          </div>
          {match.source_kind === "bestbuy" && (
            <p className="product-match-note bestbuy-attribution">
              <img className="bestbuy-logo" alt="Best Buy" src="https://www.bestbuy.com/~assets/bby/_com/shop/config-static-pages/dist/client/static/images/bby-logo-white.svg" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
              Source: Best Buy. Prices are fetched live and are not kept longer than 72 hours.
            </p>
          )}
          {match.source_kind === "serper" && (
            <p className="product-match-note" data-testid={`product-match-attribution-${item.id}`}>Results via Serper (Google Shopping)</p>
          )}
          {Array.isArray(match.history) && match.history.length > 0 && (
            <ol className="product-match-history" data-testid={`product-match-history-${item.id}`}>
              {match.history.map((entry: any, index: number) => (
                <li key={`${entry.at}-${index}`}>{entry.label}{entry.product_name ? ` (${entry.product_name})` : ""}</li>
              ))}
            </ol>
          )}
          {lookingUp ? <p className="product-match-note" data-testid={`auto-lookup-${item.id}`}>Looking up a store match from the description…</p> : null}
          <p className="product-match-note">A found store match is auto-accepted. If there is no match, leave cost blank and add a link, or look up again. Approving the inventory line does not change the match.</p>
          <div className="item-actions">
            <button type="button" className="btn btn-sm" onClick={() => setEditingMatch((v) => !v)}>
              <IconEdit size={14} />
              {editingMatch ? "Close match" : (match.status === "unmatched" || !match.link_url ? "Add a link" : "Change match")}
            </button>
            <button type="button" className="btn btn-sm" disabled={!acked} onClick={() => onProductMatch(item.id, { action: "lookup" })}>
              Look up store match
            </button>
            <button type="button" className="btn btn-sm btn-danger-soft" disabled={!acked || match.status === "unmatched"} onClick={() => onProductMatch(item.id, { action: "reject" })}>
              <IconClose size={14} />
              Reject and look up again
            </button>
          </div>
        </div>
      </div>

      <div className="item-right">
        {item.status === "draft" ? (
          <div className="item-actions">
            <button type="button" className="btn btn-sm" onClick={() => setEditing((v) => !v)}>
              <IconEdit size={14} />
              {editing ? "Close" : "Edit"}
            </button>
            <button type="button" className="btn btn-sm btn-danger-soft" disabled={!acked} onClick={() => onAct(item.id, "reject")}>
              <IconClose size={14} />
              Reject
            </button>
            <button type="button" className="btn btn-sm btn-primary" disabled={!acked} onClick={() => onAct(item.id, "approve")}>
              <IconCheck size={14} />
              Approve
            </button>
          </div>
        ) : (
          <div className="item-actions">
            <span className={`badge ${statusBadge}`}>{item.status}</span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing((v) => !v)}>
              <IconEdit size={14} />
              Edit
            </button>
          </div>
        )}
      </div>

      {editing && (
        <div className="edit-drawer">
          <div className="field-group">
            <label htmlFor={`name-${item.id}`}>Item name</label>
            <input id={`name-${item.id}`} className="field-input" value={draftName} onChange={(e) => setDraftName(e.target.value)} />
          </div>
          <div className="field-group">
            <label htmlFor={`cat-${item.id}`}>Category</label>
            <input id={`cat-${item.id}`} className="field-input" value={draftCategory} onChange={(e) => setDraftCategory(e.target.value)} />
          </div>
          <div className="field-group">
            <label htmlFor={`cond-${item.id}`}>Condition</label>
            <input id={`cond-${item.id}`} className="field-input" value={draftCondition} onChange={(e) => setDraftCondition(e.target.value)} />
          </div>
          <div className="field-group">
            <label htmlFor={`qty-${item.id}`}>Quantity</label>
            <input id={`qty-${item.id}`} className="field-input" type="number" min={1} value={draftQty} onChange={(e) => setDraftQty(e.target.value)} />
          </div>
          <div className="field-group">
            <label htmlFor={`val-${item.id}`}>Est. value (optional)</label>
            <input id={`val-${item.id}`} className="field-input" placeholder="e.g. $250" value={draftValue} onChange={(e) => setDraftValue(e.target.value)} />
          </div>
          <div className="edit-footer">
            <span className="muted" style={{ fontSize: 12 }}>Updates local draft fields before sign-off.</span>
            <div className="item-actions">
              <button type="button" className="btn btn-sm" onClick={() => setEditing(false)}>Cancel</button>
              <button type="button" className="btn btn-sm btn-primary" onClick={saveEdit}>Save changes</button>
            </div>
          </div>
        </div>
      )}

      {editingMatch && (
        <div className="edit-drawer" data-testid={`product-match-edit-${item.id}`}>
          <div className="field-group">
            <label htmlFor={`pm-name-${item.id}`}>Product name</label>
            <input id={`pm-name-${item.id}`} className="field-input" value={matchName} onChange={(e) => setMatchName(e.target.value)} />
          </div>
          <div className="field-group">
            <label htmlFor={`pm-model-${item.id}`}>Model</label>
            <input id={`pm-model-${item.id}`} className="field-input" value={matchModel} onChange={(e) => setMatchModel(e.target.value)} />
          </div>
          <div className="field-group">
            <label htmlFor={`pm-kind-${item.id}`}>Link type</label>
            <select id={`pm-kind-${item.id}`} className="field-input" value={matchKind} onChange={(e) => setMatchKind(e.target.value)}>
              <option value="product_page">Direct product page</option>
              <option value="search">Shopping search (not a product page)</option>
              <option value="manual">Manual URL</option>
            </select>
          </div>
          <div className="field-group" style={{ gridColumn: matchKind === "manual" ? "1 / -1" : undefined }}>
            <label htmlFor={`pm-url-${item.id}`}>{matchKind === "manual" ? "Manual product URL" : matchKind === "search" ? "Search link" : "Product page URL"}</label>
            <input
              id={`pm-url-${item.id}`}
              className="field-input"
              value={matchKind === "manual" ? matchUrl : (matchKind === "search" || matchKind === "product_page" ? (match.link_url ?? "") : matchUrl)}
              onChange={(e) => setMatchUrl(e.target.value)}
              readOnly={matchKind !== "manual"}
              placeholder="https://"
            />
          </div>
          <div className="field-group">
            <label htmlFor={`pm-price-${item.id}`}>Price (optional)</label>
            <input id={`pm-price-${item.id}`} className="field-input" placeholder="e.g. $89.00" value={matchPrice} onChange={(e) => setMatchPrice(e.target.value)} />
          </div>
          <div className="field-group">
            <label htmlFor={`pm-source-${item.id}`}>Price source</label>
            <input id={`pm-source-${item.id}`} className="field-input" placeholder="Required if a price is entered" value={matchSource} onChange={(e) => setMatchSource(e.target.value)} />
          </div>
          <div className="field-group">
            <label htmlFor={`pm-date-${item.id}`}>Price date</label>
            <input id={`pm-date-${item.id}`} className="field-input" type="date" value={matchDate} onChange={(e) => setMatchDate(e.target.value)} />
          </div>
          <div className="edit-footer">
            <span className="muted" style={{ fontSize: 12 }}>Saving an edit updates the auto-accepted match and its history. A reject looks up a replacement. No paid lookup and no scraping.</span>
            <div className="item-actions">
              <button type="button" className="btn btn-sm" onClick={() => setEditingMatch(false)}>Cancel</button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!acked}
                onClick={() => {
                  onProductMatch(item.id, {
                    action: "edit",
                    product_name: matchName.trim() || match.product_name,
                    model: matchModel.trim() || null,
                    link_kind: matchKind,
                    link_url: matchKind === "manual" ? matchUrl.trim() : (matchUrl.trim() || match.link_url),
                    price: matchPrice.trim() || null,
                    price_source: matchSource.trim() || null,
                    price_date: matchDate.trim() || null,
                  });
                  setEditingMatch(false);
                }}
              >
                Save match
              </button>
            </div>
          </div>
        </div>
      )}
    </li>
  );
}

export default function Review() {
  const { data } = useData("/api/review");
  const { data: ops } = useData<OpsData>("/api/ops");
  const { data: status } = useData("/api/status");
  const [token, setToken] = useState<string | null>(null);
  const [items, setItems] = useState<any[] | null>(null);
  const [ackedIds, setAckedIds] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState<"all" | "closer" | "confident" | "reviewed">("all");
  const [flagDecisions, setFlagDecisions] = useState<Record<string, "draft" | "accepted" | "rejected">>({});
  useEffect(() => {
    if (!ops?.packout_day_match) return;
    setFlagDecisions((prev) => {
      const next = { ...prev };
      for (const f of ops.packout_day_match!.flags) {
        if (!(f.id in next)) next[f.id] = f.status;
      }
      return next;
    });
  }, [ops]);

  useEffect(() => {
    if (!data) return;
    if (!token && typeof data.reviewToken === "string") setToken(data.reviewToken);
    setItems((prev) => prev ?? data.items);
  }, [data, token]);

  const onAck = useCallback((id: string) => {
    setAckedIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const onSaveEdit = useCallback((id: string, patch: Record<string, unknown>) => {
    setItems((prev) => prev ? prev.map((i) => i.id === id ? { ...i, ...patch, edited: true } : i) : prev);
  }, []);

  const onProductMatch = useCallback((id: string, body: Record<string, unknown>) => {
    post("/api/review/product-match", { id, reviewToken: token, ...body }).then((res) => {
      if (res && res.product_match) {
        setItems((prev) => prev ? prev.map((i) => i.id === id ? { ...i, product_match: res.product_match } : i) : prev);
      }
    });
  }, [token]);

  // Scanlily-style: once the lines are on screen with their AI descriptions, look up store links for the ones with
  // no match yet. The manual "Look up store match" button stays as a backup. Server caps still apply.
  const [autoBusy, setAutoBusy] = useState<Set<string>>(() => new Set());
  const [autoNote, setAutoNote] = useState("");
  const autoStarted = useRef(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoMsg, setPhotoMsg] = useState("");
  const photoDescribeOn = status?.photoDescribe === true;
  const onPhoto = useCallback(async (file: File) => {
    if (!token) return;
    setPhotoBusy(true);
    setPhotoMsg("");
    try {
      const data_base64 = await photoToBase64(file);
      const res = await postSilent("/api/review/photo", { reviewToken: token, data_base64, content_type: "image/jpeg", filename: file.name });
      if (res.ok && res.data?.status === "described" && res.data.line) {
        setItems((prev) => prev ? [res.data.line, ...prev] : [res.data.line]);
        setPhotoMsg("Described by Muse Ember. The new line is at the top of the list, with a store match when one was found.");
      } else {
        setPhotoMsg(String(res.data?.message ?? res.data?.error ?? "The photo could not be added."));
      }
    } catch {
      setPhotoMsg("The photo could not be read. Try a JPEG or PNG.");
    } finally {
      setPhotoBusy(false);
    }
  }, [token]);
  const productLookupOn = status?.productLookup === true;
  useEffect(() => {
    if (autoStarted.current || !items || !token || !productLookupOn) return;
    const ids = pickAutoLookupIds(items, ackedIds);
    if (ids.length === 0) return;
    const timer = setTimeout(() => {
      if (autoStarted.current) return;
      autoStarted.current = true;
      void (async () => {
        for (const id of ids) {
          setAutoBusy((prev) => new Set(prev).add(id));
          try {
            const res = await postSilent("/api/review/product-match", { id, reviewToken: token, action: "lookup" });
            if (res.ok && res.data?.product_match) {
              setItems((prev) => prev ? prev.map((i) => i.id === id ? { ...i, product_match: res.data.product_match } : i) : prev);
            } else if (res.status === 429) {
              setAutoNote(String(res.data?.error ?? "The store lookup limit was reached."));
              setAutoBusy(new Set());
              return;
            }
          } catch {
            // a failed automatic lookup is quiet; the manual button is still there
          } finally {
            setAutoBusy((prev) => { const next = new Set(prev); next.delete(id); return next; });
          }
        }
      })();
    }, 800);
    return () => clearTimeout(timer);
  }, [items, token, ackedIds, productLookupOn]);

  if (!items || !token) {
    return (
      <section className="skeleton-stack" aria-label="Loading review queue">
        <div className="skeleton-card" />
        <div className="skeleton-card" />
        <div className="skeleton-card" />
      </section>
    );
  }

  const act = (id: string, a: "approve" | "reject") => {
    post(`/api/review/${id}/${a}`, { reviewToken: token }).then((res) => {
      if (res && typeof res.status === "string") {
        setItems((prev) => prev ? prev.map((i) => i.id === id ? { ...i, status: res.status } : i) : prev);
      }
    });
  };

  const reviewedCount = items.filter((i: any) => i.status !== "draft").length;
  const approvedCount = items.filter((i: any) => i.status === "approved").length;
  const reviewPct = items.length ? Math.round((reviewedCount / items.length) * 100) : 0;

  const visible = items.filter((i: any) => {
    if (filter === "closer") return i.needs_review;
    if (filter === "confident") return !i.needs_review;
    if (filter === "reviewed") return i.status !== "draft";
    return true;
  });

  const closer = visible.filter((i: any) => i.needs_review);
  const confident = visible.filter((i: any) => !i.needs_review);
  const confidentDrafts = items.filter((i: any) => !i.needs_review && i.status === "draft");
  const allConfidentAcked = confidentDrafts.every((i: any) => ackedIds.has(i.id));

  return (
    <section className="group-section">
      <div className="page-head">
        <div>
          <h1 className="page-title">Review drafts</h1>
          <p className="page-desc">
            Human approval still unlocks each inventory draft. The packout-day check shows inspection stills beside later stills; a person has to accept or reject each flag. Ember's own recorded flag is labeled as Ember's result. Discard Authorization (Lovable) stays on hold until both the insured and the carrier have signed on a MOCK SignaturePad and a photo is on the hold.
          </p>
        </div>
      </div>

      {ops?.packout_day_match && (
        <section className="card card-pad" aria-label="Packout-day check" data-testid="packout-day-check" style={{ marginBottom: 20 }}>
          <header className="info-card-head">
            <span className="info-card-icon"><IconAlert size={17} /></span>
            <h2 className="info-card-title">Packout-day check</h2>
          </header>
          <p className="page-desc" style={{ margin: 0 }}>{ops.packout_day_match.label} {ops.packout_day_match.source}</p>
          <div className="compare-stack">
            {ops.packout_day_match.flags.map((flag: PackoutDayFlagView) => {
              const status = flagDecisions[flag.id] ?? flag.status;
              const flagLabel = flag.flag === "different_room_check_pairing" ? "different room, check the pairing" : flag.flag.replace(/_/g, " ");
              return (
              <article key={flag.id} className="compare-pair" data-flag={flag.flag}>
                <div className="item-title-line">
                  <span className="item-name">{flag.room}</span>
                  <span className={`badge ${flag.flag === "newly_damaged" || flag.flag === "moved" ? "badge-warn" : "badge-teal"}`}>{flagLabel}</span>
                  {flag.ember_result ? <span className="badge badge-teal" data-testid={`flag-ember-result-${flag.id}`}>Ember's result</span> : null}
                  <span className="badge">{status}</span>
                </div>
                <p className="materials-note">{flag.summary}</p>
                <div className="compare-photos">
                  <figure>
                    <img src={"/" + flag.inspection_photo} alt={`${flag.room} inspection still (licensed sample)`} width={320} height={240} />
                    <figcaption>Inspection still</figcaption>
                  </figure>
                  <figure>
                    <img src={"/" + flag.packout_photo} alt={`${flag.room} packout-day still (licensed sample)`} width={320} height={240} />
                    <figcaption>Packout-day still</figcaption>
                  </figure>
                </div>
                <p className="muted small">{flag.reason}</p>
                {flag.ember_result && flag.ember_response_id ? (
                  <p className="muted small">Ember's result from muse-ember-1.0, response {flag.ember_response_id}{typeof flag.ember_measured_usd === "number" ? `, measured $${flag.ember_measured_usd.toFixed(7)}` : ""}.</p>
                ) : null}
                <div className="item-actions" style={{ marginTop: 8 }}>
                  <button type="button" className="btn btn-sm" data-testid={`flag-accept-${flag.id}`} disabled={status === "accepted"} onClick={() => setFlagDecisions((d) => ({ ...d, [flag.id]: "accepted" }))}>Accept</button>
                  <button type="button" className="btn btn-sm" data-testid={`flag-reject-${flag.id}`} disabled={status === "rejected"} onClick={() => setFlagDecisions((d) => ({ ...d, [flag.id]: "rejected" }))}>Reject</button>
                </div>
                <p className="muted small">Accept or reject stays in this browser session in replay; it is not written back to the fixture.</p>
              </article>
              );
            })}
          </div>
        </section>
      )}

      {ops?.discard_hold && (
        <section className="card card-pad" aria-label="Discard Authorization" data-testid="discard-authorization" style={{ marginBottom: 20 }}>
          <header className="info-card-head">
            <span className="info-card-icon"><IconCheckCircle size={17} /></span>
            <h2 className="info-card-title">{ops.discard_hold.label}</h2>
            <span className={ops.discard_hold_cleared ? "badge badge-success" : "badge badge-warn"} data-testid="discard-cleared-badge">{ops.discard_hold_cleared ? "Cleared (both sign-offs)" : "Hold: needs both sign-offs plus a photo"}</span>
            <span className="mock-tag">MOCK</span>
          </header>
          <p className="page-desc" style={{ margin: 0 }}>{ops.discard_hold.description}</p>
          <p className="discard-warning">{ops.discard_hold.warning}</p>
          <p className="materials-note"><span className="item-field-label">Item:</span> {ops.discard_hold.item.id} · {ops.discard_hold.item.room} · {clean(ops.discard_hold.item.description)}</p>
          <figure className="discard-photo">
            <img src={"/" + ops.discard_hold.photo} alt="Discard hold photo (licensed sample still)" width={320} height={240} />
            <figcaption className="muted small">Hold photo required with both sign-offs. Licensed CC BY 2.0 sample still, not a photo from a real loss.</figcaption>
          </figure>
          <div className="signature-row">
            <MockSignaturePad
              label="Insured sign-off"
              signer={ops.discard_hold.insured_signoff.signer}
              signedAt={ops.discard_hold.insured_signoff.signed_at}
              method={ops.discard_hold.insured_signoff.method}
              status={ops.discard_hold.insured_signoff.status}
            />
            <MockSignaturePad
              label="Carrier sign-off"
              signer={ops.discard_hold.carrier_signoff.signer}
              signedAt={ops.discard_hold.carrier_signoff.signed_at}
              method={ops.discard_hold.carrier_signoff.method}
              status={ops.discard_hold.carrier_signoff.status}
            />
          </div>
          <p className="muted small">PackOut requires both the insured and the carrier, which is stricter than the Lovable insured-only Discard Authorization. These receipts are a MOCK SignaturePad demo, not a legal e-sign.</p>
        </section>
      )}

      <div className="card progress-card">
        <div className="progress-bar-wrap">
          <div className="spend-row">
            <span>Review progress</span>
            <strong>{reviewedCount} of {items.length} decided · {approvedCount} approved</strong>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${reviewPct}%` }} />
          </div>
        </div>
        <div className="tabs" role="tablist" aria-label="Filter review items">
          <button type="button" role="tab" aria-selected={filter === "all"} className={`tab-btn${filter === "all" ? " active" : ""}`} onClick={() => setFilter("all")}>
            All ({items.length})
          </button>
          <button type="button" role="tab" aria-selected={filter === "closer"} className={`tab-btn${filter === "closer" ? " active" : ""}`} onClick={() => setFilter("closer")}>
            Closer look ({items.filter((i: any) => i.needs_review).length})
          </button>
          <button type="button" role="tab" aria-selected={filter === "confident"} className={`tab-btn${filter === "confident" ? " active" : ""}`} onClick={() => setFilter("confident")}>
            Confident ({items.filter((i: any) => !i.needs_review).length})
          </button>
          <button type="button" role="tab" aria-selected={filter === "reviewed"} className={`tab-btn${filter === "reviewed" ? " active" : ""}`} onClick={() => setFilter("reviewed")}>
            Decided ({reviewedCount})
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="card empty-state">
          <div className="empty-icon">
            <IconCheckCircle size={22} />
          </div>
          <strong>No items in this view</strong>
          <span className="muted">Switch back to All to inspect or update every drafted line.</span>
          <button type="button" className="btn btn-sm" onClick={() => setFilter("all")}>Show all lines</button>
        </div>
      ) : (
        <>
          {autoNote && <p className="product-match-note" data-testid="auto-lookup-note">{autoNote}</p>}
          {photoDescribeOn && (
            <div className="product-match" data-testid="review-add-photo">
              <label className="btn btn-sm">{photoBusy ? "Describing the photo…" : "Add a photo"}
                <input type="file" accept="image/*" capture="environment" disabled={photoBusy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void onPhoto(f); e.target.value = ""; }} />
              </label>
              <span className="muted"> Muse Ember describes it, then the app looks up a store match from that description.</span>
              {photoMsg && <p className="product-match-note" data-testid="review-photo-msg">{photoMsg}</p>}
            </div>
          )}
          {closer.length > 0 && (
            <div className="group-section">
              <div className="group-head">
                <h2 className="group-title">Needs a closer look ({closer.length})</h2>
                <span className="muted" style={{ fontSize: 13 }}>Low-confidence &amp; high-value items · review one by one</span>
              </div>
              <ul className="item-stack" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {closer.map((i: any) => (
                  <ReviewRow key={i.id} item={i} reviewToken={token} acked={ackedIds.has(i.id)} onAck={onAck} onAct={act} onSaveEdit={onSaveEdit} onProductMatch={onProductMatch} lookingUp={autoBusy.has(i.id)} />
                ))}
              </ul>
            </div>
          )}

          {confident.length > 0 && (
            <div className="group-section">
              <div className="group-head">
                <h2 className="group-title">Confident lines ({confident.length})</h2>
                <span className="muted" style={{ fontSize: 13 }}>Approve individually or confirm the listed confident lines together</span>
              </div>
              <ul className="item-stack" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {confident.map((i: any) => (
                  <ReviewRow key={i.id} item={i} reviewToken={token} acked={ackedIds.has(i.id)} onAck={onAck} onAct={act} onSaveEdit={onSaveEdit} onProductMatch={onProductMatch} lookingUp={autoBusy.has(i.id)} />
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {confidentDrafts.length > 0 && (
        <div className="bulk-bar">
          <div>
            <strong>{confidentDrafts.length} confident draft lines remaining</strong>
            <div className="muted" style={{ fontSize: 13 }}>
              {allConfidentAcked
                ? "All listed confident lines have been rendered and are ready for batch approval."
                : "Scroll or wait a moment for all listed lines to register as shown."}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!allConfidentAcked}
            onClick={() => post("/api/review/approve-listed", { ids: confidentDrafts.map((i: any) => i.id), reviewToken: token }).then((res) => {
              if (Array.isArray(res?.approved)) {
                const done = new Set(res.approved);
                setItems((prev) => prev ? prev.map((i) => done.has(i.id) ? { ...i, status: "approved" } : i) : prev);
              }
            })}
          >
            <IconCheck size={16} />
            Approve {confidentDrafts.length} confident lines listed above
          </button>
        </div>
      )}
    </section>
  );
}
