export const STATUSES = ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"] as const;
export const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export const ROLES = ["OWNER", "ADMIN", "MEMBER", "VIEWER"] as const;

export type Status = (typeof STATUSES)[number];
export type Priority = (typeof PRIORITIES)[number];
export type Role = (typeof ROLES)[number];

export const STATUS_LABEL: Record<Status, string> = {
  TODO: "To do",
  IN_PROGRESS: "In progress",
  IN_REVIEW: "In review",
  DONE: "Done",
};
export const PRIORITY_LABEL: Record<Priority, string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  URGENT: "Urgent",
};

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface Session {
  user: User;
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
}

export interface Person {
  id: string;
  name: string;
}

export interface ProjectSummary {
  id: string;
  key: string;
  name: string;
  description: string;
  archived: boolean;
  role: Role;
  taskCount: number;
  doneCount: number;
  progress: number;
  createdAt: string;
}

export interface Member extends Person {
  email: string;
  role: Role;
  joinedAt: string;
}

export interface ProjectDetail {
  id: string;
  key: string;
  name: string;
  description: string;
  archived: boolean;
  role: Role;
  members: Member[];
  createdAt: string;
  updatedAt: string;
}

export interface Task {
  id: string;
  key: string;
  number: number;
  projectId: string;
  title: string;
  description: string;
  status: Status;
  priority: Priority;
  position: number;
  dueDate: string | null;
  version: number;
  assignee: Person | null;
  reporter: Person;
  commentCount: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface Comment {
  id: string;
  body: string;
  author: Person;
  createdAt: string;
}

export interface Activity {
  id: string;
  type: "CREATED" | "UPDATED" | "STATUS_CHANGED" | "ASSIGNED" | "PRIORITY_CHANGED" | "COMMENTED";
  fromValue: string | null;
  toValue: string | null;
  actor: Person;
  createdAt: string;
}

export interface TaskDetail extends Task {
  role: Role;
  comments: Comment[];
  activity: Activity[];
}

export interface ProjectReport {
  generatedAt: string;
  totals: { total: number; done: number; open: number; overdue: number; progress: number };
  byStatus: Record<Status, number>;
  openByPriority: Record<Priority, number>;
  workload: { assignee: Person | null; open: number; done: number }[];
  throughput: { week: string; completed: number }[];
  cycleTime: {
    windowDays: number;
    samples: number;
    averageHours: number | null;
    medianHours: number | null;
  };
}

export interface DashboardTask {
  id: string;
  key: string;
  title: string;
  status: Status;
  priority: Priority;
  dueDate: string | null;
  overdue: boolean;
  project: { id: string; key: string; name: string };
}

export interface Dashboard {
  generatedAt: string;
  stats: { open: number; overdue: number; dueSoon: number; completedThisWeek: number };
  myTasks: DashboardTask[];
  projects: ProjectSummary[];
}

export interface TaskInput {
  title: string;
  description: string;
  status: Status;
  priority: Priority;
  assigneeId: string | null;
  dueDate: string | null;
}
