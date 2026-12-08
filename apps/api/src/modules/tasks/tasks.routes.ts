import { Router } from "express";
import { currentUser } from "../../http/middleware/authenticate.js";
import { parse } from "../../lib/validation.js";
import {
  commentParamsSchema,
  commentSchema,
  moveTaskSchema,
  taskParamsSchema,
  updateTaskSchema,
} from "./tasks.schemas.js";
import type { TaskService } from "./tasks.service.js";

/** Routes under /api/v1/tasks; tasks are created through /projects/:id/tasks. */
export function tasksRouter(tasks: TaskService): Router {
  const router = Router();

  router.get("/:taskId", async (req, res) => {
    const { taskId } = parse(taskParamsSchema, req.params);
    res.json(await tasks.get(taskId, currentUser(req).id));
  });

  router.patch("/:taskId", async (req, res) => {
    const { taskId } = parse(taskParamsSchema, req.params);
    res.json(await tasks.update(taskId, currentUser(req).id, parse(updateTaskSchema, req.body)));
  });

  router.post("/:taskId/move", async (req, res) => {
    const { taskId } = parse(taskParamsSchema, req.params);
    res.json(await tasks.move(taskId, currentUser(req).id, parse(moveTaskSchema, req.body)));
  });

  router.delete("/:taskId", async (req, res) => {
    const { taskId } = parse(taskParamsSchema, req.params);
    await tasks.remove(taskId, currentUser(req).id);
    res.status(204).end();
  });

  router.post("/:taskId/comments", async (req, res) => {
    const { taskId } = parse(taskParamsSchema, req.params);
    const { body } = parse(commentSchema, req.body);
    res.status(201).json(await tasks.addComment(taskId, currentUser(req).id, body));
  });

  router.delete("/:taskId/comments/:commentId", async (req, res) => {
    const { taskId, commentId } = parse(commentParamsSchema, req.params);
    await tasks.removeComment(taskId, commentId, currentUser(req).id);
    res.status(204).end();
  });

  return router;
}
