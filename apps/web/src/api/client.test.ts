import { describe, expect, it, vi } from "vitest";
import { adaSession } from "../test/fake-api";
import { ApiClient, ApiError, errorMessage } from "./client";

const json = (status: number, body?: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("ApiClient", () => {
  it("sends the in-memory access token and parses JSON", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json(200, { ok: true }));
    const client = new ApiClient("/api/v1", fetchImpl);
    client.setSession(adaSession);
    await expect(client.get("/projects")).resolves.toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("/api/v1/projects");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token-1");
    expect(init?.credentials).toBe("same-origin");
  });

  it("refreshes once on 401 and retries the request", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(401, { error: { code: "unauthorized", message: "expired" } }))
      .mockResolvedValueOnce(json(200, { ...adaSession, accessToken: "token-2" }))
      .mockResolvedValueOnce(json(200, [1, 2]));
    const client = new ApiClient("/api/v1", fetchImpl);
    client.setSession(adaSession);
    await expect(client.get("/projects")).resolves.toEqual([1, 2]);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      "/api/v1/projects",
      "/api/v1/auth/refresh",
      "/api/v1/projects",
    ]);
    const retry = fetchImpl.mock.calls[2]![1]!;
    expect((retry.headers as Record<string, string>).Authorization).toBe("Bearer token-2");
  });

  it("shares a single refresh between concurrent 401 responses", async () => {
    let refreshes = 0;
    const fetchImpl = vi.fn<typeof fetch>((input, init): Promise<Response> => {
      if (typeof input === "string" && input.endsWith("/auth/refresh")) {
        refreshes += 1;
        return Promise.resolve(json(200, { ...adaSession, accessToken: "fresh" }));
      }
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      return Promise.resolve(auth === "Bearer fresh" ? json(200, {}) : json(401, {}));
    });
    const client = new ApiClient("/api/v1", fetchImpl);
    client.setSession(adaSession);
    await Promise.all([client.get("/a"), client.get("/b"), client.get("/c")]);
    expect(refreshes).toBe(1);
  });

  it("signs out when the refresh fails and surfaces the 401", async () => {
    const listener = vi.fn();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(401, { error: { code: "unauthorized", message: "expired" } }))
      .mockResolvedValueOnce(json(401, {}))
      .mockResolvedValue(json(401, {}));
    const client = new ApiClient("/api/v1", fetchImpl);
    client.onSessionChange(listener);
    await expect(client.get("/projects")).rejects.toMatchObject({
      status: 401,
      code: "unauthorized",
    });
    expect(listener).toHaveBeenLastCalledWith(null);
  });

  it("treats network failures during refresh as signed out", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("offline"));
    const client = new ApiClient("/api/v1", fetchImpl);
    await expect(client.refresh()).resolves.toBeNull();
  });

  it("does not try to refresh for auth endpoints", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        json(401, { error: { code: "unauthorized", message: "Invalid credentials" } }),
      );
    const client = new ApiClient("/api/v1", fetchImpl);
    await expect(client.post("/auth/login", {})).rejects.toBeInstanceOf(ApiError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("handles 204, errors without a JSON body and logout", async () => {
    const listener = vi.fn();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(204))
      .mockResolvedValueOnce(new Response("<html>bad gateway</html>", { status: 502 }))
      .mockResolvedValueOnce(json(204));
    const client = new ApiClient("/api/v1", fetchImpl);
    client.onSessionChange(listener);
    await expect(client.delete("/tasks/1")).resolves.toBeUndefined();
    await expect(client.patch("/tasks/1", { title: "x" })).rejects.toMatchObject({
      status: 502,
      code: "http_error",
      message: "Request failed (502)",
    });
    await client.logout();
    expect(listener).toHaveBeenCalledWith(null);
  });
});

describe("errorMessage", () => {
  it("formats API errors with their first detail", () => {
    const error = new ApiError(400, "validation_error", "Request validation failed", [
      { path: "title", message: "is required" },
    ]);
    expect(errorMessage(error)).toBe("Request validation failed: title is required");
    expect(errorMessage(new ApiError(409, "version_conflict", "Stale")).length).toBeGreaterThan(0);
    expect(new ApiError(409, "version_conflict", "Stale").isConflict).toBe(true);
    expect(errorMessage(new Error("boom"))).toMatch(/Something went wrong/);
  });
});
