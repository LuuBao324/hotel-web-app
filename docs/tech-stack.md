# Hotel Website Technology Stack

Updated: 8 December 2026. Status: current project baseline.

## 1 Selected technologies

| Area                 | Selection                                                      | Responsibility                                                    |
| -------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------- |
| Frontend             | Vue 3, Composition API, SFCs and TypeScript                    | Public and staff interfaces                                       |
| Development/build    | Vite and vue-tsc                                               | Development server, type checking and production assets           |
| Routing and state    | Vue Router and Pinia                                           | Navigation and shared session/cross-page state                    |
| Styling              | Tailwind CSS                                                   | Responsive interface styling                                      |
| Backend              | Node.js, Express.js and strict TypeScript                      | HTTP API and application services                                 |
| Database             | PostgreSQL                                                     | Relational integrity, transactions and inventory authority        |
| Data access          | Prisma with pg adapter; explicit parameterized SQL for locking | Routine queries, migrations and visible concurrency controls      |
| Validation           | Zod                                                            | Validate untrusted input and startup configuration                |
| Staff authentication | JWT access tokens and opaque rotating refresh tokens           | Shared web/mobile API access; PostgreSQL-backed refresh lifecycle |
| Package management   | npm with committed package-lock.json files                     | Reproducible dependency installation                              |
| Local database       | Docker Compose                                                 | Isolated PostgreSQL service and persistent local volume           |
| Formatting and CI    | Root Prettier and GitHub Actions                               | Shared style and automated checks                                 |

Current CI pins Node.js 22.21.0. Compose and CI pin PostgreSQL 18.7. Exact application dependencies are recorded in each package manifest and lockfile. These are the current checked-in versions, not a claim that they are the newest or free of vulnerabilities. Review security advisories and compatibility during deliberate upgrades; do not run forced breaking audit fixes without assessing the change.

## 2 Why Vue and Express

Vue builds on the user's existing knowledge and adds TypeScript through `<script setup lang="ts">`. Components render UI, composables share behavior, and a dedicated API client handles HTTP. Prefer local state; use Pinia when multiple pages genuinely share a session or other state.

Express keeps request routing, middleware and service boundaries explicit for learning and interviews. TypeScript does not validate network input at runtime, so Zod remains necessary. Backend services own prices, booking policies and transactions; the frontend supplies input and displays authoritative results.

PostgreSQL handles multi-night atomic allocation and relational constraints. Prisma supplies typed routine access; locking and constraints remain visible in reviewed migrations and parameterized SQL when required. The [database design](database-design.md) specifies the transaction protocol.

## 3 Tests and existing tooling

The current backend integration suite uses Node's built-in test runner and tsx, with real temporary PostgreSQL databases and actual migrations. It covers catalogue, booking and staff identity behavior. Frontend checkout recovery tests use the same Node test runner with native TypeScript stripping.

The agreed target test tools are Vitest and Supertest. Moving to them is a separate test-tooling increment; neither is currently installed. Preserve existing behavior checks during that transition.

The current frontend build includes vue-tsc. The backend build generates Prisma and runs TypeScript. CI executes only existing scripts; see [README](../README.md#continuous-integration). Linting, browser automation, structured logging libraries and load-test tools must be introduced with a concrete implementation need.

## 4 Repository layout

```text
frontend/                Vue package and lockfile
backend/                 Express package and lockfile
  prisma/                Schema, versioned migrations and fictional seed data
  src/
    modules/             Feature routes, schemas, controllers and services
    middleware/          Shared HTTP behavior
    config/              Validated configuration and shared database client
    shared/              Focused errors, types and utilities
docs/                    English specifications and learning documentation
infra/                   Compose and future deployment configuration
.github/workflows/       GitHub Actions CI
package.json             Shared formatting tooling
package-lock.json        Root tooling dependency lock
```

This is a monorepo with independent package installations, not an npm workspace setup. Database migrations belong to the backend; infra owns service/deployment configuration. Do not create additional repositories or move directories to implement these documents.

## 5 Deferred services

Staff password hashing uses `argon2@0.45.2` (Argon2id), and JWT signing/verification uses `jose@6.3.0`. Versions and transitive updates are pinned in the backend lockfile. Refresh sessions and shared authentication rate counters use PostgreSQL; no Redis or external identity service is introduced. Vue staff sign-in/session UI uses the existing Pinia dependency and browser Web Locks. ADMIN catalogue management now uses the same stack and shared authorized API flow. ADMIN daily-rate/inventory screens now use the same stack. Staff booking list/detail screens use the same authorized API flow and local component state. Staff cancellation uses the same PostgreSQL locking protocol and requires no new dependency. Verified guest cancellation uses the same inventory transaction. Automatic verification processing runs inside Express when explicitly enabled, with PostgreSQL leases and no additional dependency. Native mobile transport and other booking lifecycle actions remain separate increments.

PostgreSQL now stores transactional outbox intent; a local leased worker and file mailbox use existing Node.js tools without another dependency. The opt-in Resend transport uses Node.js native fetch with no added dependency. Redis/BullMQ scheduling remains deferred; live Resend delivery is not yet verified. PostgreSQL continues to own inventory and refresh-session state. A CDN and object storage enter during deployment/media delivery; provider choice remains open.

Online payment providers, external identity providers, Nuxt, React, Next.js and NestJS are outside the selected baseline. Multiple properties, search engines, microservices, Kubernetes and a separate CMS are outside the MVP. A future mobile app consumes the same API and uses OS secure credential storage.

## 6 Dependency discipline

Use `npm ci` in CI and preserve all three lockfiles. Select compatible stable versions when adding packages, keep TypeScript strict, and verify relevant behavior after upgrades. Share the root Prettier configuration instead of adding application-specific alternatives.

No new dependencies, accounts, paid services or production infrastructure are required for this design increment.
