import type { Status, Task } from "../api/types";

export type Columns = Record<Status, string[]>;

export interface BoardFilters {
  q: string;
  assignee: string; // "all" | "me" | "none" | user id
  priority: string; // "all" | Priority
}

export function matchesFilters(task: Task, filters: BoardFilters, userId: string): boolean {
  if (filters.q && !task.title.toLowerCase().includes(filters.q.trim().toLowerCase())) return false;
  if (filters.priority !== "all" && task.priority !== filters.priority) return false;
  if (filters.assignee === "me") return task.assignee?.id === userId;
  if (filters.assignee === "none") return task.assignee === null;
  if (filters.assignee !== "all") return task.assignee?.id === filters.assignee;
  return true;
}

export function groupByStatus(tasks: Task[]): Columns {
  const columns: Columns = { TODO: [], IN_PROGRESS: [], IN_REVIEW: [], DONE: [] };
  for (const task of [...tasks].sort((a, b) => a.position - b.position)) {
    columns[task.status].push(task.id);
  }
  return columns;
}
