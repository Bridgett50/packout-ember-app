import { useEffect, useState, useCallback } from "react";
import { get } from "./api.ts";
import { useActiveJob } from "./active-job.ts";

export function useData<T = any>(path: string): { data: T | null; error: string | null; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const jobId = useActiveJob();
  const reload = useCallback(() => { get<T>(path).then(setData).catch((e) => setError(String(e))); }, [path, jobId]);
  useEffect(reload, [reload]);
  return { data, error, reload };
}
