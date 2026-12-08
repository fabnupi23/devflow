import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { REFRESH_COOKIE } from "../../src/modules/auth/auth.routes.js";
import {
  PASSWORD,
  bearer,
  createTestContext,
  refreshCookieFrom,
  signUp,
} from "../support/context.js";

const ctx = createTestContext();
const { app } = ctx;
const cookie = (token: string) => `${REFRESH_COOKIE}=${token}`;

beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

describe("registration and login", () => {
  it("registers, returns an access token and sets a hardened refresh cookie", async () => {
    const res = await request(app)
      .post("/api/v1/auth/register")
      .send({ email: "Ada@Example.com", password: PASSWORD, name: "Ada" })
      .expect(201);

    expect(res.body).toMatchObject({
      user: { email: "ada@example.com", name: "Ada" },
      tokenType: "Bearer",
      expiresIn: 900,
    });
    expect(res.body).not.toHaveProperty("refreshToken");
    expect(res.headers["cache-control"]).toBe("no-store");
    const setCookie = [res.headers["set-cookie"]].flat().join(";");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    expect(setCookie).toContain("Path=/api/v1/auth");
    expect(setCookie).not.toContain("Secure"); // COOKIE_SECURE defaults to false outside production
  });

  it("never returns the password hash", async () => {
    const account = await signUp(app, "ada@example.com");
    const me = await request(app).get("/api/v1/auth/me").set(bearer(account)).expect(200);
    expect(me.body).toEqual({
      id: account.id,
      email: "ada@example.com",
      name: "Test User",
    });
  });

  it("rejects duplicate emails, weak passwords and malformed input", async () => {
    await signUp(app, "ada@example.com");
    const duplicate = await request(app)
      .post("/api/v1/auth/register")
      .send({ email: "ADA@example.com", password: PASSWORD, name: "Other" })
      .expect(409);
    expect(duplicate.body.error.code).toBe("conflict");

    const weak = await request(app)
      .post("/api/v1/auth/register")
      .send({ email: "bob@example.com", password: "short", name: "Bob" })
      .expect(400);
    expect(weak.body.error.details[0].path).toBe("password");

    await request(app).post("/api/v1/auth/register").send({}).expect(400);
  });

  it("logs in with valid credentials and rejects wrong ones uniformly", async () => {
    await signUp(app, "ada@example.com");
    const ok = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "ada@example.com", password: PASSWORD })
      .expect(200);
    expect(ok.body.accessToken).toEqual(expect.any(String));

    const wrong = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "ada@example.com", password: "not-the-right-password" })
      .expect(401);
    const unknown = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "nobody@example.com", password: "not-the-right-password" })
      .expect(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });
});

describe("access tokens", () => {
  it("requires a valid bearer token", async () => {
    await request(app).get("/api/v1/auth/me").expect(401);
    await request(app).get("/api/v1/auth/me").set("Authorization", "Basic abc").expect(401);
    await request(app).get("/api/v1/auth/me").set("Authorization", "Bearer nope").expect(401);
  });

  it("rejects expired tokens and tokens of deleted users", async () => {
    const shortLived = createTestContext({ env: { ACCESS_TOKEN_TTL_SECONDS: "60" } });
    try {
      const account = await signUp(shortLived.app, "ada@example.com");
      const realNow = Date.now;
      Date.now = () => realNow() + 120_000;
      try {
        const res = await request(shortLived.app)
          .get("/api/v1/auth/me")
          .set(bearer(account))
          .expect(401);
        expect(res.body.error.message).toBe("Token has expired");
      } finally {
        Date.now = realNow;
      }
      await ctx.prisma.user.delete({ where: { id: account.id } });
      await request(app).get("/api/v1/auth/me").set(bearer(account)).expect(401);
    } finally {
      await shortLived.close();
    }
  });
});

describe("refresh token rotation", () => {
  it("rotates: a refresh returns a new access token and a new cookie", async () => {
    const account = await signUp(app, "ada@example.com");
    const res = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookie(account.refreshToken))
      .expect(200);
    const next = refreshCookieFrom(res.headers["set-cookie"]);
    expect(next).not.toBe(account.refreshToken);
    await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${res.body.accessToken}`)
      .expect(200);
    await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie(next)).expect(200);
  });

  it("detects reuse of a rotated token and revokes the whole session family", async () => {
    const account = await signUp(app, "ada@example.com");
    const first = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookie(account.refreshToken))
      .expect(200);
    const current = refreshCookieFrom(first.headers["set-cookie"]);

    // An attacker replays the old token: it fails and the cookie is cleared...
    const replay = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookie(account.refreshToken))
      .expect(401);
    expect([replay.headers["set-cookie"]].flat().join(";")).toMatch(/devflow_refresh=;/);

    // ...and the legitimate, newer token is revoked as well.
    await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie(current)).expect(401);
  });

  it("keeps other sessions of the same user alive", async () => {
    const account = await signUp(app, "ada@example.com");
    const login = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "ada@example.com", password: PASSWORD })
      .expect(200);
    const laptop = refreshCookieFrom(login.headers["set-cookie"]);

    await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie(account.refreshToken));
    await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie(account.refreshToken));
    await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie(laptop)).expect(200);
  });

  it("only one of two concurrent refreshes with the same token succeeds", async () => {
    const account = await signUp(app, "ada@example.com");
    const results = await Promise.all(
      [1, 2].map(() =>
        request(app).post("/api/v1/auth/refresh").set("Cookie", cookie(account.refreshToken)),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it("rejects missing, unknown, oversized and expired refresh tokens", async () => {
    await request(app).post("/api/v1/auth/refresh").expect(401);
    await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie("unknown")).expect(401);
    await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookie("x".repeat(500)))
      .expect(401);

    const account = await signUp(app, "ada@example.com");
    await ctx.prisma.refreshToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookie(account.refreshToken))
      .expect(401);
    expect(res.body.error.message).toMatch(/sign in again/);
  });

  it("logout revokes the session and clears the cookie", async () => {
    const account = await signUp(app, "ada@example.com");
    const res = await request(app)
      .post("/api/v1/auth/logout")
      .set("Cookie", cookie(account.refreshToken))
      .expect(204);
    expect([res.headers["set-cookie"]].flat().join(";")).toMatch(/devflow_refresh=;/);
    await request(app)
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookie(account.refreshToken))
      .expect(401);

    // Logging out without (or with an unknown) cookie is a harmless no-op.
    await request(app).post("/api/v1/auth/logout").expect(204);
    await request(app).post("/api/v1/auth/logout").set("Cookie", cookie("unknown")).expect(204);
  });
});

describe("rate limiting", () => {
  it("throttles repeated login attempts", async () => {
    const limited = createTestContext({ env: { AUTH_RATE_LIMIT: "2" } });
    try {
      const attempt = () =>
        request(limited.app)
          .post("/api/v1/auth/login")
          .send({ email: "nobody@example.com", password: "whatever-password" });
      await attempt().expect(401);
      await attempt().expect(401);
      const blocked = await attempt().expect(429);
      expect(blocked.body.error.code).toBe("rate_limited");
    } finally {
      await limited.close();
    }
  });
});
