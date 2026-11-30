import { createContext, useContext } from "react";
import type { Member } from "./launch/logic/admin.ts";

export interface WorkspaceSession {
  email: string;
  name: string;
  role: Member["role"];
  company_id: string;
}

export const SessionContext = createContext<WorkspaceSession | null>(null);
export const useWorkspaceSession = () => useContext(SessionContext);
