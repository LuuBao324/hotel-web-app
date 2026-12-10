# Hotel Website System Design

Updated: 9 December 2026. Status: MVP architecture baseline.

## 1 Architecture and implementation status

Use a TypeScript monorepo containing a Vue 3 SPA, an Express modular backend, PostgreSQL, documentation and infrastructure configuration. The API owns business decisions and can serve web and future native mobile clients. Prisma schema and migrations belong to the backend package.

The catalogue, dated availability, responsive guest pages, local checkout, PostgreSQL and CI are implemented. Booking creation allocates nights atomically with persisted idempotency; availability subtracts active allocations. Backend staff identity now provides login, refresh rotation, logout, current identity and authorization middleware. PostgreSQL/HTTP tests cover booking races, refresh-family races, token reuse and role/status enforcement. Vue staff sign-in/session UI is implemented. ADMIN room-type and daily-rate/inventory management are implemented. Protected staff booking list/detail reads are implemented. Policy-eligible staff cancellation is implemented. Transactional outbox and local notification processing are implemented. An opt-in Resend adapter and single-event worker are implemented with mocked HTTP verification. The internal guest-access grant foundation is implemented. The demo is deployed on Render with Neon PostgreSQL. Guest retrieval/cancellation and opt-in automatic verification processing are implemented behind feature flags. One live verification email and its local guest flow were confirmed by the user. Render activation and automatic verification provider acceptance are verified. The user confirmed production inbox receipt, verification and booking reads; production cancellation remains unverified. Automatic ordinary notification processing is implemented behind an opt-in flag; provider webhooks remain planned. The [database design](database-design.md) defines the target model and remaining verification gates.

## 2 Runtime topology

```mermaid
flowchart LR
    Browser[Vue browser client] --> Ingress[TLS ingress and load balancer]
    Mobile[Future mobile client] --> Ingress
    Ingress --> Static[Versioned frontend assets]
    Ingress --> API[Express API replicas]
    API --> DB[(PostgreSQL)]
    Worker[Notification worker] --> DB
    Worker --> Mailbox[Local mailbox files]
    Worker -. Opt-in single event .-> Provider[Resend email provider]
    CDN[Future CDN] --> Media[Approved public images and assets]
```

This is a deployment design, not running infrastructure. Start with one API process and local PostgreSQL. Keep API requests independent of process-local sessions, uploaded files and correctness-critical memory so another API instance can serve the next request. Frontend, API and future worker can deploy separately while sharing one repository.

## 3 Request and module boundaries

```text
Vue view -> composable/API client -> route -> Zod validation
         -> controller -> service -> shared Prisma client -> PostgreSQL
```

Controllers translate HTTP. Services own authorization decisions, business rules and transaction boundaries. Do not query Prisma from controllers or duplicate pricing rules in Vue. Introduce modules as their use cases arrive: room-types, availability, identity, bookings and staff inventory/rate management. Keep pure date, pricing and policy functions independent of Express.

Each backend process uses one shared Prisma client with a bounded pool. Add up the pool limits across API replicas and workers before raising the replica count.

## 4 Booking and cancellation

The MVP confirms pay-at-hotel bookings immediately in one transaction. It does not use checkout holds, online charges or refunds. One booking consumes one allocation for each occupied night.

Use the lock hierarchy, post-lock reads, persisted idempotency and immutable snapshots in the [database design](database-design.md). All booking, cancellation and admin supply writers participate in that protocol. Search does not reserve stock. Redis locks and queue order never decide whether a booking can confirm.

The booking service returns a changed-price conflict when the current authoritative total differs from the guest's reviewed total. The guest reviews again; the backend never accepts a submitted total as authoritative. Cancellation uses the accepted policy and releases allocations only once.

## 5 HTTP contracts

Prefix application routes with `/api/v1`. Use plural resource names, bounded input, backend validation and consistent errors containing `code`, `message`, optional `fieldErrors`, and `requestId`.

Implemented routes are `GET /health`, `GET /room-types`, `GET /room-types/:id`, `GET /availability`, `GET /bookings/policy`, `POST /bookings`, and staff identity endpoints `POST /staff/auth/login`, `POST /staff/auth/refresh`, `POST /staff/auth/logout`, `GET /staff/auth/me`, beneath that prefix. [README](../README.md) describes contracts, cookies, Origin requirements and idempotency. ADMIN catalogue endpoints are GET/POST /staff/room-types, GET/PUT /staff/room-types/:id and PATCH /staff/room-types/:id/publication. ADMIN calendar endpoints are GET/PUT /staff/room-types/:id/calendar. Staff booking reads are GET /staff/bookings and GET /staff/bookings/:id for ADMIN and RECEPTIONIST. Staff cancellation adds GET /staff/bookings/:id/cancellation-preview and POST /staff/bookings/:id/cancellation. Public guest verification/cancellation and other booking lifecycle action endpoints are not available. Local verification and read preview endpoints are documented below. Known JSON-parser failures use structured 400/413/415 errors without returning raw request data.

For new endpoints, use intentional status codes: validation 422, unauthenticated 401, forbidden 403, safe not-found 404, availability/price/state conflict 409, throttling 429, and unexpected failures 500. Do not disclose whether another guest's booking exists through lookup errors.

## 6 Authentication and privacy

Use short-lived JWT access tokens and rotating opaque refresh tokens for staff. Store token hashes and token-family state in PostgreSQL. Browser access tokens stay in memory; refresh tokens use HttpOnly cookies with production HTTPS/Secure settings and appropriate SameSite, path, origin and CSRF controls.

The backend foundation implements five-minute HS256 JWTs and 30-day fixed refresh families. POST identity actions require exact `WEB_ORIGIN` and JSON input. Refresh cookies are SameSite=Strict with path `/api/v1/staff/auth`; Secure is enabled in production. A PostgreSQL family-root lock serializes rotation, reuse and logout, and reuse revocation commits before 401. Logout/reuse leave already-issued JWTs valid until expiry for active staff. The Vue session client serializes same-origin tab cookie mutations with Web Locks and shares refresh promises within a tab. A non-secret localStorage marker detects interrupted mutations and distributes logout/account-switch events; credentials and staff identity are not persisted. An uncertain refresh requires login again, while an uncertain logout must be retried before another login. Route guards improve navigation; current status/role checks remain authoritative on the server. Catalogue management uses the authorized session helper, retrying a 401 once but never replaying uncertain writes or crossing an account change. Other management screens and API writes are separate increments.

Load the current staff status and role for every protected operation. PostgreSQL remains authoritative for disabled accounts and permission changes. Guest management requires a separate expiring booking-scoped credential after email verification; a public reference never authorizes access.

The guest-access grant foundation is implemented: 15-minute single-use verification grants exchange atomically for 15-minute management credentials bound to one booking, with only token hashes stored. A default-off local preview adds verification request/exchange routes, transactional delivery intent, a manually run private mailbox worker and bearer-protected GET `/bookings/:id`. Authorization and booking data are read in one RepeatableRead transaction. Guest reads have no-store responses and separate shared throttling, and expose accepted agreement/contact fields without staff/internal records. Development/test verification requires a loopback database. Production activation requires HTTPS, RESEND, valid provider configuration and the automatic verification processor. Local guest cancellation preview and POST cancellation now share the staff cancellation transaction, with guest-grant locking and fresh authority/deadline checks after inventory-lock waits. The Vue management page is connected to this local flow, with early URL-fragment removal, memory-only credentials, explicit verification and cancellation-result recovery. The Resend verification adapter, single-grant CLI and opt-in in-process automatic verification processor are implemented. A manually selected live email and the local flow were confirmed by the user. Render activation and automatic provider acceptance are verified; the user confirmed production inbox receipt, verification and booking reads; production cancellation remains unverified. See the [local API guide](guest-booking-access.md) and [database security design](database-design.md#7-staff-and-guest-security-records). Never return the issuer's raw verification credential from a reference/email lookup.

Use narrow CORS rules, validated environment variables, redacted logs and bounded request sizes. Identity throttling already uses atomic PostgreSQL counters shared across API instances. Counter/session retention maintenance and trusted ingress/IP configuration remain release work. The current web flow uses a same-origin proxy; native mobile refresh delivery and separate-origin CORS are not implemented.

## 7 Notifications, caching and media

Booking creation and staff cancellation now commit identifier-only notification intent in PostgreSQL with their business transaction. A bounded local worker claims expiring leases with SKIP LOCKED, renders accepted booking data and writes deduplicated files outside the transaction. Retries and failed intent remain in PostgreSQL. Resend now has an opt-in HTTP adapter with receipt persistence and bounded deduplication retries. Each event keeps its LOCAL/RESEND channel; Redis/BullMQ scheduling remains deferred. Neither queue timing nor email failures decide booking or inventory state.

Availability initially reads PostgreSQL. Any later cache is advisory and cannot authorize an allocation. CDN delivery applies to approved public media and versioned frontend assets. Booking data, guest information and staff responses are private. Media uploads must use validated object storage rather than depending on one API replica's local disk.

## 8 Repository, CI and release

One Git repository contains `frontend/`, `backend/`, `infra/`, and `docs/`. Their package manifests and lockfiles are independent; npm workspaces are not configured. A GitHub Organization may own this repository. Multiple repositories inside one Organization would be multi-repo.

Current GitHub Actions CI checks formatting, frontend type checking/build and checkout tests, Prisma validation, backend build/integration tests against PostgreSQL, and Compose configuration. There is no automatic deployment or ESLint job. Future release work adds controlled migration execution, compatible rollout, readiness checks and rollback procedures. Do not run migrations on every API replica's startup.

## 9 Scaling evidence and operations

The first scaling gate is two API instances sharing PostgreSQL while retaining correct allocation, retries, authorization and cancellation. Measure query plans, lock waits, p95/p99 response latency, error rate and total connections before increasing replicas or adding caching.

The [database verification plan](database-design.md#9-scaling-and-verification-gates) specifies correctness races and benchmark inputs. Numeric service targets require a recorded environment and results; the design alone establishes no throughput guarantee.

Add readiness separately from the existing liveness endpoint. Before production, select hosting and media providers, configure TLS and secrets, rehearse backup restoration, and define guest-data retention. Kubernetes, microservices, Kafka and database sharding are outside the MVP.

## 10 Delivery sequence

1. Review the business, system and database baseline.
2. Implement booking data constraints and meaningful PostgreSQL transaction tests.
3. Implement staff authentication and protected catalogue/rate/inventory operations.
4. Complete date-search UI, reviewed-price confirmation and atomic booking creation.
5. Implement guest verification and eligible cancellation before exposing public booking management.
6. Introduce durable notification delivery, then deployment/media work.
7. Run multi-instance correctness tests, load tests and demo verification.

Deliver each item in smaller runnable increments. Do not generate all planned tables, services or infrastructure at once.

## Daily staff overview

GET /api/v1/staff/bookings/overview?date=2027-01-10 is implemented for ADMIN and
RECEPTIONIST. The optional date must be a real ISO calendar day; unknown or
repeated query fields are rejected. Without a date, PostgreSQL supplies today's
Asia/Ho_Chi_Minh date, independently of the application host clock.

The response contains date, timeZone, evaluatedAt, counts (arrivals, departures,
reservedRooms, availableRooms), up to six confirmed arrival summaries and
hasMoreArrivals. It excludes contact details, tokens and provider metadata. All
counts and rows use one RepeatableRead transaction. Cancelled bookings are
excluded; the departure day does not occupy inventory. Remaining-for-sale
inventory excludes blocked units, active allocations, unpublished types,
stop-sell days and dates without rates. These are reservation counts, not actual
check-in/out or recognized revenue.

The Vue staff home requests this protected endpoint through the existing staff
session. It clears private results when identity changes, prevents late responses
from restoring cleared data and projects validated response fields. The day picker
and Today action use the hotel day; arrival links apply date/status/reference
filters to the existing booking screen. No browser storage holds dashboard data.

Migration 20261210000100_add_booking_departures_index adds a departures index
and a SQL-managed partial index on active booking nights by date and room type.
No existing booking data is reset. Authorization, cancellation exclusion,
departure boundaries, sold/blocked inventory, missing rates, bounded lists and
application-clock skew are covered by real PostgreSQL tests.

## Portfolio review

Review these flows before presenting the project:

1. Search dates and guests, then explain why search availability is advisory.
2. Submit checkout and follow controller -> service -> PostgreSQL transaction ->
   booking, nightly allocations, accepted agreement, idempotency and outbox.
3. Explain stable row-lock order and the final-room race/rollback tests.
4. Request a guest link, follow grant hash + durable intent -> Resend worker ->
   single-use exchange -> memory-only booking-scoped access -> cancellation.
5. Sign in as staff, explain rotating refresh cookies and current server-side
   permissions, then demonstrate dashboard, bookings and ADMIN inventory edits.
6. Explain automatic email leases, retries, acceptance receipts and how an email
   failure is isolated from committed inventory changes.
7. Show CI and the Render/Neon demo; describe free-service sleep and the absence
   of measured throughput or high-availability guarantees.

Suitable CV statements, limited to implemented behavior:

- Built a hotel booking application with Vue 3, TypeScript, Express, Prisma and
  PostgreSQL, including dated room inventory and role-based staff operations.
- Implemented transactional room allocation and cancellation with row locking,
  accepted-price snapshots and persisted idempotency keys.
- Added booking-scoped email verification and PostgreSQL-backed email processing
  with expiring leases, retries and provider idempotency.
- Added authenticated daily operations summaries and integration tests using an
  isolated PostgreSQL database; automated builds and checks with GitHub Actions.

Physical room assignment, room moves and stay lifecycle actions are now implemented
with database tests; see [stay operations](booking-stay-operations.md). Browser and
production operation checks remain separate.

Do not claim online payments, native mobile delivery,
continuous worker uptime, measured scaling throughput or production cancellation
validation without the corresponding implementation or evidence. The user has
confirmed production verification and booking reads; production cancellation
still requires a disposable-booking check. Dashboard browser visuals and live
ordinary notification delivery remain verification items for the latest increment.

## Hotel conversations and the AI expansion path

The first conversation increment adds PostgreSQL-backed guest/staff messaging.
Set CHAT_ENABLED=true and restart to mount the public/staff routes and show the
guest widget. It defaults to false; no AI key, external model, new package or
additional service is needed for human messaging.

POST /api/v1/conversations creates an empty session with a guest display name,
an independent random hc1_ capability and a 24-hour database-clock expiry. Only
the SHA-256 token hash is persisted. The browser keeps the credential in a
private closure, not storage or URLs. An uncertain create may leave an empty
session; empty sessions are not shown in the staff inbox. Refreshing loses guest
access. Guest account-based resumption is a later module.

GET /api/v1/conversations/:id/messages?after=0 reads a private transcript;
POST to the same messages path appends a guest message. POST /:id/close closes
the conversation. Only Authorization Bearer carries the guest credential.
Mutations require the exact configured Origin and JSON; public create/read/write
throttles share PostgreSQL counters across instances.

Staff use /api/v1/staff/conversations and the same message/close paths, protected
by current ADMIN/RECEPTIONIST authentication. The inbox uses bounded 30-row cursor pages ordered by last activity and UUID,
with open/closed filters and a Load older conversations action. Timestamp ties
use the UUID to prevent skipped rows. Loading older history pauses automatic
inbox reordering until refresh; the selected thread still reconciles messages.
Messages are bounded to 2000 characters and transcripts to 200 messages, with
cursor pages of 50. Closing rejects new messages; authorized exact replays return
their original acknowledgement. Expired guest access is denied and staff history
is read-only. Retention/purge scheduling is not yet implemented; expiry limits
access, not storage duration.

Conversation row locks serialize append/closure, increment sequence numbers and
enforce the message cap. A unique conversation/client-message key prevents
duplicate sends. Reusing that key with a different author or text returns 409.
Append and count update commit together. Staff permissions are locked and checked
inside mutations; guest expiry is rechecked after row-lock waits. Public DTOs
exclude token hashes and staff account identifiers. Chat names are unverified and
no conversation-to-booking permission shortcut exists.

Both views reconcile ordered messages every eight seconds while visible. This
is polling, not WebSocket streaming or online-agent presence. Lost POST responses
retain the same message identifier for explicit retry; no POST is retried blindly.
Unknown closure receipts do not claim success. UI output uses escaped text.
Attachments, typing indicators, unread/read receipts, staff assignment, automated
retention and instant push are follow-on chat work.

```mermaid
flowchart LR
    Guest[Guest chat] --> Chat[Express conversation service]
    Staff[Staff inbox] --> Chat
    Chat --> PG[(PostgreSQL transcripts and capabilities)]
    Chat -. planned .-> Assistant[Assistant orchestration]
    Assistant -. retrieve .-> KB[Approved versioned hotel knowledge]
    Assistant -. read tools .-> Search[Live availability and quote services]
    Guest -. explicit confirmation of proposal .-> Confirm[Server confirmation endpoint]
    Confirm -. planned integration .-> Booking[Existing atomic booking service]
```

The next AI stages add a provider adapter and model-call budgets, approved document
publishing/chunking/retrieval with citations, bounded tool calling and human
handoff. Provider credentials and live model calls are not configured by this
increment. Embedding dimensions, retrieval index and provider data handling must
be selected together before an embedding-backed migration is introduced. Keep
LLM calls outside database transactions and treat model/retrieved content as
untrusted. The assistant gets narrowly defined service tools, never arbitrary
SQL or a Prisma client. Price/policy/inventory checks remain authoritative on
the server when the guest confirms.
