import { useData } from "../useData.ts";
export default function Trace() {
  const { data } = useData("/api/trace");
  if (!data) return <p>Loading…</p>;
  const total = data.live.reduce((s: number, e: any) => s + e.cost_usd, 0);
  return (
    <section>
      <h2>Trace</h2>
      <p>Live Muse Ember calls: <b>{data.live.length}</b> · total <b>${total.toFixed(6)}</b> (computed at Meta's published rates)</p>
      {data.live.length === 0 && <p className="muted">No live calls yet. Layout preview below uses MOCK rows with zero tokens.</p>}
      <ul className="trace">{(data.live.length ? data.live : data.mock.entries).map((e: any, k: number) => (
        <li key={k}><b>{e.feature}</b> · {e.model} · effort {e.reasoning_effort} · in {e.input_tokens} (cached {e.cached_tokens}) · out {e.output_tokens} (reasoning {e.reasoning_tokens}) · ${e.cost_usd.toFixed(6)} · {e.prompt_file} · {e.response_id} · {e.time}</li>
      ))}</ul>
    </section>
  );
}
