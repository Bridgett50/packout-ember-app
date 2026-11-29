// Every screen on the PackOut App Map (41 numbered screens) and where it lives in this app.
import type { ComponentType } from "react";
import { WorkAuthScreen, DirectPayScreen, PayInstructionsScreen, ScopeLogScreen, SatisfactionScreen } from "./screens/Signing.tsx";
import { ExteriorScreen, ReceiptsScreen, CustodyScreen, MoldScreen, PreDisposalScreen } from "./screens/Field.tsx";
import { RateCardScreen, ProfilesScreen, BothTotalsScreen, ReturnOptionsScreen, FollowUpScreen } from "./screens/Money.tsx";
import { CarrierQaScreen, PackageScreen, ProofOfLossScreen, NfipScreen, ReturnScanScreen } from "./screens/Packages.tsx";
import { LiveLinksScreen, UploadQueueScreen } from "./screens/Portals.tsx";
import { SignupScreen, BillingScreen, UsersScreen, LegalHoldScreen, SenderScreen, LeavingScreen, SupportScreen } from "./screens/Admin.tsx";
import { FemaScreen, SbaScreen, PreservationScreen, CampusScreen, GovernmentScreen } from "./screens/Programs.tsx";

export type HackathonScreen = "Job" | "Customer & Claim" | "Run" | "Review" | "Pack" | "Export" | "Trace";

export interface LaunchEntry { key: string; mapIds: number[]; label: string; Component: ComponentType<any> }
export interface MapRow { id: number; name: string; where: string; target: string }

export const SECTIONS: { title: string; entries: LaunchEntry[] }[] = [
  { title: "Claim workflow", entries: [
    { key: "24", mapIds: [24], label: "Project home", Component: () => null },
    { key: "1", mapIds: [1], label: "Work Authorization", Component: WorkAuthScreen },
    { key: "33", mapIds: [33], label: "Direct Pay", Component: DirectPayScreen },
    { key: "2", mapIds: [2], label: "Pay instructions", Component: PayInstructionsScreen },
    { key: "5", mapIds: [5], label: "Outside inspection", Component: ExteriorScreen },
    { key: "8", mapIds: [8], label: "Custody since loss", Component: CustodyScreen },
    { key: "10", mapIds: [10], label: "Crew receipts", Component: ReceiptsScreen },
    { key: "38", mapIds: [38], label: "Resulting damage", Component: MoldScreen },
    { key: "7", mapIds: [7], label: "Non-salvageable gate", Component: PreDisposalScreen },
    { key: "9", mapIds: [9], label: "Scope-change log", Component: ScopeLogScreen },
  ] },
  { title: "Pack-back", entries: [
    { key: "19", mapIds: [19], label: "Pack-back options", Component: ReturnOptionsScreen },
    { key: "20", mapIds: [20], label: "Return checklist", Component: ReturnScanScreen },
    { key: "16", mapIds: [16], label: "Satisfaction certificate", Component: SatisfactionScreen },
  ] },
  { title: "Billing & packages", entries: [
    { key: "4", mapIds: [4], label: "Both totals", Component: BothTotalsScreen },
    { key: "37", mapIds: [37], label: "Rate card", Component: RateCardScreen },
    { key: "34", mapIds: [34], label: "Rules profiles", Component: ProfilesScreen },
    { key: "15", mapIds: [15], label: "Payment follow-up", Component: FollowUpScreen },
    { key: "3", mapIds: [3], label: "Carrier questions", Component: CarrierQaScreen },
    { key: "11", mapIds: [11], label: "Carrier package", Component: PackageScreen },
    { key: "12", mapIds: [12], label: "Proof of Loss exhibits", Component: ProofOfLossScreen },
    { key: "25", mapIds: [25], label: "NFIP contents", Component: NfipScreen },
  ] },
  { title: "Portals", entries: [
    { key: "13", mapIds: [13, 14, 17], label: "Live links", Component: LiveLinksScreen },
    { key: "18", mapIds: [18], label: "Upload review queue", Component: UploadQueueScreen },
  ] },
  { title: "Company admin", entries: [
    { key: "30", mapIds: [30], label: "Companies & signup", Component: SignupScreen },
    { key: "31", mapIds: [31], label: "Subscription", Component: BillingScreen },
    { key: "32", mapIds: [32], label: "Users & roles", Component: UsersScreen },
    { key: "36", mapIds: [36], label: "Sender setup", Component: SenderScreen },
    { key: "35", mapIds: [35], label: "Legal hold", Component: LegalHoldScreen },
    { key: "39", mapIds: [39], label: "Cancellation & export", Component: LeavingScreen },
    { key: "40", mapIds: [40], label: "Support", Component: SupportScreen },
  ] },
  { title: "Program modules", entries: [
    { key: "26", mapIds: [26], label: "FEMA IHP file", Component: FemaScreen },
    { key: "41", mapIds: [41], label: "SBA loan support", Component: SbaScreen },
    { key: "27", mapIds: [27], label: "Preservation log", Component: PreservationScreen },
    { key: "28", mapIds: [28], label: "Campus mode", Component: CampusScreen },
    { key: "29", mapIds: [29], label: "Government mode", Component: GovernmentScreen },
  ] },
];

/** Map screens already covered by the seven hackathon screens. */
export const HACKATHON_MAP: { id: number; name: string; screen: HackathonScreen }[] = [
  { id: 6, name: "Human review queue", screen: "Review" },
  { id: 21, name: "Adjuster packet / exports", screen: "Export" },
  { id: 22, name: "How this job was processed", screen: "Trace" },
  { id: 23, name: "Capture & bulk add", screen: "Run" },
  { id: 24, name: "Customer & Claim", screen: "Customer & Claim" },
  { id: 16, name: "Pack-back stages", screen: "Pack" },
];

export const MAP_NAMES: Record<number, string> = {
  1: "Work Authorization signing", 2: "Payment-instructions package", 3: "Carrier questions", 4: "Invoice · both totals", 5: "Outside inspection",
  6: "Human review queue", 7: "Non-salvageable gate", 8: "Storage since date of loss", 9: "Scope-change log", 10: "Crew proof of purchase",
  11: "Carrier or program package", 12: "Proof of Loss exhibits", 13: "Adjuster live portal", 14: "Customer live portal", 15: "Payment follow-up",
  16: "Return and completion", 17: "Upload for the adjuster", 18: "Tenant review queue", 19: "Pack-back options", 20: "Return checklist",
  21: "Adjuster packet", 22: "How this job was processed", 23: "Capture & Bulk Add", 24: "Project home", 25: "SFIP contents inventory",
  26: "FEMA IHP personal-property file", 27: "Investor personal-property log", 28: "College tenant mode", 29: "Government tenant mode", 30: "Tenant signup",
  31: "Subscription and billing", 32: "Users and roles", 33: "Direct Pay signing", 34: "Rules-profile admin", 35: "Legal hold and retention",
  36: "Sender setup", 37: "Company rate card", 38: "Possible resulting damage", 39: "Cancellation and export", 40: "Support and incident contact",
  41: "SBA personal-property loan support",
};

export function mapCoverage(): MapRow[] {
  const rows: MapRow[] = [];
  for (let id = 1; id <= 41; id++) {
    const launch = SECTIONS.flatMap((s) => s.entries.map((e) => ({ s, e }))).find(({ e }) => e.mapIds.includes(id));
    const hack = HACKATHON_MAP.find((h) => h.id === id);
    if (launch) rows.push({ id, name: MAP_NAMES[id], where: `${launch.s.title} › ${launch.e.label}${hack ? ` (+ ${hack.screen})` : ""}`, target: launch.e.key });
    else if (hack) rows.push({ id, name: MAP_NAMES[id], where: `Hackathon screen › ${hack.screen}`, target: `hackathon:${hack.screen}` });
    else rows.push({ id, name: MAP_NAMES[id], where: "missing", target: "" });
  }
  return rows;
}
