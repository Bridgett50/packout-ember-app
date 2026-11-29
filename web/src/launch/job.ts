// Shared job context for launch screens: the fictional MOCK claim plus this company's tenant profile.
import { useMemo } from "react";
import { useData } from "../useData.ts";
import type { ClaimData } from "../claim.ts";
import { DEMO_TENANT, headerFromClaim, type TenantProfile } from "./logic/agreements.ts";
import { useLaunch } from "./store.ts";

export function useTenantProfile() {
  return useLaunch<TenantProfile>("tenant-profile", DEMO_TENANT);
}

export function useJob() {
  const { data: claim } = useData<ClaimData>("/api/claim");
  const [tenant] = useTenantProfile();
  const header = useMemo(() => (claim ? headerFromClaim(claim, tenant) : null), [claim, tenant]);
  return { claim, tenant, header };
}

export function todayCT(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
}
