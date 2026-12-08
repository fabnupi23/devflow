import { Link } from "react-router";
import { useDashboard } from "../api/queries";
import { STATUS_LABEL } from "../api/types";
import { useAuth } from "../auth/useAuth";
import { ErrorNotice, PriorityBadge, ProgressBar, Spinner } from "../components/ui";
import { formatDate } from "../lib/format";

export function DashboardPage() {
  const { state } = useAuth();
  const { data, error, isPending, refetch } = useDashboard();

  if (isPending) return <Spinner />;
  if (error) return <ErrorNotice error={error} onRetry={() => void refetch()} />;

  const firstName = state.user?.name.split(" ")[0] ?? "";
  const stats = [
    { label: "Open tasks", value: data.stats.open },
    { label: "Overdue", value: data.stats.overdue, tone: data.stats.overdue > 0 ? "danger" : "" },
    { label: "Due in 7 days", value: data.stats.dueSoon },
    { label: "Completed this week", value: data.stats.completedThisWeek, tone: "success" },
  ];

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Hello, {firstName}</h1>
          <p className="muted">Here is what is on your plate.</p>
        </div>
      </header>

      <section className="stat-grid" aria-label="My statistics">
        {stats.map((stat) => (
          <div key={stat.label} className={`stat-tile ${stat.tone ?? ""}`}>
            <span className="stat-value">{stat.value}</span>
            <span className="stat-label">{stat.label}</span>
          </div>
        ))}
      </section>

      <div className="two-columns">
        <section className="panel" aria-labelledby="my-tasks">
          <h2 id="my-tasks">My open tasks</h2>
          {data.myTasks.length === 0 ? (
            <p className="empty">Nothing assigned to you. Enjoy the calm.</p>
          ) : (
            <ul className="task-list">
              {data.myTasks.map((task) => (
                <li key={task.id}>
                  <Link to={`/projects/${task.project.id}?task=${task.id}`} className="task-row">
                    <span className="task-key">{task.key}</span>
                    <span className="task-row-title">{task.title}</span>
                    <span className="chip">{STATUS_LABEL[task.status]}</span>
                    <PriorityBadge priority={task.priority} />
                    <span className={task.overdue ? "due overdue" : "due"}>
                      {task.dueDate ? formatDate(task.dueDate) : "No due date"}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel" aria-labelledby="my-projects">
          <h2 id="my-projects">Projects</h2>
          {data.projects.length === 0 ? (
            <p className="empty">
              No projects yet. <Link to="/projects">Create your first project</Link>.
            </p>
          ) : (
            <ul className="project-progress-list">
              {data.projects.map((project) => (
                <li key={project.id}>
                  <Link to={`/projects/${project.id}`}>
                    <strong>{project.name}</strong> <span className="task-key">{project.key}</span>
                  </Link>
                  <ProgressBar value={project.progress} label={`${project.name} progress`} />
                  <span className="muted small">
                    {project.doneCount} of {project.taskCount} done · {project.progress}%
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
