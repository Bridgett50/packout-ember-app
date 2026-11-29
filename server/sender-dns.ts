// Sender setup (36): a real, free DNS lookup of the tenant's SPF, DKIM (at the selector they give), and DMARC
// TXT records. Read-only. It does not prove mailbox ownership; the screen says so.
import { resolveTxt } from "node:dns/promises";
import type { DnsResult } from "../web/src/launch/logic/billing.ts";

export const DOMAIN_RE = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
export const SELECTOR_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;

type Resolver = (name: string) => Promise<string[][]>;

async function txt(resolver: Resolver, name: string, timeoutMs: number): Promise<string[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const rows = await Promise.race([resolver(name), new Promise<string[][]>((_, rej) => { timer = setTimeout(() => rej(new Error("timeout")), timeoutMs); })]);
    return rows.map((r) => r.join(""));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function checkSenderDns(domain: string, selector: string, resolver: Resolver = resolveTxt, timeoutMs = 4000): Promise<DnsResult> {
  if (!DOMAIN_RE.test(domain)) return { spf: null, dkim: null, dmarc: null, error: "That is not a valid domain name." };
  if (!SELECTOR_RE.test(selector)) return { spf: null, dkim: null, dmarc: null, error: "DKIM selector must be letters, digits, or dashes (ask your email provider, e.g. google or selector1)." };
  const [root, dk, dm] = await Promise.all([
    txt(resolver, domain, timeoutMs),
    txt(resolver, `${selector}._domainkey.${domain}`, timeoutMs),
    txt(resolver, `_dmarc.${domain}`, timeoutMs),
  ]);
  return {
    spf: root.find((r) => /^v=spf1\b/i.test(r)) ?? null,
    dkim: dk.find((r) => /(^|;)\s*(v=DKIM1|p=)/i.test(r)) ?? null,
    dmarc: dm.find((r) => /^v=DMARC1\b/i.test(r)) ?? null,
  };
}
