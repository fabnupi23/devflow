import "dotenv/config";
import type { Express } from "express";
import request from "supertest";
import { createApp } from "../../src/app.js";
import { type Env, loadEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/lib/logger.js";
import { createPrismaClient, type PrismaClient } from "../../src/lib/prisma.js";
import { REFRESH_COOKIE } from "../../src/modules/auth/auth.routes.js";

export const PASSWORD = "correct-horse-battery-staple";
export const TEST_JWT_SECRET = "test-only-jwt-secret-with-enough-entropy-0123456789";

export interface TestContext {
  app: Express;
  prisma: PrismaClient;
  env: Env;
  reset(): Promise<void>;
  close(): Promise<void>;
}

export interface TestContextOptions {
  env?: Record<string, string>;
  clock?: () => Date;
}

export function createTestContext(options: TestContextOptions = {}): TestContext {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    JWT_SECRET: TEST_JWT_SECRET,
    LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? "silent",
    AUTH_RATE_LIMIT: "1000",
    ...options.env,
  });
  const prisma = createPrismaClient(env.DATABASE_URL);
  const app = createApp({ env, prisma, logger: createLogger(env.LOG_LEVEL), clock: options.clock });
  return {
    app,
    prisma,
    env,
    async reset() {
      await prisma.$executeRawUnsafe("TRUNCATE users, projects CASCADE");
    },
    async close() {
      await prisma.$disconnect();
    },
  };
}

export interface Account {
  id: string;
  email: string;
  name: string;
  token: string;
  /** Raw refresh token taken from the Set-Cookie header. */
  refreshToken: string;
}

export function refreshCookieFrom(setCookie: string[] | string | undefined): string {
  const header = [setCookie ?? []].flat().find((c) => c.startsWith(`${REFRESH_COOKIE}=`));
  if (!header) throw new Error("response did not set the refresh cookie");
  return decodeURIComponent(header.slice(REFRESH_COOKIE.length + 1).split(";")[0] ?? "");
}

export async function signUp(app: Express, email: string, name = "Test User"): Promise<Account> {
  const res = await request(app)
    .post("/api/v1/auth/register")
    .send({ email, password: PASSWORD, name })
    .expect(201);
  const body = res.body as { user: { id: string }; accessToken: string };
  return {
    id: body.user.id,
    email,
    name,
    token: body.accessToken,
    refreshToken: refreshCookieFrom(res.headers["set-cookie"]),
  };
}

export const bearer = (account: Account) => ({ Authorization: `Bearer ${account.token}` });

export interface ProjectRef {
  id: string;
  key: string;
}

export async function createProject(
  app: Express,
  owner: Account,
  key = "WEB",
): Promise<ProjectRef> {
  const res = await request(app)
    .post("/api/v1/projects")
    .set(bearer(owner))
    .send({ key, name: `Project ${key}` })
    .expect(201);
  return res.body as ProjectRef;
}

export async function addMember(
  app: Express,
  project: ProjectRef,
  actor: Account,
  member: Account,
  role: "ADMIN" | "MEMBER" | "VIEWER" = "MEMBER",
): Promise<void> {
  await request(app)
    .post(`/api/v1/projects/${project.id}/members`)
    .set(bearer(actor))
    .send({ email: member.email, role })
    .expect(201);
}

export interface TaskRef {
  id: string;
  key: string;
  status: string;
  position: number;
  version: number;
}

export async function createTask(
  app: Express,
  project: ProjectRef,
  actor: Account,
  fields: Record<string, unknown> = {},
): Promise<TaskRef> {
  const res = await request(app)
    .post(`/api/v1/projects/${project.id}/tasks`)
    .set(bearer(actor))
    .send({ title: "A task", ...fields })
    .expect(201);
  return res.body as TaskRef;
}

/** Registers `<name>@example.com` for every name, in parallel; the tuple keeps its length. */
export async function signUpAll<const N extends readonly string[]>(
  app: Express,
  names: N,
): Promise<{ [K in keyof N]: Account }> {
  const accounts = await Promise.all(names.map((n) => signUp(app, `${n}@example.com`, n)));
  return accounts as { [K in keyof N]: Account };
}
