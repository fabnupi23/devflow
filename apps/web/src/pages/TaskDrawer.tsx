import { type FormEvent, useState } from "react";
import { ApiError, errorMessage } from "../api/client";
import {
  useCommentMutations,
  useCreateTask,
  useDeleteTask,
  useTask,
  useUpdateTask,
} from "../api/queries";
import {
  PRIORITIES,
  PRIORITY_LABEL,
  STATUSES,
  STATUS_LABEL,
  type Member,
  type Status,
  type TaskDetail,
  type TaskInput,
} from "../api/types";
import { useAuth } from "../auth/useAuth";
import { Avatar, ErrorNotice, Modal, Spinner } from "../components/ui";
import { describeActivity, formatDate, timeAgo } from "../lib/format";
import { useProjectContext } from "./project-context";

function TaskFields({
  value,
  onChange,
  members,
  disabled = false,
}: {
  value: TaskInput;
  onChange: (value: TaskInput) => void;
  members: Member[];
  disabled?: boolean;
}) {
  const set = <K extends keyof TaskInput>(key: K, v: TaskInput[K]) =>
    onChange({ ...value, [key]: v });
  return (
    <fieldset className="task-fields" disabled={disabled}>
      <label>
        Title
        <input
          required
          maxLength={200}
          value={value.title}
          onChange={(e) => set("title", e.target.value)}
        />
      </label>
      <label>
        Description
        <textarea
          rows={5}
          maxLength={10000}
          value={value.description}
          onChange={(e) => set("description", e.target.value)}
        />
      </label>
      <div className="field-row">
        <label>
          Status
          <select value={value.status} onChange={(e) => set("status", e.target.value as Status)}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Priority
          <select
            value={value.priority}
            onChange={(e) => set("priority", e.target.value as TaskInput["priority"])}
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="field-row">
        <label>
          Assignee
          <select
            value={value.assigneeId ?? ""}
            onChange={(e) => set("assigneeId", e.target.value || null)}
          >
            <option value="">Unassigned</option>
            {members
              .filter((m) => m.role !== "VIEWER" || m.id === value.assigneeId)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Due date
          <input
            type="date"
            value={value.dueDate ?? ""}
            onChange={(e) => set("dueDate", e.target.value || null)}
          />
        </label>
      </div>
    </fieldset>
  );
}

export function CreateTaskModal({ status, onClose }: { status: Status; onClose: () => void }) {
  const { project } = useProjectContext();
  const create = useCreateTask(project.id);
  const [value, setValue] = useState<TaskInput>({
    title: "",
    description: "",
    status,
    priority: "MEDIUM",
    assigneeId: null,
    dueDate: null,
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(value, { onSuccess: onClose });
  };

  return (
    <Modal title="New task" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <TaskFields value={value} onChange={setValue} members={project.members} />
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
            Create task
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function TaskDrawer({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const { data: task, error, isPending, refetch } = useTask(taskId);

  return (
    <Modal title={task ? `${task.key} · ${task.title}` : "Task"} onClose={onClose} wide>
      {isPending && <Spinner />}
      {error && <ErrorNotice error={error} onRetry={() => void refetch()} />}
      {/* Re-mount the editor whenever the server version changes, resetting the form. */}
      {task && (
        <TaskEditor
          key={task.version}
          task={task}
          onClose={onClose}
          onReload={() => void refetch()}
        />
      )}
    </Modal>
  );
}

function TaskEditor({
  task,
  onClose,
  onReload,
}: {
  task: TaskDetail;
  onClose: () => void;
  onReload: () => void;
}) {
  const { project, canEdit, isAdmin } = useProjectContext();
  const { state } = useAuth();
  const update = useUpdateTask(project.id);
  const remove = useDeleteTask(project.id);
  const [value, setValue] = useState<TaskInput>({
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    assigneeId: task.assignee?.id ?? null,
    dueDate: task.dueDate,
  });
  const dirty =
    value.title !== task.title ||
    value.description !== task.description ||
    value.status !== task.status ||
    value.priority !== task.priority ||
    value.assigneeId !== (task.assignee?.id ?? null) ||
    value.dueDate !== task.dueDate;
  const conflict = update.error instanceof ApiError && update.error.isConflict;
  const canDelete = canEdit && (isAdmin || task.reporter.id === state.user?.id);

  const save = (event: FormEvent) => {
    event.preventDefault();
    update.mutate({ id: task.id, version: task.version, ...value });
  };

  return (
    <div className="drawer">
      <form className="form drawer-main" onSubmit={save}>
        <TaskFields
          value={value}
          onChange={setValue}
          members={project.members}
          disabled={!canEdit}
        />
        {conflict ? (
          <div className="notice notice-warning" role="alert">
            Someone else changed this task while you were editing.
            <button type="button" className="btn btn-small" onClick={onReload}>
              Load latest version
            </button>
          </div>
        ) : (
          update.error && (
            <p className="form-error" role="alert">
              {errorMessage(update.error)}
            </p>
          )
        )}
        {canEdit && (
          <div className="form-actions">
            {canDelete && (
              <button
                type="button"
                className="btn btn-danger"
                disabled={remove.isPending}
                onClick={() => {
                  if (window.confirm(`Delete ${task.key}? This cannot be undone.`)) {
                    remove.mutate(task.id, { onSuccess: onClose });
                  }
                }}
              >
                Delete
              </button>
            )}
            <span className="spacer" />
            <button type="submit" className="btn btn-primary" disabled={!dirty || update.isPending}>
              {update.isPending ? "Saving…" : "Save changes"}
            </button>
          </div>
        )}
      </form>

      <aside className="drawer-side">
        <dl className="facts">
          <dt>Reporter</dt>
          <dd>
            <Avatar person={task.reporter} size={20} /> {task.reporter.name}
          </dd>
          <dt>Created</dt>
          <dd>{formatDate(task.createdAt)}</dd>
          {task.completedAt && (
            <>
              <dt>Completed</dt>
              <dd>{formatDate(task.completedAt)}</dd>
            </>
          )}
        </dl>
        <Comments task={task} />
        <section aria-labelledby="activity-title">
          <h3 id="activity-title">Activity</h3>
          <ol className="activity">
            {task.activity.map((entry) => (
              <li key={entry.id}>
                <strong>{entry.actor.name}</strong> {describeActivity(entry)}{" "}
                <time className="muted small" dateTime={entry.createdAt}>
                  {timeAgo(entry.createdAt)}
                </time>
              </li>
            ))}
          </ol>
        </section>
      </aside>
    </div>
  );
}

function Comments({ task }: { task: TaskDetail }) {
  const { project, canEdit, isAdmin } = useProjectContext();
  const { state } = useAuth();
  const { add, remove } = useCommentMutations(project.id, task.id);
  const [body, setBody] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    add.mutate(body, { onSuccess: () => setBody("") });
  };

  return (
    <section aria-labelledby="comments-title">
      <h3 id="comments-title">Comments ({task.comments.length})</h3>
      <ul className="comments">
        {task.comments.map((comment) => (
          <li key={comment.id}>
            <div className="comment-head">
              <Avatar person={comment.author} size={20} />
              <strong>{comment.author.name}</strong>
              <time className="muted small" dateTime={comment.createdAt}>
                {timeAgo(comment.createdAt)}
              </time>
              {(comment.author.id === state.user?.id || isAdmin) && (
                <button
                  type="button"
                  className="link-btn"
                  aria-label={`Delete comment by ${comment.author.name}`}
                  onClick={() => remove.mutate(comment.id)}
                >
                  Delete
                </button>
              )}
            </div>
            <p className="comment-body">{comment.body}</p>
          </li>
        ))}
      </ul>
      {canEdit && (
        <form className="comment-form" onSubmit={submit}>
          <label className="sr-only" htmlFor="new-comment">
            Add a comment
          </label>
          <textarea
            id="new-comment"
            rows={2}
            maxLength={5000}
            placeholder="Write a comment…"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          {add.error && (
            <p className="form-error" role="alert">
              {errorMessage(add.error)}
            </p>
          )}
          <button type="submit" className="btn btn-small" disabled={!body.trim() || add.isPending}>
            Comment
          </button>
        </form>
      )}
    </section>
  );
}
