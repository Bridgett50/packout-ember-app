import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ApiError, get, postChecked, SIGN_IN_REQUIRED } from "./api.ts";
import { activeJobId, DEMO_JOB_ID, setActiveJob } from "./active-job.ts";
import { setActiveTenant } from "./launch/store.ts";
import { BrandMark } from "./components/Icons.tsx";
import { SessionContext, type WorkspaceSession } from "./workspace-session.ts";

export interface WorkspaceJob {
  id: string;
  name: string;
  humanJobNumber?: string;
}

export interface WorkspaceAccount {
  session: WorkspaceSession;
  jobs: WorkspaceJob[];
  reloadJobs: () => Promise<void>;
  signOut: () => Promise<void>;
}

function SignIn({ onSignIn }: { onSignIn: (email: string, password: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    setBusy(true);
    try {
      await onSignIn(String(form.get("email") ?? ""), String(form.get("password") ?? ""));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="account-page">
      <form className="card card-pad account-card" onSubmit={submit}>
        <BrandMark size={34} />
        <h1 className="page-title">Sign in to PackOut</h1>
        <label className="exterior-field">Business email
          <input type="email" name="email" autoComplete="username" required />
        </label>
        <label className="exterior-field">Password
          <input type="password" name="password" autoComplete="current-password" required />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="btn btn-primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </main>
  );
}

export function WorkspaceGate({ children }: { children: (account: WorkspaceAccount | null) => ReactNode }) {
  const [required, setRequired] = useState<boolean | null>(null);
  const [session, setSession] = useState<WorkspaceSession | null>(null);
  const [jobs, setJobs] = useState<WorkspaceJob[]>([]);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  function clearSession() {
    setSession(null);
    setJobs([]);
    setActiveJob(DEMO_JOB_ID);
  }

  async function fetchJobs() {
    return (await get<{ jobs: WorkspaceJob[] }>("/api/jobs")).jobs;
  }

  function openWorkspace(user: WorkspaceSession, companyJobs: WorkspaceJob[]) {
    setActiveTenant(user.company_id);
    if (!companyJobs.some((job) => job.id === activeJobId())) setActiveJob(DEMO_JOB_ID);
    setJobs(companyJobs);
    setSession(user);
    setRequired(true);
  }

  useEffect(() => {
    let active = true;
    const onUnauthorized = () => clearSession();
    window.addEventListener(SIGN_IN_REQUIRED, onUnauthorized);
    async function restore() {
      try {
        const status = await get<{ authRequired?: boolean }>("/api/status");
        if (!active) return;
        if (!status.authRequired) {
          setRequired(false);
          return;
        }
        const user = await get<WorkspaceSession>("/api/auth/me");
        const companyJobs = await fetchJobs();
        if (active) openWorkspace(user, companyJobs);
      } catch (e) {
        if (!active) return;
        if (e instanceof ApiError && e.status === 401) setRequired(true);
        else setError("PackOut could not load the workspace. Try again.");
      }
    }
    void restore();
    return () => {
      active = false;
      window.removeEventListener(SIGN_IN_REQUIRED, onUnauthorized);
    };
  }, [attempt]);

  if (error) return <main className="account-page"><div className="card card-pad account-card">
    <p role="alert">{error}</p>
    <button className="btn btn-primary" onClick={() => { setError(""); setAttempt(attempt + 1); }}>Try again</button>
  </div></main>;
  if (required === null) return <main className="account-page" role="status">Loading PackOut…</main>;
  if (!required) return children(null);
  if (!session) return <SignIn onSignIn={async (email, password) => {
    const user = await postChecked<WorkspaceSession>("/api/auth/login", { email, password });
    openWorkspace(user, await fetchJobs());
  }} />;
  const account: WorkspaceAccount = {
    session,
    jobs,
    reloadJobs: async () => setJobs(await fetchJobs()),
    signOut: async () => {
      await postChecked("/api/auth/logout");
      clearSession();
    },
  };
  return <SessionContext.Provider value={session}>{children(account)}</SessionContext.Provider>;
}
