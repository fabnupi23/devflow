import {
  DndContext,
  type DragEndEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { ApiError, errorMessage } from "../api/client";
import { useMoveTask, useTasks } from "../api/queries";
import {
  PRIORITIES,
  PRIORITY_LABEL,
  STATUSES,
  STATUS_LABEL,
  type Status,
  type Task,
} from "../api/types";
import { useAuth } from "../auth/useAuth";
import { Avatar, ErrorNotice, PriorityBadge, Spinner } from "../components/ui";
import { formatDate } from "../lib/format";
import { type BoardFilters, type Columns, groupByStatus, matchesFilters } from "../lib/board";
import { useProjectContext } from "./project-context";
import { CreateTaskModal, TaskDrawer } from "./TaskDrawer";

const isOverdue = (task: Task) =>
  task.status !== "DONE" &&
  task.dueDate !== null &&
  task.dueDate < new Date().toISOString().slice(0, 10);

export function BoardPage() {
  const { project, canEdit } = useProjectContext();
  const { state } = useAuth();
  const userId = state.user?.id ?? "";
  const { data: tasks, error, isPending, refetch } = useTasks(project.id);
  const move = useMoveTask(project.id);
  const [searchParams, setSearchParams] = useSearchParams();
  const openTaskId = searchParams.get("task");
  const [creatingIn, setCreatingIn] = useState<Status | null>(null);
  const [filters, setFilters] = useState<BoardFilters>({ q: "", assignee: "all", priority: "all" });
  const [dragColumns, setDragColumns] = useState<Columns | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);

  const filtersActive =
    filters.q !== "" || filters.assignee !== "all" || filters.priority !== "all";
  // Reordering a filtered view would be ambiguous (hidden cards keep their places), so
  // drag-and-drop is only enabled on the full board.
  const canDrag = canEdit && !filtersActive;

  const byId = useMemo(() => new Map((tasks ?? []).map((t) => [t.id, t])), [tasks]);
  const visible = useMemo(
    () => (tasks ?? []).filter((t) => matchesFilters(t, filters, userId)),
    [tasks, filters, userId],
  );
  const columns = dragColumns ?? groupByStatus(visible);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const containerOf = (id: string, cols: Columns): Status | undefined =>
    (STATUSES as readonly string[]).includes(id)
      ? (id as Status)
      : STATUSES.find((status) => cols[status].includes(id));

  const onDragStart = ({ active }: DragStartEvent) => {
    setActiveId(String(active.id));
    setDragColumns(groupByStatus(visible));
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over || !dragColumns) return;
    const from = containerOf(String(active.id), dragColumns);
    const to = containerOf(String(over.id), dragColumns);
    if (!from || !to || from === to) return;
    setDragColumns((current) => {
      if (!current) return current;
      const target = current[to];
      const overIndex = target.indexOf(String(over.id));
      const index = overIndex === -1 ? target.length : overIndex;
      return {
        ...current,
        [from]: current[from].filter((id) => id !== active.id),
        [to]: [...target.slice(0, index), String(active.id), ...target.slice(index)],
      };
    });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const task = byId.get(String(active.id));
    let finalColumns = dragColumns;
    setActiveId(null);
    setDragColumns(null);
    if (!task || !over || !finalColumns) return;

    const status = containerOf(String(active.id), finalColumns);
    if (!status) return;
    const overStatus = containerOf(String(over.id), finalColumns);
    if (overStatus === status && over.id !== active.id && !STATUSES.includes(over.id as Status)) {
      const ids = finalColumns[status];
      finalColumns = {
        ...finalColumns,
        [status]: arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))),
      };
    }
    const index = finalColumns[status].indexOf(String(active.id));
    const original = groupByStatus(visible)[task.status].indexOf(task.id);
    if (status === task.status && index === original) return;
    move.mutate({ task, status, index });
  };

  if (isPending) return <Spinner />;
  if (error) return <ErrorNotice error={error} onRetry={() => void refetch()} />;

  const activeTask = activeId ? byId.get(activeId) : undefined;

  return (
    <>
      <div className="board-toolbar">
        <input
          type="search"
          placeholder="Search tasks"
          aria-label="Search tasks"
          value={filters.q}
          onChange={(e) => setFilters({ ...filters, q: e.target.value })}
        />
        <select
          aria-label="Filter by assignee"
          value={filters.assignee}
          onChange={(e) => setFilters({ ...filters, assignee: e.target.value })}
        >
          <option value="all">Everyone</option>
          <option value="me">Assigned to me</option>
          <option value="none">Unassigned</option>
          {project.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by priority"
          value={filters.priority}
          onChange={(e) => setFilters({ ...filters, priority: e.target.value })}
        >
          <option value="all">Any priority</option>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABEL[p]}
            </option>
          ))}
        </select>
        {filtersActive && (
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => setFilters({ q: "", assignee: "all", priority: "all" })}
          >
            Clear filters
          </button>
        )}
        <span className="muted small toolbar-hint">
          {filtersActive && canEdit
            ? "Clear filters to reorder cards."
            : canEdit
              ? "Drag cards to change status or order."
              : "Read-only board."}
        </span>
        {canEdit && (
          <button type="button" className="btn btn-primary" onClick={() => setCreatingIn("TODO")}>
            New task
          </button>
        )}
      </div>

      {move.error && (
        <div className="notice notice-warning" role="alert">
          {move.error instanceof ApiError && move.error.isConflict
            ? "Someone else changed that task. The board has been refreshed."
            : errorMessage(move.error)}
        </div>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          setActiveId(null);
          setDragColumns(null);
        }}
      >
        <div className="board">
          {STATUSES.map((status) => (
            <BoardColumn
              key={status}
              status={status}
              tasks={columns[status].map((id) => byId.get(id)).filter((t): t is Task => !!t)}
              canDrag={canDrag}
              onAdd={canEdit ? () => setCreatingIn(status) : undefined}
              onOpen={(id) => setSearchParams({ task: id })}
            />
          ))}
        </div>
        <DragOverlay>{activeTask ? <TaskCard task={activeTask} overlay /> : null}</DragOverlay>
      </DndContext>

      {creatingIn && <CreateTaskModal status={creatingIn} onClose={() => setCreatingIn(null)} />}
      {openTaskId && (
        <TaskDrawer
          taskId={openTaskId}
          onClose={() => {
            searchParams.delete("task");
            setSearchParams(searchParams);
          }}
        />
      )}
    </>
  );
}

function BoardColumn({
  status,
  tasks,
  canDrag,
  onAdd,
  onOpen,
}: {
  status: Status;
  tasks: Task[];
  canDrag: boolean;
  onAdd?: () => void;
  onOpen: (id: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status, disabled: !canDrag });
  return (
    <section
      className={`column column-${status.toLowerCase()} ${isOver ? "column-over" : ""}`}
      aria-labelledby={`col-${status}`}
    >
      <header className="column-header">
        <h2 id={`col-${status}`}>{STATUS_LABEL[status]}</h2>
        <span className="count" aria-label={`${tasks.length} tasks`}>
          {tasks.length}
        </span>
        {onAdd && (
          <button
            type="button"
            className="icon-btn"
            aria-label={`Add task to ${STATUS_LABEL[status]}`}
            onClick={onAdd}
          >
            +
          </button>
        )}
      </header>
      <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className="column-cards" data-testid={`column-${status}`}>
          {tasks.map((task) => (
            <SortableCard key={task.id} task={task} disabled={!canDrag} onOpen={onOpen} />
          ))}
          {tasks.length === 0 && <li className="column-empty">No tasks</li>}
        </ul>
      </SortableContext>
    </section>
  );
}

function SortableCard({
  task,
  disabled,
  onOpen,
}: {
  task: Task;
  disabled: boolean;
  onOpen: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    disabled,
  });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={isDragging ? "card-placeholder" : undefined}
      // When sorting is disabled (viewers, filtered board) the card is still a working button
      // that opens the task, so it must not be announced as disabled.
      {...(disabled ? { role: "button", tabIndex: 0 } : attributes)}
      {...(disabled ? {} : listeners)}
      aria-roledescription={disabled ? undefined : "draggable task"}
      onClick={() => onOpen(task.id)}
      onKeyDown={(event) => {
        // Enter opens the task; space (and arrows) are handled by the drag sensor.
        if (event.key === "Enter") onOpen(task.id);
        else listeners?.onKeyDown?.(event);
      }}
    >
      <TaskCard task={task} />
    </li>
  );
}

export function TaskCard({ task, overlay = false }: { task: Task; overlay?: boolean }) {
  return (
    <article
      className={overlay ? "card card-overlay" : "card"}
      aria-label={`${task.key} ${task.title}`}
    >
      <div className="card-top">
        <span className="task-key">{task.key}</span>
        <PriorityBadge priority={task.priority} />
      </div>
      <p className="card-title">{task.title}</p>
      <div className="card-meta">
        {task.dueDate && (
          <span className={isOverdue(task) ? "due overdue" : "due"}>
            {isOverdue(task) ? "Overdue · " : ""}
            {formatDate(task.dueDate)}
          </span>
        )}
        {task.commentCount > 0 && (
          <span className="muted small" aria-label={`${task.commentCount} comments`}>
            💬 {task.commentCount}
          </span>
        )}
        <span className="card-assignee">
          <Avatar person={task.assignee} size={22} />
        </span>
      </div>
    </article>
  );
}
