import { useState } from "react";
import { useData } from "./useData.ts";
import Job from "./screens/Job.tsx";
import CustomerClaim from "./screens/CustomerClaim.tsx";
import Run from "./screens/Run.tsx";
import Review from "./screens/Review.tsx";
import Pack from "./screens/Pack.tsx";
import Export from "./screens/Export.tsx";
import Trace from "./screens/Trace.tsx";
import ClaimHeader from "./components/ClaimHeader.tsx";
import {
  BrandMark,
  IconActivity,
  IconBox,
  IconCheckCircle,
  IconDownload,
  IconHome,
  IconShield,
  IconSpark,
  IconUser,
} from "./components/Icons.tsx";

const SCREENS = { "Job": Job, "Customer & Claim": CustomerClaim, "Run": Run, "Review": Review, "Pack": Pack, "Export": Export, "Trace": Trace } as const;
type Name = keyof typeof SCREENS;

const STEPS: { name: Name; sub: string; Icon: typeof IconHome }[] = [
  { name: "Job", sub: "Exterior & intake", Icon: IconHome },
  { name: "Customer & Claim", sub: "Consent & claim", Icon: IconUser },
  { name: "Run", sub: "Room-scan drafts", Icon: IconSpark },
  { name: "Review", sub: "Approval & discard", Icon: IconCheckCircle },
  { name: "Pack", sub: "Labels & pack-back", Icon: IconBox },
  { name: "Export", sub: "Carrier & insured", Icon: IconDownload },
  { name: "Trace", sub: "Spend & audit", Icon: IconActivity },
];

export default function App() {
  const [screen, setScreen] = useState<Name>("Job");
  const { data: status } = useData("/api/status");
  const { data: jobData } = useData("/api/job");
  const Screen = SCREENS[screen];

  const spent = status?.spentUsd ?? 0;
  const hardStop = status?.hardStopUsd ?? 6;
  const pct = Math.min(100, Math.round((spent / hardStop) * 1000) / 10);
  const jobTitle = (jobData?.job?.name ?? "Demo job").replace(/\s*\(MOCK\)\s*/i, "");
  const activeIdx = STEPS.findIndex((s) => s.name === screen);

  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Workflow navigation">
        <div className="brand">
          <BrandMark size={32} />
          <div>
            <div className="brand-name">PackOut</div>
            <div className="brand-sub">Contents workspace</div>
          </div>
        </div>

        <nav className="step-list">
          {STEPS.map(({ name, sub, Icon }, idx) => {
            const isActive = name === screen;
            const isDone = idx < activeIdx;
            return (
              <button
                key={name}
                type="button"
                className={`step-btn${isActive ? " active" : ""}${isDone ? " done" : ""}`}
                onClick={() => setScreen(name)}
                aria-current={isActive ? "step" : undefined}
              >
                <span className="step-icon">
                  <Icon size={17} />
                </span>
                <span className="step-meta">
                  <span className="step-title">{idx + 1}. {name}</span>
                  <span className="step-sub">{sub}</span>
                </span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-foot">
          <div className="sidebar-foot-title">
            <IconShield size={15} />
            <span>Human-in-the-loop</span>
          </div>
          <p>
            {status?.mode === "replay"
              ? "Replay mode is active. Browsing a $0 replay of the Gate 2 live run (data/gate2-run/). Customer & Claim stays fictional MOCK sample data."
              : `Mode: ${status?.mode ?? "replay"}. Every line and box requires sign-off.`}
          </p>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div className="topbar-left">
            <span className="mobile-brand">
              <BrandMark size={26} />
              <span>PackOut</span>
            </span>
            <span className="job-heading">{jobTitle}</span>
            <span className="sample-badge" title="Fixture preview data; no live Muse Ember call has been made yet">
              <span className="sample-dot" />
              Sample data
            </span>
          </div>

          <div className="topbar-right">
            <span className="model-chip" title={status?.model ?? "muse-ember-1.0"}>
              <IconSpark size={14} />
              Muse Ember
            </span>
            <div className="spend-meter" aria-label="Spend meter">
              <div className="spend-row">
                <span>Spend cap</span>
                <strong>${spent.toFixed(2)} / ${hardStop.toFixed(2)}</strong>
              </div>
              <div className="meter-track">
                <div className="meter-fill" style={{ width: `${pct}%` }} />
              </div>
            </div>
          </div>
        </header>

        <nav className="mobile-nav" aria-label="Workflow steps">
          {STEPS.map(({ name, Icon }, idx) => (
            <button
              key={name}
              type="button"
              className={`mobile-step${name === screen ? " active" : ""}`}
              onClick={() => setScreen(name)}
            >
              <Icon size={15} />
              <span>{idx + 1}. {name}</span>
            </button>
          ))}
        </nav>

        <main className="content">
          <ClaimHeader />
          <Screen />
        </main>
      </div>
    </div>
  );
}
