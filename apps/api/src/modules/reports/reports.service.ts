import type { TaskPriority, TaskStatus } from "../../generated/prisma/enums.js";
import type { PrismaClient } from "../../lib/prisma.js";
import { requireRole } from "../projects/access.js";
import { type ProjectService, progressPercent } from "../projects/projects.service.js";
import { TASK_PRIORITIES, TASK_STATUSES } from "../tasks/tasks.schemas.js";

export const THROUGHPUT_WEEKS = 8;
export const CYCLE_TIME_DAYS = 30;
const DAY_MS = 86_400_000;

/** Midnight UTC of the given instant: due dates are calendar dates stored at UTC midnight. */
export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Monday 00:00 UTC of the ISO week containing `now` (matches PostgreSQL `date_trunc('week')`). */
export function startOfUtcWeek(now: Date): Date {
  const day = startOfUtcDay(now);
  const sinceMonday = (day.getUTCDay() + 6) % 7;
  return new Date(day.getTime() - sinceMonday * DAY_MS);
}

const isoDate = (date: Date): string => date.toISOString().slice(0, 10);
const round1 = (value: number): number => Math.round(value * 10) / 10;

export class ReportService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly projects: ProjectService,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async projectReport(projectId: string, userId: string) {
    await requireRole(this.prisma, projectId, userId, "VIEWER");
    const now = this.clock();
    const today = startOfUtcDay(now);
    const open = { projectId, status: { not: "DONE" as const } };

    const [byStatus, byPriority, overdue, workload, members, throughputRows, cycleRows] =
      await Promise.all([
        this.prisma.task.groupBy({ by: ["status"], where: { projectId }, _count: { _all: true } }),
        this.prisma.task.groupBy({ by: ["priority"], where: open, _count: { _all: true } }),
        this.prisma.task.count({ where: { ...open, dueDate: { lt: today } } }),
        this.prisma.task.groupBy({
          by: ["assigneeId", "status"],
          where: { projectId },
          _count: { _all: true },
        }),
        this.prisma.projectMember.findMany({
          where: { projectId },
          select: { user: { select: { id: true, name: true } } },
        }),
        this.throughput(projectId, now),
        this.cycleTime(projectId, now),
      ]);

    const statusCounts = Object.fromEntries(
      TASK_STATUSES.map((s) => [s, byStatus.find((r) => r.status === s)?._count._all ?? 0]),
    ) as Record<TaskStatus, number>;
    const total = Object.values(statusCounts).reduce((sum, n) => sum + n, 0);

    const names = new Map(members.map((m) => [m.user.id, m.user.name]));
    const people = new Map<string | null, { open: number; done: number }>();
    for (const row of workload) {
      const entry = people.get(row.assigneeId) ?? { open: 0, done: 0 };
      if (row.status === "DONE") entry.done += row._count._all;
      else entry.open += row._count._all;
      people.set(row.assigneeId, entry);
    }

    return {
      generatedAt: now,
      totals: {
        total,
        done: statusCounts.DONE,
        open: total - statusCounts.DONE,
        overdue,
        progress: progressPercent(statusCounts.DONE, total),
      },
      byStatus: statusCounts,
      openByPriority: Object.fromEntries(
        TASK_PRIORITIES.map((p) => [p, byPriority.find((r) => r.priority === p)?._count._all ?? 0]),
      ) as Record<TaskPriority, number>,
      workload: [...people.entries()]
        .map(([id, counts]) => ({
          assignee: id === null ? null : { id, name: names.get(id) ?? "Former member" },
          ...counts,
        }))
        .sort((a, b) => b.open - a.open || b.done - a.done),
      throughput: throughputRows,
      cycleTime: cycleRows,
    };
  }

  async dashboard(userId: string) {
    const now = this.clock();
    const today = startOfUtcDay(now);
    const inAWeek = new Date(today.getTime() + 7 * DAY_MS);
    const mine = {
      assigneeId: userId,
      status: { not: "DONE" as const },
      project: { archivedAt: null },
    };

    const [openCount, overdue, dueSoon, completedThisWeek, myTasks, projects] = await Promise.all([
      this.prisma.task.count({ where: mine }),
      this.prisma.task.count({ where: { ...mine, dueDate: { lt: today } } }),
      this.prisma.task.count({ where: { ...mine, dueDate: { gte: today, lte: inAWeek } } }),
      this.prisma.task.count({
        where: { assigneeId: userId, completedAt: { gte: new Date(now.getTime() - 7 * DAY_MS) } },
      }),
      this.prisma.task.findMany({
        where: mine,
        select: {
          id: true,
          number: true,
          title: true,
          status: true,
          priority: true,
          dueDate: true,
          project: { select: { id: true, key: true, name: true } },
        },
        orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }],
        take: 20,
      }),
      this.projects.list(userId, false),
    ]);

    return {
      generatedAt: now,
      stats: { open: openCount, overdue, dueSoon, completedThisWeek },
      myTasks: myTasks.map((t) => ({
        id: t.id,
        key: `${t.project.key}-${t.number}`,
        title: t.title,
        status: t.status,
        priority: t.priority,
        dueDate: t.dueDate === null ? null : isoDate(t.dueDate),
        overdue: t.dueDate !== null && t.dueDate < today,
        project: t.project,
      })),
      projects,
    };
  }

  /** Tasks completed per ISO week (UTC) for the last THROUGHPUT_WEEKS weeks, oldest first. */
  private async throughput(projectId: string, now: Date) {
    const thisWeek = startOfUtcWeek(now);
    const from = new Date(thisWeek.getTime() - (THROUGHPUT_WEEKS - 1) * 7 * DAY_MS);
    const rows = await this.prisma.$queryRaw<{ week: string; completed: number }[]>`
      SELECT to_char(date_trunc('week', completed_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS week,
             COUNT(*)::int AS completed
      FROM tasks
      WHERE project_id = ${projectId}::uuid AND status = 'DONE' AND completed_at >= ${from}
      GROUP BY 1`;
    const counts = new Map(rows.map((r) => [r.week, r.completed]));
    return Array.from({ length: THROUGHPUT_WEEKS }, (_, i) => {
      const week = isoDate(new Date(from.getTime() + i * 7 * DAY_MS));
      return { week, completed: counts.get(week) ?? 0 };
    });
  }

  /** Hours from creation to completion for tasks finished in the last CYCLE_TIME_DAYS days. */
  private async cycleTime(projectId: string, now: Date) {
    const from = new Date(now.getTime() - CYCLE_TIME_DAYS * DAY_MS);
    const [row] = await this.prisma.$queryRaw<
      { samples: number; average: number | null; median: number | null }[]
    >`
      SELECT COUNT(*)::int AS samples,
             AVG(hours)::float8 AS average,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY hours)::float8 AS median
      FROM (
        SELECT EXTRACT(EPOCH FROM (completed_at - created_at)) / 3600 AS hours
        FROM tasks
        WHERE project_id = ${projectId}::uuid AND status = 'DONE' AND completed_at >= ${from}
      ) AS done_tasks`;
    const average = row?.average ?? null;
    const median = row?.median ?? null;
    return {
      windowDays: CYCLE_TIME_DAYS,
      samples: row?.samples ?? 0,
      averageHours: average === null ? null : round1(average),
      medianHours: median === null ? null : round1(median),
    };
  }
}
