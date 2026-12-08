import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router";
import { errorMessage } from "../api/client";
import { useCreateProject, useProjects } from "../api/queries";
import { ErrorNotice, Modal, ProgressBar, Spinner } from "../components/ui";

export function ProjectsPage() {
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const { data, error, isPending, refetch } = useProjects(showArchived);

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Projects</h1>
          <p className="muted">Projects you are a member of.</p>
        </div>
        <div className="actions">
          <label className="toggle">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            Show archived
          </label>
          <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
            New project
          </button>
        </div>
      </header>

      {isPending && <Spinner />}
      {error && <ErrorNotice error={error} onRetry={() => void refetch()} />}
      {data && data.length === 0 && (
        <p className="empty panel">No projects yet. Create one to start planning work.</p>
      )}
      {data && data.length > 0 && (
        <ul className="project-grid">
          {data.map((project) => (
            <li key={project.id} className="project-card">
              <Link to={`/projects/${project.id}`} className="project-card-link">
                <div className="project-card-head">
                  <span className="task-key">{project.key}</span>
                  {project.archived && <span className="chip">Archived</span>}
                  <span className="chip chip-role">{project.role.toLowerCase()}</span>
                </div>
                <h2>{project.name}</h2>
                <p className="muted clamp">{project.description || "No description."}</p>
                <ProgressBar value={project.progress} label={`${project.name} progress`} />
                <span className="muted small">
                  {project.doneCount}/{project.taskCount} tasks done · {project.progress}%
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {creating && <CreateProjectModal onClose={() => setCreating(false)} />}
    </div>
  );
}

function CreateProjectModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const create = useCreateProject();
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(
      { key, name, description },
      { onSuccess: (project) => void navigate(`/projects/${project.id}`) },
    );
  };

  return (
    <Modal title="New project" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          Name
          <input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Key
          <input
            required
            pattern="[A-Za-z][A-Za-z0-9]{1,9}"
            maxLength={10}
            value={key}
            aria-describedby="key-hint"
            onChange={(e) => setKey(e.target.value.toUpperCase())}
          />
          <small id="key-hint">2–10 letters or digits, used in task ids such as WEB-12.</small>
        </label>
        <label>
          Description
          <textarea
            rows={3}
            maxLength={2000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        {create.error && (
          <p className="form-error" role="alert">
            {errorMessage(create.error)}
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={create.isPending}>
            Create project
          </button>
        </div>
      </form>
    </Modal>
  );
}
