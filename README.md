# DevFlow

[![CI](https://github.com/fabnupi23/devflow/actions/workflows/ci.yml/badge.svg)](https://github.com/fabnupi23/devflow/actions/workflows/ci.yml)
![React](https://img.shields.io/badge/React-19-61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6)
![Node.js](https://img.shields.io/badge/node-22%20%7C%2024-339933)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Prisma%207-336791)
![License](https://img.shields.io/badge/license-MIT-green)

**DevFlow is a full-stack project and task management system: Kanban boards, role-based
teams, progress tracking and reports.** It is built with React, TypeScript, Node.js,
Express, PostgreSQL and Prisma.

Teams create projects, invite members with a role, plan work as tasks on a drag-and-drop
board, discuss tasks in comments, and follow progress on a per-project report and a
personal dashboard.

![Kanban board](docs/screenshots/board.png)

---

## Table of contents

1. [Objectives](#objectives)
2. [Features](#features)
3. [Architecture](#architecture)
4. [Technology stack](#technology-stack)
5. [Getting started](#getting-started)
6. [Configuration](#configuration)
7. [API overview](#api-overview)
8. [Screenshots](#screenshots)
9. [Database design](#database-design)
10. [Security](#security)
11. [Testing and quality](#testing-and-quality)
12. [Project structure](#project-structure)
13. [Design decisions](#design-decisions)
14. [Roadmap](#roadmap)
15. [License](#license)

## Objectives

- Build a complete product, not just an API: a typed React client and a REST backend that
  share one repository, one CI pipeline and one deployment story.
- Solve the problems that make collaborative boards hard:
  - ordering cards without rewriting whole columns;
  - concurrent edits by several people;
  - per-project permissions that cannot be probed from outside.
- Handle browser authentication properly: short-lived access tokens in memory, rotating
  refresh tokens in httpOnly cookies, and detection of stolen refresh tokens.
- Test every layer: unit and integration tests for the API against real PostgreSQL,
  component tests for the UI, and end-to-end tests that drag real cards in a real browser.

## Features

| Area           | What is implemented                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------------------- |
| Authentication | Register and sign in; 15-minute access token kept in memory; rotating refresh token in an httpOnly cookie   |
| Projects       | Unique keys (`WEB`, `MOB`) used in task ids such as `WEB-12`; description; archive (read-only) and restore  |
| Teams          | Owner / admin / member / viewer roles; invite registered users by email; members can leave                  |
| Kanban board   | Four columns, drag-and-drop between and within columns (mouse, touch and keyboard), optimistic updates      |
| Tasks          | Title, description, status, priority, assignee, due date; per-project numbering; delete by admins/reporter  |
| Collaboration  | Comments; activity history (created, edited, moved, reassigned, reprioritised, commented)                   |
| Concurrency    | Optimistic locking with a `version` field: stale edits get `409` and the UI offers to reload, keeping input |
| Filtering      | Search by title, filter by assignee (me, unassigned, any member) and by priority                            |
| Reports        | Progress, overdue work, status and priority breakdowns, workload per person, weekly throughput, cycle time  |
| Dashboard      | My open tasks ordered by due date, overdue and due-soon counts, completed this week, project progress       |
| API            | Versioned under `/api/v1`, OpenAPI 3.1 document and Swagger UI at `/docs`                                   |
| Operations     | Health check with a database probe, structured JSON logs with request ids, graceful shutdown                |
| Delivery       | Docker images for the API and the web app (nginx, non-root), docker compose stack, GitHub Actions CI        |

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI["React 19 SPA<br/>React Router · TanStack Query · dnd-kit"]
    end
    subgraph web["web container (nginx, non-root)"]
        Static["Static bundle<br/>CSP + security headers"]
        Proxy["/api reverse proxy"]
    end
    subgraph api["api container (Node.js, non-root)"]
        Routes["Express 5 routers<br/>Zod validation"]
        Auth["Auth middleware<br/>JWT access token"]
        Services["Services<br/>auth · projects · tasks · reports"]
        Prisma["Prisma client<br/>(pg driver adapter)"]
    end
    DB[("PostgreSQL 17")]

    UI -->|"same origin"| Static
    UI -->|"fetch /api/v1 + refresh cookie"| Proxy
    Proxy --> Routes --> Auth --> Services --> Prisma --> DB
```

- **One origin.** nginx serves the app and proxies `/api`, so the refresh cookie is
  first-party, `SameSite=Strict` works, and no CORS is needed. In development the Vite
  dev server plays the same role.
- **Thin routers, rich services.** Routers parse input with Zod and call a service.
  Services hold every business and permission rule. Prisma is used only from services.
- **Server state lives in TanStack Query.** Mutations invalidate exactly the queries they
  affect: board, report, dashboard and project list. Drag-and-drop updates the cache
  optimistically and rolls back on error.

More detail, including the ordering algorithm and the request lifecycle:
[docs/architecture.md](docs/architecture.md).

### Session lifecycle

```mermaid
sequenceDiagram
    participant B as Browser (React)
    participant A as API
    participant D as PostgreSQL
    B->>A: POST /auth/login {email, password}
    A->>D: verify Argon2id hash, store SHA-256(refresh token)
    A-->>B: {accessToken} + Set-Cookie devflow_refresh (httpOnly, SameSite=Strict)
    Note over B: access token kept in memory only
    B->>A: GET /projects (Bearer access token)
    A-->>B: 401 after 15 minutes
    B->>A: POST /auth/refresh (cookie)
    A->>D: atomically mark the token used, issue the next one in the same family
    A-->>B: new access token + rotated cookie
    B->>A: retry GET /projects
    Note over A,D: a refresh token presented twice revokes its whole family
```

## Technology stack

| Layer    | Choice                                                                                       |
| -------- | -------------------------------------------------------------------------------------------- |
| Frontend | React 19, TypeScript (strict), Vite, React Router, TanStack Query, dnd-kit, hand-written CSS |
| Backend  | Node.js 22/24, Express 5, TypeScript (strict), Zod 4                                         |
| Data     | PostgreSQL 17, Prisma 7 (`prisma-client` generator, `@prisma/adapter-pg`), SQL migrations    |
| Security | Argon2id (`@node-rs/argon2`), JWT (HS256), helmet, express-rate-limit, nginx CSP             |
| Logging  | pino and pino-http (JSON, request ids, secret redaction)                                     |
| Testing  | Vitest, Supertest, Testing Library, Playwright                                               |
| Quality  | ESLint (type-aware), Prettier, `npm audit`, coverage thresholds                              |
| Delivery | Docker (multi-stage), docker compose, nginx-unprivileged, GitHub Actions                     |
| API docs | OpenAPI 3.1 generated from the Zod schemas, Swagger UI                                       |

## Getting started

### Option A: Docker compose (full stack)

Requires Docker with the compose plugin.

```bash
git clone https://github.com/fabnupi23/devflow.git
cd devflow
cp .env.docker.example .env
# Edit .env: set POSTGRES_PASSWORD and JWT_SECRET to random values
docker compose up -d --build
```

Open <http://localhost:8080> and create an account. The compose stack runs PostgreSQL, a
one-shot migration job, the API and the web container. Only the web container publishes
a port.

### Option B: Local Node.js (development)

Requires Node.js 22+ and PostgreSQL 16+ with two databases: one for development and one
whose name ends in `_test`.

```bash
npm ci
cp apps/api/.env.example apps/api/.env   # fill in DATABASE_URL, TEST_DATABASE_URL, JWT_SECRET
npm run prisma:generate
npm run db:migrate -w apps/api
npm run dev:api                          # API on http://localhost:3000 (Swagger UI at /docs)
npm run dev:web                          # web app on http://localhost:5173, proxies /api
```

#### Demo data

```bash
DEMO_PASSWORD='choose-a-demo-password' npm run db:seed -w apps/api
```

This creates three accounts (`ada@devflow.demo`, `grace@devflow.demo`,
`linus@devflow.demo`) and two projects with 26 tasks and a completion history.
The password comes from your environment, so no credential is stored in the repository.
Running the command again replaces the demo data, including any `WEB` and `MOB` projects.

## Configuration

The API reads its settings from environment variables, validated at startup.
`apps/api/.env.example` documents each one.

| Variable                    | Default      | Purpose                                                                   |
| --------------------------- | ------------ | ------------------------------------------------------------------------- |
| `DATABASE_URL`              | (required)   | PostgreSQL connection string                                              |
| `JWT_SECRET`                | (required)   | HMAC key for access tokens, at least 32 characters                        |
| `ACCESS_TOKEN_TTL_SECONDS`  | `900`        | Access token lifetime (60 to 3600)                                        |
| `REFRESH_TOKEN_TTL_DAYS`    | `14`         | Refresh token lifetime (1 to 90)                                          |
| `COOKIE_SECURE`             | prod: `true` | `Secure` flag on the refresh cookie; `false` only for plain-HTTP setups   |
| `AUTH_RATE_LIMIT`           | `20`         | Login and registration attempts per IP per window                         |
| `AUTH_RATE_LIMIT_WINDOW_MS` | `900000`     | Rate-limit window                                                         |
| `CORS_ORIGINS`              | (empty)      | Comma-separated origins allowed with credentials; not needed behind proxy |
| `TRUST_PROXY`               | `0`          | Reverse-proxy hops to trust for the client IP (`1` behind the web image)  |
| `LOG_LEVEL`                 | `info`       | `fatal` to `trace`, or `silent`                                           |

Configuration errors name the variable but never echo its value.

## API overview

All endpoints except `/health`, `/openapi.json`, `/docs` and the sign-in endpoints require
`Authorization: Bearer <access token>`. Errors share one shape:
`{ "error": { "code", "message", "details?", "requestId" } }`.

| Method & path                                        | Purpose                                               | Minimum role                    |
| ---------------------------------------------------- | ----------------------------------------------------- | ------------------------------- |
| `POST /api/v1/auth/register`, `/login`               | Start a session (rate limited)                        | none                            |
| `POST /api/v1/auth/refresh`, `/logout`               | Rotate or end the session (cookie)                    | none                            |
| `GET /api/v1/auth/me`                                | Current user                                          | signed in                       |
| `GET /api/v1/dashboard`                              | My open tasks, due-date stats, projects               | signed in                       |
| `GET, POST /api/v1/projects`                         | List my projects / create one (creator becomes owner) | signed in                       |
| `GET, PATCH, DELETE /api/v1/projects/:id`            | Details / edit (archive: owner) / delete              | viewer/admin/owner              |
| `POST /api/v1/projects/:id/members`                  | Add a registered user by email                        | admin                           |
| `PATCH, DELETE /api/v1/projects/:id/members/:userId` | Change role / remove a lower-ranked member, or leave  | admin (or self)                 |
| `GET, POST /api/v1/projects/:id/tasks`               | Board tasks with filters / create a task              | viewer / member                 |
| `GET /api/v1/projects/:id/report`                    | Progress, workload, throughput, cycle time            | viewer                          |
| `GET, PATCH, DELETE /api/v1/tasks/:taskId`           | Details with comments and activity / edit / delete    | viewer/member/admin or reporter |
| `POST /api/v1/tasks/:taskId/move`                    | Move to a column and index (drag and drop)            | member                          |
| `POST, DELETE /api/v1/tasks/:taskId/comments…`       | Comment / delete a comment (author or admin)          | member                          |

Non-members get `404` for everything inside a project, so project ids cannot be probed.
Edits and moves send the task's `version` and get `409 version_conflict` when it is stale.
The full reference, with examples, is in [docs/api.md](docs/api.md) and at `/docs` on a
running API.

## Screenshots

All screenshots come from the seeded demo, captured with
[`scripts/capture-screenshots.mjs`](scripts/capture-screenshots.mjs) (Playwright, headless).

| Dashboard                                    | Task details                              |
| -------------------------------------------- | ----------------------------------------- |
| ![Dashboard](docs/screenshots/dashboard.png) | ![Task drawer](docs/screenshots/task.png) |

| Report                                 | Members and settings                       |
| -------------------------------------- | ------------------------------------------ |
| ![Report](docs/screenshots/report.png) | ![Settings](docs/screenshots/settings.png) |

## Database design

```mermaid
erDiagram
    users ||--o{ refresh_tokens : "has sessions"
    users ||--o{ project_members : "belongs to"
    projects ||--o{ project_members : "has"
    projects ||--o{ tasks : "contains"
    users |o--o{ tasks : "assigned"
    users ||--o{ tasks : "reported"
    tasks ||--o{ comments : "has"
    tasks ||--o{ task_activities : "history"
    users ||--o{ comments : "writes"
    users ||--o{ task_activities : "acts"

    users {
        uuid id PK
        varchar email UK
        text password_hash
        varchar name
    }
    refresh_tokens {
        uuid id PK
        uuid family_id
        char64 token_hash UK
        timestamptz expires_at
        timestamptz used_at
        timestamptz revoked_at
    }
    projects {
        uuid id PK
        varchar key UK
        varchar name
        int task_counter
        timestamptz archived_at
    }
    project_members {
        uuid project_id PK
        uuid user_id PK
        enum role
    }
    tasks {
        uuid id PK
        uuid project_id FK
        int number
        enum status
        enum priority
        float position
        uuid assignee_id FK
        date due_date
        int version
        timestamptz completed_at
    }
    comments {
        uuid id PK
        uuid task_id FK
        uuid author_id FK
        varchar body
    }
    task_activities {
        uuid id PK
        uuid task_id FK
        enum type
        varchar from_value
        varchar to_value
    }
```

Key constraints and indexes:

- `tasks (project_id, number)` is unique. Numbers come from an atomic increment of
  `projects.task_counter`, so concurrent creations never collide and numbers are never
  reused.
- `tasks (project_id, status, position)` serves the board query. `tasks (assignee_id, status)`
  serves the dashboard.
- Refresh tokens are stored only as SHA-256 hashes. `family_id` groups the rotations of one
  sign-in, so reuse of an old token can revoke them all.
- Deleting a project cascades to its members, tasks, comments and history. Deleting a user
  who reported tasks is restricted, so history is never orphaned.

## Security

| Concern        | Measure                                                                                              |
| -------------- | ---------------------------------------------------------------------------------------------------- |
| Passwords      | Argon2id; minimum 12 characters; a dummy verification for unknown emails equalises response time     |
| Access tokens  | HS256 JWT with issuer and audience, 15-minute lifetime, kept in memory only (never `localStorage`)   |
| Refresh tokens | 256-bit random, stored hashed, single-use rotation with atomic claim, reuse revokes the family       |
| Cookies        | `httpOnly`, `SameSite=Strict`, `Path=/api/v1/auth`, `Secure` by default in production                |
| CSRF           | The only cookie is `SameSite=Strict` and scoped to the auth endpoints; all other calls need a bearer |
| XSS            | React escaping, no `dangerouslySetInnerHTML`, strict CSP (`script-src 'self'`, no inline styles)     |
| Authorization  | Role checks in services on every request; non-members get 404; role grants strictly below your own   |
| Abuse          | Rate limiting on sign-in and registration; 100 kB JSON body limit; bounded list and text sizes       |
| Data integrity | Optimistic locking on tasks; transactions for numbering, moves and member removal                    |
| Secrets        | Environment only, validated at startup, redacted from logs (passwords, tokens, cookies)              |
| Containers     | Non-root API and nginx images, no published database port                                            |

Threat model, the reasoning behind each choice and known limitations are in
[docs/security.md](docs/security.md).

## Testing and quality

| Suite      | Tool                     | Scope                                                                             | Result (local run, Dec 2026)                 |
| ---------- | ------------------------ | --------------------------------------------------------------------------------- | -------------------------------------------- |
| API        | Vitest + Supertest       | 8 files: auth rotation and reuse, roles, tasks, ordering, reports, env            | 68 tests, 98.8 % statements, 95.4 % branches |
| Web        | Vitest + Testing Library | Client refresh logic, helpers, every page against an in-memory fake API           | 35 tests, 87.3 % statements, 79.4 % branches |
| End-to-end | Playwright               | Real browser, built app, real API and database: drag and drop, reload, roles, CSP | 2 scenarios, passing                         |

The API tests run against a real PostgreSQL database. Some of them run concurrent
requests to prove the guarantees that matter: exactly one of two parallel refreshes with
the same token succeeds; exactly one of two parallel edits of the same task version wins;
eight parallel task creations get eight distinct numbers. The end-to-end suite runs the
production build under the production Content-Security-Policy and fails on any violation.

```bash
npm run lint && npm run format:check && npm run typecheck
npm run test:coverage                    # API (needs TEST_DATABASE_URL ending in _test) + web
npm run build && npm run test:e2e        # needs a disposable database in E2E_DATABASE_URL or TEST_DATABASE_URL
```

CI runs all of the above on every push. It also builds both Docker images, starts the
compose stack and smoke-tests it through the nginx proxy: cookie flags, refresh, the
board, the report and non-root containers.

## Project structure

```text
devflow/
├── apps/
│   ├── api/                    Express API
│   │   ├── prisma/             schema.prisma and SQL migrations
│   │   ├── src/
│   │   │   ├── config/         environment validation
│   │   │   ├── http/           middleware, error handling, OpenAPI document
│   │   │   ├── lib/            prisma client, logger, errors, validation helpers
│   │   │   ├── modules/        auth · projects · tasks · reports (schemas, services, routes)
│   │   │   ├── scripts/seed.ts demo data
│   │   │   ├── app.ts          application factory (dependency injection)
│   │   │   └── server.ts       process entry point, graceful shutdown
│   │   ├── tests/              integration (real PostgreSQL) and unit tests
│   │   └── Dockerfile
│   └── web/                    React client
│       ├── src/
│       │   ├── api/            HTTP client, types, TanStack Query hooks
│       │   ├── auth/           session provider
│       │   ├── components/     layout and UI primitives
│       │   ├── lib/            pure helpers (board, formatting, roles)
│       │   ├── pages/          dashboard, projects, board, task drawer, report, settings
│       │   └── test/           fake API and render helpers
│       ├── nginx.conf
│       └── Dockerfile
├── e2e/                        Playwright scenarios
├── docs/                       architecture, API, security, screenshots
├── scripts/                    screenshot capture
├── docker-compose.yml
└── .github/workflows/ci.yml
```

## Design decisions

- **Fractional positions.** Each card stores a floating-point `position`. A move computes
  the midpoint between its new neighbours and writes one row. Only when two neighbours get
  closer than `1e-6` is that column renumbered (1024, 2048, ...) inside the same
  transaction.
- **Optimistic locking instead of last-write-wins.** Boards are edited by several people at
  once. A stale write is rejected with `409` rather than silently overwriting someone's
  change. The task editor keeps the user's unsaved input when that happens.
- **A single in-flight refresh.** Refresh tokens are single-use, so two tabs or two parallel
  requests refreshing at once would look like token theft. The client shares one refresh
  promise between concurrent `401` responses.
- **Reports in SQL.** Throughput uses `date_trunc('week')` in UTC and cycle time uses
  `percentile_cont(0.5)`. The database does the aggregation instead of shipping rows to
  Node.js.
- **Drag and drop only on the full board.** With filters active, a card's position among
  hidden cards would be ambiguous, so reordering is disabled and the UI says why.

## Roadmap

- Real-time board updates over WebSockets or Server-Sent Events.
- Labels, sub-tasks and saved filters.
- Email invitations for people without an account.
- Refresh-token coordination across browser tabs (`BroadcastChannel`), so parallel tabs
  never race on rotation.
- Dark theme.

## License

[MIT](LICENSE) © 2026 Fabián Núñez
