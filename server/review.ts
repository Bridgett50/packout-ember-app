// R9: a person approves every line and every box. Nothing becomes approved unless it was shown first.
// Replay mode keeps these decisions in memory only.
export class ApprovalError extends Error {}

export interface DraftItem { id: string; needs_review: boolean; status: string; [k: string]: unknown }
export interface Box { box_id: string; items: string[]; [k: string]: unknown }

export class ReviewState {
  private decisions = new Map<string, "approved" | "rejected">();
  private shownItems = new Set<string>();
  private shownBoxes = new Set<string>();
  private approvedBoxes = new Map<string, string[]>(); // box_id -> its lines at approval time

  status(id: string, base = "draft"): string { return this.decisions.get(id) ?? base; }
  boxStatus(boxId: string): "approved" | "draft" { return this.approvedBoxes.has(boxId) ? "approved" : "draft"; }

  // The Review screen lists every line it returns; only those lines can be approved afterwards.
  markShown(items: DraftItem[]) { for (const i of items) this.shownItems.add(i.id); }
  markBoxesShown(boxes: Box[]) { for (const b of boxes) this.shownBoxes.add(b.box_id); }

  decide(item: DraftItem | undefined, decision: "approve" | "reject") {
    if (!item) throw new ApprovalError("Unknown line.");
    if (!this.shownItems.has(item.id)) throw new ApprovalError(`${item.id} has not been shown on the Review screen, so it cannot be ${decision}d.`);
    this.decisions.set(item.id, decision === "approve" ? "approved" : "rejected");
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
    return ids;
  }

  // A box is final only after a person approves it on the Pack screen, and only if every line in it is approved.
  approveBox(box: Box | undefined) {
    if (!box) throw new ApprovalError("Unknown box.");
    if (!this.shownBoxes.has(box.box_id)) throw new ApprovalError(`${box.box_id} has not been shown on the Pack screen.`);
    const notApproved = box.items.filter((id) => this.decisions.get(id) !== "approved");
    if (notApproved.length) throw new ApprovalError(`${box.box_id} has lines that are not approved yet: ${notApproved.join(", ")}.`);
    this.approvedBoxes.set(box.box_id, [...box.items]);
  }

  // Export rows: approved lines only. box_id is filled only for boxes a person approved.
  exportRows<T extends DraftItem>(items: T[], boxes: Box[]): (T & { status: string; box_id: string })[] {
    const boxOf = new Map<string, string>();
    for (const b of boxes) if (this.approvedBoxes.has(b.box_id)) for (const id of b.items) boxOf.set(id, b.box_id);
    return items
      .filter((i) => this.decisions.get(i.id) === "approved")
      .map((i) => ({ ...i, status: "approved", box_id: boxOf.get(i.id) ?? "" }));
  }
}
