import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { loadEnv } from "../../src/config/env.js";
import { errorHandler, toErrorBody } from "../../src/http/middleware/error-handler.js";
import { ConflictError, NotFoundError, ValidationError } from "../../src/lib/errors.js";
import { createLogger } from "../../src/lib/logger.js";

const base = {
  DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
  JWT_SECRET: "x".repeat(32),
};

describe("loadEnv", () => {
  it("applies defaults and parses CORS origins", () => {
    const env = loadEnv({ ...base, CORS_ORIGINS: "https://a.example, https://b.example ," });
    expect(env).toMatchObject({
      NODE_ENV: "development",
      PORT: 3000,
      ACCESS_TOKEN_TTL_SECONDS: 900,
      REFRESH_TOKEN_TTL_DAYS: 14,
      COOKIE_SECURE: false,
      CORS_ORIGINS: ["https://a.example", "https://b.example"],
    });
  });

  it("makes refresh cookies Secure by default in production", () => {
    expect(loadEnv({ ...base, NODE_ENV: "production" }).COOKIE_SECURE).toBe(true);
    expect(loadEnv({ ...base, NODE_ENV: "production", COOKIE_SECURE: "false" }).COOKIE_SECURE).toBe(
      false,
    );
    expect(loadEnv({ ...base, COOKIE_SECURE: "true" }).COOKIE_SECURE).toBe(true);
    expect(() => loadEnv({ ...base, COOKIE_SECURE: "yes" })).toThrow(/COOKIE_SECURE/);
  });

  it("rejects weak secrets and non-PostgreSQL URLs without echoing values", () => {
    expect(() => loadEnv({ ...base, JWT_SECRET: "short-secret" })).toThrow(/JWT_SECRET/);
    expect(() => loadEnv({ ...base, ACCESS_TOKEN_TTL_SECONDS: "5" })).toThrow(
      /ACCESS_TOKEN_TTL_SECONDS/,
    );
    try {
      loadEnv({ ...base, DATABASE_URL: "mysql://root:hunter2@db/x" });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).toMatch(/DATABASE_URL/);
      expect(String(error)).not.toMatch(/hunter2/);
    }
  });
});

describe("toErrorBody", () => {
  it("maps application errors with optional details and custom codes", () => {
    expect(toErrorBody(new NotFoundError("Gone"))).toEqual({
      status: 404,
      code: "not_found",
      message: "Gone",
    });
    expect(toErrorBody(new ConflictError("Stale", "version_conflict")).code).toBe(
      "version_conflict",
    );
    expect(toErrorBody(new ValidationError(undefined, [{ path: "a", message: "b" }]))).toEqual({
      status: 400,
      code: "validation_error",
      message: "Request validation failed",
      details: [{ path: "a", message: "b" }],
    });
  });

  it("hides the details of unexpected errors", () => {
    const body = toErrorBody(new Error("connection string postgres://secret@db"));
    expect(body).toEqual({ status: 500, code: "internal_error", message: "Internal server error" });
    expect(toErrorBody({ type: "something.else" }).status).toBe(500);
  });

  it("responds 500 without leaking the error message", async () => {
    const app = express();
    app.get("/boom", () => {
      throw new Error("database password is hunter2");
    });
    app.use(errorHandler(createLogger("silent")));
    const res = await request(app).get("/boom").expect(500);
    expect(JSON.stringify(res.body)).not.toContain("hunter2");
    expect(res.body.error.code).toBe("internal_error");
  });
});

describe("logger", () => {
  it("redacts credentials and tokens from structured logs", () => {
    const lines: string[] = [];
    const logger = createLogger("info", { write: (line: string) => lines.push(line) });
    logger.info(
      {
        password: "hunter2",
        refreshToken: "raw-refresh",
        session: { refreshToken: "nested-refresh" },
        req: { headers: { authorization: "Bearer abc", cookie: "devflow_refresh=xyz" } },
      },
      "login attempt",
    );
    const output = lines.join("");
    expect(output).toContain("login attempt");
    expect(output).toContain('"service":"devflow-api"');
    for (const secret of ["hunter2", "raw-refresh", "nested-refresh", "Bearer abc", "xyz"]) {
      expect(output).not.toContain(secret);
    }
  });
});
