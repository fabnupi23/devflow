# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-08

### Added

- REST API (Express 5, Prisma 7, PostgreSQL):
  - authentication with in-memory access tokens and rotating refresh-token cookies,
    including reuse detection;
  - projects with owner / admin / member / viewer roles and member management;
  - tasks with per-project keys, fractional ordering, optimistic locking, comments and
    an activity history;
  - project reports (progress, workload, weekly throughput, cycle time) and a personal
    dashboard;
  - OpenAPI 3.1 document and Swagger UI.
- React 19 web app:
  - Kanban board with drag and drop (pointer, touch, keyboard), filters and a task drawer;
  - dashboard, project list, SVG report charts with table views, member settings.
- Demo seed script, Docker images for the API and the web app, a docker compose stack and
  a GitHub Actions pipeline: lint, types, audit, API tests on Node 22 and 24, web tests,
  Playwright end-to-end tests and a Docker smoke test.
