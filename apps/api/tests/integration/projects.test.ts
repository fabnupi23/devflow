import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  type Account,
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
let admin: Account;
let member: Account;
let viewer: Account;
let outsider: Account;

beforeEach(async () => {
  await ctx.reset();
  [owner, admin, member, viewer, outsider] = await signUpAll(app, [
    "owner",
    "admin",
    "member",
    "viewer",
    "outsider",
  ]);
});
afterAll(() => ctx.close());

async function teamProject() {
  const project = await createProject(app, owner);
  await addMember(app, project, owner, admin, "ADMIN");
  await addMember(app, project, owner, member, "MEMBER");
  await addMember(app, project, owner, viewer, "VIEWER");
  return project;
}

describe("projects", () => {
  it("creates a project with an uppercase key and the creator as owner", async () => {
    const res = await request(app)
      .post("/api/v1/projects")
      .set(bearer(owner))
      .send({ key: "web", name: "Website", description: "Marketing site" })
      .expect(201);
    expect(res.body).toMatchObject({ key: "WEB", name: "Website", role: "OWNER", archived: false });

    const list = await request(app).get("/api/v1/projects").set(bearer(owner)).expect(200);
    expect(list.body).toEqual([
      expect.objectContaining({ key: "WEB", taskCount: 0, doneCount: 0, progress: 0 }),
    ]);
  });

  it("validates keys and rejects duplicates", async () => {
    await createProject(app, owner, "WEB");
    await request(app)
      .post("/api/v1/projects")
      .set(bearer(admin))
      .send({ key: "WEB", name: "Again" })
      .expect(409);
    for (const key of ["1AB", "A", "TOO-LONG", "ABCDEFGHIJK"]) {
      await request(app)
        .post("/api/v1/projects")
        .set(bearer(owner))
        .send({ key, name: "Bad" })
        .expect(400);
    }
  });

  it("hides projects from non-members with 404", async () => {
    const project = await createProject(app, owner);
    await request(app).get(`/api/v1/projects/${project.id}`).set(bearer(outsider)).expect(404);
    await request(app)
      .patch(`/api/v1/projects/${project.id}`)
      .set(bearer(outsider))
      .send({ name: "Mine now" })
      .expect(404);
    const list = await request(app).get("/api/v1/projects").set(bearer(outsider)).expect(200);
    expect(list.body).toEqual([]);
    await request(app).get("/api/v1/projects/not-a-uuid").set(bearer(owner)).expect(400);
  });

  it("returns details with members and the caller's role", async () => {
    const project = await teamProject();
    const res = await request(app)
      .get(`/api/v1/projects/${project.id}`)
      .set(bearer(viewer))
      .expect(200);
    expect(res.body.role).toBe("VIEWER");
    expect(res.body.members.map((m: { role: string }) => m.role)).toEqual([
      "OWNER",
      "ADMIN",
      "MEMBER",
      "VIEWER",
    ]);
  });

  it("lets admins edit, but only the owner archive and delete", async () => {
    const project = await teamProject();
    const url = `/api/v1/projects/${project.id}`;
    await request(app).patch(url).set(bearer(member)).send({ name: "x" }).expect(403);
    const renamed = await request(app)
      .patch(url)
      .set(bearer(admin))
      .send({ name: "Renamed" })
      .expect(200);
    expect(renamed.body.name).toBe("Renamed");
    await request(app).patch(url).set(bearer(admin)).send({ archived: true }).expect(403);
    await request(app).patch(url).set(bearer(admin)).send({}).expect(400);
    await request(app).delete(url).set(bearer(admin)).expect(403);

    const archived = await request(app)
      .patch(url)
      .set(bearer(owner))
      .send({ archived: true })
      .expect(200);
    expect(archived.body.archived).toBe(true);
    const active = await request(app).get("/api/v1/projects").set(bearer(owner)).expect(200);
    expect(active.body).toEqual([]);
    const all = await request(app)
      .get("/api/v1/projects?archived=true")
      .set(bearer(owner))
      .expect(200);
    expect(all.body).toHaveLength(1);
    await request(app).patch(url).set(bearer(owner)).send({ archived: false }).expect(200);

    await createTask(app, project, member);
    await request(app).delete(url).set(bearer(owner)).expect(204);
    expect(await ctx.prisma.task.count()).toBe(0);
  });

  it("reports progress in the project list", async () => {
    const project = await createProject(app, owner);
    await createTask(app, project, owner, { status: "DONE" });
    await createTask(app, project, owner);
    await createTask(app, project, owner);
    const list = await request(app).get("/api/v1/projects").set(bearer(owner)).expect(200);
    expect(list.body[0]).toMatchObject({ taskCount: 3, doneCount: 1, progress: 33.3 });
  });
});

describe("members", () => {
  it("adds registered users by email and rejects unknown or duplicate ones", async () => {
    const project = await createProject(app, owner);
    const url = `/api/v1/projects/${project.id}/members`;
    const added = await request(app)
      .post(url)
      .set(bearer(owner))
      .send({ email: "MEMBER@example.com" })
      .expect(201);
    expect(added.body).toMatchObject({ id: member.id, role: "MEMBER", name: "member" });
    await request(app).post(url).set(bearer(owner)).send({ email: member.email }).expect(409);
    await request(app)
      .post(url)
      .set(bearer(owner))
      .send({ email: "ghost@example.com" })
      .expect(404);
    await request(app)
      .post(url)
      .set(bearer(owner))
      .send({ email: outsider.email, role: "OWNER" })
      .expect(400);
  });

  it("enforces the role hierarchy for granting roles", async () => {
    const project = await teamProject();
    const url = `/api/v1/projects/${project.id}/members`;
    // Members and viewers cannot add anyone.
    await request(app).post(url).set(bearer(member)).send({ email: outsider.email }).expect(403);
    // Admins can add members and viewers, but not other admins.
    await request(app)
      .post(url)
      .set(bearer(admin))
      .send({ email: outsider.email, role: "ADMIN" })
      .expect(403);
    await request(app)
      .post(url)
      .set(bearer(admin))
      .send({ email: outsider.email, role: "VIEWER" })
      .expect(201);

    // Admins manage lower roles only.
    await request(app)
      .patch(`${url}/${viewer.id}`)
      .set(bearer(admin))
      .send({ role: "MEMBER" })
      .expect(200);
    await request(app)
      .patch(`${url}/${owner.id}`)
      .set(bearer(admin))
      .send({ role: "VIEWER" })
      .expect(403);
    await request(app)
      .patch(`${url}/${member.id}`)
      .set(bearer(admin))
      .send({ role: "ADMIN" })
      .expect(403);
    // The owner can promote to admin.
    const promoted = await request(app)
      .patch(`${url}/${member.id}`)
      .set(bearer(owner))
      .send({ role: "ADMIN" })
      .expect(200);
    expect(promoted.body.role).toBe("ADMIN");
    await request(app)
      .patch(`${url}/${outsider.id}00`)
      .set(bearer(owner))
      .send({ role: "ADMIN" })
      .expect(400);
  });

  it("removes members, lets members leave and unassigns their open tasks", async () => {
    const project = await teamProject();
    const url = `/api/v1/projects/${project.id}/members`;
    const open = await createTask(app, project, owner, { assigneeId: member.id });
    const done = await createTask(app, project, owner, { assigneeId: member.id, status: "DONE" });

    await request(app).delete(`${url}/${admin.id}`).set(bearer(member)).expect(403);
    await request(app).delete(`${url}/${member.id}`).set(bearer(admin)).expect(204);

    const openAfter = await ctx.prisma.task.findUniqueOrThrow({ where: { id: open.id } });
    expect(openAfter.assigneeId).toBeNull();
    expect(openAfter.version).toBe(open.version + 1);
    const doneAfter = await ctx.prisma.task.findUniqueOrThrow({ where: { id: done.id } });
    expect(doneAfter.assigneeId).toBe(member.id); // history is preserved

    await request(app).delete(`${url}/${viewer.id}`).set(bearer(viewer)).expect(204);
    await request(app).get(`/api/v1/projects/${project.id}`).set(bearer(viewer)).expect(404);

    await request(app).delete(`${url}/${owner.id}`).set(bearer(owner)).expect(403);
    await request(app).delete(`${url}/${outsider.id}`).set(bearer(owner)).expect(404);
  });
});
