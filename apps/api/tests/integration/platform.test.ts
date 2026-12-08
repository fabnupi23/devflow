import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { createLogger } from "../../src/lib/logger.js";
import { createPrismaClient } from "../../src/lib/prisma.js";
import { createTestContext } from "../support/context.js";

const ctx = createTestContext({ env: { CORS_ORIGINS: "http://localhost:5173" } });
afterAll(() => ctx.close());

describe("platform", () => {
  it("reports health with the database status", async () => {
    const res = await request(ctx.app).get("/health").expect(200);
    expect(res.body).toEqual({ status: "ok", database: "ok", version: "1.0.0" });
  });

  it("reports a degraded status when the database is unreachable", async () => {
    const prisma = createPrismaClient("postgresql://nobody:nothing@127.0.0.1:1/none");
    const app = createApp({ env: ctx.env, prisma, logger: createLogger("silent") });
    const res = await request(app).get("/health").expect(503);
    expect(res.body.database).toBe("unavailable");
    await prisma.$disconnect();
  });

  it("serves the OpenAPI document and Swagger UI", async () => {
    const spec = await request(ctx.app).get("/openapi.json").expect(200);
    expect(spec.body.openapi).toBe("3.1.0");
    expect(Object.keys(spec.body.paths)).toContain("/api/v1/tasks/{taskId}/move");
    await request(ctx.app).get("/docs/").expect(200);
  });

  it("sets security headers and hides the framework", async () => {
    const res = await request(ctx.app).get("/health");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-request-id"]).toEqual(expect.any(String));
  });

  it("allows credentialed CORS only for configured origins", async () => {
    const allowed = await request(ctx.app)
      .options("/api/v1/auth/refresh")
      .set("Origin", "http://localhost:5173")
      .set("Access-Control-Request-Method", "POST");
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    expect(allowed.headers["access-control-allow-credentials"]).toBe("true");

    const denied = await request(ctx.app).get("/health").set("Origin", "https://evil.example");
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("returns JSON errors for unknown routes, bad JSON and oversized bodies", async () => {
    const missing = await request(ctx.app).get("/api/v1/nothing").expect(404);
    expect(missing.body.error.code).toBe("not_found");

    const badJson = await request(ctx.app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send("{not json")
      .expect(400);
    expect(badJson.body.error.code).toBe("invalid_json");

    await request(ctx.app)
      .post("/api/v1/auth/login")
      .send({ email: "a@b.co", password: "x".repeat(200_000) })
      .expect(413);
  });
});
