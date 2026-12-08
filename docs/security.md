# Security

## Assets and threats

| Asset                      | Threats considered                                                       |
| -------------------------- | ------------------------------------------------------------------------ |
| Accounts                   | Credential stuffing, password database leak, user enumeration            |
| Sessions                   | Token theft through XSS, stolen refresh token replay, CSRF               |
| Project data               | Access by non-members, privilege escalation inside a project, id probing |
| Data integrity             | Lost updates from concurrent edits, inconsistent ordering                |
| Secrets and infrastructure | Secrets in the repository or logs, containers running as root            |

## Authentication

- **Password storage.** Argon2id via `@node-rs/argon2` with library defaults. A minimum
  length of 12 characters is enforced; length matters more than composition rules.
- **Enumeration.** Login answers `Invalid email or password` for both unknown emails and
  wrong passwords. For unknown emails it still runs one Argon2 verification against a
  dummy hash, so response times are comparable. Registration with a taken email returns
  `409`. That is a deliberate usability trade-off, mitigated by rate limiting.
- **Rate limiting.** `register` and `login` are limited per client IP
  (`AUTH_RATE_LIMIT` per `AUTH_RATE_LIMIT_WINDOW_MS`). Behind nginx, `TRUST_PROXY=1` makes
  Express use the real client address.

## Sessions

| Token   | Format                                                     | Lifetime | Where it lives                                    |
| ------- | ---------------------------------------------------------- | -------- | ------------------------------------------------- |
| Access  | JWT HS256, `iss=devflow`, `aud=devflow-api`, `sub=user id` | 15 min   | JavaScript memory only                            |
| Refresh | 32 random bytes, base64url                                 | 14 days  | httpOnly cookie; the database stores only SHA-256 |

- **Why memory for the access token?** An XSS payload could still call the API while the
  page is open, but it cannot exfiltrate a long-lived credential from `localStorage`. The
  refresh token is unreadable to JavaScript.
- **Rotation and reuse detection.** Every refresh marks the presented token as used with
  an atomic `UPDATE ... WHERE used_at IS NULL` and issues a new token in the same
  _family_. If a token that was already used is presented again, someone holds a copy.
  The API then revokes every token in the family, which signs out both the attacker and
  the victim. Other sign-ins of the same user, on other devices, are unaffected.
- **Cookie scope.** `HttpOnly; SameSite=Strict; Path=/api/v1/auth`, plus `Secure` by
  default when `NODE_ENV=production`. The cookie is never sent to data endpoints, which
  authenticate only with the bearer header.
- **CSRF.** State-changing data endpoints require the bearer header, which a cross-site
  form cannot add. The cookie-authenticated endpoints (`refresh`, `logout`) are protected
  by `SameSite=Strict`, and a forged refresh could not read the response anyway.
- **Deleted users** lose access immediately: every request loads the user named in the
  token.

## Authorization

- Every project-scoped service method calls `requireRole()` first. There is no
  authorization logic in the client beyond hiding controls; the API is the authority.
- Non-members get `404`, never `403`, so the existence of a project or task id is not
  revealed.
- Role changes follow a strict hierarchy: you can only manage members ranked below you
  and only grant roles below your own. This prevents an admin from promoting themselves,
  demoting the owner, or creating other admins.
- Assignees must be project members; removing a member unassigns their open tasks.

## Input and output handling

- Every body, query string and path parameter is validated with Zod (types, lengths,
  enums, UUIDs, ISO dates). Unknown JSON fields are ignored, not stored.
- JSON bodies are capped at 100 kB. Text fields have database-level length limits too.
- Raw SQL is only written as Prisma tagged templates, which are parameterised.
- React escapes all rendered text. The app never uses `dangerouslySetInnerHTML`.
- **Content-Security-Policy** (nginx and `vite preview`):
  `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:;
connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none';
form-action 'self'`. The end-to-end tests run under this policy and fail on any
  violation.
- The API adds helmet's headers, hides `X-Powered-By` and returns generic messages for
  unexpected errors. Every response carries an `X-Request-ID` for correlation.

## Secrets and logging

- Configuration comes only from environment variables and is validated at start-up.
  Validation errors name the variable, never its value.
- `.env` files are git-ignored. `.env.example` and `.env.docker.example` hold
  placeholders only.
- The seed script reads the demo password from `DEMO_PASSWORD`; nothing is hard-coded.
- pino redacts `authorization` and `cookie` request headers, `set-cookie` response
  headers, and any `password` or `refreshToken` field. A unit test asserts the redaction.
- CI generates throw-away secrets per run and masks them in the logs.

## Containers

- The API image runs as the `node` user and the web image uses `nginx-unprivileged`. CI
  asserts that neither process runs as UID 0.
- Only the web container publishes a port. The database and the API are reachable only
  on the compose network.
- Images contain production dependencies only; the Prisma CLI and dev tools stay in the
  build stage used by the migration job.

## Known limitations

- **Parallel tabs.** Each tab refreshes its own session on load. If two tabs refresh at
  the same instant with the same cookie, the second looks like a reuse and the session
  is revoked (both tabs return to the sign-in page). Coordinating refreshes across tabs
  with `BroadcastChannel` is on the roadmap.
- **No email verification or password reset.** Both need an email provider and are out
  of scope for this portfolio version.
- **Rate limiting is in-memory**, per API instance. A multi-instance deployment would
  need a shared store such as Redis.
- **Registration reveals whether an email exists** (`409`), as described above.

## Reporting a vulnerability

Please open a private security advisory on the GitHub repository rather than a public
issue.
