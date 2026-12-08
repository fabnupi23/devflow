import type { Session } from "../api/types";

type Handler = (body: unknown, match: RegExpMatchArray) => { status?: number; body?: unknown };
export interface Call {
  method: string;
  path: string;
  body: unknown;
  authorization: string | null;
}

/**
 * Minimal in-memory stand-in for the DevFlow API, used to render real pages in tests.
 * Routes are "METHOD /regex" strings; unknown routes answer 404 like the real API.
 */
export function fakeApi(
  routes: Record<string, Handler>,
  options: { session?: Session | null } = {},
) {
  const calls: Call[] = [];
  let session = options.session ?? null;
  const json = (status: number, body?: unknown) =>
    new Response(status === 204 ? null : JSON.stringify(body ?? {}), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const fetchImpl: typeof fetch = (input, init = {}) => {
    const raw = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    const url = new URL(raw, "http://localhost");
    const path = url.pathname.replace(/^\/api\/v1/, "") + url.search;
    const method = (init.method ?? "GET").toUpperCase();
    const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ method, path, body, authorization: headers.Authorization ?? null });

    if (method === "POST" && path === "/auth/refresh") {
      return Promise.resolve(
        session
          ? json(200, session)
          : json(401, { error: { code: "unauthorized", message: "Session expired" } }),
      );
    }
    if (method === "POST" && path === "/auth/logout") {
      session = null;
      return Promise.resolve(json(204));
    }
    for (const [route, handler] of Object.entries(routes)) {
      const [routeMethod, pattern] = route.split(" ");
      const match = path.match(new RegExp(`^${pattern}$`));
      if (routeMethod === method && match) {
        const result = handler(body, match);
        if (
          method === "POST" &&
          /^\/auth\/(login|register)$/.test(path) &&
          (result.status ?? 200) < 300
        ) {
          session = result.body as Session;
        }
        return Promise.resolve(json(result.status ?? 200, result.body));
      }
    }
    return Promise.resolve(
      json(404, { error: { code: "not_found", message: `No fake for ${method} ${path}` } }),
    );
  };

  return { fetchImpl, calls };
}

export const ada = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "ada@example.com",
  name: "Ada Lovelace",
};
export const grace = {
  id: "22222222-2222-4222-8222-222222222222",
  email: "grace@example.com",
  name: "Grace Hopper",
};
export const adaSession: Session = {
  user: ada,
  accessToken: "token-1",
  tokenType: "Bearer",
  expiresIn: 900,
};
