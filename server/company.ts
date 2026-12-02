// Loving Grace Technologies is the company stamped on imported jobs.
import { normalizeEmail } from "./auth.ts";

export const LOVING_GRACE_COMPANY_ID = "co-loving-grace";
export const LOVING_GRACE_LEGAL_NAME = "Loving Grace Technologies";

export function configuredOwnerEmail(env: Record<string, string | undefined> = process.env): string {
  return normalizeEmail((env.PACKOUT_OWNER_EMAIL ?? "").trim());
}

export function isConfiguredOwnerEmail(email: string, env: Record<string, string | undefined> = process.env): boolean {
  const configured = configuredOwnerEmail(env);
  return Boolean(configured) && configured === normalizeEmail(email);
}
