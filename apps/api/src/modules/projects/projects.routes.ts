import { Router } from "express";
import { z } from "zod";
import { currentUser } from "../../http/middleware/authenticate.js";
import { idParamsSchema, uuidSchema } from "../../lib/schemas.js";
import { parse } from "../../lib/validation.js";
import type { ReportService } from "../reports/reports.service.js";
import { createTaskSchema, listTasksQuerySchema } from "../tasks/tasks.schemas.js";
import type { TaskService } from "../tasks/tasks.service.js";
import {
  addMemberSchema,
  createProjectSchema,
  listProjectsQuerySchema,
  updateMemberSchema,
  updateProjectSchema,
} from "./projects.schemas.js";
import type { ProjectService } from "./projects.service.js";

const memberParamsSchema = z.object({ id: uuidSchema, userId: uuidSchema });

/** Routes under /api/v1/projects; every route requires authentication (mounted behind it). */
export function projectsRouter(
  projects: ProjectService,
  tasks: TaskService,
  reports: ReportService,
): Router {
  const router = Router();

  router.get("/", async (req, res) => {
    const { archived } = parse(listProjectsQuerySchema, req.query);
    res.json(await projects.list(currentUser(req).id, archived === "true"));
  });

  router.post("/", async (req, res) => {
    const input = parse(createProjectSchema, req.body);
    res.status(201).json(await projects.create(currentUser(req).id, input));
  });

  router.get("/:id", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await projects.get(id, currentUser(req).id));
  });

  router.patch("/:id", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await projects.update(id, currentUser(req).id, parse(updateProjectSchema, req.body)));
  });

  router.delete("/:id", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    await projects.remove(id, currentUser(req).id);
    res.status(204).end();
  });

  // ------------------------------------------------------------------- members
  router.post("/:id/members", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const input = parse(addMemberSchema, req.body);
    res.status(201).json(await projects.addMember(id, currentUser(req).id, input));
  });

  router.patch("/:id/members/:userId", async (req, res) => {
    const { id, userId } = parse(memberParamsSchema, req.params);
    const { role } = parse(updateMemberSchema, req.body);
    res.json(await projects.updateMember(id, currentUser(req).id, userId, role));
  });

  router.delete("/:id/members/:userId", async (req, res) => {
    const { id, userId } = parse(memberParamsSchema, req.params);
    await projects.removeMember(id, currentUser(req).id, userId);
    res.status(204).end();
  });

  // --------------------------------------------------------------------- tasks
  router.get("/:id/tasks", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await tasks.list(id, currentUser(req).id, parse(listTasksQuerySchema, req.query)));
  });

  router.post("/:id/tasks", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const input = parse(createTaskSchema, req.body);
    res.status(201).json(await tasks.create(id, currentUser(req).id, input));
  });

  // -------------------------------------------------------------------- report
  router.get("/:id/report", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await reports.projectReport(id, currentUser(req).id));
  });

  return router;
}
