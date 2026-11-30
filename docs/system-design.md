# Hotel Website System Design

Version: 1.0  
Status: Proposed implementation baseline  
Prepared: 26 November 2026  
Business baseline: [Hotel Business Specification](hotel-business-specification.md)  
Technology decisions: [Technology Stack](tech-stack.md)

## 1 Architecture decision

Use a TypeScript monorepo with a Next.js web application, a NestJS modular backend, and a background worker built from the same backend modules. PostgreSQL is the authoritative store for reservations, inventory, pricing, payments, permissions, and durable operational events. Redis supports BullMQ jobs and distributed rate limiting.

The backend is a modular monolith. The API and worker are separate runtime processes with shared business code and one database. Modules communicate through application services or durable events; they do not become independent network services for the MVP.

The first release serves one property, one room per reservation, English UI, VND payments, guest checkout, and a staff portal. A property ID remains explicit in core records to keep ownership clear; this does not introduce multi-tenant functionality. There is no physical room allocation, loyalty engine, or PMS integration in this release.

## 2 Capacity assumptions

These are design and load-test inputs, not measured demand or performance claims:

| Input                           | Initial planning envelope                              |
| ------------------------------- | ------------------------------------------------------ |
| Properties                      | 1                                                      |
| Room types                      | Up to 30                                               |
| Inventory horizon               | 18 months, maintained by a scheduled extension job     |
| Stay length                     | 1–30 nights                                            |
| Simultaneous active visitors    | 200                                                    |
| Sustained availability searches | 20 requests per second                                 |
| Checkout hold attempts          | 5 per second, with bursts targeting the final room     |
| Currency                        | VND, stored in whole currency units                    |
| Time                            | UTC instants; property-local dates in Asia/Ho_Chi_Minh |

No estimate above guarantees throughput. Validate the envelope against representative content, database size, pool limits, and payment-provider delays before launch. Missing inventory or rates outside the published horizon mean unavailable, never unlimited supply.

## 3 System topology

```mermaid
flowchart LR
    Guest[Guest browser] --> Edge[TLS ingress]
    Staff[Staff browser] --> Edge
    Edge --> Web[Next.js web]
    Edge --> API[NestJS API]
    Web -->|Server rendering reads| API
    API --> DB[(PostgreSQL)]
    API --> Redis[(Redis)]
    Worker[NestJS worker] --> DB
    Worker --> Redis
    API --> Pay[Hosted payment provider]
    Pay -->|Signed server notification| API
    Worker -->|Query and refund| Pay
    Worker --> Mail[Email provider]
    API --> Store[Object storage]
    Guest --> CDN[Media CDN]
    CDN --> Store
    Staff --> IdP[Staff OIDC identity provider]
    IdP --> API
```

Publish the UI and API under the same site origin: `/` serves Next.js, while `/api/v1/*` serves NestJS. This simplifies session cookies and browser access rules. Next.js handles rendering and presentation; NestJS owns booking decisions and database writes. The web application never connects directly to PostgreSQL.

Public media can be delivered through a CDN. Booking details, staff data, availability, checkout, and authentication responses bypass shared caches. Payment notifications terminate at the backend independently of the guest's browser.

## 4 Backend module boundaries

| Module                 | Owns                                                      | Important operations                                      |
| ---------------------- | --------------------------------------------------------- | --------------------------------------------------------- |
| Identity and Access    | Staff identities, roles, sessions, guest verification     | Authenticate, authorize, revoke sessions                  |
| Property and Catalogue | Property, room types, amenities, outlets, venues          | Publish accommodation and service descriptions            |
| Content and Media      | Pages, media metadata, publication                        | Draft, preview, publish, archive                          |
| Inventory              | Daily allotments, room allocations, service capacity      | Search, hold, confirm, release, stop sales                |
| Pricing and Offers     | Daily rates, policy versions, charges, promotions         | Quote, validate restrictions, reserve promotional quota   |
| Reservations           | Booking aggregate, guest data, accepted terms, amendments | Create hold, confirm, cancel, change, record stay outcome |
| Payments               | Attempts, verified events, refunds, reconciliation        | Start payment, apply result, reconcile, refund            |
| Enquiries              | Contact, service requests, event leads, assignments       | Submit, qualify, assign, resolve                          |
| Notifications          | Templates, deliveries, retries                            | Send confirmation and operational messages                |
| Reporting and Audit    | Read reports and immutable action history                 | Report, export, investigate exceptions                    |

Controllers validate transport input and permissions, then call application services. Application services coordinate transactions and domain policy objects. Infrastructure adapters handle database access and external providers. Avoid a generic repository abstraction around every table; introduce focused repositories where they clarify aggregate access or inventory locking.

Cross-module writes go through the owning service using the current transaction. Email delivery and provider calls occur after database commit. Do not make HTTP requests while holding inventory locks.

## 5 Data model

### Core relationships

```mermaid
erDiagram
    PROPERTY ||--o{ ROOM_TYPE : contains
    ROOM_TYPE ||--o{ INVENTORY_DAY : offers
    ROOM_TYPE ||--o{ ROOM_RATE_PLAN : supports
    RATE_PLAN ||--o{ ROOM_RATE_PLAN : applies
    ROOM_RATE_PLAN ||--o{ DAILY_RATE : prices
    RATE_PLAN ||--o{ POLICY_VERSION : defines
    RESERVATION ||--o{ RESERVATION_VERSION : preserves
    RESERVATION ||--o{ ROOM_ALLOCATION : consumes
    INVENTORY_DAY ||--o{ ROOM_ALLOCATION : allocates
    RESERVATION ||--o{ PAYMENT_ATTEMPT : collects
    PAYMENT_ATTEMPT ||--o{ PAYMENT_EVENT : receives
    PAYMENT_ATTEMPT ||--o{ REFUND : returns
    RESERVATION ||--o{ RESERVATION_ADDON : includes
    ADDON ||--o{ RESERVATION_ADDON : supplies
    RESERVATION_ADDON ||--o{ SERVICE_ALLOCATION : consumes
    SERVICE_CAPACITY_DAY ||--o{ SERVICE_ALLOCATION : allocates
    PROMOTION ||--o{ PROMOTION_CLAIM : limits
    RESERVATION ||--o{ PROMOTION_CLAIM : claims
    ENQUIRY ||--o{ ENQUIRY_ACTIVITY : records
    STAFF_USER ||--o{ ENQUIRY : handles
```

### Tables and constraints

| Table or group                                            | Required design                                                                                                                                |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `properties`                                              | ID, timezone, currency, contacts, operational settings                                                                                         |
| `room_types`                                              | Property ID, unique property slug, occupancy rules, benefits, publication status                                                               |
| `inventory_days`                                          | Unique `(room_type_id, stay_date)`; allotment, blocked quantity, stop-sell; nonnegative quantities and blocked ≤ allotment                     |
| `rate_plans`, `room_rate_plans`, `daily_rates`            | Explicit room eligibility; unique room-plan-date price; immutable published policy versions; configuration revision                            |
| `pricing_rules`, `promotions`, `promotion_claims`         | Versioned charge calculation, eligible dates/plans, quota rules, hold/confirmed/released claim state                                           |
| `reservations`                                            | UUID, random public reference, property, room, plan, stay dates, occupancy, status, expiry, source, current version, optimistic version number |
| `reservation_versions`, `price_lines`                     | Immutable accepted guest-visible terms, nightly charges, discounts, taxes, add-ons, total, paid requirement, currency                          |
| `room_allocations`                                        | Reservation, inventory day, quantity, HELD/CONFIRMED/RELEASED, expiry; unique reservation-day for MVP                                          |
| `addons`, `service_capacity_days`, `service_allocations`  | Explicit charging unit, fulfillment date, capacity bucket, allocated units and hold expiry for services sold with a guarantee                  |
| `payment_attempts`                                        | Unique merchant reference; reservation ID, amount, currency, status, provider reference, reconciliation timestamps                             |
| `payment_events`                                          | Durable verified input; unique provider event key; payload digest, processing status and minimal protected reconciliation data                 |
| `refunds`                                                 | Stable merchant refund reference, payment ID, requested amount, status, provider reference, approval and reason                                |
| `guest_verifications`, `guest_sessions`, `staff_sessions` | Hashed random tokens or session IDs, scope, expiry, revocation, provider identity where applicable                                             |
| `staff_users`, `roles`, `permissions`                     | OIDC subject mapping and application-owned role assignments                                                                                    |
| `enquiries`, `enquiry_activities`                         | Category, guest input, assignee, lifecycle, proposal outcome, response history                                                                 |
| `pages`, `media_assets`, `outlets`, `venues`              | Draft/published versions, validated content structure, SEO metadata, media rights and alt text                                                 |
| `idempotency_records`                                     | Actor scope, action, key, request digest, committed result reference, expiry                                                                   |
| `outbox_events`, `notification_deliveries`                | Durable task intent, retry state, stable delivery ID, provider receipt                                                                         |
| `audit_logs`                                              | Actor, action, subject, timestamp, request ID, redacted changes, reason; append-only application access                                        |

Use `date` for hotel nights and `timestamptz` for instants. Store VND amounts as `bigint`, serialize them as decimal strings in API contracts, and use exact decimal arithmetic for percentages. Never calculate money with binary floating point. Snapshot policy text and structured calculation rules together.

Use foreign keys and explicit deletion restrictions for financial and reservation records. Archive catalogue records referenced by past bookings. Add indexes for reservation reference, arrival/status, guest email lookup hash, hold expiry, allocation inventory-day/state, pending outbox timestamps, and unresolved payments. Encrypt guest contact values at the application boundary; store a keyed lookup hash for exact email searches rather than querying ciphertext.

## 6 Inventory consistency

### Authoritative availability

```text
available(day) = allotment(day) - blocked(day)
                 - confirmed allocated units(day)
                 - held units(day) whose expires_at > database time
```

The complete stay is available only when every occupied night has sufficient units, a valid price, and passing sales restrictions. All rate plans share the room type's allocation pool. The MVP derives usage from allocation rows; it does not maintain a second set of held/confirmed counters.

### Creating a hold

1. Resolve the idempotency key and validate the request shape.
2. Start a short database transaction and create or lock the checkout reservation record.
3. Read and protect the relevant published room and rate configuration revision so concurrent publication cannot invalidate validation before commit.
4. Lock all requested `inventory_days` rows with `SELECT ... FOR UPDATE`, in ascending room-type/date order. Require exactly the requested set of rows.
5. Recalculate availability using database time, check occupancy and stay restrictions, and compute the server-side price.
6. Lock required service-capacity buckets, then promotion quota records in stable ID order. Reserve guaranteed extras and limited promotional usage in the same transaction.
7. Insert HELD allocation rows, a quote snapshot, and an expiry ten minutes from the database timestamp. Commit the idempotency result with the hold.
8. Return the quote, checkout capability, and exact expiry. A countdown in the browser is informational.

All inventory mutation paths must take the same bucket locks, including staff booking, allotment edits, amendments, confirmation, and cancellation. Database checks enforce individual-row bounds; cross-row capacity is enforced by this transaction protocol. Read-committed isolation with these explicit locks is the baseline. Retry deadlocks with a small bounded backoff and the same idempotency key. PostgreSQL documents row-lock behavior and deadlock considerations in its [locking reference](https://www.postgresql.org/docs/18/explicit-locking.html).

For operations that touch several resources, use the shared lock order: existing reservation records ordered by ID → sales configuration guards ordered by ID → room inventory buckets ordered by type/date → service capacity buckets → promotion quota records → payment/refund records. Configuration publishers use the same sales guards with write locks; hold validation uses compatible read protection. No code path may acquire those resources in reverse order.

### Expiry and confirmation

Expired HELD allocations stop reducing availability based on their database expiry timestamp, even if the worker is delayed. A sweeper subsequently marks them RELEASED and the reservation EXPIRED for housekeeping and reporting. Redis TTL and delayed jobs are never the authority for room availability.

Confirmation locks the reservation and relevant resource buckets, revalidates the hold against database time, and atomically converts allocations to CONFIRMED. The transition must not add another allocation. Late payment after expiry follows a separate recovery operation: reacquire all room, service, and promotional capacity atomically under the original price agreement. If any required capacity cannot be reacquired, do not confirm; record an exception and refund the collected payment.

Expiry is measured at the server's confirmation decision. It is possible for the provider to collect money near expiry while the room has already become available again; the late-payment recovery rule explicitly handles that race.

## 7 Reservation and payment sequences

### Prepaid reservation

```mermaid
sequenceDiagram
    participant G as Guest
    participant A as API
    participant D as PostgreSQL
    participant P as Payment provider
    participant W as Worker
    G->>A: Select room and rate with idempotency key
    A->>D: Lock capacity and commit hold plus quote
    D-->>A: Hold and expiry
    A-->>G: Checkout summary
    G->>A: Submit guest details and accept quote
    A->>D: Commit payment attempt and request reference
    A->>P: Create hosted payment outside transaction
    A-->>G: Payment URL
    G->>P: Complete hosted payment
    P->>A: Signed payment notification
    A->>D: Persist verified event uniquely
    A-->>P: Provider-specific acknowledgement
    W->>D: Apply event and confirm allocation atomically
    W->>D: Commit confirmation outbox event
    W-->>G: Send confirmation email
    G->>A: Retrieve current reservation status
    A-->>G: Confirmed or processing outcome
```

Persist the payment attempt before contacting the provider. If payment initialization times out, retain the merchant reference and query its status instead of creating a second charge blindly. Enforce at most one unresolved payment attempt per reservation using a partial unique index over the active PENDING/UNKNOWN states.

The notification endpoint verifies provider signature, merchant identity, order reference, expected amount, currency, and success code. It durably stores verified events before acknowledging them using the provider's protocol. If the provider lacks unique event IDs, derive a stable key from its transaction reference and event type/status. A durable poller can apply unprocessed events even when Redis is unavailable.

Applying success updates payment state, reservation state, allocations, promotion claims, and the confirmation outbox in one transaction. Verified duplicates are harmless. Conflicting results create reconciliation work; they must not regress a succeeded payment to pending or create another confirmation.

The guest return URL displays status only; it cannot confirm a booking. A checkout capability allows status polling for that checkout without exposing arbitrary reservation IDs. Pay-at-hotel skips provider collection but performs the same atomic capacity confirmation and produces an outstanding hotel balance.

### Cancellation and refunds

1. Verify the booking-scoped guest session or staff permission.
2. Preview penalty and refund from the booked policy and current property-local deadline.
3. On submission, lock and recheck the reservation, all affected allocations, and payment/refund balance. Expired previews require a new preview when the financial result changes.
4. Atomically mark the reservation CANCELLED, release future allocations and capacity, create one refund intent if due, and write audit/outbox events.
5. After commit, the worker submits the refund and reconciles uncertain results using the same merchant refund reference.
6. Record settlement separately; failed refunds remain visible to finance. Concurrent refunds reserve refundable funds before provider submission so their total cannot exceed collected funds.

The cancellation commit is the deadline decision point. Repeat requests return the existing outcome. Check-in/no-show changes are staff-only actions with policy checks. An amendment keeps the old booking version and allocations valid until replacement inventory and required additional payment can be committed; failed attempts release only their replacement holds.

## 8 API contracts

Use REST under `/api/v1` and publish an OpenAPI contract. Generate a typed frontend client from that contract. Schema examples below describe interfaces rather than a completed API implementation.

| Method | Route                                                             | Purpose and access                                                                |
| ------ | ----------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| GET    | `/property`, `/rooms`, `/rooms/:slug`, `/offers`, `/pages/:slug`  | Published public content                                                          |
| POST   | `/availability/search`                                            | Validate stay and return available room/rate summaries; no hold                   |
| POST   | `/checkout/holds`                                                 | Create room, optional service, and promotion allocations; idempotent              |
| GET    | `/checkout/:id`                                                   | Read quote and current status using checkout-scoped authorization                 |
| PATCH  | `/checkout/:id`                                                   | Save guest details or atomically requote changed selections with explicit version |
| POST   | `/checkout/:id/payment-attempts`                                  | Accept current quote and initialize hosted payment; idempotent                    |
| POST   | `/checkout/:id/confirm-pay-at-hotel`                              | Confirm eligible unpaid booking; idempotent                                       |
| GET    | `/payments/vnpay/return`                                          | Browser return, status presentation only                                          |
| GET    | `/payments/vnpay/ipn`                                             | Provider-specified signed server notification; never cached                       |
| POST   | `/booking-access/request`                                         | Generic response and asynchronous guest verification                              |
| POST   | `/booking-access/verify`                                          | Consume one-time verification and establish booking-scoped session                |
| GET    | `/my-booking`                                                     | Read the reservation authorized by the session                                    |
| POST   | `/my-booking/cancellation-preview`                                | Return penalty, refund, deadline, and preview version                             |
| POST   | `/my-booking/cancellations`                                       | Commit eligible cancellation; idempotent                                          |
| POST   | `/my-booking/change-requests`                                     | Open staff-assisted amendment request                                             |
| POST   | `/enquiries`                                                      | Create validated contact, service, or event enquiry                               |
| GET    | `/staff/reservations`, `/staff/enquiries`, `/staff/reports/:type` | Permission-scoped staff views                                                     |
| PUT    | `/staff/inventory`, `/staff/rates`                                | Validated date-range updates with audit and revision checks                       |
| POST   | `/staff/reservations/:id/actions/:action`                         | Explicit permitted state change; idempotent                                       |
| POST   | `/staff/payments/:id/refunds`                                     | Approved, bounded refund intent; idempotent                                       |

Content publication, media upload, role assignment, and enquiry assignment receive explicit staff routes during implementation. Avoid exposing a generic unrestricted CRUD endpoint over business records.

Each search contains `checkIn`, `checkOut`, `adults`, `childAges`, and optional `promoCode`; room count is implicitly one. A quote includes `quoteVersion`, `expiresAt`, `currency`, nightly lines, total, amount due now, amount due at hotel, and policy snapshots. The server ignores client-supplied prices.

Mutation requests use `Idempotency-Key` where specified. Persist the request digest and result in the same business transaction; reject reuse with a different payload. Scope keys to the checkout/session, actor, and operation. Application keys persist for at least 48 hours; provider event and merchant transaction uniqueness persist with financial history. Use opaque session credentials, not public references, as authorization.

Use structured errors with `code`, `message`, optional `fieldErrors`, and `requestId`. Distinguish `ROOM_UNAVAILABLE`, `QUOTE_EXPIRED`, `PRICE_CHANGED`, `PAYMENT_PENDING`, `POLICY_RESTRICTED`, and `VERSION_CONFLICT`. Return 409 for state/availability conflicts, 422 for field validation, and 429 for throttling. Provider callbacks follow provider-specific acknowledgement rules instead of generic REST errors.

## 9 Identity and security

Staff sign in through Auth0 using OIDC Authorization Code with PKCE and mandatory MFA. NestJS validates the callback and stores provider tokens only server-side in a protected session. The browser receives a Secure, HttpOnly, host-only session cookie; staff role assignments remain in PostgreSQL and are checked for every operation. Configure supported MFA factors and confirm the provider plan before production; [Auth0 documents factor availability by plan](https://auth0.com/docs/secure/multi-factor-authentication).

Guests do not need accounts. Booking access requests return identical responses and queue verification asynchronously. Store hashed random verification tokens with a 15-minute expiry and single-use consumption. Exchange them for a session scoped to one booking. Do not place reusable tokens in logs, analytics, or referrer-visible links; prefer an email fragment token exchanged by POST and immediately remove it from the browser URL. Email possession is the guest-management trust boundary.

Create a separate random checkout capability at hold creation. Store its hash and deliver the credential in an HttpOnly cookie; rotate it after confirmation. It may read the associated checkout status but cannot access other bookings or staff actions.

Cookie-authenticated mutations require CSRF protection and origin checks. Use strict CORS allowlists if a separate origin is introduced. Validate all bodies, query parameters, upload types, HTML content, and action permissions. Payment callbacks use provider authentication, not browser sessions or CSRF tokens. They must remain reachable without staff login.

Give database users and deployment identities minimum permissions. Store secrets outside Git. Limit login, lookup, enquiry, search, and hold attempts; set per-session hold caps and IP-based abuse controls. If rate-limiting storage is unavailable, sensitive creation and verification endpoints fail closed or use a conservative configured fallback. Reservation reads and payment notifications must not depend on Redis rate limits.

## 10 Background processing

| Task                                 | Durable trigger              | Recovery mechanism                                                        |
| ------------------------------------ | ---------------------------- | ------------------------------------------------------------------------- |
| Confirmation and cancellation email  | Transactional outbox         | Stable delivery ID, provider receipt, bounded retries and exception queue |
| Expiry housekeeping                  | Database expiry scan         | Safe repeated execution; capacity already respects expiry                 |
| Payment-event application            | Persisted verified event     | Poll unprocessed events and deduplicate state changes                     |
| Payment reconciliation               | PENDING/UNKNOWN attempt scan | Query provider with original merchant reference                           |
| Refund submission and reconciliation | Refund intent and outbox     | Same request reference; unknown result queried before resubmission        |
| Enquiry escalation                   | Assigned task and deadline   | Query overdue items and avoid duplicate escalations                       |
| Inventory horizon extension          | Scheduled task               | Insert missing rows without overwriting configured inventory              |

The outbox dispatcher claims rows with database locking, publishes BullMQ jobs using stable IDs, and records dispatch progress. A periodic recovery scan republishes durable work without a recorded completed effect. Queue acknowledgement and application completion are different states.

Use exponential backoff and jitter for transient errors, plus a visible failed-work queue. Queue delivery is at least once; handlers must be idempotent. Email can still be delivered twice if a provider accepts a request and loses its acknowledgement without supporting deduplication. Stable delivery references and provider reconciliation reduce this risk; do not promise exactly-once external delivery.

Configure queue Redis persistence and `noeviction`; a job store must not share an eviction policy with disposable cache data. BullMQ's [production guidance](https://docs.bullmq.io/guide/going-to-production) describes these requirements. Keep job payloads limited to internal IDs; load private guest data from PostgreSQL inside the worker.

## 11 Caching and media

Use Next.js public rendering and cache revalidation for published catalogue and editorial content. Publication writes an outbox event that requests revalidation of affected pages. A short bounded cache lifetime handles missed invalidations. Never cache a customer-specific response in the public rendering path.

Initial availability queries read PostgreSQL directly; the data volume is small. Redis caching of room availability is deferred. If added later, cached results are advisory and final holds always recheck the database.

Staff request a short-lived upload URL for a quarantined object. After upload, verify size and real file type, reject unsafe files, generate safe image derivatives, and publish only approved media. Keep documents containing guest data private. S3-compatible local storage and production object storage share an adapter.

## 12 Deployment and environments

### Local and staging

Use Docker Compose for PostgreSQL, Redis, MinIO-compatible object storage, and Mailpit. Run web, API, and worker through workspace scripts for fast development, with container builds validated in CI. An Auth0 development tenant handles staff authentication; a fake payment adapter and VNPAY sandbox cover payment development. No development bypass is enabled in a production build.

### Production reference topology

The recommended production reference uses AWS ECS Fargate for web, API, and worker containers, an Application Load Balancer for path routing, managed PostgreSQL on RDS, managed Redis for the queue, S3 and CloudFront for approved public media, SES for email, and a secrets manager. AWS describes HTTP path routing through its [ECS load-balancing documentation](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service-load-balancing.html?c=ho_ddc&p=gsrc).

Use private networking for database and queue access, explicit outbound connectivity for providers, TLS at ingress, and separate staging and production resources. Web and API should run across two availability zones when pursuing the business availability objective; use appropriate database failover and tested restoration. Workers can scale independently because they reuse database locks and idempotency controls.

This topology is a planning reference, not provisioned infrastructure. Hosting budget, region, managed-service versions, and high-availability cost require a separate deployment decision. A single Docker host can support a demo environment, but its availability characteristics must be stated before using it for live reservations.

### Release procedure

CI runs formatting, linting, type checks, unit tests, integration tests, and build checks; builds immutable images; then deploys to staging. Run database migrations as a controlled release job, not on every application replica startup. Use additive migrations and backward-compatible releases, verify smoke tests, then deploy the selected image to production. Roll back application images without assuming a destructive database migration can be reversed safely.

## 13 Observability and recovery

Use structured logs with request, reservation, payment-attempt, outbox, and provider correlation IDs. Redact contact details, tokens, secrets, callback signatures, and payment query strings. Payment callback paths require access-log redaction at ingress as well as in the application.

Monitor latency and errors, database lock waits and pool utilization, holds and expiry, booking conversion, oldest undelivered outbox event, queue age, unprocessed payment events, UNKNOWN payments, failed refunds, email failures, and inventory invariant violations. A job that repeatedly fails must create an operator-visible exception.

Provide separate liveness and readiness endpoints. Database failure prevents booking writes; Redis failure leaves durable events pending while database-based expiry and payment ingestion continue. Provider outages leave attempts unresolved rather than creating fake confirmation. Content cache may keep public pages available without allowing unsupported transactions.

Target the business specification's recovery objectives of RPO ≤24 hours and RTO ≤4 hours, subject to restore testing. Restore PostgreSQL, reconcile provider transactions since the recovery point, rebuild pending jobs from durable events, and investigate paid transactions whose reservations were lost. Recovery must not reissue payments or refunds blindly.

## 14 Validation plan

| Layer                        | High-value verification                                                                                                                                        |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain unit tests            | Night ranges, child occupancy, exact money rounding, eligibility, cancellation deadline boundaries, valid state transitions                                    |
| PostgreSQL integration tests | Simultaneous final-room holds, multi-night rollback, expired holds, shared inventory across rate plans, allotment reduction, promotion quotas, add-on capacity |
| Payment integration tests    | Valid/invalid signatures, amount mismatch, duplicate/reordered results, unknown initialization, callback after expiry, refund races, notification downtime     |
| Worker resilience tests      | Redis restart, outbox publish/commit interruption, job redelivery, provider timeout, restoration of pending work                                               |
| Browser tests                | Search through confirmation with fake payment, pay-at-hotel, booking verification, cancellation, staff permission boundaries, mobile checkout                  |
| Operational tests            | Load envelope, backup restoration, secret rotation procedure, email failure handling, audit review, provider sandbox acceptance                                |

Use a real isolated PostgreSQL instance for transactional tests; an in-memory substitute cannot validate row locking. Test the backend and browser against the same API contract. Trace the business acceptance criteria AC-01 through AC-22 to automated checks or a documented operational verification before launch.

## 15 Implementation order

1. Create the monorepo, shared tooling, CI, local dependencies, and initial deployment containers.
2. Define database migrations, module boundaries, OpenAPI contracts, error conventions, and identity/session infrastructure.
3. Deliver catalogue and staff-controlled inventory/rates with publication and audit records.
4. Implement the pricing engine, room holds, expiry behavior, and concurrency integration tests.
5. Implement guest checkout with the fake payment adapter, outbox, notification worker, and pay-at-hotel flow.
6. Integrate VNPAY sandbox, event processing, reconciliation, cancellation, and refunds.
7. Add staff amendments, enquiry workflows, reports, CMS screens, media processing, and the full public design.
8. Validate acceptance criteria and operational recovery, then select production hosting and enable live providers.

The technical foundation and contracts should precede feature implementation. The current repository remains documentation-only; no services, dependencies, accounts, or infrastructure were created by this design task.
