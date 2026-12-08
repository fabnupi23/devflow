import type { Dashboard, ProjectDetail, ProjectReport, Task, TaskDetail } from "../api/types";
import { ada, grace } from "./fake-api";

export const PROJECT_ID = "33333333-3333-4333-8333-333333333333";

export const project = (over: Partial<ProjectDetail> = {}): ProjectDetail => ({
  id: PROJECT_ID,
  key: "WEB",
  name: "Website Relaunch",
  description: "New marketing site",
  archived: false,
  role: "OWNER",
  members: [
    { ...ada, role: "OWNER", joinedAt: "2026-11-01T10:00:00Z" },
    { ...grace, role: "MEMBER", joinedAt: "2026-11-02T10:00:00Z" },
  ],
  createdAt: "2026-11-01T10:00:00Z",
  updatedAt: "2026-11-01T10:00:00Z",
  ...over,
});

let counter = 0;
/** Restarts task numbering (WEB-1, WEB-2...) for the next test. */
export const resetTaskNumbers = () => {
  counter = 0;
};
export const task = (over: Partial<Task> = {}): Task => {
  counter += 1;
  return {
    id: `task-${counter}`,
    key: `WEB-${counter}`,
    number: counter,
    projectId: PROJECT_ID,
    title: `Task ${counter}`,
    description: "",
    status: "TODO",
    priority: "MEDIUM",
    position: counter * 1024,
    dueDate: null,
    version: 1,
    assignee: null,
    reporter: { id: ada.id, name: ada.name },
    commentCount: 0,
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    completedAt: null,
    ...over,
  };
};

export const taskDetail = (base: Task, over: Partial<TaskDetail> = {}): TaskDetail => ({
  ...base,
  role: "OWNER",
  comments: [
    {
      id: "c1",
      body: "Looks good to me",
      author: { id: grace.id, name: grace.name },
      createdAt: "2026-12-02T10:00:00Z",
    },
  ],
  activity: [
    {
      id: "a1",
      type: "CREATED",
      fromValue: null,
      toValue: base.title,
      actor: { id: ada.id, name: ada.name },
      createdAt: "2026-12-01T10:00:00Z",
    },
  ],
  ...over,
});

export const report: ProjectReport = {
  generatedAt: "2026-12-08T12:00:00Z",
  totals: { total: 10, done: 4, open: 6, overdue: 2, progress: 40 },
  byStatus: { TODO: 3, IN_PROGRESS: 2, IN_REVIEW: 1, DONE: 4 },
  openByPriority: { LOW: 1, MEDIUM: 2, HIGH: 2, URGENT: 1 },
  workload: [
    { assignee: { id: grace.id, name: grace.name }, open: 4, done: 1 },
    { assignee: null, open: 2, done: 0 },
    { assignee: { id: ada.id, name: ada.name }, open: 0, done: 3 },
  ],
  throughput: [
    "2026-10-19",
    "2026-10-26",
    "2026-11-02",
    "2026-11-09",
    "2026-11-16",
    "2026-11-23",
    "2026-11-30",
    "2026-12-07",
  ].map((week, i) => ({ week, completed: i % 3 })),
  cycleTime: { windowDays: 30, samples: 4, averageHours: 30.2, medianHours: 26 },
};

export const dashboard = (over: Partial<Dashboard> = {}): Dashboard => ({
  generatedAt: "2026-12-08T12:00:00Z",
  stats: { open: 3, overdue: 1, dueSoon: 1, completedThisWeek: 2 },
  myTasks: [
    {
      id: "task-x",
      key: "WEB-7",
      title: "Fix checkout bug",
      status: "IN_PROGRESS",
      priority: "URGENT",
      dueDate: "2026-12-01",
      overdue: true,
      project: { id: PROJECT_ID, key: "WEB", name: "Website Relaunch" },
    },
  ],
  projects: [
    {
      id: PROJECT_ID,
      key: "WEB",
      name: "Website Relaunch",
      description: "",
      archived: false,
      role: "OWNER",
      taskCount: 10,
      doneCount: 4,
      progress: 40,
      createdAt: "2026-11-01T10:00:00Z",
    },
  ],
  ...over,
});
