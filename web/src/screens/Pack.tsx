import { useData } from "../useData.ts";
export default function Pack() {
  const { data } = useData("/api/pack");
  if (!data) return <p>Loading…</p>;
  return (
    <section>
      <h2>Pack: {data.room}</h2>
      <p className="muted">Ember packs approved items with tools. Code checks every tool call and sends rejections back. Tool log below is MOCK.</p>
      <ol className="log">{data.tool_log.map((s: any) => (
        <li key={s.step} className={s.check.startsWith("rejected") ? "bad" : ""}><code>{s.tool}({JSON.stringify(s.args)})</code> → {s.result} <small>[{s.check}]</small></li>
      ))}</ol>
    </section>
  );
}
