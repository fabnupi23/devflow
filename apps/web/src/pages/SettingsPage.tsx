import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import { errorMessage } from "../api/client";
import { useDeleteProject, useMemberMutations, useUpdateProject } from "../api/queries";
import type { Member } from "../api/types";
import { type Grantable, RANK, grantableRoles } from "../lib/roles";
import { useAuth } from "../auth/useAuth";
import { Avatar } from "../components/ui";
import { formatDate } from "../lib/format";
import { useProjectContext } from "./project-context";

export function SettingsPage() {
  const { project, isAdmin } = useProjectContext();
  return (
    <div className="settings">
      {isAdmin && <ProjectForm key={project.updatedAt} />}
      <Members />
      {project.role === "OWNER" && <DangerZone />}
    </div>
  );
}

function ProjectForm() {
  const { project } = useProjectContext();
  const update = useUpdateProject(project.id);
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    update.mutate({ name, description });
  };

  return (
    <section className="panel" aria-labelledby="details-title">
      <h2 id="details-title">Project details</h2>
      <form className="form" onSubmit={submit}>
        <label>
          Name
          <input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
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
        {update.error && (
          <p className="form-error" role="alert">
            {errorMessage(update.error)}
          </p>
        )}
        {update.isSuccess && <p className="form-success">Saved.</p>}
        <div className="form-actions">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={
              update.isPending || (name === project.name && description === project.description)
            }
          >
            Save
          </button>
        </div>
      </form>
    </section>
  );
}

function Members() {
  const { project, isAdmin } = useProjectContext();
  const { state } = useAuth();
  const navigate = useNavigate();
  const { add, update, remove } = useMemberMutations(project.id);
  const [email, setEmail] = useState("");
  const grantable = grantableRoles(project.role);
  const [role, setRole] = useState<Grantable>("MEMBER");
  const me = state.user?.id;
  const canManage = (member: Member) => RANK[project.role] > RANK[member.role];
  const mutationError = add.error ?? update.error ?? remove.error;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    add.mutate({ email, role }, { onSuccess: () => setEmail("") });
  };

  return (
    <section className="panel" aria-labelledby="members-title">
      <h2 id="members-title">Members ({project.members.length})</h2>
      <ul className="member-list">
        {project.members.map((member) => (
          <li key={member.id}>
            <Avatar person={member} size={32} />
            <div className="member-info">
              <strong>
                {member.name}
                {member.id === me && " (you)"}
              </strong>
              <span className="muted small">
                {member.email} · joined {formatDate(member.joinedAt)}
              </span>
            </div>
            {canManage(member) && !project.archived ? (
              <select
                aria-label={`Role of ${member.name}`}
                value={member.role}
                onChange={(e) =>
                  update.mutate({ userId: member.id, role: e.target.value as Grantable })
                }
              >
                {[member.role, ...grantable.filter((r) => r !== member.role)].map((r) => (
                  <option key={r} value={r}>
                    {r.toLowerCase()}
                  </option>
                ))}
              </select>
            ) : (
              <span className="chip chip-role">{member.role.toLowerCase()}</span>
            )}
            {member.role !== "OWNER" && (canManage(member) || member.id === me) && (
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => {
                  const leaving = member.id === me;
                  const question = leaving
                    ? `Leave ${project.name}? Your open tasks will be unassigned.`
                    : `Remove ${member.name}? Their open tasks will be unassigned.`;
                  if (!window.confirm(question)) return;
                  remove.mutate(member.id, {
                    onSuccess: () => {
                      if (leaving) void navigate("/projects");
                    },
                  });
                }}
              >
                {member.id === me ? "Leave" : "Remove"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {mutationError && (
        <p className="form-error" role="alert">
          {errorMessage(mutationError)}
        </p>
      )}
      {isAdmin && !project.archived && (
        <form className="inline-form" onSubmit={submit}>
          <label className="grow">
            Add a member by email
            <input
              type="email"
              required
              placeholder="teammate@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label>
            Role
            <select value={role} onChange={(e) => setRole(e.target.value as Grantable)}>
              {grantable.map((r) => (
                <option key={r} value={r}>
                  {r.toLowerCase()}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn btn-primary" disabled={add.isPending}>
            Add
          </button>
        </form>
      )}
      <p className="muted small">
        Owners manage everything · admins manage members and viewers · members edit tasks · viewers
        read only.
      </p>
    </section>
  );
}

function DangerZone() {
  const { project } = useProjectContext();
  const navigate = useNavigate();
  const update = useUpdateProject(project.id);
  const remove = useDeleteProject();
  const error = update.error ?? remove.error;
  return (
    <section className="panel danger-zone" aria-labelledby="danger-title">
      <h2 id="danger-title">Danger zone</h2>
      <div className="danger-row">
        <div>
          <strong>{project.archived ? "Restore project" : "Archive project"}</strong>
          <p className="muted small">
            {project.archived
              ? "Make the project editable again."
              : "Archived projects are read-only and hidden from the dashboard."}
          </p>
        </div>
        <button
          type="button"
          className="btn"
          disabled={update.isPending}
          onClick={() => update.mutate({ archived: !project.archived })}
        >
          {project.archived ? "Restore" : "Archive"}
        </button>
      </div>
      <div className="danger-row">
        <div>
          <strong>Delete project</strong>
          <p className="muted small">Permanently deletes the project, its tasks and comments.</p>
        </div>
        <button
          type="button"
          className="btn btn-danger"
          disabled={remove.isPending}
          onClick={() => {
            const typed = window.prompt(`Type ${project.key} to delete this project permanently.`);
            if (typed?.trim().toUpperCase() === project.key) {
              remove.mutate(project.id, { onSuccess: () => void navigate("/projects") });
            }
          }}
        >
          Delete
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {errorMessage(error)}
        </p>
      )}
    </section>
  );
}
