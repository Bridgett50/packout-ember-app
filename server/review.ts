// R9: a person approves every line and every box. Nothing becomes approved unless it was shown first.
// Replay mode keeps these decisions in memory only.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  type ProductMatch,
  type ProductMatchItem,
  type ProductMatchDecision,
  type MatchLookupOptions,
  suggestProductMatch,
  applyProductMatchDecision,
  applyProductMatchDecisionAsync,
  approvedProductExport,
  productMatchLabel,
} from "./product-match.ts";


function seededMatch(id: string): ProductMatch | undefined {
  const path = process.env.PRODUCT_MATCH_SEED;
  if (!path || !existsSync(path)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as { matches?: Record<string, ProductMatch> };
    return raw.matches?.[id];
  } catch {
    return undefined;
  }
}

export class ApprovalError extends Error {}

export interface DraftItem { id: string; needs_review: boolean; status: string; [k: string]: unknown }
export interface Box { box_id: string; items: string[]; [k: string]: unknown }

export class ReviewState {
  private decisions = new Map<string, "approved" | "rejected">();
  private offeredItems = new Set<string>();
  private shownItems = new Set<string>();
  private shownBoxes = new Set<string>();
  private approvedBoxes = new Map<string, string[]>(); // box_id -> its lines at approval time
  private reviewToken: string | null = null;
  private exportConfirmed = false;
  private productMatches = new Map<string, ProductMatch>();
  private shareToken: string | null = null;
  private uploaded: DraftItem[] = [];

  // Lines made from photos uploaded in this session (Muse described them). They sit above the recorded replay on Review.
  uploadedLines(): DraftItem[] { return this.uploaded; }
  addUploadedLine(line: DraftItem) { this.uploaded = [line, ...this.uploaded]; this.offeredItems.add(line.id); }
  withUploaded<T extends DraftItem>(base: T[]): DraftItem[] { return [...this.uploaded, ...base]; }

  status(id: string, base = "draft"): string { return this.decisions.get(id) ?? base; }
  boxStatus(boxId: string): "approved" | "draft" { return this.approvedBoxes.has(boxId) ? "approved" : "draft"; }
  getReviewToken(): string | null { return this.reviewToken; }
  isExportConfirmed(): boolean { return this.exportConfirmed; }
  getShareToken(): string | null { return this.shareToken; }
  setShareToken(token: string | null) { this.shareToken = token; }
  // True once this session has any shown-ack, line decision, or box approval.
  // Auto-filled unmatched placeholders, filled when the list is loaded, are not review activity.
  hasReviewActivity(): boolean {
    return this.shownItems.size > 0 || this.decisions.size > 0 || this.approvedBoxes.size > 0;
  }

  // Called on GET /api/review: records listed lines and issues a session review token once.
  // Later GETs keep the same token so the Review screen can approve without a reload rotating it.
  // Lines are not marked shown until the client posts a shown-ack after rendering each line.
  markListed(items: DraftItem[]): string {
    for (const i of items) this.offeredItems.add(i.id);
    if (!this.reviewToken) this.reviewToken = randomBytes(16).toString("hex");
    return this.reviewToken;
  }

  // Client posts a shown-ack per rendered line after GET /api/review.
  ackShown(id: string) {
    if (!this.offeredItems.has(id)) throw new ApprovalError(`${id} has not been listed on the Review screen.`);
    this.shownItems.add(id);
  }

  // Direct unit-test helper: marks items both listed and rendered/shown.
  markShown(items: DraftItem[]) {
    for (const i of items) {
      this.offeredItems.add(i.id);
      this.shownItems.add(i.id);
    }
  }

  markBoxesShown(boxes: Box[]) { for (const b of boxes) this.shownBoxes.add(b.box_id); }

  decide(item: DraftItem | undefined, decision: "approve" | "reject") {
    if (!item) throw new ApprovalError("Unknown line.");
    if (!this.shownItems.has(item.id)) throw new ApprovalError(`${item.id} has not been shown on the Review screen, so it cannot be ${decision}d.`);
    this.decisions.set(item.id, decision === "approve" ? "approved" : "rejected");
    this.exportConfirmed = false;
    // Rejecting a line takes back approval of any box that holds it; that box must be approved again.
    if (decision === "reject") for (const [b, ids] of this.approvedBoxes) if (ids.includes(item.id)) this.approvedBoxes.delete(b);
  }

  // Approves a list of confident lines the person was looking at. Refuses the whole list if any line was not
  // shown, needs a closer look (low confidence or high value), or is unknown. There is no "approve all".
  approveListed(ids: string[], items: DraftItem[]): string[] {
    if (!Array.isArray(ids) || ids.length === 0) throw new ApprovalError("No lines listed.");
    const byId = new Map(items.map((i) => [i.id, i]));
    for (const id of ids) {
      const it = byId.get(id);
      if (!it) throw new ApprovalError(`Unknown line ${id}.`);
      if (!this.shownItems.has(id)) throw new ApprovalError(`${id} has not been shown on the Review screen.`);
      if (it.needs_review) throw new ApprovalError(`${id} needs a closer look and must be approved on its own.`);
    }
    for (const id of ids) this.decisions.set(id, "approved");
    this.exportConfirmed = false;
    return ids;
  }

  // A box is final only after a person approves it on the Pack screen, and only if every line in it is approved.
  approveBox(box: Box | undefined) {
    if (!box) throw new ApprovalError("Unknown box.");
    if (!this.shownBoxes.has(box.box_id)) throw new ApprovalError(`${box.box_id} has not been shown on the Pack screen.`);
    const notApproved = box.items.filter((id) => this.decisions.get(id) !== "approved");
    if (notApproved.length) throw new ApprovalError(`${box.box_id} has lines that are not approved yet: ${notApproved.join(", ")}.`);
    this.approvedBoxes.set(box.box_id, [...box.items]);
    this.exportConfirmed = false;
  }

  // R9: explicit human confirmation step before CSV download.
  confirmExport(items: DraftItem[]) {
    const approvedCount = items.filter((i) => this.decisions.get(i.id) === "approved").length;
    if (approvedCount === 0) throw new ApprovalError("Approve at least one line on Review before confirming export.");
    this.exportConfirmed = true;
  }

  productMatchFor(item: DraftItem): ProductMatch {
    const existing = this.productMatches.get(item.id);
    const seeded = seededMatch(item.id);
    // A saved unmatched placeholder yields to a verified seed. Accepted, edited, or manual matches are left alone.
    if (seeded && (!existing || existing.status === "unmatched")) {
      this.productMatches.set(item.id, seeded);
      return seeded;
    }
    if (existing) return existing;
    // A line made from an uploaded photo arrives with the match its automatic lookup found.
    const carried = (item as { product_match?: ProductMatch }).product_match;
    if (carried && typeof carried === "object" && carried.status && carried.status !== "unmatched") {
      this.productMatches.set(item.id, carried);
      return carried;
    }
    const match = suggestProductMatch(item as unknown as ProductMatchItem);
    this.productMatches.set(item.id, match);
    return match;
  }

  setProductMatch(id: string, match: ProductMatch) {
    this.productMatches.set(id, match);
    this.exportConfirmed = false;
  }

  // Owner Go t2152u / t2158s9830: a found store match is auto-accepted. The reviewer rejects or edits one.
  // Line approval still does not change the match. A rejection looks up a replacement.
  decideProductMatch(item: DraftItem | undefined, action: ProductMatchDecision["action"], patch: Omit<ProductMatchDecision, "action"> = {}): ProductMatch {
    if (!item) throw new ApprovalError("Unknown line.");
    const verb = action === "edit" ? "edited" : action === "retry" || action === "lookup" ? "looked up again" : action + "d";
    if (!this.shownItems.has(item.id)) throw new ApprovalError(`${item.id} has not been shown on the Review screen, so its product match cannot be ${verb}.`);
    const current = this.productMatchFor(item);
    const result = applyProductMatchDecision(item as unknown as ProductMatchItem, current, { action, ...patch });
    if (!result.ok) throw new ApprovalError(result.error);
    this.productMatches.set(item.id, result.match);
    this.exportConfirmed = false;
    return result.match;
  }

  async decideProductMatchAsync(
    item: DraftItem | undefined,
    action: ProductMatchDecision["action"],
    patch: Omit<ProductMatchDecision, "action"> = {},
    options: MatchLookupOptions = {},
  ): Promise<ProductMatch> {
    if (!item) throw new ApprovalError("Unknown line.");
    const verb = action === "edit" ? "edited" : action === "retry" || action === "lookup" ? "looked up again" : action + "d";
    if (!this.shownItems.has(item.id)) throw new ApprovalError(`${item.id} has not been shown on the Review screen, so its product match cannot be ${verb}.`);
    const current = this.productMatchFor(item);
    const result = await applyProductMatchDecisionAsync(item as unknown as ProductMatchItem, current, { action, ...patch }, options);
    if (!result.ok) throw new ApprovalError(result.error);
    this.productMatches.set(item.id, result.match);
    this.exportConfirmed = false;
    return result.match;
  }

  adjusterShareRows<T extends DraftItem>(items: T[]): (ReturnType<typeof approvedProductExport> & {
    id: string;
    room: string;
    description: string;
    category: string;
    photo: string;
    link_kind: string;
    match_label: string;
    match_reason: string;
    auto_matched: boolean;
  })[] {
    return items
      .filter((i) => this.decisions.get(i.id) === "approved")
      .map((i) => {
        const match = this.productMatchFor(i);
        const exported = approvedProductExport(match);
        return {
          id: i.id,
          room: String(i.room ?? ""),
          description: String(i.description ?? ""),
          category: String(i.category ?? ""),
          photo: String(i.photo ?? ""),
          link_kind: match.link_kind,
          match_label: productMatchLabel(match),
          match_reason: match.pick_reason ?? "",
          auto_matched: match.auto_matched,
          ...exported,
        };
      });
  }

  exportStats(items: DraftItem[], boxes: Box[]) {
    const approvedCount = items.filter((i) => this.decisions.get(i.id) === "approved").length;
    const approvedBoxesCount = boxes.filter((b) => this.approvedBoxes.has(b.box_id)).length;
    return { approvedCount, approvedBoxesCount, exportConfirmed: this.exportConfirmed };
  }

  // Export rows: approved lines only. box_id is filled only for boxes a person approved.
  exportRows<T extends DraftItem>(items: T[], boxes: Box[]): (T & { status: string; box_id: string })[] {
    const boxOf = new Map<string, string>();
    for (const b of boxes) if (this.approvedBoxes.has(b.box_id)) for (const id of b.items) boxOf.set(id, b.box_id);
    return items
      .filter((i) => this.decisions.get(i.id) === "approved")
      .map((i) => ({ ...i, status: "approved", box_id: boxOf.get(i.id) ?? "", ...approvedProductExport(this.productMatchFor(i)) }));
  }
}
