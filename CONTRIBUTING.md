# Contributing

## Development setup

```bash
npm ci
cp apps/api/.env.example apps/api/.env   # fill in local values
npm run prisma:generate
npm run db:migrate -w apps/api           # applies migrations to DATABASE_URL
npm run dev:api                          # http://localhost:3000
npm run dev:web                          # http://localhost:5173 (proxies /api)
```

You need PostgreSQL 16+ with a development database and a second database whose name
ends in `_test`. The API test suite drops and recreates the `_test` database's schema on
every run. It refuses to run against any other database.

## Quality gates

Every change must pass the checks CI runs:

```bash
npm run lint
npm run format:check
npm run typecheck
npm run test:coverage          # fails below the thresholds in each vitest config
npm run build && npm run test:e2e
npm audit --audit-level=high
```

To run the end-to-end tests against an installed Edge instead of a downloaded Chromium,
set `PW_CHANNEL=msedge`.

## Conventions

- **Commits** follow [Conventional Commits](https://www.conventionalcommits.org/).
- **API layers.** Routers only parse input with Zod and call a service. Services hold the
  business and permission rules. Prisma is used only from services. Every
  project-scoped operation starts with `requireRole()`.
- **Errors.** Throw `AppError` subclasses with a stable `code`. Never put internal
  details into an error message.
- **Schema changes.** Edit `apps/api/prisma/schema.prisma`, create a migration with
  `npx prisma migrate dev --name <change>` (in `apps/api`) and review the generated SQL.
- **Frontend.** Server data goes through the hooks in `src/api/queries.ts`. Keep pure
  logic in `src/lib` with unit tests. Pages are tested against the fake API in
  `src/test/fake-api.ts`.
- **Accessibility.** Every control needs an accessible name. Drag and drop must keep
  working from the keyboard, and charts need a text or table alternative.
- Never commit secrets. `.env` files are git-ignored; document new settings in
  `.env.example`.
