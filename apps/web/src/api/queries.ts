import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "./context";
import type {
  Comment,
  Dashboard,
  Member,
  ProjectDetail,
  ProjectReport,
  ProjectSummary,
  Role,
  Status,
  Task,
  TaskDetail,
  TaskInput,
} from "./types";

export const keys = {
  dashboard: ["dashboard"] as const,
  projects: (archived: boolean) => ["projects", { archived }] as const,
  project: (id: string) => ["project", id] as const,
  tasks: (projectId: string) => ["tasks", projectId] as const,
  task: (id: string) => ["task", id] as const,
  report: (projectId: string) => ["report", projectId] as const,
};

// ------------------------------------------------------------------- queries
export function useDashboard() {
  const api = useApi();
  return useQuery({ queryKey: keys.dashboard, queryFn: () => api.get<Dashboard>("/dashboard") });
}

export function useProjects(archived = false) {
  const api = useApi();
  return useQuery({
    queryKey: keys.projects(archived),
    queryFn: () => api.get<ProjectSummary[]>(`/projects?archived=${archived}`),
  });
}

export function useProject(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.project(id),
    queryFn: () => api.get<ProjectDetail>(`/projects/${id}`),
  });
}

export function useTasks(projectId: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.tasks(projectId),
    queryFn: () => api.get<Task[]>(`/projects/${projectId}/tasks`),
  });
}

export function useTask(id: string | null) {
  const api = useApi();
  return useQuery({
    queryKey: keys.task(id ?? "none"),
    queryFn: () => api.get<TaskDetail>(`/tasks/${id}`),
    enabled: id !== null,
  });
}

export function useReport(projectId: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.report(projectId),
    queryFn: () => api.get<ProjectReport>(`/projects/${projectId}/report`),
  });
}

// ----------------------------------------------------------------- mutations
/** Invalidates everything derived from a project's tasks. */
function useInvalidateProject() {
  const client = useQueryClient();
  return (projectId: string, taskId?: string) =>
    Promise.all([
      client.invalidateQueries({ queryKey: keys.tasks(projectId) }),
      client.invalidateQueries({ queryKey: keys.report(projectId) }),
      client.invalidateQueries({ queryKey: keys.dashboard }),
      client.invalidateQueries({ queryKey: ["projects"] }),
      taskId ? client.invalidateQueries({ queryKey: keys.task(taskId) }) : undefined,
    ]);
}

export function useCreateProject() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { key: string; name: string; description: string }) =>
      api.post<ProjectSummary>("/projects", input),
    onSuccess: () => client.invalidateQueries({ queryKey: ["projects"] }),
  });
}

export function useUpdateProject(projectId: string) {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { name?: string; description?: string; archived?: boolean }) =>
      api.patch<ProjectDetail>(`/projects/${projectId}`, input),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: keys.project(projectId) }),
        client.invalidateQueries({ queryKey: ["projects"] }),
        client.invalidateQueries({ queryKey: keys.dashboard }),
      ]),
  });
}

export function useDeleteProject() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) => api.delete(`/projects/${projectId}`),
    onSuccess: () => client.invalidateQueries(),
  });
}

export function useMemberMutations(projectId: string) {
  const api = useApi();
  const client = useQueryClient();
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: keys.project(projectId) }),
      client.invalidateQueries({ queryKey: keys.tasks(projectId) }),
    ]);
  return {
    add: useMutation({
      mutationFn: (input: { email: string; role: Exclude<Role, "OWNER"> }) =>
        api.post<Member>(`/projects/${projectId}/members`, input),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: ({ userId, role }: { userId: string; role: Exclude<Role, "OWNER"> }) =>
        api.patch<Member>(`/projects/${projectId}/members/${userId}`, { role }),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (userId: string) => api.delete(`/projects/${projectId}/members/${userId}`),
      onSuccess: refresh,
    }),
  };
}

export function useCreateTask(projectId: string) {
  const api = useApi();
  const invalidate = useInvalidateProject();
  return useMutation({
    mutationFn: (input: TaskInput) => api.post<Task>(`/projects/${projectId}/tasks`, input),
    onSuccess: () => invalidate(projectId),
  });
}

export function useUpdateTask(projectId: string) {
  const api = useApi();
  const invalidate = useInvalidateProject();
  return useMutation({
    mutationFn: ({ id, ...input }: Partial<TaskInput> & { id: string; version: number }) =>
      api.patch<Task>(`/tasks/${id}`, input),
    // After a failure the open task is not refetched: the editor keeps the user's unsaved
    // changes and offers to load the latest version explicitly.
    onSettled: (_data, error, input) => invalidate(projectId, error ? undefined : input.id),
  });
}

export interface MoveInput {
  task: Task;
  status: Status;
  index: number;
}

/** Drag-and-drop move with an optimistic board update; the server decides the final order. */
export function useMoveTask(projectId: string) {
  const api = useApi();
  const client = useQueryClient();
  const invalidate = useInvalidateProject();
  return useMutation({
    mutationFn: ({ task, status, index }: MoveInput) =>
      api.post<Task>(`/tasks/${task.id}/move`, { version: task.version, status, index }),
    onMutate: async ({ task, status, index }: MoveInput) => {
      await client.cancelQueries({ queryKey: keys.tasks(projectId) });
      const previous = client.getQueryData<Task[]>(keys.tasks(projectId));
      if (previous) {
        client.setQueryData(keys.tasks(projectId), reorder(previous, task.id, status, index));
      }
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) client.setQueryData(keys.tasks(projectId), context.previous);
    },
    onSettled: (_data, _error, input) => invalidate(projectId, input.task.id),
  });
}

/** Moves a task to `index` within `status` and renumbers positions locally (display only). */
export function reorder(tasks: Task[], taskId: string, status: Status, index: number): Task[] {
  const moving = tasks.find((t) => t.id === taskId);
  if (!moving) return tasks;
  const column = tasks
    .filter((t) => t.status === status && t.id !== taskId)
    .sort((a, b) => a.position - b.position);
  column.splice(Math.max(0, Math.min(index, column.length)), 0, { ...moving, status });
  const positions = new Map(column.map((t, i) => [t.id, (i + 1) * 1024]));
  return tasks.map((t) =>
    positions.has(t.id)
      ? { ...(t.id === taskId ? { ...t, status } : t), position: positions.get(t.id) as number }
      : t,
  );
}

export function useDeleteTask(projectId: string) {
  const api = useApi();
  const invalidate = useInvalidateProject();
  return useMutation({
    mutationFn: (taskId: string) => api.delete(`/tasks/${taskId}`),
    onSuccess: () => invalidate(projectId),
  });
}

export function useCommentMutations(projectId: string, taskId: string) {
  const api = useApi();
  const invalidate = useInvalidateProject();
  return {
    add: useMutation({
      mutationFn: (body: string) => api.post<Comment>(`/tasks/${taskId}/comments`, { body }),
      onSuccess: () => invalidate(projectId, taskId),
    }),
    remove: useMutation({
      mutationFn: (commentId: string) => api.delete(`/tasks/${taskId}/comments/${commentId}`),
      onSuccess: () => invalidate(projectId, taskId),
    }),
  };
}
