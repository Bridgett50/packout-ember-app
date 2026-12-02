import { useEffect, useState } from "react";

export const DEMO_JOB_ID = "demo";
const KEY = "packout.activeJob";
export const ACTIVE_JOB_EVENT = "packout-active-job";

export function activeJobId(): string {
  try {
    const id = localStorage.getItem(KEY);
    return id && id.trim() ? id.trim() : DEMO_JOB_ID;
  } catch {
    return DEMO_JOB_ID;
  }
}

export function setActiveJob(id: string): void {
  const next = id && id.trim() ? id.trim() : DEMO_JOB_ID;
  try { localStorage.setItem(KEY, next); } catch { /* ignore */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ACTIVE_JOB_EVENT));
}

export function useActiveJob(): string {
  const [id, setId] = useState(activeJobId);
  useEffect(() => {
    const sync = () => setId(activeJobId());
    window.addEventListener(ACTIVE_JOB_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(ACTIVE_JOB_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return id;
}

export function jobHeaders(): Record<string, string> {
  return { "X-PackOut-Job": activeJobId() };
}
