// Job invoice in whole cents from the rate card. Square sandbox and Zoho CPaaS
// are faked in tests. No live card is charged. No .env file is read.
import { DEMO_RATE_CARD, type RateCard, type Usage } from "../web/src/launch/logic/billing.ts";
import { invoiceAddressee } from "./direct-pay-gate.ts";

export const INVOICE_RATE_CARD: RateCard = {
  ...DEMO_RATE_CARD,
  lines: [
    ...DEMO_RATE_CARD.lines,
    { id: "lab-packback", group: "labor", name: "Pack-back", unit: "job", rateCents: 18500 },
  ],
};

export function centsAmount(qty: number, rateCents: number): number {
  if (!Number.isInteger(rateCents) || rateCents < 0) {
    throw new Error("Rates must be whole cents.");
  }
  if (!Number.isFinite(qty) || qty < 0) {
    throw new Error("Quantity must be 0 or more.");
  }
  const raw = qty * rateCents;
  if (!Number.isFinite(raw) || Math.round(raw) !== raw) {
    throw new Error("Amount has a fractional cent (Math.round drift).");
  }
  return raw;
}

export function invoicePayee(input: { jobType: string; insurer: string; insured: string; waived?: boolean }): { addressed_to: "insurer" | "insured"; payee: string } {
  return invoiceAddressee({ jobType: input.jobType, insurer: input.insurer, insured: input.insured });
}

export function packbackAmountCents(_args: { deliverySigned?: boolean; closeSigned?: boolean } = {}): number {
  const line = INVOICE_RATE_CARD.lines.find((l) => l.id === "lab-packback");
  if (!line) throw new Error("The rate card is missing the pack-back line.");
  // Pack-back is billed from the rate card and does not wait for delivery signatures.
  return centsAmount(1, line.rateCents);
}

export type InvoiceLine = { lineId: string; name: string; qty: number; unit: string; rateCents: number; amountCents: number };

export function draftInvoice(input: {
  jobType: string;
  insurer?: string;
  insured?: string;
  usage: Usage[];
  deliverySigned?: boolean;
  closeSigned?: boolean;
}): {
  lines: InvoiceLine[];
  total_cents: number;
  packback_cents: number;
  addressed_to: "insurer" | "insured";
  payee: string;
} {
  const byId = new Map(INVOICE_RATE_CARD.lines.map((l) => [l.id, l]));
  const lines: InvoiceLine[] = [];
  for (const u of input.usage) {
    const line = byId.get(u.lineId);
    if (!line) throw new Error(`Usage refers to unknown line ${u.lineId}.`);
    const amountCents = centsAmount(u.qty, line.rateCents);
    lines.push({ lineId: line.id, name: line.name, qty: u.qty, unit: line.unit, rateCents: line.rateCents, amountCents });
  }
  const packbackLine = lines.find((l) => l.lineId === "lab-packback");
  const packback_cents = packbackLine ? packbackLine.amountCents : packbackAmountCents({ deliverySigned: input.deliverySigned, closeSigned: input.closeSigned });
  if (!packbackLine) {
    const line = byId.get("lab-packback")!;
    lines.push({ lineId: line.id, name: line.name, qty: 1, unit: line.unit, rateCents: line.rateCents, amountCents: packback_cents });
  }
  const payee = invoicePayee({
    jobType: input.jobType,
    insurer: input.insurer ?? "",
    insured: input.insured ?? "",
  });
  const total_cents = lines.reduce((sum, line) => sum + line.amountCents, 0);
  if (Math.round(total_cents) !== total_cents) throw new Error("Amount has a fractional cent (Math.round drift).");
  return { lines, total_cents, packback_cents, ...payee };
}

export type StoredInvoice = ReturnType<typeof draftInvoice> & {
  job_id: string;
  sent?: { mock: true; channel: "zoho-cpaas"; to: string; sent_at: string };
  payment?: { ok: boolean; sandbox: boolean; live: false; error?: string; at: string };
};

const invoices = new Map<string, StoredInvoice>();

type InvoicePersist = (jobId: string, invoice: StoredInvoice) => Promise<void>;
let invoicePersist: InvoicePersist | null = null;

export function bindInvoicePersist(fn: InvoicePersist | null): void {
  invoicePersist = fn;
}

async function flushInvoice(jobId: string, invoice: StoredInvoice): Promise<void> {
  if (invoicePersist) await invoicePersist(jobId, invoice);
}

export function storeInvoice(jobId: string, invoice: StoredInvoice): void {
  invoices.set(jobId, invoice);
}

export async function storeInvoiceDurable(jobId: string, invoice: StoredInvoice): Promise<StoredInvoice> {
  invoices.set(jobId, invoice);
  await flushInvoice(jobId, invoice);
  return invoice;
}

export function getInvoice(jobId: string): StoredInvoice | undefined {
  return invoices.get(jobId);
}

export function hydrateInvoices(rows: { job_id: string; payload: Record<string, unknown> }[]): void {
  invoices.clear();
  for (const row of rows) {
    invoices.set(row.job_id, row.payload as StoredInvoice);
  }
}

export async function recordCpaasSend(jobId: string, to: string): Promise<StoredInvoice> {
  const invoice = invoices.get(jobId);
  if (!invoice) throw new Error("Draft the invoice first.");
  invoice.sent = { mock: true, channel: "zoho-cpaas", to, sent_at: new Date().toISOString() };
  await flushInvoice(jobId, invoice);
  return invoice;
}

export async function recordSquarePayment(jobId: string, fail: boolean): Promise<StoredInvoice> {
  const invoice = invoices.get(jobId);
  if (!invoice) throw new Error("Draft the invoice first.");
  const at = new Date().toISOString();
  if (fail) {
    invoice.payment = { ok: false, sandbox: true, live: false, error: "Square sandbox payment failed (faked).", at };
    await flushInvoice(jobId, invoice);
    return invoice;
  }
  invoice.payment = { ok: true, sandbox: true, live: false, at };
  await flushInvoice(jobId, invoice);
  return invoice;
}

export function clearInvoices(): void {
  invoices.clear();
}
