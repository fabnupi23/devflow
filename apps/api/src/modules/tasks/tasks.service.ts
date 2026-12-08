import type { ActivityType, TaskStatus } from "../../generated/prisma/enums.js";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../../lib/errors.js";
import type { Prisma, PrismaClient } from "../../lib/prisma.js";
import { atLeast, requireRole } from "../projects/access.js";
import { GAP, placeAt } from "./ordering.js";
import type {
  CreateTaskInput,
  ListTasksQuery,
  MoveTaskInput,
  UpdateTaskInput,
} from "./tasks.schemas.js";

type Tx = Prisma.TransactionClient;

const PERSON = { select: { id: true, name: true } } as const;
const TASK_INCLUDE = {
  project: { select: { key: true } },
  assignee: PERSON,
  reporter: PERSON,
  _count: { select: { comments: true } },
} as const;

type TaskRow = Prisma.TaskGetPayload<{ include: typeof TASK_INCLUDE }>;

const TASK_NOT_FOUND = "Task not found";
export const VERSION_CONFLICT =
  "This task was changed by someone else. Reload it and apply your change again.";

const toDate = (value: string | null): Date | null =>
  value === null ? null : new Date(`${value}T00:00:00.000Z`);
const fromDate = (value: Date | null): string | null =>
  value === null ? null : value.toISOString().slice(0, 10);

export function presentTask(task: TaskRow) {
  return {
    id: task.id,
    key: `${task.project.key}-${task.number}`,
    number: task.number,
    projectId: task.projectId,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    position: task.position,
    dueDate: fromDate(task.dueDate),
    version: task.version,
    assignee: task.assignee,
    reporter: task.reporter,
    commentCount: task._count.comments,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    completedAt: task.completedAt,
  };
}

interface ActivityInput {
  type: ActivityType;
  fromValue?: string | null;
  toValue?: string | null;
}

export class TaskService {
  constructor(private readonly prisma: PrismaClient) {}

  // ------------------------------------------------------------------ queries
  async list(projectId: string, userId: string, query: ListTasksQuery) {
    await requireRole(this.prisma, projectId, userId, "VIEWER");
    const assignee =
      query.assignee === "me" ? userId : query.assignee === "none" ? null : query.assignee;
    const tasks = await this.prisma.task.findMany({
      where: {
        projectId,
        ...(query.status ? { status: query.status } : {}),
        ...(query.priority ? { priority: query.priority } : {}),
        ...(query.assignee !== undefined ? { assigneeId: assignee } : {}),
        ...(query.q ? { title: { contains: query.q, mode: "insensitive" as const } } : {}),
      },
      include: TASK_INCLUDE,
      orderBy: [{ status: "asc" }, { position: "asc" }],
    });
    return tasks.map(presentTask);
  }

  async get(taskId: string, userId: string) {
    const { role } = await this.access(taskId, userId, "VIEWER");
    const task = await this.prisma.task.findUniqueOrThrow({
      where: { id: taskId },
      include: {
        ...TASK_INCLUDE,
        comments: { include: { author: PERSON }, orderBy: { createdAt: "asc" } },
        activities: { include: { actor: PERSON }, orderBy: { createdAt: "asc" } },
      },
    });
    return {
      ...presentTask(task),
      role,
      comments: task.comments.map((c) => ({
        id: c.id,
        body: c.body,
        author: c.author,
        createdAt: c.createdAt,
      })),
      activity: task.activities.map((a) => ({
        id: a.id,
        type: a.type,
        fromValue: a.fromValue,
        toValue: a.toValue,
        actor: a.actor,
        createdAt: a.createdAt,
      })),
    };
  }

  // ---------------------------------------------------------------- commands
  async create(projectId: string, userId: string, input: CreateTaskInput) {
    await requireRole(this.prisma, projectId, userId, "MEMBER");
    await this.assertWritable(projectId);
    await this.assertAssignable(projectId, input.assigneeId);
    const task = await this.prisma.$transaction(async (tx) => {
      // Row lock on the project: concurrent creations get consecutive, unique numbers.
      const { taskCounter } = await tx.project.update({
        where: { id: projectId },
        data: { taskCounter: { increment: 1 } },
        select: { taskCounter: true },
      });
      const created = await tx.task.create({
        data: {
          projectId,
          number: taskCounter,
          title: input.title,
          description: input.description,
          status: input.status,
          priority: input.priority,
          assigneeId: input.assigneeId,
          dueDate: toDate(input.dueDate),
          reporterId: userId,
          position: await this.bottomPosition(tx, projectId, input.status),
          completedAt: input.status === "DONE" ? new Date() : null,
        },
        include: TASK_INCLUDE,
      });
      await this.log(tx, created.id, userId, [{ type: "CREATED", toValue: created.title }]);
      return created;
    });
    return presentTask(task);
  }

  async update(taskId: string, userId: string, input: UpdateTaskInput) {
    const { task } = await this.access(taskId, userId, "MEMBER");
    if (input.assigneeId !== undefined) {
      await this.assertAssignable(task.projectId, input.assigneeId);
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const data: Prisma.TaskUncheckedUpdateManyInput = { version: { increment: 1 } };
      const activity: ActivityInput[] = [];
      const edited: string[] = [];

      if (input.title !== undefined && input.title !== task.title) {
        data.title = input.title;
        edited.push("title");
      }
      if (input.description !== undefined && input.description !== task.description) {
        data.description = input.description;
        edited.push("description");
      }
      if (input.dueDate !== undefined && input.dueDate !== fromDate(task.dueDate)) {
        data.dueDate = toDate(input.dueDate);
        edited.push("due date");
      }
      if (edited.length) activity.push({ type: "UPDATED", toValue: edited.join(", ") });
      if (input.priority !== undefined && input.priority !== task.priority) {
        data.priority = input.priority;
        activity.push({
          type: "PRIORITY_CHANGED",
          fromValue: task.priority,
          toValue: input.priority,
        });
      }
      if (input.assigneeId !== undefined && input.assigneeId !== task.assigneeId) {
        data.assigneeId = input.assigneeId;
        activity.push({
          type: "ASSIGNED",
          fromValue: await this.userName(tx, task.assigneeId),
          toValue: await this.userName(tx, input.assigneeId),
        });
      }
      if (input.status !== undefined && input.status !== task.status) {
        Object.assign(data, this.statusChange(task.status, input.status));
        data.position = await this.bottomPosition(tx, task.projectId, input.status);
        activity.push({ type: "STATUS_CHANGED", fromValue: task.status, toValue: input.status });
      }

      await this.writeVersioned(tx, taskId, input.version, data);
      await this.log(tx, taskId, userId, activity);
      return tx.task.findUniqueOrThrow({ where: { id: taskId }, include: TASK_INCLUDE });
    });
    return presentTask(updated);
  }

  /** Moves a card to `index` within the `status` column (the Kanban drag-and-drop). */
  async move(taskId: string, userId: string, input: MoveTaskInput) {
    const { task } = await this.access(taskId, userId, "MEMBER");
    const moved = await this.prisma.$transaction(async (tx) => {
      const siblings = await tx.task.findMany({
        where: { projectId: task.projectId, status: input.status, id: { not: taskId } },
        select: { id: true, position: true },
        orderBy: { position: "asc" },
      });
      const placement = placeAt(
        siblings.map((s) => s.position),
        input.index,
      );
      if (placement.rebalanced) {
        for (const [k, sibling] of siblings.entries()) {
          await tx.task.update({
            where: { id: sibling.id },
            data: { position: placement.rebalanced[k] as number },
          });
        }
      }
      const data: Prisma.TaskUncheckedUpdateManyInput = {
        version: { increment: 1 },
        position: placement.position,
      };
      if (input.status !== task.status) {
        Object.assign(data, this.statusChange(task.status, input.status));
      }
      await this.writeVersioned(tx, taskId, input.version, data);
      if (input.status !== task.status) {
        await this.log(tx, taskId, userId, [
          { type: "STATUS_CHANGED", fromValue: task.status, toValue: input.status },
        ]);
      }
      return tx.task.findUniqueOrThrow({ where: { id: taskId }, include: TASK_INCLUDE });
    });
    return presentTask(moved);
  }

  /** Admins can delete any task; members only the tasks they reported. */
  async remove(taskId: string, userId: string): Promise<void> {
    const { task, role } = await this.access(taskId, userId, "MEMBER");
    if (!atLeast(role, "ADMIN") && task.reporterId !== userId) {
      throw new ForbiddenError("Only admins or the task's reporter can delete it");
    }
    await this.prisma.task.delete({ where: { id: taskId } });
  }

  // ---------------------------------------------------------------- comments
  async addComment(taskId: string, userId: string, body: string) {
    await this.access(taskId, userId, "MEMBER");
    return this.prisma.$transaction(async (tx) => {
      const comment = await tx.comment.create({
        data: { taskId, authorId: userId, body },
        include: { author: PERSON },
      });
      await this.log(tx, taskId, userId, [{ type: "COMMENTED" }]);
      return {
        id: comment.id,
        body: comment.body,
        author: comment.author,
        createdAt: comment.createdAt,
      };
    });
  }

  async removeComment(taskId: string, commentId: string, userId: string): Promise<void> {
    const { role } = await this.access(taskId, userId, "VIEWER");
    const comment = await this.prisma.comment.findFirst({
      where: { id: commentId, taskId },
      select: { authorId: true },
    });
    if (!comment) {
      throw new NotFoundError("Comment not found");
    }
    if (comment.authorId !== userId && !atLeast(role, "ADMIN")) {
      throw new ForbiddenError("Only the author or an admin can delete this comment");
    }
    await this.prisma.comment.delete({ where: { id: commentId } });
  }

  // ----------------------------------------------------------------- helpers
  /** Loads the task and checks the caller's role in its project (404 for non-members). */
  private async access(taskId: string, userId: string, minimum: "VIEWER" | "MEMBER") {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) {
      throw new NotFoundError(TASK_NOT_FOUND);
    }
    const role = await requireRole(this.prisma, task.projectId, userId, minimum, TASK_NOT_FOUND);
    if (minimum === "MEMBER") {
      await this.assertWritable(task.projectId);
    }
    return { task, role };
  }

  /** Archived projects are read-only until the owner restores them. */
  private async assertWritable(projectId: string): Promise<void> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { archivedAt: true },
    });
    if (project.archivedAt !== null) {
      throw new ConflictError("This project is archived and read-only", "project_archived");
    }
  }

  private async assertAssignable(projectId: string, assigneeId: string | null): Promise<void> {
    if (assigneeId === null) return;
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: assigneeId } },
      select: { role: true },
    });
    if (!member) {
      throw new ValidationError("Request validation failed", [
        { path: "assigneeId", message: "must be a member of the project" },
      ]);
    }
  }

  private statusChange(from: TaskStatus, to: TaskStatus): Prisma.TaskUncheckedUpdateManyInput {
    if (to === "DONE") return { status: to, completedAt: new Date() };
    if (from === "DONE") return { status: to, completedAt: null };
    return { status: to };
  }

  private async bottomPosition(tx: Tx, projectId: string, status: TaskStatus): Promise<number> {
    const last = await tx.task.aggregate({
      where: { projectId, status },
      _max: { position: true },
    });
    return (last._max.position ?? 0) + GAP;
  }

  /** Applies an update only if the caller saw the latest version (optimistic locking). */
  private async writeVersioned(
    tx: Tx,
    taskId: string,
    version: number,
    data: Prisma.TaskUncheckedUpdateManyInput,
  ): Promise<void> {
    const { count } = await tx.task.updateMany({ where: { id: taskId, version }, data });
    if (count === 0) {
      throw new ConflictError(VERSION_CONFLICT, "version_conflict");
    }
  }

  private async userName(tx: Tx, userId: string | null): Promise<string | null> {
    if (userId === null) return null;
    const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true } });
    return user?.name ?? null;
  }

  private async log(tx: Tx, taskId: string, actorId: string, entries: ActivityInput[]) {
    if (entries.length === 0) return;
    await tx.taskActivity.createMany({
      data: entries.map((entry) => ({
        taskId,
        actorId,
        type: entry.type,
        fromValue: entry.fromValue ?? null,
        toValue: entry.toValue?.slice(0, 200) ?? null,
      })),
    });
  }
}
