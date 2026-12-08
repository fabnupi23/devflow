import { NavLink, Outlet, useParams } from "react-router";
import { useProject } from "../api/queries";
import { ErrorNotice, Spinner } from "../components/ui";
import type { ProjectContext } from "./project-context";

export function ProjectLayout() {
  const { projectId = "" } = useParams();
  const { data: project, error, isPending, refetch } = useProject(projectId);

  if (isPending) return <Spinner />;
  if (error) return <ErrorNotice error={error} onRetry={() => void refetch()} />;

  const isAdmin = project.role === "OWNER" || project.role === "ADMIN";
  const context: ProjectContext = {
    project,
    canEdit: project.role !== "VIEWER" && !project.archived,
    isAdmin,
  };
  const base = `/projects/${project.id}`;

  return (
    <div className="page">
      <header className="page-header project-header">
        <div>
          <p className="eyebrow">
            <span className="task-key">{project.key}</span>
            {project.archived && <span className="chip">Archived · read-only</span>}
          </p>
          <h1>{project.name}</h1>
          {project.description && <p className="muted">{project.description}</p>}
        </div>
        <nav className="tabs" aria-label="Project">
          <NavLink to={base} end>
            Board
          </NavLink>
          <NavLink to={`${base}/report`}>Report</NavLink>
          <NavLink to={`${base}/settings`}>{isAdmin ? "Settings" : "Members"}</NavLink>
        </nav>
      </header>
      <Outlet context={context} />
    </div>
  );
}
