import { useState } from "react";
import { useData } from "./useData.ts";
import Job from "./screens/Job.tsx";
import Run from "./screens/Run.tsx";
import Review from "./screens/Review.tsx";
import Pack from "./screens/Pack.tsx";
import Export from "./screens/Export.tsx";
import Trace from "./screens/Trace.tsx";

const SCREENS = { "Job": Job, "Run": Run, "Review": Review, "Pack": Pack, "Export": Export, "Trace": Trace } as const;
type Name = keyof typeof SCREENS;

export default function App() {
  const [screen, setScreen] = useState<Name>("Job");
  const { data: status } = useData("/api/status");
  const Screen = SCREENS[screen];
  return (
    <div className="app">
      <header>
        <strong>PackOut Ember</strong>
        <span className="pill">{status ? `${status.mode === "replay" ? "Replay mode" : status.mode === "live-demo" ? "Live demo mode" : "Private mode"} · ${status.model}` : "…"}</span>
        {status && <span className="pill">Spent ${status.spentUsd.toFixed(4)} of ${status.hardStopUsd.toFixed(2)} stop</span>}
      </header>
      <div className="banner">MOCK data for layout testing. No Muse Ember call has been made yet.</div>
      <nav>{(Object.keys(SCREENS) as Name[]).map((n) => <button key={n} className={n === screen ? "on" : ""} onClick={() => setScreen(n)}>{n}</button>)}</nav>
      <main><Screen /></main>
    </div>
  );
}
