/**
 * Loads a demo workspace: three users, two projects and ~30 tasks spread over the board, with
 * completion history so the reports have data. Re-running it replaces the previous demo data.
 *
 *   DEMO_PASSWORD=<a password of your choice> npm run db:seed -w apps/api
 *
 * The password is read from the environment on purpose: no credential is stored in the repo.
 */
import "dotenv/config";
import { hash } from "@node-rs/argon2";
import type { TaskPriority, TaskStatus } from "../generated/prisma/enums.js";
import { createPrismaClient } from "../lib/prisma.js";
import { passwordSchema } from "../modules/auth/auth.schemas.js";
import { GAP } from "../modules/tasks/ordering.js";

const DEMO_DOMAIN = "devflow.demo";
const DAY = 86_400_000;

const users = [
  { key: "ada", name: "Ada Lovelace" },
  { key: "grace", name: "Grace Hopper" },
  { key: "linus", name: "Linus Torvalds" },
] as const;
type UserKey = (typeof users)[number]["key"];

interface SeedTask {
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee?: UserKey;
  /** Days from today (negative = overdue). */
  due?: number;
  /** Created this many days ago. */
  age: number;
  /** For DONE tasks: completed this many days ago. */
  doneAgo?: number;
}

const projects: { key: string; name: string; description: string; tasks: SeedTask[] }[] = [
  {
    key: "WEB",
    name: "Website Relaunch",
    description: "New marketing site with a faster checkout and an accessible design system.",
    tasks: [
      {
        title: "Audit current site performance",
        status: "DONE",
        priority: "HIGH",
        assignee: "ada",
        age: 50,
        doneAgo: 45,
      },
      {
        title: "Define design tokens",
        status: "DONE",
        priority: "MEDIUM",
        assignee: "grace",
        age: 44,
        doneAgo: 37,
      },
      {
        title: "Build component library",
        status: "DONE",
        priority: "HIGH",
        assignee: "grace",
        age: 40,
        doneAgo: 24,
      },
      {
        title: "Set up CI pipeline",
        status: "DONE",
        priority: "URGENT",
        assignee: "linus",
        age: 35,
        doneAgo: 33,
      },
      {
        title: "Migrate blog content",
        status: "DONE",
        priority: "LOW",
        assignee: "ada",
        age: 30,
        doneAgo: 16,
      },
      {
        title: "Implement new navigation",
        status: "DONE",
        priority: "MEDIUM",
        assignee: "grace",
        age: 21,
        doneAgo: 9,
      },
      {
        title: "Accessibility review of forms",
        status: "DONE",
        priority: "HIGH",
        assignee: "ada",
        age: 14,
        doneAgo: 3,
      },
      {
        title: "Optimise hero images",
        status: "DONE",
        priority: "MEDIUM",
        assignee: "linus",
        age: 6,
        doneAgo: 1,
      },
      {
        title: "Checkout redesign",
        status: "IN_REVIEW",
        priority: "URGENT",
        assignee: "ada",
        due: 2,
        age: 12,
      },
      {
        title: "Cookie consent banner",
        status: "IN_REVIEW",
        priority: "MEDIUM",
        assignee: "linus",
        due: 5,
        age: 8,
      },
      {
        title: "Product page templates",
        status: "IN_PROGRESS",
        priority: "HIGH",
        assignee: "grace",
        due: -2,
        age: 10,
      },
      {
        title: "Search with typo tolerance",
        status: "IN_PROGRESS",
        priority: "MEDIUM",
        assignee: "ada",
        due: 9,
        age: 7,
      },
      {
        title: "Set up error monitoring",
        status: "IN_PROGRESS",
        priority: "HIGH",
        assignee: "linus",
        due: 4,
        age: 5,
      },
      {
        title: "Localise into Spanish",
        status: "TODO",
        priority: "MEDIUM",
        assignee: "grace",
        due: 20,
        age: 4,
      },
      { title: "Newsletter sign-up flow", status: "TODO", priority: "LOW", due: 25, age: 3 },
      {
        title: "Load test the checkout API",
        status: "TODO",
        priority: "HIGH",
        assignee: "linus",
        due: -1,
        age: 6,
      },
      { title: "Write launch announcement", status: "TODO", priority: "LOW", age: 2 },
      { title: "Configure CDN caching rules", status: "TODO", priority: "MEDIUM", age: 1 },
    ],
  },
  {
    key: "MOB",
    name: "Mobile App",
    description: "Companion app for order tracking and push notifications.",
    tasks: [
      {
        title: "Choose cross-platform framework",
        status: "DONE",
        priority: "HIGH",
        assignee: "linus",
        age: 28,
        doneAgo: 25,
      },
      {
        title: "Authentication screens",
        status: "DONE",
        priority: "HIGH",
        assignee: "ada",
        age: 22,
        doneAgo: 11,
      },
      {
        title: "Order list and detail",
        status: "DONE",
        priority: "MEDIUM",
        assignee: "ada",
        age: 15,
        doneAgo: 4,
      },
      {
        title: "Push notification service",
        status: "IN_PROGRESS",
        priority: "URGENT",
        assignee: "linus",
        due: 3,
        age: 9,
      },
      {
        title: "Offline mode for order history",
        status: "IN_PROGRESS",
        priority: "MEDIUM",
        assignee: "ada",
        due: 12,
        age: 6,
      },
      {
        title: "App store screenshots",
        status: "TODO",
        priority: "LOW",
        assignee: "grace",
        due: 30,
        age: 2,
      },
      { title: "Crash reporting", status: "TODO", priority: "HIGH", due: -3, age: 8 },
      { title: "Dark mode", status: "TODO", priority: "LOW", age: 1 },
    ],
  },
];

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL must be set");
  const password = passwordSchema.safeParse(process.env.DEMO_PASSWORD ?? "");
  if (!password.success) {
    throw new Error(
      "Set DEMO_PASSWORD to the password the demo accounts should use (12+ characters).",
    );
  }

  const prisma = createPrismaClient(databaseUrl);
  try {
    const now = Date.now();
    const today = new Date(new Date(now).toISOString().slice(0, 10) + "T00:00:00.000Z");
    const passwordHash = await hash(password.data);

    await prisma.$transaction(async (tx) => {
      // Replace earlier demo data (projects first: tasks reference their reporters).
      await tx.project.deleteMany({ where: { key: { in: projects.map((p) => p.key) } } });
      await tx.user.deleteMany({ where: { email: { endsWith: `@${DEMO_DOMAIN}` } } });

      const ids = {} as Record<UserKey, string>;
      for (const user of users) {
        const created = await tx.user.create({
          data: { email: `${user.key}@${DEMO_DOMAIN}`, name: user.name, passwordHash },
        });
        ids[user.key] = created.id;
      }

      for (const project of projects) {
        const created = await tx.project.create({
          data: {
            key: project.key,
            name: project.name,
            description: project.description,
            taskCounter: project.tasks.length,
            members: {
              create: [
                { userId: ids.ada, role: "OWNER" },
                { userId: ids.grace, role: "ADMIN" },
                { userId: ids.linus, role: "MEMBER" },
              ],
            },
          },
        });
        const perColumn: Partial<Record<TaskStatus, number>> = {};
        for (const [index, task] of project.tasks.entries()) {
          const slot = (perColumn[task.status] ?? 0) + 1;
          perColumn[task.status] = slot;
          const createdAt = new Date(now - task.age * DAY);
          await tx.task.create({
            data: {
              projectId: created.id,
              number: index + 1,
              title: task.title,
              status: task.status,
              priority: task.priority,
              position: slot * GAP,
              assigneeId: task.assignee ? ids[task.assignee] : null,
              reporterId: ids.ada,
              dueDate: task.due === undefined ? null : new Date(today.getTime() + task.due * DAY),
              createdAt,
              completedAt: task.doneAgo === undefined ? null : new Date(now - task.doneAgo * DAY),
              activities: {
                create: { actorId: ids.ada, type: "CREATED", toValue: task.title, createdAt },
              },
            },
          });
        }
      }
    });

    const taskCount = projects.reduce((n, p) => n + p.tasks.length, 0);
    process.stdout.write(
      `Seeded ${users.length} users, ${projects.length} projects and ${taskCount} tasks. ` +
        `Sign in as ada@${DEMO_DOMAIN} (or grace@, linus@) with DEMO_PASSWORD.
`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`Seeding failed: ${error instanceof Error ? error.message : String(error)}
`);
  process.exit(1);
});
