import { describe, expect, it } from "vitest";
import { reorder } from "../api/queries";
import type { Activity, Task } from "../api/types";
import { groupByStatus, matchesFilters } from "./board";
import { describeActivity, formatDate, formatHours, timeAgo } from "./format";
import { grantableRoles } from "./roles";

const task = (over: Partial<Task>): Task => ({
  id: "t",
  key: "WEB-1",
  number: 1,
  projectId: "p",
  title: "Task",
  description: "",
  status: "TODO",
  priority: "MEDIUM",
  position: 1024,
  dueDate: null,
  version: 1,
  assignee: null,
  reporter: { id: "u1", name: "Ada" },
  commentCount: 0,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  completedAt: null,
  ...over,
});

describe("board helpers", () => {
  const tasks = [
    task({ id: "a", title: "Fix login", position: 2048 }),
    task({
      id: "b",
      title: "Docs",
      position: 1024,
      priority: "LOW",
      assignee: { id: "me", name: "Me" },
    }),
    task({ id: "c", title: "Ship", status: "DONE", assignee: { id: "x", name: "X" } }),
  ];
  const all = { q: "", assignee: "all", priority: "all" };

  it("groups tasks by status in position order", () => {
    expect(groupByStatus(tasks)).toEqual({
      TODO: ["b", "a"],
      IN_PROGRESS: [],
      IN_REVIEW: [],
      DONE: ["c"],
    });
  });

  it("filters by text, priority and assignee", () => {
    const ids = (filters: typeof all) =>
      tasks.filter((t) => matchesFilters(t, filters, "me")).map((t) => t.id);
    expect(ids(all)).toEqual(["a", "b", "c"]);
    expect(ids({ ...all, q: " LOGIN " })).toEqual(["a"]);
    expect(ids({ ...all, priority: "LOW" })).toEqual(["b"]);
    expect(ids({ ...all, assignee: "me" })).toEqual(["b"]);
    expect(ids({ ...all, assignee: "none" })).toEqual(["a"]);
    expect(ids({ ...all, assignee: "x" })).toEqual(["c"]);
  });

  it("reorders optimistically within and across columns", () => {
    const moved = reorder(tasks, "a", "TODO", 0);
    expect(groupByStatus(moved).TODO).toEqual(["a", "b"]);
    const across = reorder(tasks, "a", "DONE", 5);
    expect(groupByStatus(across)).toMatchObject({ TODO: ["b"], DONE: ["c", "a"] });
    expect(reorder(tasks, "missing", "DONE", 0)).toBe(tasks);
  });
});

describe("formatting", () => {
  it("formats hours and dates", () => {
    expect(formatHours(null)).toBe("—");
    expect(formatHours(5.4)).toBe("5 h");
    expect(formatHours(72)).toBe("3.0 d");
    expect(formatDate(null)).toBe("—");
    expect(formatDate("2026-12-31")).toMatch(/2026/);
  });

  it("describes relative times", () => {
    const now = Date.parse("2026-12-08T12:00:00Z");
    expect(timeAgo("2026-12-08T11:59:30Z", now)).toBe("just now");
    expect(timeAgo("2026-12-08T11:30:00Z", now)).toBe("30 min ago");
    expect(timeAgo("2026-12-08T07:00:00Z", now)).toBe("5 h ago");
    expect(timeAgo("2026-12-07T12:00:00Z", now)).toBe("yesterday");
    expect(timeAgo("2026-12-01T12:00:00Z", now)).toBe("7 days ago");
  });

  it("describes every activity type", () => {
    const entry = (type: Activity["type"], fromValue: string | null, toValue: string | null) =>
      describeActivity({
        id: "1",
        type,
        fromValue,
        toValue,
        actor: { id: "a", name: "A" },
        createdAt: "",
      });
    expect(entry("CREATED", null, "x")).toBe("created the task");
    expect(entry("UPDATED", null, "title, due date")).toBe("edited the title, due date");
    expect(entry("UPDATED", null, null)).toBe("edited the task");
    expect(entry("STATUS_CHANGED", "TODO", "IN_REVIEW")).toBe("moved it from To do to In review");
    expect(entry("PRIORITY_CHANGED", "LOW", "URGENT")).toBe("changed priority from Low to Urgent");
    expect(entry("ASSIGNED", null, "Grace")).toBe("assigned it to Grace");
    expect(entry("ASSIGNED", "Grace", null)).toBe("unassigned it");
    expect(entry("COMMENTED", null, null)).toBe("commented");
  });
});

describe("roles", () => {
  it("only offers roles below the actor's own", () => {
    expect(grantableRoles("OWNER")).toEqual(["ADMIN", "MEMBER", "VIEWER"]);
    expect(grantableRoles("ADMIN")).toEqual(["MEMBER", "VIEWER"]);
    expect(grantableRoles("MEMBER")).toEqual(["VIEWER"]);
    expect(grantableRoles("VIEWER")).toEqual([]);
  });
});
