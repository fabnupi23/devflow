import { z } from "zod";
import { uuidSchema } from "../../lib/schemas.js";

export const TASK_STATUSES = ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"] as const;
export const TASK_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;

export const statusSchema = z.enum(TASK_STATUSES);
export const prioritySchema = z.enum(TASK_PRIORITIES);

/** Calendar date (YYYY-MM-DD), stored as a DATE column. */
export const dueDateSchema = z.iso.date({ message: "must be a date in YYYY-MM-DD format" });

const title = z.string().trim().min(1).max(200);
const description = z.string().max(10_000);

export const createTaskSchema = z.object({
  title,
  description: description.default(""),
  status: statusSchema.default("TODO"),
  priority: prioritySchema.default("MEDIUM"),
  assigneeId: uuidSchema.nullable().default(null),
  dueDate: dueDateSchema.nullable().default(null),
});

export const updateTaskSchema = z
  .object({
    version: z.number().int().min(1),
    title: title.optional(),
    description: description.optional(),
    status: statusSchema.optional(),
    priority: prioritySchema.optional(),
    assigneeId: uuidSchema.nullable().optional(),
    dueDate: dueDateSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 1, "at least one field besides version");

export const moveTaskSchema = z.object({
  version: z.number().int().min(1),
  status: statusSchema,
  /** Zero-based index in the target column, counted without the moved task. */
  index: z.number().int().min(0).max(100_000),
});

export const listTasksQuerySchema = z.object({
  status: statusSchema.optional(),
  priority: prioritySchema.optional(),
  /** A user id, "me" or "none" (unassigned). */
  assignee: z.union([uuidSchema, z.enum(["me", "none"])]).optional(),
  q: z.string().trim().min(1).max(100).optional(),
});

export const commentSchema = z.object({ body: z.string().trim().min(1).max(5000) });

export const taskParamsSchema = z.object({ taskId: uuidSchema });
export const commentParamsSchema = z.object({ taskId: uuidSchema, commentId: uuidSchema });

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type MoveTaskInput = z.infer<typeof moveTaskSchema>;
export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>;
