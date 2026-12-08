# API reference

Base path: `/api/v1`. The machine-readable OpenAPI 3.1 document is served at
`/openapi.json` and rendered by Swagger UI at `/docs`. It is generated from the same Zod
schemas the API uses for validation, so the two cannot drift apart.

## Conventions

- **Authentication**: `Authorization: Bearer <accessToken>` on every endpoint except
  `/auth/register`, `/auth/login`, `/auth/refresh` and `/auth/logout`.
- **Refresh token**: the httpOnly cookie `devflow_refresh` (path `/api/v1/auth`). The
  browser sends it automatically; scripts must keep a cookie jar.
- **Ids** are UUIDs. Task keys (`WEB-12`) are display ids built from the project key and
  the per-project number.
- **Dates**: timestamps are ISO 8601 in UTC; `dueDate` is a calendar date (`YYYY-MM-DD`).
- **Errors**:

  ```json
  {
    "error": {
      "code": "validation_error",
      "message": "Request validation failed",
      "details": [
        { "path": "title", "message": "Too small: expected string to have >=1 characters" }
      ],
      "requestId": "6f1c..."
    }
  }
  ```

  | Status | `code` examples                                    | Meaning                                       |
  | ------ | -------------------------------------------------- | --------------------------------------------- |
  | 400    | `validation_error`, `invalid_json`                 | Malformed input                               |
  | 401    | `unauthorized`                                     | Missing, invalid or expired token / session   |
  | 403    | `forbidden`                                        | Your project role does not allow this         |
  | 404    | `not_found`                                        | Does not exist **or** you are not a member    |
  | 409    | `conflict`, `version_conflict`, `project_archived` | Duplicate, stale version or read-only project |
  | 413    | `payload_too_large`                                | JSON body over 100 kB                         |
  | 429    | `rate_limited`                                     | Too many sign-in attempts                     |

## Walkthrough with curl

```bash
API=http://localhost:3000/api/v1

# Register: the access token is in the body, the refresh token only in the cookie jar.
TOKEN=$(curl -s -c jar.txt -X POST $API/auth/register -H 'Content-Type: application/json' \
  -d '{"email":"ada@example.com","password":"correct-horse-battery","name":"Ada"}' | jq -r .accessToken)
AUTH="Authorization: Bearer $TOKEN"

# Create a project and a task.
PROJECT=$(curl -s -X POST $API/projects -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"key":"WEB","name":"Website"}' | jq -r .id)
curl -s -X POST $API/projects/$PROJECT/tasks -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"title":"Fix login","priority":"HIGH","dueDate":"2027-01-15"}'
```

```json
{
  "id": "0b6c...",
  "key": "WEB-1",
  "number": 1,
  "title": "Fix login",
  "description": "",
  "status": "TODO",
  "priority": "HIGH",
  "position": 1024,
  "dueDate": "2027-01-15",
  "version": 1,
  "assignee": null,
  "reporter": { "id": "8f2e...", "name": "Ada" },
  "commentCount": 0,
  "completedAt": null
}
```

```bash
# Move it to the top of "In progress" (send the version you last saw).
curl -s -X POST $API/tasks/$TASK/move -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"version":1,"status":"IN_PROGRESS","index":0}'

# Sending version 1 again now fails:
#   409 {"error":{"code":"version_conflict", ...}}

# Get a new access token with the cookie (the cookie is rotated too).
curl -s -b jar.txt -c jar.txt -X POST $API/auth/refresh
```

## Endpoints

### Auth

| Endpoint              | Body                        | Success                                  |
| --------------------- | --------------------------- | ---------------------------------------- |
| `POST /auth/register` | `{ email, password, name }` | `201` session + `Set-Cookie`             |
| `POST /auth/login`    | `{ email, password }`       | `200` session + `Set-Cookie`             |
| `POST /auth/refresh`  | (cookie)                    | `200` session + rotated cookie, or `401` |
| `POST /auth/logout`   | (cookie)                    | `204`, cookie cleared, family revoked    |
| `GET /auth/me`        | none                        | `{ id, email, name }`                    |

Session body: `{ user, accessToken, tokenType: "Bearer", expiresIn }`. Passwords need 12
to 128 characters and must contain at least 4 distinct characters. Emails are normalised to
lower case.

### Projects and members

| Endpoint                               | Rules                                                                           |
| -------------------------------------- | ------------------------------------------------------------------------------- |
| `GET /projects?archived=true\|false`   | Projects you belong to, with your role and progress                             |
| `POST /projects`                       | `{ key, name, description? }`; key `^[A-Z][A-Z0-9]{1,9}$` (upper-cased), unique |
| `GET /projects/:id`                    | Viewer+; includes `members[]`                                                   |
| `PATCH /projects/:id`                  | Admin+ for `name`/`description`; owner only for `archived`                      |
| `DELETE /projects/:id`                 | Owner; cascades to tasks, comments and history                                  |
| `POST /projects/:id/members`           | Admin+; `{ email, role }` with role below yours; `404` for unknown email        |
| `PATCH /projects/:id/members/:userId`  | `{ role }`; target and new role must both rank below you                        |
| `DELETE /projects/:id/members/:userId` | Remove a lower-ranked member, or yourself (leave); owner cannot leave           |

### Tasks

| Endpoint                                    | Rules                                                                               |
| ------------------------------------------- | ----------------------------------------------------------------------------------- |
| `GET /projects/:id/tasks`                   | Viewer+; filters `status`, `priority`, `assignee` (uuid, `me`, `none`), `q`         |
| `POST /projects/:id/tasks`                  | Member+; `{ title, description?, status?, priority?, assigneeId?, dueDate? }`       |
| `GET /tasks/:taskId`                        | Viewer+; adds `comments[]`, `activity[]` and your `role`                            |
| `PATCH /tasks/:taskId`                      | Member+; `{ version, ...fields }`; a status change appends to the new column        |
| `POST /tasks/:taskId/move`                  | Member+; `{ version, status, index }` (index within the column, excluding the task) |
| `DELETE /tasks/:taskId`                     | Admin+, or the member who reported it                                               |
| `POST /tasks/:taskId/comments`              | Member+; `{ body }` (1–5000 characters, trimmed)                                    |
| `DELETE /tasks/:taskId/comments/:commentId` | The author or an admin                                                              |

An assignee must be a member of the project (`400` otherwise). Moving a task into
`DONE` sets `completedAt`; moving it out clears it.

### Reports

`GET /projects/:id/report` (viewer+):

```json
{
  "totals": { "total": 18, "done": 8, "open": 10, "overdue": 2, "progress": 44.4 },
  "byStatus": { "TODO": 5, "IN_PROGRESS": 3, "IN_REVIEW": 2, "DONE": 8 },
  "openByPriority": { "LOW": 2, "MEDIUM": 4, "HIGH": 3, "URGENT": 1 },
  "workload": [{ "assignee": { "id": "...", "name": "Linus" }, "open": 3, "done": 2 }],
  "throughput": [{ "week": "2026-12-07", "completed": 1 }],
  "cycleTime": { "windowDays": 30, "samples": 5, "averageHours": 278.4, "medianHours": 288 }
}
```

`GET /dashboard` (signed in): `{ stats: { open, overdue, dueSoon, completedThisWeek },
myTasks[], projects[] }`. Tasks in archived projects are excluded.
