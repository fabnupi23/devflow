import type { Session } from "./types";

export interface ErrorDetail {
  path: string;
  message: string;
}

/** An error response from the API (`{ error: { code, message, details? } }`). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: ErrorDetail[] = [],
  ) {
    super(message);
    this.name = "ApiError";
  }

  get isConflict(): boolean {
    return this.code === "version_conflict";
  }
}

type SessionListener = (session: Session | null) => void;

/**
 * HTTP client for the DevFlow API.
 *
 * The access token lives only in memory (never in localStorage, out of reach of persistent XSS
 * theft). The refresh token is an httpOnly cookie the browser sends to /api/v1/auth only. When a
 * request gets 401 the client refreshes once and retries; concurrent 401s share one refresh,
 * because refresh tokens are single-use and a second parallel refresh would look like token theft.
 */
export class ApiClient {
  private accessToken: string | null = null;
  private refreshing: Promise<Session | null> | null = null;
  private readonly listeners = new Set<SessionListener>();

  constructor(
    private readonly baseUrl = "/api/v1",
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
  ) {}

  onSessionChange(listener: SessionListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Starts a session from a login/register/refresh response. */
  setSession(session: Session | null): void {
    this.accessToken = session?.accessToken ?? null;
    for (const listener of this.listeners) listener(session);
  }

  /** Exchanges the refresh cookie for a new session; concurrent callers share one request. */
  refresh(): Promise<Session | null> {
    this.refreshing ??= (async () => {
      try {
        const res = await this.fetchImpl(`${this.baseUrl}/auth/refresh`, {
          method: "POST",
          credentials: "same-origin",
        });
        const session = res.ok ? ((await res.json()) as Session) : null;
        this.setSession(session);
        return session;
      } catch {
        this.setSession(null);
        return null;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  async logout(): Promise<void> {
    try {
      await this.fetchImpl(`${this.baseUrl}/auth/logout`, {
        method: "POST",
        credentials: "same-origin",
      });
    } finally {
      this.setSession(null);
    }
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>("GET", path);
  }
  post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>("POST", path, body);
  }
  patch<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>("PATCH", path, body);
  }
  delete(path: string): Promise<void> {
    return this.request<void>("DELETE", path);
  }

  async request<T>(method: string, path: string, body?: unknown, retry = true): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;

    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      credentials: "same-origin",
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    if (res.status === 401 && retry && !path.startsWith("/auth/")) {
      const session = await this.refresh();
      if (session) return this.request<T>(method, path, body, false);
    }
    if (res.status === 204) return undefined as T;

    const payload: unknown = await res.json().catch(() => null);
    if (!res.ok) throw toApiError(res.status, payload);
    return payload as T;
  }
}

function toApiError(status: number, payload: unknown): ApiError {
  const error = (payload as { error?: Partial<ApiError> } | null)?.error;
  return new ApiError(
    status,
    typeof error?.code === "string" ? error.code : "http_error",
    typeof error?.message === "string" ? error.message : `Request failed (${status})`,
    Array.isArray(error?.details) ? error.details : [],
  );
}

/** Human-readable message for any thrown value. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const detail = error.details[0];
    return detail ? `${error.message}: ${detail.path} ${detail.message}` : error.message;
  }
  return "Something went wrong. Check your connection and try again.";
}

export const api = new ApiClient();
