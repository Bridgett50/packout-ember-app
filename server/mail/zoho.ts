// Zoho Mail poll and webhook helpers. The API host comes from
// PACKOUT_ZOHO_MAIL_HOST and is not hard-coded. Tests inject a fake list
// or a fixture file. No live mailbox password or OAuth token is read.
// Keep-warm list and content calls use the official Zoho Mail API paths
// documented at get-emails-list.html and get-email-content.html.
import { createHmac, timingSafeEqual } from "node:crypto";
import { htmlToPlainText } from "./html-to-text.ts";

export function mailApiHost(env: Record<string, string | undefined> = process.env): string {
  const host = (env.PACKOUT_ZOHO_MAIL_HOST ?? "").trim();
  if (!host) throw new Error("PACKOUT_ZOHO_MAIL_HOST is not configured. The mailbox API host is unproven until it is set.");
  return host.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

// Zoho Mail outgoing webhooks sign the exact request body with HMAC-SHA256
// and send the digest as Base64 in the x-hook-signature header.
// Official docs: https://www.zoho.com/mail/help/dev-platform/webhook.html
// "The header is a base 64 digest of an HMAC SHA256 hash. The hashed
// content should be the binary representation of the full request body."
// Sample: hmac.update(payload).digest("base64") compared to x-hook-signature.
export function verifyHookSignature(body: string, signature: string, secret: string): boolean {
  if (!secret || !signature) return false;
  const expected = createHmac("sha256", secret).update(body).digest("base64");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(String(signature).trim(), "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function webhookPlainText(payload: { html?: string; summary?: string; content?: string; data?: { content?: string } }): string {
  const html = String(payload.html ?? payload.content ?? payload.data?.content ?? "");
  return htmlToPlainText(html);
}

let lastHookStatus: number | null = null;

export function recordHookProbe(status: number): void {
  if (status === 200) lastHookStatus = 200;
  else if (lastHookStatus !== 200) lastHookStatus = status;
}

export function hookInstalled(): boolean {
  return lastHookStatus === 200;
}

export function resetHookState(): void {
  lastHookStatus = null;
}

export type MailMessage = { messageId: string; content: string };

export async function pollMail(opts: {
  host: string;
  list: (start: number, limit: number) => Promise<{ messages: MailMessage[]; total: number }>;
  pageSize?: number;
}): Promise<MailMessage[]> {
  const page = Math.min(Math.max(opts.pageSize ?? 10, 1), 200);
  const all: MailMessage[] = [];
  let start = 0;
  for (;;) {
    const res = await opts.list(start, page);
    all.push(...res.messages);
    if (res.messages.length < page || (res.total && all.length >= res.total) || start > 10_000) break;
    start += page;
  }
  return all;
}

export function mailAccountId(env: Record<string, string | undefined> = process.env): string {
  return (env.PACKOUT_ZOHO_MAIL_ACCOUNT_ID ?? "").trim();
}

export function mailCredentialsConfigured(env: Record<string, string | undefined> = process.env): boolean {
  const host = (env.PACKOUT_MAIL_API_BASE ?? "").trim() || (env.PACKOUT_ZOHO_MAIL_HOST ?? "").trim();
  const token = (env.PACKOUT_ZOHO_MAIL_TOKEN ?? "").trim();
  return Boolean(host && token && mailAccountId(env));
}

export function mailApiBase(env: Record<string, string | undefined> = process.env): string {
  const explicit = (env.PACKOUT_MAIL_API_BASE ?? "").trim();
  if (explicit) return explicit.replace(/\/$/, "");
  return `https://${mailApiHost(env)}`;
}

// Official Zoho Mail list: GET /api/accounts/{accountId}/messages/view
// paged with start and limit. start is 1-based (default 1), limit 1–200 (default 10).
// Docs: https://www.zoho.com/mail/help/api/get-emails-list.html
// Official message content: GET /api/accounts/{accountId}/folders/{folderId}/messages/{messageId}/content
// Docs: https://www.zoho.com/mail/help/api/get-email-content.html
// Auth header: Authorization: Zoho-oauthtoken <token>
// pollMail's list() start is 0-based; this maps it to Zoho's 1-based start (start + 1).
export async function fetchMailPage(
  base: string,
  token: string,
  accountId: string,
  start: number,
  limit: number,
): Promise<{ messages: MailMessage[]; total: number }> {
  const root = base.replace(/\/$/, "");
  const zohoStart = start + 1;
  const listUrl = `${root}/api/accounts/${encodeURIComponent(accountId)}/messages/view?start=${encodeURIComponent(String(zohoStart))}&limit=${encodeURIComponent(String(limit))}`;
  const headers = { authorization: `Zoho-oauthtoken ${token}` };
  const res = await fetch(listUrl, { headers });
  if (!res.ok) throw new Error(`Mail API list failed (${res.status}).`);
  const data = await res.json() as {
    status?: { code?: number };
    data?: { messageId?: string; folderId?: string }[];
  };
  const rows = Array.isArray(data.data) ? data.data : [];
  const messages: MailMessage[] = [];
  for (const row of rows) {
    const messageId = String(row.messageId ?? "");
    const folderId = String(row.folderId ?? "");
    const contentUrl = `${root}/api/accounts/${encodeURIComponent(accountId)}/folders/${encodeURIComponent(folderId)}/messages/${encodeURIComponent(messageId)}/content`;
    const cres = await fetch(contentUrl, { headers });
    if (!cres.ok) throw new Error(`Mail API content failed (${cres.status}).`);
    const cdata = await cres.json() as { data?: { content?: string; messageId?: string } };
    const html = String(cdata.data?.content ?? "");
    messages.push({ messageId, content: htmlToPlainText(html) || html });
  }
  // The list response does not include a mailbox total. Leave total at 0 so
  // pollMail keeps paging until a short page is returned.
  return { messages, total: 0 };
}

export async function pollMailFromApi(env: Record<string, string | undefined> = process.env): Promise<MailMessage[]> {
  const base = mailApiBase(env);
  const token = (env.PACKOUT_ZOHO_MAIL_TOKEN ?? "").trim();
  const accountId = mailAccountId(env);
  if (!base || !token || !accountId) throw new Error("Mail API credentials are not configured.");
  return pollMail({
    host: base,
    list: (start, limit) => fetchMailPage(base, token, accountId, start, limit),
  });
}

export { htmlToPlainText };

export function htmlToMessages(items: { messageId: string; html?: string; content?: string }[]): MailMessage[] {
  return items.map((item) => ({ messageId: item.messageId, content: String(item.content ?? item.html ?? "") }));
}
