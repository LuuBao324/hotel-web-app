# System Architecture

Updated 12 December 2026.

This document describes the implemented one-hotel system and marks future options explicitly. The live demo is [Serein Saigon](https://serein-hotel.onrender.com). API details are in [OpenAPI](openapi.json), screen coverage in [the API guide](api-contract.md), delivery state in [the roadmap](roadmap.md), and relational constraints in [the ERD](database-design.md).

## 1 Scope and architecture decisions

Serein is a modular monolith with a Vue SPA, Express API and PostgreSQL. It sells up to four rooms of one or more room types per booking, with pay-at-hotel confirmation. Staff assign numbered rooms and record arrival and departure per unit. The reservation keeps one version and one payment total. Accepted agreements, inventory, authorization records, operation receipts and durable notification intent belong in PostgreSQL.

The repository is a monorepo with independent root, frontend and backend npm installations/lockfiles. It does not use npm workspaces or separate repositories per application. Frontend and API are logical application containers; currently they ship together on one Render web service. A C4 container means a running application or datastore, not necessarily a Docker container.

| Decision               | Current implementation                                             | Implication                                                                        |
| ---------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Web/API origin         | Same-origin Express serves compiled Vue and `/api/v1`              | Browser credentials and staff cookies have one configured web origin               |
| HTTP ingress           | Render-managed HTTPS ingress                                       | Local Compose uses Nginx, while Render supplies hosted ingress                     |
| Persistent database    | Neon PostgreSQL; local/CI PostgreSQL in Docker                     | Database authority survives Render restarts                                        |
| Application data cache | Optional Redis for public dated availability                       | Search results can be up to 10 seconds old; writes recheck PostgreSQL              |
| Public asset cache     | Browser HTTP cache headers in Express                              | Hashed assets: one year/immutable; other static assets: one hour; HTML: revalidate |
| Email work             | PostgreSQL outbox/delivery tables and expiring leases              | No Redis/BullMQ dependency; email failure cannot undo a booking                    |
| Worker deployment      | Opt-in processors inside the Node process; manual CLI entry points | Process sleep/redeploy pauses sending; durable rows remain in PostgreSQL           |
| Media                  | Approved files committed under `frontend/public/images`            | WebP variants; no object store, upload API or configured external CDN              |
| Scale                  | Database locks, shared rate limits and stateless HTTP auth         | Correctness tests exist; measured multi-replica throughput does not                |

## 2 Context diagram: outside looking in

This view shows people, the system and external collaborators. Internal databases/modules are intentionally expanded only in later views.

```mermaid
flowchart LR
    Guest[Hotel guest] -->|Discover, book, verify, manage a stay| Hotel[Serein Hotel System]
    Reception[Receptionist] -->|Assign rooms and operate stays| Hotel
    Admin[Administrator] -->|Manage catalogue, rates and supply| Hotel
    Hotel -->|Verification and opt-in booking notices| Email[Resend email service]
    Email -->|Email delivered to recorded address| Guest
    Team[Project maintainer] -->|Reviewed source changes| GitHub[GitHub and GitHub Actions]
    GitHub -->|Checks-pass deployment trigger| Hosting[Render hosting platform]
    Hosting -->|Runs the application| Hotel
```

VNPAY Sandbox is an opt-in external test collaborator. Google guest accounts support optional sign-in and booking ownership. Real online payment providers and external PMS/channel managers are outside the current system. The opt-in assistant uses OpenAI or Gemini for question classification. RAG and conversational booking are future work.

## 3 Container diagram: applications and datastores

Open the [standalone architecture diagram](system-architecture.html) in a browser for the hosted topology.

```mermaid
flowchart TB
    subgraph Browser[User browser]
        SPA[Vue 3 SPA — public and staff screens]
    end
    subgraph Render[One Render web service — current deployment]
        Edge[Managed HTTPS ingress]
        Node[Node.js Express application — API, static files and opt-in processors]
        Build[Compiled Vue assets and approved images]
        Edge --> Node
        Node --> Build
    end
    SPA -->|HTTPS assets, REST and Socket.IO| Edge
    Node -->|Prisma and parameterized SQL over configured TLS connection| DB[(Neon PostgreSQL)]
    Node -->|HTTPS when delivery is enabled| Mail[Resend]
    SPA -->|Optional hosted checkout| Pay[VNPAY Sandbox]
    Pay -->|Signed IPN callback| Edge
    Actions[GitHub Actions] -->|Validate source and build| Deploy[Render build]
    Deploy -->|Build frontend/backend, migrate, start| Node
```

Vue runs in the browser. Express serves its built files; it does not execute Vue rendering on the server. The notification/verification processors are components in the same current Node process, not separately deployed services. A future native app can consume the API, but native credential delivery and the mobile app are not implemented.

Render provides managed TLS and HTTP-to-HTTPS redirection; the repository does not identify the software behind that managed ingress. See [Render TLS](https://render.com/docs/tls). Render Free services sleep after idle traffic and use ephemeral local files, so the demo is not an always-on production deployment. See [Render Free service limits](https://render.com/docs/free). Do not use a local mailbox or uploaded files on that service as durable production storage.

### Local development

```mermaid
flowchart LR
    Browser[Browser] -->|HTTP| Vite[Vite dev server]
    Vite -->|Development API proxy| Express[Express on loopback]
    Express -. Optional dated search cache .-> Redis[(Compose Redis)]
    Express -->|Bounded connection pool| PG[(Docker Compose PostgreSQL)]
    CLI[Optional local mailbox worker] --> PG
    CLI --> Files[Ignored local mailbox files]
```

The local Compose file in `infra/compose` defines PostgreSQL and the separate
frontend and backend images. Host-run Vite and Express use the same database. Nginx serves Vue and forwards API and Socket.IO traffic to
Express on the Compose network. Integration tests use disposable PostgreSQL
databases on loopback.

## 4 Module diagram: inside Express

```mermaid
flowchart TB
    HTTP[HTTP request] --> Middleware[Request ID, Helmet, JSON limit, current identity and route throttles]
    Middleware --> Controllers[Feature routes and controllers — Zod input boundaries]
    Controllers --> Catalogue[room-types — public catalogue and ADMIN calendar]
    Controllers --> Availability[availability — advisory dated search]
    Controllers --> Identity[identity — staff access, refresh and password recovery]
    Controllers --> Bookings[bookings — creation, access, cancellation, stays and amendments]
    Controllers --> Rooms[physical-rooms — numbered room directory]
    Controllers --> Chat[conversations — private guest and staff messaging]
    Controllers --> Payments[payments — desk ledger and sandbox checkout]
    Payments --> Prisma
    Bookings --> NotificationIntent[notifications — transactional enqueue helper]
    Catalogue --> Prisma[Shared Prisma client and explicit locking SQL]
    Availability --> Prisma
    Identity --> Prisma
    Bookings --> Prisma
    Rooms --> Prisma
    Chat --> Prisma
    NotificationIntent --> Prisma
    Prisma --> PG[(PostgreSQL)]
    Processors[Opt-in leased processors] --> PG
    Processors --> RenderMessage[Resolve private recipient and immutable agreement]
    RenderMessage --> Provider[Resend transport or local mailbox]
```

Controllers translate HTTP and validate input. Services own business rules and transaction boundaries. Data access stays out of controllers. One shared Prisma client per process uses a `pg` pool capped at five connections (`backend/src/config/database.ts`). Worker processes started separately have their own pools; sum connection budgets before increasing replicas. Feature modules call focused helpers directly; there is no generic repository wrapper or internal HTTP between modules.

### Module ownership

| Module         | Responsibilities                                                                                             | Principal records                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| room-types     | Published catalogue, publication, capacity, dated rate/supply edits                                          | room types, daily rates, inventory days                                |
| availability   | Eligible capacity/rates across the complete stay                                                             | Reads rates, inventory and active nightly allocations                  |
| identity       | Argon2id credentials, five-minute JWTs, rotating refresh families, current staff checks                      | Staff, refresh sessions, rate counters                                 |
| bookings       | Confirm, retrieve, cancel, assign/move, arrive/depart, no-show, date quotes/amendments and agreement history | Bookings, nights, room nights, events, agreements, grants, idempotency |
| physical-rooms | Room directory, versioned ADMIN edits and seven-night assignment reads                                       | Physical rooms; unreleased physical room nights                        |
| conversations  | Scoped guest capabilities, staff inbox, ordered messages, idempotent append and close                        | Conversations and messages                                             |
| notifications  | Durable intent, leases, retry classification, stable provider requests and acceptance receipts               | Outbox and verification deliveries                                     |

## 5 Folder structure and request flow

```text
frontend/
  src/views/public/          Home, room detail, checkout and verified management
  src/views/admin/           Staff login, overview, catalogue/calendar, rooms, bookings, chat
  src/components/            Focused public/staff components and layouts
  src/services/              Typed HTTP clients, runtime projections and session/retry clients
  src/stores/                Shared Pinia staff session
  src/composables/           Reusable view behavior
  src/router/                Navigation and staff route guards
  src/assets/styles/         Shared responsive ivory/olive design
  public/images/             Approved source imagery and WebP variants
backend/
  prisma/                    Schema, versioned SQL migrations and fictional seeds
  src/modules/               Feature routes, schemas, controllers and services
  src/config/                Validated environment and shared Prisma client
  src/middleware/            Frontend hosting, error handling and request throttling
  src/shared/                Focused errors, schema/date helpers and rate limiting
  src/generated/             Ignored generated Prisma client
  tests/integration/         Real HTTP/PostgreSQL business tests
  scripts/                   Staff provisioning CLI; no public registration endpoint
infra/compose/               Local PostgreSQL and example configuration
infra/render/                Native Node build script for rollback
.github/workflows/           CI
scripts/                     Repository documentation checks
render.yaml                  Render Blueprint
.node-version                Pinned Node runtime
```

Normal flow is Vue view/component → API client → HTTP middleware → controller/Zod → service → Prisma/parameterized SQL → PostgreSQL. API clients validate responses and keep uncertain writes distinct from confirmed success. The staff session retries a rejected access token once; it does not blindly replay uncertain writes or cross an account change.

The ADMIN payment report groups immutable collection and refund entries by their recorded hotel date, using a bounded timestamp range. It returns VND amounts as decimal strings for exact totals in the browser and excludes sandbox attempts.

The room-night report uses one range-bounded SQL statement for nightly reservations, active payment holds and remaining sales. The report and its browser-generated CSV contain aggregate counts only.

Staff can record housekeeping status for active physical rooms. The update shares the room's version with administrator edits, so concurrent changes require a refresh instead of silently overwriting each other. Check-in rechecks that the selected room is Ready while holding its PostgreSQL row lock. The lock serializes check-in with housekeeping updates, and group arrivals check each room separately. Checkout and in-house moves create a cleaning task tied to the departing room unit and mark the vacated physical room Dirty in the same PostgreSQL transaction. An in-house move checks readiness under the destination room lock. Claim and completion serialize on the physical room row and change it to Cleaning and Ready respectively. A partial unique index allows one open task per physical room. A booked room can have several tasks from different moves and checkout. Operation replay prevents duplicate tasks. Manual housekeeping writes respect open tasks. An exact checkout or move retry returns the saved receipt and preserves later housekeeping actions. Maintenance creation, cancellation, assignment and check-in serialize on the same physical-room row. The maintenance range covers its first night through the night before reopening. PostgreSQL derives the nightly maintenance deduction from the block and its recorded room type. Scheduling and cancellation lock dates in the same order as checkout. Scheduling rejects overlap that would displace accepted allocations or active payment holds. Cancellation releases the current and future hotel nights while preserving the historical deduction. The sales calendar separates maintenance from manually blocked stock.

## 6 Booking correctness and security boundaries

The staff reservation list uses the booking-room relation to filter arrivals with a confirmed unit lacking a physical assignment. This includes partially assigned group bookings and uses the existing arrival range and cursor.

Staff desk reservations enter through the authenticated staff booking router and use the same create-booking transaction as public checkout. The request accepts a walk-in or phone source and pay-at-hotel terms. The creation event records the staff actor and source. The idempotency digest binds both fields to the reviewed request.

A stay is arrival-inclusive/departure-exclusive in `Asia/Ho_Chi_Minh`. Prices are whole VND; accepted totals use exact arithmetic. Search and room-option endpoints are advisory. Booking confirmation, cancellation, early departure, no-show and amendment use database transactions; each path rechecks current state/authority and locks relevant supply consistently.

The general hierarchy is staff/guest authority as required, room type, booking, physical rooms in stable ID order, then inventory nights in stable date order. Creation has no pre-existing booking row to lock. ADMIN supply writers take the parent room-type write lock before nights. Cancellation does not acquire physical parent locks; it serializes on the booking and releases physical allocation rows in its inventory transaction. See [database details](database-design.md), [stay operations](booking-stay-operations.md) and [date amendments](booking-date-changes.md) for the exact paths.

Persisted create keys and request digests prevent duplicate bookings. Staff actions/amendments use unique operation IDs, reviewed versions and saved receipts. Partial unique indexes also prevent overlapping active physical room/night assignments. Accepted snapshots are append-only; an explicit amendment appends an agreement and updates current allocations atomically. In-house extensions preserve prices for existing nights, lock every assigned physical room and additional night, and add the extra room and inventory allocations only after rechecking the quote. Original creation receipts and email intent retain the original accepted agreement. No online money is collected by these operations.

Staff JWTs use HS256 with issuer, audience, type and expiry checks. Browser access tokens remain in memory; rotating refresh tokens use a Secure/HttpOnly/SameSite=Strict cookie in production and hashed PostgreSQL records. Current staff role/status is checked on every protected request and again under a staff lock for writes. Logout/reuse revokes refresh access; already-issued access JWTs may remain valid until expiry for otherwise active staff.

Guest management uses a 15-minute booking-scoped `bm1_` credential kept in browser memory. Guest chat uses a separate 24-hour `hc1_` capability. Request and reference identifiers alone do not authorize private reads or cancellation. A signed-in guest account uses an opaque HttpOnly session cookie with its hash stored in PostgreSQL. The authenticated, same-origin profile endpoint updates only the account's contact defaults. Booking records retain their contact snapshot.

The employee directory reads the existing staff table through an ADMIN-only API. The query selects directory fields and uses an exclusive ID cursor. It distinguishes a pending invitation from a disabled account.

An administrator confirms their current password to invite an employee. The application saves the actor, display name, role, combined HMAC and expiry in PostgreSQL. After commit it delivers the mailbox code and returns the distinct handoff code. Reissuing a pending invitation replaces both codes. Activation atomically sets the password hash, marks the mailbox verified and consumes the invitation before the employee signs in.

An administrator can disable another active staff account after confirming their current password. The transaction locks both accounts in ID order, rechecks the actor, stores the actor and timestamp on the target account, clears pending password resets and revokes the target refresh sessions. The standard identity check denies disabled accounts, including chat reauthorization.

Hotel services use a shared catalogue with separate public and ADMIN routes. Public reads expose published item details and current unit prices and advance notice. The booking service adds whole calendar days to the current hotel date when validating a new request or a move. Changes to the catalogue rules leave scheduled dates intact. A booking transaction locks the service row before claiming daily capacity so concurrent requests from different reservations share the same limit. The indexed date and service lookup sums fulfilled quantities and open requests on active stays. Lowering a limit preserves existing commitments and blocks new claims while the date remains full. Staff writes recheck authority under the existing staff row lock and compare catalogue versions before changing a row. The dated worklist uses a service date and ID index, keyset pagination and a minimal reservation projection without guest details. Staff can narrow the worklist to an exact booking reference before cursor pagination. Department routing joins the current service catalogue entry, so reassigning a service moves its requests between worklists without rewriting reservation records. Rescheduling compares the schedule version under the booking lock, keeps the original date for request replay and moves the effective date in the worklist without changing the price snapshot. Catalogue edits preserve existing estimates and balances. Verified booking detail reads project the accepted service name and amount, date, quantity and charge state under the same booking authorization and read transaction. Internal department, actor and reversal reason are excluded. Explicitly posted fulfilled-service charges are added to the room agreement when calculating staff collections and verified guest payment balances. Posting and administrator reversal lock and version the booking, and leaves previously issued sandbox attempts at their original amounts. In the staff booking workflow, service requests have a stable request ID and an immutable price snapshot. Creation and explicit state transitions lock the reservation row so a concurrent stay change or cancellation cannot bypass eligibility checks.

An active staff member can change their own password from the staff overview. The server verifies the current Argon2id hash, locks the staff row and commits the new hash with revocation of all refresh sessions. Existing access tokens retain their original expiry.

Staff recovery uses an ADMIN-issued code that expires after 15 minutes. Its SHA-256 digest is stored on the target account. Reissuing replaces the old code. Redemption atomically consumes the code, changes the password hash and revokes refresh sessions. The code is shown once and handed over directly by the administrator.

## 7 Cache, Redis, reverse proxy and CDN decisions

| Concern                        | Current owner                                    | When to revisit                                                                             |
| ------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Booking/inventory truth        | PostgreSQL, including row locks and constraints  | Never replace correctness with cache/queue order                                            |
| Availability reads             | Redis cache-aside with PostgreSQL fallback       | 10-second TTL; public date and guest-count keys                                             |
| Refresh sessions and throttles | PostgreSQL hashes/families and atomic counters   | Change stores only with a measured need and equivalent guarantees                           |
| Email queue                    | PostgreSQL transactional intent and leases       | A dedicated process can consume the same tables; BullMQ/Redis is an optional later decision |
| Public static content          | Express cache headers and browser cache          | Evaluate object storage/CDN for uploads or measured media-delivery needs                    |
| Private API responses          | no-store on booking/staff/chat management routes | Never put guest/admin data in a public CDN cache                                            |
| HTTPS and upstream routing     | Render-managed ingress                           | Self-managed VPS deployment would need an explicitly designed proxy such as Nginx/Caddy     |

Redis is a memory-oriented cache/broker option; Nginx is a reverse proxy/web server option. The current same-origin hosted deployment does not require running another proxy inside Node. The local Nginx configuration serves the Vue build and proxies API and Socket.IO traffic. Local Compose enables the Redis availability cache by default. The Render Blueprint provisions a private Free Key Value instance and injects its internal URL when synced. A manually managed service can set the Redis URL in its environment. BullMQ is outside the current deployment.

### Future scale path — not deployed

```mermaid
flowchart LR
    Browser[Web or future mobile clients] --> Edge[Managed ingress]
    Edge --> API[Multiple stateless API instances]
    API --> DB[(PostgreSQL with a measured connection budget)]
    Worker[Dedicated leased email processor] --> DB
    Worker --> Mail[Resend]
    API -. Optional availability cache .-> Cache[(Redis)]
    Browser -. Optional public media delivery .-> CDN[CDN and object storage]
```

Before this topology is released: run multi-instance correctness/load tests, measure p95/p99 latency, SQL plans, lock waits, error rate and total connections; add database readiness, metrics/alerts, retention and verified restoration. Move migration execution from the current single-service startup to one controlled release step before replicas. Availability guarantees, tested throughput and disaster recovery must come from measurements/rehearsals, not the diagram.

The realtime increment attaches Socket.IO to the existing HTTP server at `/socket.io/`; Vite proxies long-polling and WebSocket upgrades. Clients start with authenticated long-polling and upgrade when available; same-origin polling requests without Origin require exact public Host and same-origin fetch metadata. The container diagram above describes the deployed baseline; this transport change is implemented and verified locally, not claimed deployed. No additional service is required for one process.

## 8 CI and deployment

GitHub Actions checks formatting, frontend build/type checking and client tests, backend Prisma/build/PostgreSQL integration tests, Compose configuration and Render build-script syntax. The documentation coverage check added in this increment compares source route inventory and screens with OpenAPI and its screen/use-case matrix. It is a static completeness check, not proof of HTTP behavior.

`render.yaml` configures Git-backed Docker deployment from `main` after checks pass. The image compiles Vue and Express in a build stage. The runtime starts as a non-root user and runs `prisma migrate deploy` before Express. This release model assumes a single application instance. The health endpoint confirms liveness; the container smoke check also reads the database-backed catalogue. Actual production operation checks are tracked separately from local and CI tests.

## Portfolio review

Explain advisory search versus atomic allocation; immutable agreements versus current inventory; staff JWT versus booking/chat capabilities; persisted idempotency versus UI button disabling; durable intent versus provider delivery; browser cache versus Redis versus CDN; and a configured demo versus measured production capacity. Follow a request from the screen/use-case matrix to its operation ID, controller, service, transaction and tests. Current release/verification gaps are in [the roadmap](roadmap.md).

## Hotel conversations and the AI expansion path

Human guest/staff messaging is implemented behind `CHAT_ENABLED`. Guest/staff chat now receives authenticated Socket.IO change hints and reconciles via protected HTTP reads. Visible tabs use eight-second fallback reads when disconnected and a roughly 60-second safety read when connected. The process-local bus does not yet propagate hints across replicas. See [realtime chat](chat-realtime.md). Transcripts are private, sequenced and bounded. The floating guest UI retains loaded messages on send/minimize/closure and shows unread replies. See [guest chat](guest-chat.md). PostgreSQL locks serialize append/closure; exact message retries keep the same UUID/content. Staff inbox pagination and transcript pagination have separate cursors. Chat identity does not prove booking ownership.

RAG remains planned. A future knowledge module may retrieve approved published hotel facts. Live price, availability and booking state must come from narrowly authorized API tools. Booking creation still needs a reviewed agreement, explicit guest confirmation and the existing atomic/idempotent service. The current assistant classifies questions and uses approved answers or public search. Vector retrieval and conversational booking remain planned.

## Payment module

`modules/payments` owns immutable real-fund records and sandbox checkout attempts.
The staff ledger records actual funds and serializes writes on the booking row. Online checkout persists a pending booking, priced room-nights and attempt in one database transaction. Availability, calendar edits and date-change quotes count holds only through their PostgreSQL expiry. A verified IPN serializes with other sales on the same inventory rows. An on-time success promotes the booking and queues its confirmation email. A late success is retained for staff review. The browser return reads the narrow attempt outcome. See [payments](payments.md).

## Guest AI assistant

The Vue chat widget sends the latest question to Express. Express validates
the text and applies a six-request IP limit plus a 40-request global limit per
15-minute window. The selected provider returns a structured intent from a fixed list. Express
selects the policy response or calls the existing public availability service after
validating the dates and guest count. The model receives the question only. It has no
booking, staff, payment or database tools and cannot choose the contents of the result.

Assistant exchanges are temporary client state. The reception conversation uses its
own channel and access token. The assistant requests `store: false` when using OpenAI.
Provider processing follows the configured account's data controls.

The guest widget starts with AI when enabled. An unsupported intent or AI
provider failure hands the latest question to staff when human chat is enabled.
The guest widget uses the existing private conversation and realtime APIs for
the handoff and subsequent staff replies.

Guest identity uses Google OIDC code exchange and a hashed opaque first-party session. Each new booking links to its guest in the inventory transaction. The nullable owner preserves legacy bookings. See [identity, payment and recovery flows](guest-booking-flow.md).
