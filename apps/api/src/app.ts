import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import type { Env } from "./config/env.js";
import { authenticate } from "./http/middleware/authenticate.js";
import { errorHandler, notFoundHandler } from "./http/middleware/error-handler.js";
import { requestLogging } from "./http/middleware/request-logging.js";
import { buildOpenApiDocument } from "./http/openapi.js";
import type { Logger } from "./lib/logger.js";
import type { PrismaClient } from "./lib/prisma.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { projectsRouter } from "./modules/projects/projects.routes.js";
import { ProjectService } from "./modules/projects/projects.service.js";
import { dashboardRouter } from "./modules/reports/reports.routes.js";
import { ReportService } from "./modules/reports/reports.service.js";
import { tasksRouter } from "./modules/tasks/tasks.routes.js";
import { TaskService } from "./modules/tasks/tasks.service.js";
import { VERSION } from "./version.js";

export interface AppDependencies {
  env: Env;
  prisma: PrismaClient;
  logger: Logger;
  /** Injectable clock for reports; defaults to the system time. */
  clock?: () => Date;
}

/** Application factory: all collaborators are injected, which keeps tests isolated. */
export function createApp({ env, prisma, logger, clock }: AppDependencies): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", env.TRUST_PROXY);
  app.set("query parser", "simple");

  app.use(requestLogging(logger));
  app.use(helmet());
  if (env.CORS_ORIGINS.length > 0) {
    // Only needed when the web app is served from another origin (e.g. the Vite dev server
    // without its proxy); in Docker the web container proxies /api, so requests are same-origin.
    app.use(
      cors({ origin: env.CORS_ORIGINS, credentials: true, exposedHeaders: ["X-Request-ID"] }),
    );
  }
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());

  const auth = new AuthService(prisma, env);
  const requireAuth = authenticate(auth);
  const projects = new ProjectService(prisma);
  const tasks = new TaskService(prisma);
  const reports = new ReportService(prisma, projects, clock);

  app.get("/health", async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: "ok", database: "ok", version: VERSION });
    } catch (error) {
      logger.error({ err: error }, "health check failed");
      res.status(503).json({ status: "degraded", database: "unavailable", version: VERSION });
    }
  });

  const openApi = buildOpenApiDocument(VERSION);
  app.get("/openapi.json", (_req, res) => {
    res.json(openApi);
  });
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(openApi));

  const v1 = express.Router();
  v1.use("/auth", authRouter(auth, requireAuth, env));
  v1.use("/dashboard", requireAuth, dashboardRouter(reports));
  v1.use("/projects", requireAuth, projectsRouter(projects, tasks, reports));
  v1.use("/tasks", requireAuth, tasksRouter(tasks));
  app.use("/api/v1", v1);

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
