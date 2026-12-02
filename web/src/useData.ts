import { useEffect, useState, useCallback } from "react";
import { get } from "./api.ts";
import { useActiveJob } from "./active-job.ts";
import { testPayload } from "./test-api.ts";

export function useData<T = any>(path: string): { data: T | null; error: string | null; reload: () => void } {
  const override = testPayload(path);
  const [data, setData] = useState<T | null>(override !== undefined ? (override as T) : null);
  const [error, setError] = useState<string | null>(null);
  const jobId = useActiveJob();
  const reload = useCallback(() => {
    const next = testPayload(path);
    if (next !== undefined) {
      setData(next as T);
      setError(null);
      return;
    }
    setError(null);
    get<T>(path).then(setData).catch((e) => setError(String(e)));
  }, [path, jobId]);
  useEffect(reload, [reload]);
  return { data, error, reload };
}
