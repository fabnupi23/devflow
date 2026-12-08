import { useOutletContext } from "react-router";
import type { ProjectDetail } from "../api/types";

export interface ProjectContext {
  project: ProjectDetail;
  /** Members and above can change tasks, as long as the project is not archived. */
  canEdit: boolean;
  isAdmin: boolean;
}

export function useProjectContext(): ProjectContext {
  return useOutletContext<ProjectContext>();
}
