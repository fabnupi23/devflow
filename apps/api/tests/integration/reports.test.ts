import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  type Account,
  type ProjectRef,
  addMember,
  bearer,
  createProject,
  createTask,
  createTestContext,
  signUpAll,
} from "../support/context.js";

// Wednesday 2026-12-09 12:00 UTC: the ISO week started on Monday 2026-12-07.
const NOW = new Date("2026-12-09T12:00:00.000Z");
const ctx = createTestContext({ clock: () => NOW });
const { app } = ctx;
const hoursBefore = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

let owner: Account;
let member: Account;
let outsider: Account;
let project: ProjectRef;

beforeEach(async () => {
  await ctx.reset();
  [owner, member, outsider] = await signUpAll(app, ["owner", "member", "outsider"]);
  project = await createProject(app, owner, "WEB");
  await addMember(app, project, owner, member, "MEMBER");
});
afterAll(() => ctx.close());

/** Creates a task, then pins its timestamps so the report is deterministic. */
async function task(fields: Record<string, unknown>, createdHoursAgo = 0, doneHoursAgo?: number) {
  const created = await createTask(app, project, owner, fields);
  await ctx.prisma.task.update({
    where: { id: created.id },
    data: {
      createdAt: hoursBefore(createdHoursAgo),
      completedAt: doneHoursAgo === undefined ? null : hoursBefore(doneHoursAgo),
    },
  });
  return created;
}

describe("project report", () => {
  it("summarises status, priority, overdue work, workload, throughput and cycle time", async () => {
    await task({
      title: "overdue",
      dueDate: "2026-12-08",
      priority: "HIGH",
      assigneeId: member.id,
    });
    await task({ title: "due today", dueDate: "2026-12-09", assigneeId: member.id });
    await task({ title: "unassigned", status: "IN_PROGRESS", priority: "URGENT" });
    await task(
      { title: "done overdue", status: "DONE", dueDate: "2026-12-01", assigneeId: owner.id },
      30,
      6,
    );
    await task({ title: "done last week", status: "DONE", assigneeId: member.id }, 200, 100);
    await task({ title: "done long ago", status: "DONE", assigneeId: member.id }, 2000, 1500);

    const res = await request(app)
      .get(`/api/v1/projects/${project.id}/report`)
      .set(bearer(member))
      .expect(200);
    const report = res.body;

    expect(report.generatedAt).toBe(NOW.toISOString());
    expect(report.totals).toEqual({ total: 6, done: 3, open: 3, overdue: 1, progress: 50 });
    expect(report.byStatus).toEqual({ TODO: 2, IN_PROGRESS: 1, IN_REVIEW: 0, DONE: 3 });
    expect(report.openByPriority).toEqual({ LOW: 0, MEDIUM: 1, HIGH: 1, URGENT: 1 });
    expect(report.workload).toEqual([
      { assignee: { id: member.id, name: "member" }, open: 2, done: 2 },
      { assignee: null, open: 1, done: 0 },
      { assignee: { id: owner.id, name: "owner" }, open: 0, done: 1 },
    ]);

    expect(report.throughput).toHaveLength(8);
    expect(report.throughput[0].week).toBe("2026-10-19");
    expect(report.throughput.at(-1)).toEqual({ week: "2026-12-07", completed: 1 });
    expect(report.throughput.at(-2)).toEqual({ week: "2026-11-30", completed: 1 });
    const total = report.throughput.reduce(
      (n: number, w: { completed: number }) => n + w.completed,
      0,
    );
    expect(total).toBe(2); // the task completed ~9 weeks ago is outside the window

    // Cycle times inside the 30-day window: 24 h and 100 h.
    expect(report.cycleTime).toEqual({
      windowDays: 30,
      samples: 2,
      averageHours: 62,
      medianHours: 62,
    });
  });

  it("handles empty projects and hides reports from outsiders", async () => {
    const res = await request(app)
      .get(`/api/v1/projects/${project.id}/report`)
      .set(bearer(owner))
      .expect(200);
    expect(res.body.totals).toEqual({ total: 0, done: 0, open: 0, overdue: 0, progress: 0 });
    expect(res.body.workload).toEqual([]);
    expect(res.body.cycleTime).toMatchObject({ samples: 0, averageHours: null, medianHours: null });
    await request(app)
      .get(`/api/v1/projects/${project.id}/report`)
      .set(bearer(outsider))
      .expect(404);
  });

  it("labels tasks of people who left the project", async () => {
    const created = await task({ title: "orphan", status: "DONE", assigneeId: member.id }, 2, 1);
    await request(app)
      .delete(`/api/v1/projects/${project.id}/members/${member.id}`)
      .set(bearer(owner))
      .expect(204);
    const res = await request(app)
      .get(`/api/v1/projects/${project.id}/report`)
      .set(bearer(owner))
      .expect(200);
    expect(created.key).toBe("WEB-1");
    expect(res.body.workload).toEqual([
      { assignee: { id: member.id, name: "Former member" }, open: 0, done: 1 },
    ]);
  });
});

describe("dashboard", () => {
  it("lists my open tasks by due date with personal stats and projects", async () => {
    await task({ title: "later", dueDate: "2026-12-30", assigneeId: member.id });
    await task({ title: "no date", assigneeId: member.id });
    await task({ title: "overdue", dueDate: "2026-12-01", assigneeId: member.id });
    await task({ title: "this week", dueDate: "2026-12-12", assigneeId: member.id });
    await task({ title: "not mine", dueDate: "2026-12-10", assigneeId: owner.id });
    await task({ title: "finished", status: "DONE", assigneeId: member.id }, 48, 24);
    await task({ title: "finished long ago", status: "DONE", assigneeId: member.id }, 480, 400);

    const res = await request(app).get("/api/v1/dashboard").set(bearer(member)).expect(200);
    expect(res.body.stats).toEqual({ open: 4, overdue: 1, dueSoon: 1, completedThisWeek: 1 });
    expect(res.body.myTasks.map((t: { title: string }) => t.title)).toEqual([
      "overdue",
      "this week",
      "later",
      "no date",
    ]);
    expect(res.body.myTasks[0]).toMatchObject({
      key: "WEB-3",
      dueDate: "2026-12-01",
      overdue: true,
      project: { key: "WEB" },
    });
    expect(res.body.projects).toEqual([expect.objectContaining({ key: "WEB", taskCount: 7 })]);
  });

  it("ignores tasks in archived projects", async () => {
    await task({ title: "mine", assigneeId: member.id });
    await request(app)
      .patch(`/api/v1/projects/${project.id}`)
      .set(bearer(owner))
      .send({ archived: true })
      .expect(200);
    const res = await request(app).get("/api/v1/dashboard").set(bearer(member)).expect(200);
    expect(res.body.stats.open).toBe(0);
    expect(res.body.myTasks).toEqual([]);
    expect(res.body.projects).toEqual([]);
  });
});
