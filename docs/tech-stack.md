# Technology Reference

Updated: 11 December 2026. Versions below are read from committed manifests and `.node-version`, not a claim that they are the latest available releases. [System architecture](system-design.md) explains boundaries; [product specification](hotel-business-specification.md) explains behavior.

## 1 Installed stack and responsibility

| Technology              | Repository version | Responsibility                                                          |
| ----------------------- | ------------------ | ----------------------------------------------------------------------- |
| Vue                     | `3.5.46`           | Composition API and TypeScript Single-File Components                   |
| Vue Router              | `4.6.5`            | Public/staff navigation; guards improve UX, server checks authorize     |
| Pinia                   | `4.1.0`            | Shared in-memory staff session; local state for screen data             |
| Vite                    | `8.4.0`            | Development server/proxy and compiled static frontend                   |
| Tailwind CSS            | `4.3.5`            | Styling tooling; the app also has an explicit shared CSS design system  |
| Frontend TypeScript     | `6.0.3`            | Strict client types; vue-tsc validates SFCs                             |
| Express                 | `5.3.0`            | HTTP routing and middleware                                             |
| Backend TypeScript      | `7.0.2`            | Strict server types; compiled ESM application                           |
| Prisma client/CLI       | `7.10.1`           | Generated access, migrations and pg adapter                             |
| pg                      | `8.23.1`           | PostgreSQL driver; bounded pool per process                             |
| Zod                     | `4.6.7`            | Runtime input/configuration validation                                  |
| jose                    | `6.3.0`            | HS256 staff JWT signing/verification                                    |
| argon2                  | `0.45.2`           | Argon2id staff password hashes                                          |
| Helmet                  | `8.3.0`            | HTTP security headers                                                   |
| tsx                     | `4.23.15`          | Development and Node integration-test TypeScript execution              |
| Socket.IO server/client | `4.8.4`            | Authenticated long-polling with WebSocket upgrade; HTTP cursor recovery |

The Node runtime is pinned to **22.21.0** in `.node-version` and CI. Local/CI PostgreSQL uses `postgres:18.7-bookworm`. Neon is the hosted PostgreSQL provider; its exact running server version is not established by the Docker tag. Root Prettier is pinned by the root manifest/lockfile. Each of the three npm installations has a committed lockfile.

## 2 Why these choices

Vue builds on the maintainer's existing knowledge. Components own rendering, API clients own transport/runtime projections and composables share reusable view behavior. Pinia holds shared session state, not every fetched response. The UI is English with an ivory/olive hotel identity and responsive layouts.

Express exposes routing, middleware, validation and services clearly for learning and interviews. TypeScript catches development errors; Zod validates untrusted runtime values. Services own business rules and transactions. Prisma handles routine typed access; explicit parameterized SQL makes row locks, leases and constraints visible. Generated Prisma files are outputs, not files to edit by hand.

PostgreSQL provides relational integrity, ordered row locks and atomic multi-night changes. Multi-room orders keep one booking row with a version for staff writes. Each booked room has its own assignment and stay state, and each physical room-night can have only one active allocation. Accepted amounts use whole VND and BigInt/exact sums. JavaScript numbers are used for bounded per-night database integers; persisted totals and agreement money cross JSON boundaries as decimal strings. Client totals are reviewed inputs, never trusted prices.

No React, Next.js, NestJS, Nuxt, alternate database, external identity provider or new package manager is installed for these documents. This application uses one modular backend rather than microservices.

## 3 Authentication and privacy technologies

- Staff access: five-minute JWT via jose; algorithm/issuer/audience/type/expiry validated. Access tokens stay in browser memory and use the Bearer header.
- Staff refresh: random opaque tokens, SHA-256 hashes and family lifecycle in PostgreSQL; rotation/reuse detection. Production cookie `hotel_staff_refresh` is HttpOnly, Secure, SameSite=Strict and scoped to `/api/v1/staff/auth`.
- Passwords: Argon2id. Provisioning is a CLI, not a public account-creation API.
- Current roles: ADMIN/RECEPTIONIST and active status are read on the server. Disabling a button is not permission enforcement.
- Guest management: email verification exchanges a single-use grant for a booking-scoped opaque credential; 15-minute link/session lifetimes. Separate chat capabilities last 24 hours. Hashes are stored; raw credentials are not persisted in browser storage.
- Web session coordination: browser Web Locks and a non-secret localStorage mutation marker; the marker contains no authentication credential.
- HTTP: Helmet, request IDs, an 8 KB JSON parser limit, Origin/JSON checks on the documented actions, PostgreSQL-backed throttles and centralized redacted errors. The current deployment is same-origin; a separately hosted frontend/CORS policy is not configured.

See [OpenAPI security schemes](openapi.json) for the exact credential used by each endpoint. Future native clients need OS-secure credential storage and a defined refresh transport; that native flow is not implemented.

## 4 Infrastructure, cache and delivery

| Component                    | Currently used             | Notes                                                                                          |
| ---------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------- |
| Render                       | Yes                        | One Node web service serves API and compiled Vue; Blueprint in `render.yaml`                   |
| Neon                         | Yes                        | Durable hosted PostgreSQL via `DATABASE_URL`; never put real URLs in documentation             |
| Docker Compose               | Local/CI                   | Database-only development setup plus a separate containerized app preview                      |
| Render-managed ingress       | Yes                        | Managed HTTPS on Render; Nginx runs in local Compose                                           |
| Redis                        | Compose / opt-in elsewhere | Public availability response cache with a 10-second TTL                                        |
| BullMQ                       | No                         | Current jobs use PostgreSQL intent and leases                                                  |
| Browser asset cache          | Yes                        | Express emits cache headers for public assets; API private data remains no-store               |
| Dedicated CDN/object storage | Not configured             | Committed images/WebP assets are served by Express; uploads are not implemented                |
| Resend                       | Opt-in                     | Native fetch transport, durable retries and acceptance receipts; runtime flags control sending |
| Local mailbox                | Development/test only      | Deduplicated ignored files; unsuitable for Render's ephemeral filesystem                       |

A cache, reverse proxy, job broker and CDN solve different problems. Express sets browser cache headers for public static assets. Redis optionally caches dated availability, while PostgreSQL stores durable outbox tasks and remains authoritative for booking transactions. Self-hosting on a VPS could introduce Nginx/Caddy for routing/TLS, but no such deployment exists.

Render behavior is documented by the provider: [managed TLS](https://render.com/docs/tls), [web-service port binding](https://render.com/docs/web-services#port-binding), [Free service sleep and ephemeral files](https://render.com/docs/free). The free demo has operational limits; measured uptime, high availability and capacity are not established by selecting a provider.

## 5 Actual test/build tools

Backend tests currently use **Node's built-in test runner + tsx + real PostgreSQL**, with generated disposable local databases and real migrations. Frontend client/session tests use Node's test runner and native type stripping. Vitest/Supertest appeared in the original preferred baseline but are not installed or silently claimed as the current runner. No test framework migration is part of this increment.

Existing tests cover inventory races/rollback, idempotency, permission boundaries, staff refresh/reuse, guest verification/cancellation, room allocation, lifecycle actions, date amendments, immutable agreements and notification retries with mocked provider HTTP. Browser visuals and production business writes require separate observation.

| Location | Command                 | Purpose                                                                  |
| -------- | ----------------------- | ------------------------------------------------------------------------ |
| Root     | `npm ci`                | Install shared formatting tooling                                        |
| Root     | `npm run format:check`  | Check shared Prettier rules                                              |
| Root     | `npm run docs:check`    | Check source-route/OpenAPI/screen coverage and contract references       |
| Frontend | `npm ci`, `npm run dev` | Install and run Vite                                                     |
| Frontend | `npm run build`         | vue-tsc plus production build                                            |
| Frontend | `npm test`              | Client/session regression tests                                          |
| Backend  | `npm ci`, `npm run dev` | Install and run Express through tsx                                      |
| Backend  | `npm run build`         | Generate Prisma client and compile TypeScript                            |
| Backend  | `npm test`              | Integration suite; requires disposable loopback PostgreSQL               |
| Backend  | `npm run db:migrate`    | Deploy committed migrations; never a destructive reset                   |
| Backend  | `npm run db:seed`       | Fictional development data; not a blanket production seeding instruction |
| Backend  | `npm run staff:create`  | Provision a staff account with explicitly configured environment         |

Worker CLI commands and deployment flags are documented in [deployment](deployment.md) and [guest access](guest-booking-access.md). Never start a real email worker just to validate documentation.

## 6 Configuration and maintenance

`backend/.env.example` and `infra/compose/.env.example` describe safe placeholders. Important names are `DATABASE_URL`, `STAFF_JWT_SECRET`, `WEB_ORIGIN`, `SERVE_FRONTEND`, `TRUST_PROXY_HOPS`, `BOOKING_RATE_LIMIT`, `CHAT_ENABLED`, `GUEST_VERIFICATION_ENABLED`, the verification/notification channel/worker flags, and Resend configuration. Actual secret files and staff credentials remain ignored; this document does not read or copy them.

Configuration is validated at startup. Production guest verification requires HTTPS, Resend and its automatic processor. Ordinary notification processing is independently opt-in. Chat defaults off and does not imply an AI provider. The Render Blueprint uses `sync: false` for runtime-owned flags/secrets; repository defaults alone do not prove dashboard values.

Use `npm ci`, keep all lockfiles, upgrade deliberately and run relevant checks. Do not claim vulnerability-free dependencies, performance capacity or production delivery from a successful build. No dependencies or infrastructure are provisioned merely to author these documents.

## Realtime transport

Socket.IO is attached to the shared Node HTTP server. Vue receives authenticated ID-only change hints and reconciles over the existing protected HTTP APIs. JWT expiry/current role and guest database expiry are enforced. Local Nginx proxies Socket.IO, and Redis is used only for availability reads. The process-local bus requires a shared adapter before multi-instance fan-out. See [the event contract](chat-realtime.md). The current tests use Node test runner; no Vitest/Supertest migration was made.

## Payments increment

Manual cash/verified bank-transfer collections and ADMIN refund records use
PostgreSQL booking row locks, immutable ledger entries and saved retry receipts.
VNPAY Sandbox uses Node crypto HMAC-SHA512 and native URL handling, without a new
SDK, Redis or queue. Startup validates opt-in sandbox merchant configuration.
Only the fixed sandbox host is supported; IPN verifies signed data and records
sandbox results separately from real money. PostgreSQL owns the 15-minute checkout hold and enforces settlement against the same inventory locks used by booking creation. See [payments](payments.md).

## Dependency security maintenance

Backend npm overrides pin effect 3.22.1 under @prisma/config and ws 8.23.2;
frontend overrides pin engine.io-client's ws to 8.23.2. These resolve
[GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw) and
[GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)
without changing the direct Prisma/Socket.IO versions. Keep overrides until
upstream constraints admit patched releases and verify before removing them.
CI runs `npm audit --audit-level=high` for root, backend and frontend, including
development dependencies; registry errors fail the step rather than passing it.
Registry audits do not verify authorization, deployment or resistance to abuse.

The root Dockerfile builds both applications from their npm lockfiles on the
same Node version as CI. The runtime serves Vue and Express together, with
PostgreSQL as a separate service. For local preview, `infra/compose/compose.yaml` builds the
frontend and backend Dockerfiles separately and reuses the development database.
Git-backed Render builds the root Dockerfile after CI passes. See [the deployment guide](deployment.md).

## Guest AI assistant

The optional provider adapter calls OpenAI Responses or Gemini generateContent using Node's built-in
`fetch`. Structured Outputs restrict the provider to a fixed intent enum.
Express selects the approved response and uses the existing availability service
for dated searches. The assistant has no provider SDK or vector-store dependency.

Guest authentication uses Google OpenID Connect, server-side code exchange with PKCE and jose JWKS verification. PostgreSQL stores guest profiles and session hashes. See [local configuration](guest-booking-flow.md#local-google-setup).

The staff room timeline uses the existing Express API, Prisma and PostgreSQL room-night allocations. Vue renders a bounded weekly table with room pagination.
