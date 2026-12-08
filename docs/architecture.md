# Architecture

This document explains how DevFlow is put together and why. For setup instructions see
the [README](../README.md).

## System overview

DevFlow is an npm-workspaces monorepo with two applications:

| Workspace  | Role                                  | Runtime in production           |
| ---------- | ------------------------------------- | ------------------------------- |
| `apps/api` | REST API, business rules, persistence | Node.js 24 container, non-root  |
| `apps/web` | Single-page React client              | Static files in nginx, non-root |

PostgreSQL is the only stateful component. The browser talks to one origin: nginx serves
the bundle and forwards `/api/*` to the API. The Vite dev server (`npm run dev:web`) and
`vite preview` (used by the end-to-end tests) proxy `/api` the same way, so cookies and
security headers behave identically in every environment.

## Backend

### Layers

```mermaid
flowchart TB
    R["Routers<br/>parse params/query/body with Zod"] --> S["Services<br/>business rules + authorization"]
    S --> P["Prisma client"]
    P --> DB[(PostgreSQL)]
    M["Middleware<br/>request id + logging · helmet · JSON limit · cookies · bearer auth"] --> R
    S -. throws .-> E["AppError subclasses"]
    E --> H["Error handler<br/>{ error: { code, message, details, requestId } }"]
```

- `createApp({ env, prisma, logger, clock })` builds the whole application from injected
  collaborators. Tests create isolated apps with their own configuration and a fixed
  clock. `server.ts` adds only process concerns: the listener and graceful shutdown.
- Express 5 forwards rejected promises from async handlers to the error handler, so no
  route wraps its body in `try/catch`.
- Every error a client can see is an `AppError` with a stable machine-readable `code`
  (`validation_error`, `version_conflict`, `project_archived`...). Anything else becomes
  a generic `500` and is logged with its stack, never returned.

### Modules

| Module     | Responsibility                                                                        |
| ---------- | ------------------------------------------------------------------------------------- |
| `auth`     | Registration, login, refresh rotation with reuse detection, logout, bearer middleware |
| `projects` | Projects, membership and the role hierarchy (`access.ts` holds the shared checks)     |
| `tasks`    | Tasks, ordering, moves, comments and the activity log                                 |
| `reports`  | Project report and personal dashboard (aggregations in SQL)                           |

### Authorization model

```text
OWNER (4)  >  ADMIN (3)  >  MEMBER (2)  >  VIEWER (1)
```

- `requireRole(projectId, userId, minimum)` is called by every project-scoped operation.
  A user who is not a member gets `404 Project not found` (or `Task not found`). The
  response is identical to a non-existent id, so ids cannot be probed. A member below the
  required rank gets `403`.
- A member can only be managed (role change, removal) by someone with a **strictly
  higher** rank, and can only be granted a role **strictly below** the actor's own. Hence
  only the owner can create admins, and ownership is never transferable through the API.
- Archived projects are read-only: task writes return `409 project_archived`.

### Task ordering

Cards in a column are sorted by a floating-point `position`:

```text
insert at index i between neighbours a (before) and b (after):
  no neighbours        -> 1024
  only b               -> b - 1024
  only a               -> a + 1024
  b - a > 1e-6         -> (a + b) / 2          one row written
  otherwise            -> renumber the column (1024, 2048, ...) and place at (i + 1) * 1024
```

`placeAt()` in `modules/tasks/ordering.ts` is a pure function with its own unit tests.
`TaskService.move()` runs it inside an interactive transaction, along with the version
check, the status change, `completedAt` bookkeeping and the activity entry. The client
sends only `{ version, status, index }`. The server never trusts a client-computed
position.

### Concurrency

| Situation                          | Mechanism                                                                                |
| ---------------------------------- | ---------------------------------------------------------------------------------------- |
| Two people edit the same task      | `UPDATE ... WHERE id = $1 AND version = $2`; zero rows updated -> `409 version_conflict` |
| Two tasks created at the same time | `UPDATE projects SET task_counter = task_counter + 1 RETURNING` inside the transaction   |
| One refresh token used twice       | `UPDATE refresh_tokens SET used_at = now() WHERE used_at IS NULL`; zero rows -> reuse    |
| Member removed while assigned      | Unassign their open tasks and delete the membership in one transaction                   |

### Reports

`ReportService` runs independent aggregations in parallel (`Promise.all`):

- `groupBy` queries for status, priority, workload and the overdue count;
- two raw SQL queries (tagged templates, so they are parameterised):
  - **throughput**: `date_trunc('week', completed_at AT TIME ZONE 'UTC')` over the last 8
    ISO weeks. Missing weeks are filled with zeros in TypeScript.
  - **cycle time**: average and `percentile_cont(0.5)` of `completed_at - created_at` for
    tasks finished in the last 30 days.

Due dates are calendar dates (`DATE`), compared against "today" at UTC midnight. The
clock is injectable, which keeps the report tests deterministic.

## Frontend

### Structure

| Folder        | Contents                                                                    |
| ------------- | --------------------------------------------------------------------------- |
| `api/`        | `ApiClient` (fetch wrapper), response types, TanStack Query hooks           |
| `auth/`       | `AuthProvider`: restores the session on load, exposes login/register/logout |
| `pages/`      | Route components; `ProjectLayout` loads the project once for its tabs       |
| `components/` | Layout shell and small accessible primitives (modal, avatar, progress...)   |
| `lib/`        | Pure helpers with unit tests (board grouping/filtering, formatting, roles)  |

### Session handling

- The access token lives in a private field of `ApiClient`. It is lost on reload by
  design. On start-up `AuthProvider` calls `POST /auth/refresh`, and the httpOnly cookie
  restores the session.
- On a `401`, the client refreshes and retries the request once. Concurrent `401`s share a
  single refresh promise, because two parallel refreshes would trip reuse detection. React
  StrictMode's double effect in development is a real-world example of this.
- When a refresh fails, the session listener signs the user out and the query cache is
  cleared, so the next user never sees the previous user's data.

### Board interaction

- dnd-kit provides pointer, touch and keyboard dragging (space to lift, arrows to move,
  space to drop) with screen-reader announcements.
- While dragging, a local copy of the column ids is rearranged. On drop, the final index
  is sent to `/move`. `useMoveTask` updates the TanStack Query cache optimistically, rolls
  back on error, and refetches the board, report and dashboard when the call settles.
- When filters are active, dragging is disabled and the toolbar says so. Cards remain
  buttons that open the task drawer.

### Styling

Plain CSS with custom properties, no UI framework. Chart colours come from a validated
categorical palette: the two series pass the colour-vision-deficiency separation checks.
Every chart is backed by visible numbers or a "View as table" disclosure.

## Delivery

```mermaid
flowchart LR
    subgraph CI["GitHub Actions"]
        Q[quality<br/>lint · format · types · audit]
        A[api tests<br/>Node 22 & 24 + PostgreSQL]
        W[web tests]
        E[e2e<br/>Playwright + PostgreSQL]
        D[docker<br/>build · compose · smoke]
    end
    Q --> D
    A --> E
    W --> E
    A --> D
    W --> D
```

- `apps/api/Dockerfile`: multi-stage build. Install the API workspace, generate the
  Prisma client, compile, then copy production dependencies and `dist` into a clean,
  non-root image with a health check.
- `apps/web/Dockerfile`: builds the bundle and serves it with `nginx-unprivileged`, which
  adds the CSP and the other security headers and proxies `/api`.
- `docker-compose.yml`: PostgreSQL, then a one-shot `migrate` job (the build stage runs
  `prisma migrate deploy`), then the API, then the web container. The API never migrates
  on start-up.
