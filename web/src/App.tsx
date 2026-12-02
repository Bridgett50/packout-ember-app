import { useEffect, useState } from "react";
import { useData } from "./useData.ts";
import Job from "./screens/Job.tsx";
import CustomerClaim from "./screens/CustomerClaim.tsx";
import Run from "./screens/Run.tsx";
import Review from "./screens/Review.tsx";
import Pack from "./screens/Pack.tsx";
import Export from "./screens/Export.tsx";
import Trace from "./screens/Trace.tsx";
import ClaimHeader from "./components/ClaimHeader.tsx";
import { SECTIONS } from "./launch/registry.tsx";
import { HubScreen } from "./launch/screens/Hub.tsx";
import { ProjectHomeScreen } from "./launch/screens/ProjectHome.tsx";
import { PortalPage } from "./launch/screens/Portals.tsx";
import { CompanySwitcher } from "./launch/screens/Admin.tsx";
import { ActingAs } from "./launch/ActingAs.tsx";
import { hashFor, parseHash } from "./route.ts";
import { DEMO_JOB_ID, setActiveJob, useActiveJob } from "./active-job.ts";
import { WorkspaceGate, type WorkspaceAccount } from "./workspace-auth.tsx";
import { useSampleSeed } from "./launch/sample-seed.ts";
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

const PORTAL = /^\/portal\/([a-f0-9]{64})$/;
const LAUNCH = SECTIONS.flatMap((sec) => sec.entries);

export default function App() {
  const portal = typeof window !== "undefined" ? PORTAL.exec(window.location.pathname) : null;
  if (portal) return <PortalPage token={portal[1]} />;
  return <WorkspaceGate>{(account) => <Workspace account={account} />}</WorkspaceGate>;
}

function initialRoute(): { screen: Name; launch: string | null } {
  if (typeof window === "undefined") return { screen: "Job", launch: null };
  const r = parseHash(window.location.hash);
  return { screen: r.screen, launch: r.launch };
}

function Workspace({ account }: { account: WorkspaceAccount | null }) {
  const start = initialRoute();
  const [screen, setScreen] = useState<Name>(start.screen);
  // Launch (full product) screen key, or null when one of the seven hackathon screens is showing.
  const [launch, setLaunch] = useState<string | null>(start.launch);
  const [fullOpen, setFullOpen] = useState(true);
  const [accountError, setAccountError] = useState("");
  const activeJob = useActiveJob();
  const selectedJob = account?.jobs.find((job) => job.id === activeJob);
  useSampleSeed(account?.session.company_id ?? null, selectedJob?.id ?? null, selectedJob?.name ?? "");
  const apply = (nextScreen: Name, nextLaunch: string | null, push: boolean) => {
    setScreen(nextScreen);
    setLaunch(nextLaunch);
    if (typeof window !== "undefined") {
      const hash = hashFor(nextScreen, nextLaunch);
      if (window.location.hash !== hash) {
        if (push) window.history.pushState({ packout: true }, "", hash);
        else window.history.replaceState({ packout: true }, "", hash);
      }
    }
    window.scrollTo?.(0, 0);
  };
  const go = (key: string) => {
    if (key.startsWith("hackathon:")) apply(key.slice(10) as Name, null, true);
    else apply(screen, key, true);
  };
  const pick = (name: Name) => apply(name, null, true);
  useEffect(() => {
    const onPop = () => {
      const r = parseHash(window.location.hash);
      setScreen(r.screen);
      setLaunch(r.launch);
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("hashchange", onPop);
    if (!window.location.hash) window.history.replaceState({ packout: true }, "", hashFor(screen, launch));
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("hashchange", onPop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const { data: status } = useData("/api/status");
  const { data: jobData } = useData("/api/job");
  const Screen = SCREENS[screen];

  const spent = status?.spentUsd ?? 0;
  const photoSpent = status?.photoDescribeSpentUsd ?? 0;
  const hardStop = status?.hardStopUsd ?? 6;
  const pct = Math.min(100, Math.round((spent / hardStop) * 1000) / 10);
  const jobTitle = (selectedJob?.name ?? jobData?.job?.name ?? "Demo job").replace(/\s*\(MOCK\)\s*/i, "");
  const activeIdx = launch ? -1 : STEPS.findIndex((s) => s.name === screen);
  const LaunchScreen = launch && launch !== "map" && launch !== "24" ? LAUNCH.find((e) => e.key === launch)?.Component ?? null : null;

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
            const isActive = !launch && name === screen;
            const isDone = idx < activeIdx;
            return (
              <button
                key={name}
                type="button"
                className={`step-btn${isActive ? " active" : ""}${isDone ? " done" : ""}`}
                onClick={() => pick(name)}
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

        <div className="launch-nav">
          <button type="button" className="launch-nav-toggle" onClick={() => setFullOpen(!fullOpen)} aria-expanded={fullOpen}>
            <span>Full product</span><span aria-hidden="true">{fullOpen ? "−" : "+"}</span>
          </button>
          {fullOpen && (
            <>
              {!account && <><CompanySwitcher /><ActingAs /></>}
              <button type="button" className={`launch-nav-btn${launch === "map" ? " active" : ""}`} onClick={() => go("map")}>All 41 App Map screens</button>
              {SECTIONS.map((sec) => (
                <div key={sec.title} className="launch-nav-group">
                  <p className="launch-nav-title">{sec.title}</p>
                  {sec.entries.map((e) => (
                    <button key={e.key} type="button" className={`launch-nav-btn${launch === e.key ? " active" : ""}`} onClick={() => go(e.key)} aria-current={launch === e.key ? "page" : undefined}>
                      <span className="launch-nav-id">{e.mapIds.join("·")}</span>{e.label}
                    </button>
                  ))}
                </div>
              ))}
            </>
          )}
        </div>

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
            {(!account || selectedJob) && <span className="job-heading">{jobTitle}</span>}
            {!account && <span className="sample-badge" title="The claim on screen is fictional sample data. The Trace screen is a replay of recorded Muse Ember calls.">
              <span className="sample-dot" />
              Sample data
            </span>}
          </div>

          {!account && <div className="topbar-acting"><ActingAs /></div>}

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
              <div className="spend-row">
                <span>Photo describe</span>
                <strong>${photoSpent.toFixed(6)}</strong>
              </div>
              <div className="meter-track">
                <div className="meter-fill" style={{ width: `${pct}%` }} />
              </div>
            </div>
          </div>
        </header>

        {account && <div className="account-bar">
          <label className="exterior-field">Company job
            <select value={selectedJob?.id ?? ""} onChange={(e) => setActiveJob(e.target.value || DEMO_JOB_ID)}>
              <option value="">Select a job</option>
              {account.jobs.map((job) => <option key={job.id} value={job.id}>
                {job.humanJobNumber ? `${job.humanJobNumber} · ` : ""}{job.name}
              </option>)}
            </select>
          </label>
          <button type="button" className="btn btn-sm" onClick={() => {
            setAccountError("");
            void account.reloadJobs().catch(() => setAccountError("Could not refresh jobs. Try again."));
          }}>Refresh jobs</button>
          <span>{account.session.email}</span>
          <button type="button" className="btn btn-sm" onClick={() => {
            setAccountError("");
            void account.signOut().catch(() => setAccountError("Could not sign out. Try again."));
          }}>Sign out</button>
          {accountError && <p role="alert">{accountError}</p>}
        </div>}

        <nav className="mobile-nav" aria-label="Workflow steps">
          <select className="mobile-launch" aria-label="Full product screens" value={launch ?? ""} onChange={(e) => (e.target.value ? go(e.target.value) : pick(screen))}>
            <option value="">Full product…</option>
            <option value="map">All 41 App Map screens</option>
            {SECTIONS.map((sec) => (
              <optgroup key={sec.title} label={sec.title}>
                {sec.entries.map((e) => <option key={e.key} value={e.key}>{e.mapIds.join("·")} {e.label}</option>)}
              </optgroup>
            ))}
          </select>
          {STEPS.map(({ name, Icon }, idx) => (
            <button
              key={name}
              type="button"
              className={`mobile-step${!launch && name === screen ? " active" : ""}`}
              onClick={() => pick(name)}
            >
              <Icon size={15} />
              <span>{idx + 1}. {name}</span>
            </button>
          ))}
        </nav>

        <main className="content">
          {account && !selectedJob ? (
            <div className="card card-pad">{account.jobs.length ? "Select a company job to open it." : "No jobs are available for this company yet."}</div>
          ) : (
            <div key={activeJob}>
              <ClaimHeader />
              {launch === "map" ? <HubScreen go={go} /> : launch === "24" ? <ProjectHomeScreen go={go} /> : LaunchScreen ? <LaunchScreen /> : <Screen />}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
