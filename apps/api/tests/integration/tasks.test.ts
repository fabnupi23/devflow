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

const ctx = createTestContext();
const { app } = ctx;

let owner: Account;
let member: Account;
let viewer: Account;
let outsider: Account;
let project: ProjectRef;

beforeEach(async () => {
  await ctx.reset();
  [owner, member, viewer, outsider] = await signUpAll(app, [
    "owner",
    "member",
    "viewer",
    "outsider",
  ]);
  project = await createProject(app, owner, "WEB");
  await addMember(app, project, owner, member, "MEMBER");
  await addMember(app, project, owner, viewer, "VIEWER");
});
afterAll(() => ctx.close());

const tasksUrl = () => `/api/v1/projects/${project.id}/tasks`;
const board = async (as: Account = owner, query = "") =>
  (await request(app).get(`${tasksUrl()}${query}`).set(bearer(as)).expect(200)).body as {
    id: string;
    key: string;
    title: string;
    status: string;
    position: number;
  }[];
const column = async (status: string) =>
  (await board()).filter((t) => t.status === status).map((t) => t.title);

describe("creating tasks", () => {
  it("numbers tasks per project and returns the full card", async () => {
    const first = await createTask(app, project, member, {
      title: "Set up CI",
      priority: "HIGH",
      dueDate: "2026-12-31",
      assigneeId: member.id,
    });
    expect(first).toMatchObject({
      key: "WEB-1",
      number: 1,
      status: "TODO",
      priority: "HIGH",
      dueDate: "2026-12-31",
      version: 1,
      assignee: { id: member.id, name: "member" },
      reporter: { id: member.id },
      commentCount: 0,
      completedAt: null,
    });
    const second = await createTask(app, project, owner);
    expect(second.key).toBe("WEB-2");

    const other = await createProject(app, owner, "API");
    expect((await createTask(app, other, owner)).key).toBe("API-1");
  });

  it("assigns unique numbers under concurrency", async () => {
    const created = await Promise.all(
      Array.from({ length: 8 }, (_, i) => createTask(app, project, owner, { title: `T${i}` })),
    );
    expect(new Set(created.map((t) => t.key)).size).toBe(8);
  });

  it("appends new tasks to the bottom of their column", async () => {
    await createTask(app, project, owner, { title: "a" });
    await createTask(app, project, owner, { title: "b" });
    await createTask(app, project, owner, { title: "c", status: "IN_PROGRESS" });
    expect(await column("TODO")).toEqual(["a", "b"]);
    expect(await column("IN_PROGRESS")).toEqual(["c"]);
  });

  it("sets completedAt when created directly as done", async () => {
    const task = await createTask(app, project, owner, { status: "DONE" });
    expect((task as unknown as { completedAt: string }).completedAt).toEqual(expect.any(String));
  });

  it("validates input and that the assignee is a project member", async () => {
    await request(app).post(tasksUrl()).set(bearer(owner)).send({}).expect(400);
    await request(app)
      .post(tasksUrl())
      .set(bearer(owner))
      .send({ title: "x", status: "BLOCKED" })
      .expect(400);
    await request(app)
      .post(tasksUrl())
      .set(bearer(owner))
      .send({ title: "x", dueDate: "31/12/2026" })
      .expect(400);
    const res = await request(app)
      .post(tasksUrl())
      .set(bearer(owner))
      .send({ title: "x", assigneeId: outsider.id })
      .expect(400);
    expect(res.body.error.details).toEqual([
      { path: "assigneeId", message: "must be a member of the project" },
    ]);
  });

  it("requires the member role and hides the project from outsiders", async () => {
    await request(app).post(tasksUrl()).set(bearer(viewer)).send({ title: "x" }).expect(403);
    await request(app).post(tasksUrl()).set(bearer(outsider)).send({ title: "x" }).expect(404);
    await request(app).get(tasksUrl()).set(bearer(outsider)).expect(404);
  });
});

describe("listing and reading tasks", () => {
  it("filters by status, priority, assignee and title", async () => {
    await createTask(app, project, owner, { title: "Fix login bug", assigneeId: member.id });
    await createTask(app, project, owner, { title: "Write docs", priority: "LOW" });
    await createTask(app, project, owner, {
      title: "Release",
      status: "DONE",
      assigneeId: owner.id,
    });

    const titles = async (query: string, as = owner) =>
      (await board(as, query)).map((t) => t.title);
    expect(await titles("?status=DONE")).toEqual(["Release"]);
    expect(await titles("?priority=LOW")).toEqual(["Write docs"]);
    expect(await titles("?assignee=me", member)).toEqual(["Fix login bug"]);
    expect(await titles(`?assignee=${owner.id}`)).toEqual(["Release"]);
    expect(await titles("?assignee=none")).toEqual(["Write docs"]);
    expect(await titles("?q=LOGIN")).toEqual(["Fix login bug"]);
    await request(app).get(`${tasksUrl()}?assignee=someone`).set(bearer(owner)).expect(400);
  });

  it("returns task details with comments and activity, visible to viewers", async () => {
    const task = await createTask(app, project, owner, { title: "Design" });
    await request(app)
      .post(`/api/v1/tasks/${task.id}/comments`)
      .set(bearer(member))
      .send({ body: "Looks good" })
      .expect(201);
    const res = await request(app).get(`/api/v1/tasks/${task.id}`).set(bearer(viewer)).expect(200);
    expect(res.body).toMatchObject({ key: "WEB-1", role: "VIEWER", commentCount: 1 });
    expect(res.body.comments).toEqual([
      expect.objectContaining({ body: "Looks good", author: { id: member.id, name: "member" } }),
    ]);
    expect(res.body.activity.map((a: { type: string }) => a.type)).toEqual([
      "CREATED",
      "COMMENTED",
    ]);
    await request(app).get(`/api/v1/tasks/${task.id}`).set(bearer(outsider)).expect(404);
    await request(app)
      .get("/api/v1/tasks/00000000-0000-4000-8000-000000000000")
      .set(bearer(owner))
      .expect(404);
  });
});

describe("updating tasks", () => {
  it("updates fields, bumps the version and records activity", async () => {
    const task = await createTask(app, project, owner, { title: "Draft" });
    const res = await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(bearer(member))
      .send({
        version: 1,
        title: "Final",
        description: "Details",
        dueDate: "2027-01-15",
        priority: "URGENT",
        assigneeId: member.id,
      })
      .expect(200);
    expect(res.body).toMatchObject({
      title: "Final",
      description: "Details",
      dueDate: "2027-01-15",
      priority: "URGENT",
      assignee: { id: member.id },
      version: 2,
    });

    const detail = await request(app).get(`/api/v1/tasks/${task.id}`).set(bearer(owner));
    const activity = detail.body.activity.map(
      (a: { type: string; fromValue: string | null; toValue: string | null }) => [
        a.type,
        a.fromValue,
        a.toValue,
      ],
    );
    expect(activity).toEqual(
      expect.arrayContaining([
        ["UPDATED", null, "title, description, due date"],
        ["PRIORITY_CHANGED", "MEDIUM", "URGENT"],
        ["ASSIGNED", null, "member"],
      ]),
    );

    // Clearing optional fields.
    const cleared = await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(bearer(member))
      .send({ version: 2, dueDate: null, assigneeId: null })
      .expect(200);
    expect(cleared.body).toMatchObject({ dueDate: null, assignee: null, version: 3 });
  });

  it("rejects stale versions with 409 version_conflict", async () => {
    const task = await createTask(app, project, owner);
    await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(bearer(owner))
      .send({ version: 1, title: "Mine" })
      .expect(200);
    const stale = await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(bearer(member))
      .send({ version: 1, title: "Theirs" })
      .expect(409);
    expect(stale.body.error.code).toBe("version_conflict");
    const stored = await ctx.prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(stored.title).toBe("Mine");
  });

  it("lets exactly one of two concurrent edits win", async () => {
    const task = await createTask(app, project, owner);
    const results = await Promise.all(
      ["one", "two"].map((title) =>
        request(app)
          .patch(`/api/v1/tasks/${task.id}`)
          .set(bearer(owner))
          .send({ version: 1, title }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("tracks completedAt through status changes and appends to the new column", async () => {
    const other = await createTask(app, project, owner, { title: "already done", status: "DONE" });
    const task = await createTask(app, project, owner, { title: "moving" });
    const done = await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(bearer(owner))
      .send({ version: 1, status: "DONE" })
      .expect(200);
    expect(done.body.completedAt).toEqual(expect.any(String));
    expect(done.body.position).toBeGreaterThan(other.position);
    expect(await column("DONE")).toEqual(["already done", "moving"]);

    const reopened = await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(bearer(owner))
      .send({ version: 2, status: "IN_PROGRESS" })
      .expect(200);
    expect(reopened.body.completedAt).toBeNull();
  });

  it("records nothing for no-op values but still validates the request", async () => {
    const task = await createTask(app, project, owner, { title: "Same" });
    await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(bearer(owner))
      .send({ version: 1, title: "Same" })
      .expect(200);
    const detail = await request(app).get(`/api/v1/tasks/${task.id}`).set(bearer(owner));
    expect(detail.body.activity).toHaveLength(1);
    await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(bearer(owner))
      .send({ version: 2 })
      .expect(400);
    await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(bearer(owner))
      .send({ title: "x" })
      .expect(400);
  });

  it("enforces roles and assignee membership on updates", async () => {
    const task = await createTask(app, project, owner);
    await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(bearer(viewer))
      .send({ version: 1, title: "x" })
      .expect(403);
    await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(bearer(outsider))
      .send({ version: 1, title: "x" })
      .expect(404);
    await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(bearer(owner))
      .send({ version: 1, assigneeId: outsider.id })
      .expect(400);
  });

  it("makes tasks of archived projects read-only", async () => {
    const task = await createTask(app, project, owner);
    await request(app)
      .patch(`/api/v1/projects/${project.id}`)
      .set(bearer(owner))
      .send({ archived: true })
      .expect(200);
    const res = await request(app)
      .patch(`/api/v1/tasks/${task.id}`)
      .set(bearer(owner))
      .send({ version: 1, title: "x" })
      .expect(409);
    expect(res.body.error.code).toBe("project_archived");
    await request(app).post(tasksUrl()).set(bearer(owner)).send({ title: "x" }).expect(409);
    await request(app).get(`/api/v1/tasks/${task.id}`).set(bearer(viewer)).expect(200);
  });
});

describe("moving tasks (Kanban drag and drop)", () => {
  const move = (id: string, body: Record<string, unknown>, as: Account = owner) =>
    request(app).post(`/api/v1/tasks/${id}/move`).set(bearer(as)).send(body);

  it("reorders within a column and moves between columns", async () => {
    const a = await createTask(app, project, owner, { title: "a" });
    await createTask(app, project, owner, { title: "b" });
    const c = await createTask(app, project, owner, { title: "c" });

    await move(c.id, { version: 1, status: "TODO", index: 0 }).expect(200);
    expect(await column("TODO")).toEqual(["c", "a", "b"]);

    await move(a.id, { version: 1, status: "TODO", index: 2 }).expect(200);
    expect(await column("TODO")).toEqual(["c", "b", "a"]);

    const moved = await move(a.id, { version: 2, status: "IN_REVIEW", index: 0 }).expect(200);
    expect(moved.body).toMatchObject({ status: "IN_REVIEW", version: 3 });
    expect(await column("TODO")).toEqual(["c", "b"]);
    expect(await column("IN_REVIEW")).toEqual(["a"]);

    await move(c.id, { version: 2, status: "IN_REVIEW", index: 1 }).expect(200);
    expect(await column("IN_REVIEW")).toEqual(["a", "c"]);
    await move(a.id, { version: 3, status: "IN_REVIEW", index: 99 }).expect(200);
    expect(await column("IN_REVIEW")).toEqual(["c", "a"]);
  });

  it("logs status changes and sets completedAt when dropped into Done", async () => {
    const task = await createTask(app, project, owner);
    const res = await move(task.id, { version: 1, status: "DONE", index: 0 }).expect(200);
    expect(res.body.completedAt).toEqual(expect.any(String));
    const detail = await request(app).get(`/api/v1/tasks/${task.id}`).set(bearer(owner));
    expect(detail.body.activity.at(-1)).toMatchObject({
      type: "STATUS_CHANGED",
      fromValue: "TODO",
      toValue: "DONE",
    });
  });

  it("rebalances a column when positions run out of precision", async () => {
    const tasks = [];
    for (const title of ["a", "b", "c"])
      tasks.push(await createTask(app, project, owner, { title }));
    // Squeeze positions so no midpoint fits between "a" and "b".
    await ctx.prisma.task.update({ where: { id: tasks[0]!.id }, data: { position: 1 } });
    await ctx.prisma.task.update({ where: { id: tasks[1]!.id }, data: { position: 1 + 1e-7 } });
    await ctx.prisma.task.update({ where: { id: tasks[2]!.id }, data: { position: 5 } });

    await move(tasks[2]!.id, { version: 1, status: "TODO", index: 1 }).expect(200);
    expect(await column("TODO")).toEqual(["a", "c", "b"]);
    const positions = (await board()).map((t) => t.position);
    expect(positions).toEqual([1024, 2048, 3072]);
  });

  it("rejects stale versions, viewers and invalid payloads", async () => {
    const task = await createTask(app, project, owner);
    await move(task.id, { version: 1, status: "TODO", index: 0 }).expect(200);
    const stale = await move(task.id, { version: 1, status: "DONE", index: 0 }).expect(409);
    expect(stale.body.error.code).toBe("version_conflict");
    await move(task.id, { version: 2, status: "DONE", index: 0 }, viewer).expect(403);
    await move(task.id, { version: 2, status: "DONE", index: -1 }).expect(400);
    await move(task.id, { version: 2, status: "NOPE", index: 0 }).expect(400);
  });
});

describe("deleting tasks", () => {
  it("allows admins and the reporter, but not other members", async () => {
    const byOwner = await createTask(app, project, owner);
    const byMember = await createTask(app, project, member);
    await request(app).delete(`/api/v1/tasks/${byOwner.id}`).set(bearer(member)).expect(403);
    await request(app).delete(`/api/v1/tasks/${byMember.id}`).set(bearer(member)).expect(204);
    await request(app).delete(`/api/v1/tasks/${byOwner.id}`).set(bearer(owner)).expect(204);
    await request(app).delete(`/api/v1/tasks/${byOwner.id}`).set(bearer(owner)).expect(404);
    // Numbers are never reused.
    expect((await createTask(app, project, owner)).key).toBe("WEB-3");
  });
});

describe("comments", () => {
  it("lets members comment and authors or admins delete comments", async () => {
    const task = await createTask(app, project, owner);
    const url = `/api/v1/tasks/${task.id}/comments`;
    await request(app).post(url).set(bearer(viewer)).send({ body: "hi" }).expect(403);
    await request(app).post(url).set(bearer(member)).send({ body: "   " }).expect(400);
    const first = await request(app).post(url).set(bearer(member)).send({ body: " First " });
    expect(first.status).toBe(201);
    expect(first.body.body).toBe("First");
    const second = await request(app).post(url).set(bearer(member)).send({ body: "Second" });

    await request(app).delete(`${url}/${first.body.id}`).set(bearer(viewer)).expect(403);
    await request(app).delete(`${url}/${first.body.id}`).set(bearer(member)).expect(204);
    await request(app).delete(`${url}/${second.body.id}`).set(bearer(owner)).expect(204);
    await request(app).delete(`${url}/${second.body.id}`).set(bearer(owner)).expect(404);
    await request(app).delete(`${url}/not-a-uuid`).set(bearer(owner)).expect(400);
  });
});
