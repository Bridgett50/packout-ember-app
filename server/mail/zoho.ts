// Zoho Mail poll and webhook helpers. The API host comes from
// PACKOUT_ZOHO_MAIL_HOST and is not hard-coded. Tests inject a fake list
// or a fixture file. No live mailbox password or OAuth token is read.
import { createHmac, timingSafeEqual } from "node:crypto";
import { htmlToPlainText } from "./html-to-text.ts";

export function mailApiHost(env: Record<string, string | undefined> = process.env): string {
  const host = (env.PACKOUT_ZOHO_MAIL_HOST ?? "").trim();
  if (!host) throw new Error("PACKOUT_ZOHO_MAIL_HOST is not configured. The mailbox API host is unproven until it is set.");
  return host.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

export function verifyHookSignature(body: string, signature: string, secret: string): boolean {
  if (!secret || !signature) return false;
  const expected = createHmac("sha256", secret).update(body).digest("hex");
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

export { htmlToPlainText };

export function htmlToMessages(items: { messageId: string; html?: string; content?: string }[]): MailMessage[] {
  return items.map((item) => ({ messageId: item.messageId, content: String(item.content ?? item.html ?? "") }));
}
