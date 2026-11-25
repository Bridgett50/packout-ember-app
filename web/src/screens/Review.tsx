import { useEffect, useState, useCallback, useRef } from "react";
import { useData } from "../useData.ts";
import { post, postQuiet } from "../api.ts";

// R9: every line is rendered and acked on screen before it can be approved. There is no "approve all".
// The list and review token are loaded once; approve/reject updates local state and does not reload
// /api/review (which would be chatty and, before token stability, could 403/409 on a fast second click).
function ReviewRow({ item, reviewToken, acked, onAck, onAct }: {
  item: any;
  reviewToken: string;
  acked: boolean;
  onAck: (id: string) => void;
  onAct: (id: string, action: "approve" | "reject") => void;
}) {
  const sent = useRef(false);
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

  return (
    <li>
      <img src={`/${item.photo}`} alt="" />
      <span>{item.description}<br /><small className="muted">{item.room} · {item.review_reason ?? `confidence ${item.confidence} (MOCK)`}</small></span>
      <span>
        {item.status === "draft" ? (
          <>
            <button disabled={!acked} onClick={() => onAct(item.id, "approve")}>Approve</button>
            <button disabled={!acked} onClick={() => onAct(item.id, "reject")}>Reject</button>
          </>
        ) : <b>{item.status}</b>}
      </span>
    </li>
  );
}

export default function Review() {
  const { data } = useData("/api/review");
  const [token, setToken] = useState<string | null>(null);
  const [items, setItems] = useState<any[] | null>(null);
  const [ackedIds, setAckedIds] = useState<Set<string>>(() => new Set());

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

  if (!items || !token) return <p>Loading…</p>;

  const act = (id: string, a: "approve" | "reject") => {
    post(`/api/review/${id}/${a}`, { reviewToken: token }).then((res) => {
      if (res && typeof res.status === "string") {
        setItems((prev) => prev ? prev.map((i) => i.id === id ? { ...i, status: res.status } : i) : prev);
      }
    });
  };
  const closer = items.filter((i: any) => i.needs_review);
  const confident = items.filter((i: any) => !i.needs_review);
  const confidentDrafts = confident.filter((i: any) => i.status === "draft");
  const allConfidentAcked = confidentDrafts.every((i: any) => ackedIds.has(i.id));

  return (
    <section>
      <h2>Review</h2>
      <p className="muted">MOCK lines. Nothing is final until a person approves it. Every line is rendered below before it can be approved.</p>
      <h3>Needs a closer look ({closer.length})</h3>
      <p className="muted">Low-confidence and high-value lines. Approve or reject each one on its own.</p>
      <ul className="list">
        {closer.map((i: any) => (
          <ReviewRow key={i.id} item={i} reviewToken={token} acked={ackedIds.has(i.id)} onAck={onAck} onAct={act} />
        ))}
      </ul>
      <h3>Confident lines ({confident.length})</h3>
      <p className="muted">Read each line below. You can approve or reject one at a time, or approve the {confidentDrafts.length} draft lines listed here together.</p>
      <ul className="list">
        {confident.map((i: any) => (
          <ReviewRow key={i.id} item={i} reviewToken={token} acked={ackedIds.has(i.id)} onAck={onAck} onAct={act} />
        ))}
      </ul>
      {confidentDrafts.length > 0 && (
        <button
          disabled={!allConfidentAcked}
          onClick={() => post("/api/review/approve-listed", { ids: confidentDrafts.map((i: any) => i.id), reviewToken: token }).then((res) => {
            if (Array.isArray(res?.approved)) {
              const done = new Set(res.approved);
              setItems((prev) => prev ? prev.map((i) => done.has(i.id) ? { ...i, status: "approved" } : i) : prev);
            }
          })}
        >
          Approve the {confidentDrafts.length} confident lines listed above
        </button>
      )}
    </section>
  );
}
