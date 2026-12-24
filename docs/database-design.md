# Hotel Database Design

Updated: 10 December 2026. Status: implemented booking/chat schema and expanded delivery roadmap.

The current database supports one-hotel bookings, dated inventory/rates, accepted agreements, staff identity, private booking verification, notification intent, guest/staff conversations, physical-room assignment/moves and stay lifecycle operations. Guest verification and booking reads are enabled on Render and confirmed by the user. Production operational writes and live ordinary notification delivery retain their documented verification gates. Physical rooms track cleaning tasks from checkout and in-house moves. Real provider payments and expanded RAG knowledge models remain roadmap work.

## 1 Entity relationships

The ERD below focuses on the booking and operations schema, including physical-room nightly allocation history and immutable accepted agreements. Each has a versioned migration. Chat is opt-in and its AI/RAG extension is deferred. Operational rate counters use HMAC keys rather than raw IP addresses or account inputs.

`PK` means primary key, `FK` means foreign key, and `UK` means unique. When several fields have a `PK` marker, they form ONE composite primary key. Fields marked nullable are optional; all other fields are required. Composite keys and exact FK mappings are grouped explicitly in section 1.2.

### 1.1 Booking and operations ERD

```mermaid
erDiagram
    booking_payments {
        uuid id PK
        uuid booking_id FK
        uuid staff_user_id FK
        payment_kind kind
        payment_method method
        bigint amount_vnd
        varchar external_reference "nullable"
        varchar note
        uuid operation_id UK
        varchar request_digest
        jsonb result
        timestamptz created_at
    }
    payment_attempts {
        uuid id PK
        uuid booking_id FK
        uuid operation_id UK
        varchar request_digest
        bigint amount_vnd
        varchar merchant_code
        payment_attempt_status status
        timestamptz created_at
        timestamptz expires_at
        text payment_url
        varchar provider_transaction_id UK "nullable"
        varchar response_code "nullable"
        varchar callback_digest "nullable"
        boolean requires_review
        timestamptz resolved_at "nullable"
    }
    bookings ||--o{ booking_payments : records
    staff_users ||--o{ booking_payments : records
    bookings ||--o{ payment_attempts : simulates
    room_cleaning_tasks {
        uuid id PK
        int physical_room_id FK
        uuid booking_room_id FK
        enum source
        uuid claimed_by_id FK
        uuid completed_by_id FK
        timestamptz created_at
        timestamptz claimed_at
        timestamptz completed_at
    }
    room_maintenance_blocks {
        uuid id PK
        int physical_room_id FK
        int room_type_id FK
        date start_date
        date end_date
        string reason
        uuid created_by_id FK
        uuid cancelled_by_id FK
        timestamptz created_at
        timestamptz cancelled_at
    }
    physical_rooms {
        integer id PK
        varchar(12) number UK
        integer floor
        integer room_type_id FK
        boolean is_active
        integer version
        timestamptz created_at
        timestamptz updated_at
    }
    room_types {
        integer id PK
        varchar(100) slug UK
        varchar(120) name
        varchar(2000) description
        integer price_per_night
        integer max_guests
        integer version
        boolean is_published
        timestamptz created_at
        timestamptz updated_at
    }
    room_daily_rates {
        integer room_type_id PK, FK
        date stay_date PK
        integer price_per_night
    }
    room_inventory_days {
        integer room_type_id PK, FK
        date stay_date PK
        integer allotment
        integer blocked
        boolean stop_sell
    }
    bookings {
        uuid id PK
        varchar reference UK
        integer room_type_id FK
        date check_in
        date check_out
        integer guests
        varchar guest_name
        varchar guest_email
        varchar guest_phone
        booking_status status
        varchar room_name_snapshot
        bigint room_subtotal_vnd
        bigint total_vnd
        varchar currency
        jsonb policy_snapshot
        timestamptz cancellation_deadline_at
        timestamptz created_at
        timestamptz updated_at
        timestamptz cancelled_at "Nullable"
        integer version
        integer assigned_room_id FK "Nullable"
        timestamptz checked_in_at "Nullable"
        timestamptz checked_out_at "Nullable"
        timestamptz no_show_at "Nullable"
    }
    booking_rooms {
        uuid id PK
        uuid booking_id FK
        smallint position
        integer room_type_id FK
        varchar room_name_snapshot
        smallint guest_count "nullable"
        booking_status status
        integer assigned_room_id FK "nullable"
        timestamptz checked_in_at "nullable"
        timestamptz checked_out_at "nullable"
        timestamptz no_show_at "nullable"
    }
    booking_nights {
        smallint room_position PK,FK
        uuid booking_id PK, FK
        date stay_date PK, FK
        integer room_type_id FK
        integer price_vnd
        timestamptz released_at "Nullable"
    }
    booking_events {
        uuid id PK
        uuid booking_id FK
        uuid staff_user_id FK "Nullable"
        booking_event_type event_type
        booking_status previous_status "Nullable"
        booking_status new_status
        varchar reason "Nullable"
        uuid operation_id UK "Nullable"
        varchar request_digest "Nullable"
        jsonb result "Nullable"
        timestamptz created_at
    }
    staff_users {
        uuid id PK
        varchar normalized_email UK
        text password_hash
        staff_role role
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    auth_rate_limits {
        varchar(64) key PK
        integer attempts
        timestamptz window_start
    }
    refresh_sessions {
        uuid id PK
        uuid staff_user_id FK
        varchar token_hash UK
        uuid family_id
        timestamptz created_at
        timestamptz expires_at
        timestamptz consumed_at "Nullable"
        timestamptz revoked_at "Nullable"
        uuid replacement_session_id FK, UK "Nullable"
    }
    booking_access_grants {
        uuid id PK
        uuid booking_id FK
        varchar token_hash UK
        booking_access_kind kind
        timestamptz created_at
        timestamptz expires_at
        timestamptz consumed_at "Nullable"
        timestamptz revoked_at "Nullable"
    }
    booking_verification_deliveries {
        uuid grant_id PK, FK
        notification_channel delivery_channel
        timestamptz delivery_started_at "Nullable"
        varchar request_digest "Nullable"
        uuid provider_message_id "Nullable"
        timestamptz available_at
        integer attempt_count
        uuid lease_token "Nullable"
        timestamptz lease_expires_at "Nullable"
        timestamptz processed_at "Nullable"
        timestamptz failed_at "Nullable"
        varchar last_error_code "Nullable"
    }
    idempotency_requests {
        uuid id PK
        varchar operation
        varchar idempotency_key
        varchar request_digest
        uuid booking_id FK, UK "Nullable"
        timestamptz created_at
        timestamptz completed_at "Nullable"
    }
    outbox_events {
        uuid agreement_id FK "Nullable"
        uuid id PK
        uuid booking_id FK
        notification_event_type event_type "Unique with booking_id"
        notification_channel delivery_channel
        timestamptz delivery_started_at "Nullable"
        varchar request_digest "Nullable"
        uuid provider_message_id "Nullable"
        timestamptz created_at
        timestamptz available_at
        integer attempt_count
        uuid lease_token "Nullable"
        timestamptz lease_expires_at "Nullable"
        timestamptz processed_at "Nullable"
        timestamptz failed_at "Nullable"
        varchar last_error_code "Nullable"
    }

    room_types ||--o{ room_daily_rates : has
    room_types ||--o{ physical_rooms : classifies
    physical_rooms o|--o{ bookings : assigned_to
    physical_rooms ||--o{ room_cleaning_tasks : needs
    booking_rooms ||--o{ room_cleaning_tasks : generates
    staff_users o|--o{ room_cleaning_tasks : claims
    staff_users o|--o{ room_cleaning_tasks : completes
    physical_rooms ||--o{ room_maintenance_blocks : blocks
    room_types ||--o{ room_maintenance_blocks : deducts
    staff_users ||--o{ room_maintenance_blocks : schedules
    staff_users o|--o{ room_maintenance_blocks : cancels
    physical_rooms ||--o{ booking_room_nights : allocates
    booking_nights ||--o{ booking_room_nights : has_history
    room_types ||--o{ room_inventory_days : has
    room_types ||--o{ bookings : receives
    bookings ||--|{ booking_rooms : contains
    room_types ||--o{ booking_rooms : categorizes
    physical_rooms o|--o{ booking_rooms : assigned_to
    booking_rooms ||--|{ booking_nights : consumes
    room_inventory_days ||--o{ booking_nights : allocates
    bookings ||--|{ booking_events : records
    staff_users ||--o{ refresh_sessions : owns
    staff_users o|--o{ booking_events : performs
    bookings ||--o{ booking_access_grants : authorizes
    booking_access_grants ||--o| booking_verification_deliveries : schedules
    refresh_sessions o|--o| refresh_sessions : replaces
    bookings o|--o| idempotency_requests : results_from
    conversations {
        uuid id PK
        varchar token_hash UK
        varchar display_name
        conversation_status status
        integer message_count
        timestamptz created_at
        timestamptz updated_at
        timestamptz expires_at
    }
    booking_room_nights {
        smallint room_position FK
        uuid id PK
        uuid booking_id FK
        date stay_date FK
        integer physical_room_id FK
        timestamptz created_at
        timestamptz released_at "Nullable"
    }
    booking_agreements {
        uuid id PK
        uuid booking_id FK
        integer version
        jsonb snapshot
        uuid staff_user_id FK "Nullable"
        varchar reason "Nullable"
        timestamptz created_at
    }
    bookings ||--o{ booking_agreements : accepts
    staff_users o|--o{ booking_agreements : records
    booking_agreements o|--o{ outbox_events : renders
    chat_messages {
        uuid id PK
        uuid conversation_id FK
        integer sequence
        uuid client_message_id
        chat_sender sender
        uuid staff_user_id FK "Nullable"
        varchar content
        timestamptz created_at
    }
    bookings ||--o{ outbox_events : schedules
    conversations ||--o{ chat_messages : contains
    staff_users o|--o{ chat_messages : writes
```

### 1.2 Key and foreign-key definitions

This mapping describes the implemented schema. Foreign keys are installed by their respective versioned migrations; the original booking migration alone does not install later staff, access, chat or physical-room relations.

| Child table                       | Foreign-key columns                              | Referenced table and columns                           |
| --------------------------------- | ------------------------------------------------ | ------------------------------------------------------ |
| `room_daily_rates`                | `(room_type_id)`                                 | `room_types(id)`                                       |
| `physical_rooms`                  | `(room_type_id)`                                 | `room_types(id)`                                       |
| `bookings`                        | `(assigned_room_id)`, nullable                   | `physical_rooms(id)`                                   |
| `booking_room_nights`             | `(booking_id, stay_date, room_position)`         | `booking_nights(booking_id, stay_date, room_position)` |
| `booking_room_nights`             | `(physical_room_id)`                             | `physical_rooms(id)`                                   |
| `room_inventory_days`             | `(room_type_id)`                                 | `room_types(id)`                                       |
| `bookings`                        | `(room_type_id)`                                 | `room_types(id)`                                       |
| `booking_rooms`                   | `(booking_id)`                                   | `bookings(id)`                                         |
| `booking_rooms`                   | `(room_type_id)`                                 | `room_types(id)`                                       |
| `booking_rooms`                   | `(assigned_room_id)`, nullable                   | `physical_rooms(id)`                                   |
| `booking_nights`                  | `(booking_id, room_position, room_type_id)`      | `booking_rooms(booking_id, position, room_type_id)`    |
| `booking_nights`                  | `(room_type_id, stay_date)`                      | `room_inventory_days(room_type_id, stay_date)`         |
| `booking_events`                  | `(booking_id)`                                   | `bookings(id)`                                         |
| `booking_events`                  | `(staff_user_id)`, nullable                      | `staff_users(id)`                                      |
| `refresh_sessions`                | `(staff_user_id)`                                | `staff_users(id)`                                      |
| `refresh_sessions`                | `(replacement_session_id)`, nullable unique      | `refresh_sessions(id)`                                 |
| `booking_access_grants`           | `(booking_id)`                                   | `bookings(id)`                                         |
| `booking_verification_deliveries` | `(grant_id)`, primary key                        | `booking_access_grants(id)`                            |
| `idempotency_requests`            | `(booking_id)`, nullable unique                  | `bookings(id)`                                         |
| `outbox_events`                   | `(booking_id)`                                   | `bookings(id)`                                         |
| `outbox_events`                   | `(agreement_id, booking_id)`, nullable agreement | `booking_agreements(id, booking_id)`                   |
| `booking_agreements`              | `(booking_id)`                                   | `bookings(id)`                                         |
| `booking_agreements`              | `(staff_user_id)`, nullable                      | `staff_users(id)`                                      |
| `chat_messages`                   | `(conversation_id)`                              | `conversations(id)`                                    |
| `chat_messages`                   | `(staff_user_id)`, nullable                      | `staff_users(id)`                                      |

Composite primary keys are `room_daily_rates(room_type_id, stay_date)`, `room_inventory_days(room_type_id, stay_date)`, and `booking_nights(booking_id, stay_date, room_position)`. The verification-delivery primary key is `grant_id` (also its FK); operational rate counters use `key`. Other entities use the single-column primary key `id`.

The room position is unique within a booking. The composite unique key `booking_rooms(booking_id, position, room_type_id)` lets PostgreSQL enforce that each night uses its unit’s booked room type. The unique key `idempotency_requests(operation, idempotency_key)` scopes submission keys to their operations.

Accepted agreements also have unique `(booking_id, version)` and `(id, booking_id)`
keys. The latter supports the notification-to-agreement FK, so an event cannot use
another booking's accepted agreement. Agreement snapshots contain accepted dates,
nightly prices and policy, not copied guest contact data. PostgreSQL rejects updates
to these snapshots. See [date changes](booking-date-changes.md) for current versus
historical nightly allocations and original notification receipts.

For example, Deluxe on 10 December is identified by the pair `(room_type_id, stay_date)`. Neither column is unique alone. A booking night must reference that exact pair, not merely any inventory row for Deluxe. The allocation has no FK to the current daily rate because its accepted price is an immutable snapshot.

Use restricted deletion for these relationships in planned migrations. Keep booking, allocation and event history through normal cancellation; explicit retention and cleanup jobs require their own reviewed rules. A nullable FK permits an absent relationship, not an invalid reference.

The outbox, local mailbox worker and opt-in Resend worker are implemented; live provider delivery remains unverified. Staff identity and booking access are implemented in their respective increments. A room type represents a sellable category; no physical room number is assigned. Guest contact information belongs to the booking agreement; a guest account table is unnecessary for checkout.

## 2 Catalogue and daily supply

| Table                 | Keys and fields                                                                                      | Rules                                                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `room_types`          | Existing integer PK `id`; unique `slug`; name, description, `max_guests`, `is_published`, timestamps | Nonblank name; positive capacity; retain rows referenced by bookings. Unpublish rather than delete sold types.          |
| `room_daily_rates`    | Existing PK `(room_type_id, stay_date)`; `price_per_night`                                           | Nonnegative whole VND; FK to room type; a missing rate makes that night unavailable. One rate per type/date in the MVP. |
| `room_inventory_days` | Existing PK `(room_type_id, stay_date)`; `allotment`, `blocked`, `stop_sell`                         | `allotment >= 0`; `0 <= blocked <= allotment`; missing rows mean unavailable.                                           |

ADMIN calendar writes now upsert daily rates and inventory in one transaction. They lock staff, the parent room type, inventory dates and rate dates in that order, reject totals below unreleased allocations, preserve booking snapshots and increment the shared room-type version. Reads use one repeatable-read snapshot. Ranges contain 1–31 nights with an exclusive end; past dates are read-only. See the [calendar API contract](../README.md#administrator-nightly-calendar).

The catalogue's existing `price_per_night` is a display starting price, never a fallback for a missing nightly rate. Rename it to `starting_price_vnd` in a separate compatible API/schema increment. Multiple future rate plans must share the same inventory table.

Do not add a property ID to every row for hypothetical multiple hotels. Multi-property operation requires a deliberate tenancy and ownership redesign when requested.

## 3 Booking agreement and allocations

Staff arrival reads now use bounded keyset pagination ordered by `(check_in, id)`. Migration `20261207000200_add_booking_arrival_index` adds this index for queries without a status filter; the existing `(status, check_in, id)` index supports filtered lists. Detail reads use a repeatable-read snapshot and accepted booking data. Staff cancellation is a separate explicit action described below.

Migration `20261204000100_add_booking_schema` adds these three tables without rewriting catalogue data. PostgreSQL enums restrict booking status to `CONFIRMED`/`CANCELLED` and event type to `CREATED`/`CANCELLED`. Checks enforce a 1–30-night stay, positive guests, nonblank bounded contact/snapshot fields, VND, nonnegative totals equal to the room subtotal for this MVP, a policy object with a nonblank string `version`, coherent cancellation timestamps and valid event transition shapes. Public references are unique.

The active-allocation partial index and row checks are maintained in SQL migrations. Prisma currently requires its `partialIndexes` preview feature to model that index in the schema; this project does not enable that preview. The database schema comparison used by integration checks ignores this SQL-managed partial index, so it is not a substitute for reviewing its definition. [Prisma index documentation](https://www.prisma.io/docs/orm/v7/prisma-schema/data-model/indexes#configuring-partial-indexes-with-where)

Database constraints alone do not enforce a complete set of booking nights, their summed price, policy eligibility, append-only history, immutable snapshots, inventory capacity or lifecycle transitions over time. The creation service enforces allocation capacity and complete nightly price snapshots at creation. Cancellation/admin paths must enforce their own rules through the shared protocol when implemented. Event checks validate the shape of a row, not its agreement with current booking status. The local HTTP endpoint uses a fictional server-owned policy; no booking seed is added.

| Table            | Planned fields                                                                                                                                                                                                                                                                                                                | Integrity                                                                                                                                                                                          |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bookings`       | UUID `id`; random unique public `reference`; `room_type_id`; `check_in`, `check_out`; `guests`; bounded guest name, email and phone; status; `room_name_snapshot`; `room_subtotal_vnd`, `total_vnd`; `currency`; versioned `policy_snapshot` JSONB; exact `cancellation_deadline_at`; creation/update/cancellation timestamps | FK to room type with restricted deletion; `check_out > check_in`; 1–30 nights; positive guest count; nonnegative totals; currency fixed to VND. Unique `(id, room_type_id)` supports the child FK. |
| `booking_nights` | PK `(booking_id, stay_date, room_position)`; `room_type_id`; `price_vnd`; nullable `released_at`                                                                                                                                                                                                                              | Composite FK `(booking_id, room_position, room_type_id)` to the booked room; composite FK `(room_type_id, stay_date)` to inventory; nonnegative price; retain after cancellation.                  |
| `booking_events` | UUID PK; booking FK; event type; previous/new status; optional staff FK; bounded reason; timestamp                                                                                                                                                                                                                            | Append-only application behavior. Event actor is derived from verified credentials. Record creation and cancellation in the transaction that changes the booking.                                  |

Dates use PostgreSQL `DATE`; event timestamps and cancellation deadlines use `TIMESTAMPTZ`. Interpret the property's current date and commercial deadlines explicitly in `Asia/Ho_Chi_Minh`. Arrival is inclusive and departure exclusive.

Daily prices can remain existing `INTEGER` amounts with explicit upper bounds. Planned booking totals use `BIGINT`, calculated using JavaScript `bigint` and returned as decimal strings in new booking API contracts. Do not silently change current catalogue/search response types. If taxes or percentages are introduced, use integer ratios or exact decimal arithmetic and a specified rounding rule.

The service validates that nightly rows cover exactly `[check_in, check_out)`, match capacity, sum to the accepted subtotal, and match the snapshotted total rules. These cross-row rules require the booking transaction; ordinary row checks cannot enforce them. PostgreSQL documents the scope of [check constraints](https://www.postgresql.org/docs/18/ddl-constraints.html).

Pay at hotel commits as `CONFIRMED`. VNPAY checkout commits as `PENDING_PAYMENT` with `hold_expires_at` and a linked checkout attempt. An on-time verified IPN confirms the order and clears the expiry. Failed or elapsed holds remain in payment history. Staff stay actions and cancellation use explicit endpoints; partial cancellation remains outside the current scope.

The first booking price contains only the sum of nightly rates, with no extra charge lines. A different current total from the guest's reviewed total returns `PRICE_CHANGED` and requires another review. The client value is a comparison input, never the amount charged. Policy snapshots include a version and readable terms. Demo policy `demo-flexible-v1` sets the free-cancellation deadline to 18:00 Asia/Ho_Chi_Minh on the day before arrival; staff and local-preview guest cancellation enforce the saved deadline through the same transaction service. Production taxes and commercial terms require a separate decision.

## 4 Inventory authority and indexes

```text
Allocated(type, date) = count(unreleased booking nights without a hold or with hold_expires_at > database clock)
Available(type, date) = allotment - blocked - Allocated(type, date)
```

One active night row consumes one room. Cancellation marks all nights released and preserves price/history rows. Active rows for historical stays remain historical allocations; dated availability searches address only the requested dates.

Use this allocation ledger initially. Do not introduce a separately maintained reserved counter until query measurements justify its synchronization cost. A future counter must be updated atomically with the ledger and have a reconciliation check.

| Query                                          | Planned index                                                             |
| ---------------------------------------------- | ------------------------------------------------------------------------- |
| Rates or supply for one type and a date range  | Existing PK `(room_type_id, stay_date)`                                   |
| Count active allocations by type and stay date | `(room_type_id, stay_date) WHERE released_at IS NULL` on `booking_nights` |
| Retrieve booking by public reference           | Unique `reference` on `bookings`                                          |
| Find bookings linked to a room type            | `(room_type_id)` on `bookings`                                            |
| Admin arrivals with cursor pagination          | `(status, check_in, id)` on `bookings`                                    |
| Read booking history in stable order           | `(booking_id, created_at, id)` on `booking_events`                        |

The allocation query must include the partial-index predicate. A partial index covers only matching rows; index use depends on the query predicate and planner. [PostgreSQL partial indexes](https://www.postgresql.org/docs/18/indexes-partial.html)

Primary and unique keys already create supporting indexes. Add indexes for other FK lookups or operational queries when those queries are implemented; PostgreSQL does not automatically index referencing FK columns. Avoid standalone boolean indexes, duplicate indexes, unbounded admin lists, and one allocation query per room card. Query allocations grouped by type/date and inspect `EXPLAIN (ANALYZE, BUFFERS)` on representative data.

## 5 Shared transaction protocol

Creation is implemented internally in `bookings.service.ts` with a shared Prisma client and server-owned policy dependency. Staff cancellation and ADMIN daily-rate/inventory writers now implement the shared protocol below. Tests currently coordinate two independent client pools, not two HTTP processes. Search now subtracts active nightly allocations in its consistent read snapshot.

All supply-changing application paths must follow this lock hierarchy:

1. Claim the operation's idempotency key, if applicable.
2. Lock room-type rows in ascending ID order: shared locks for booking/cancellation and exclusive locks for edits to room publication or occupancy.
3. Lock an existing booking when changing it. Its room type and dates are immutable in this MVP, so an initial lookup may locate the room-type lock before the booking is locked. Recheck the booking after locking.
4. Lock existing inventory rows in `(room_type_id, stay_date)` order using `FOR UPDATE`.
5. Lock existing rate rows in the same order when reading prices for a booking or editing rates.

Use parameterized SQL inside Prisma interactive transactions for explicit locks. Never interpolate user-supplied identifiers. Admin batch operations must preserve the same hierarchy; do not start by locking rates and later request inventory locks. Referenced daily rows must not be deleted by application operations. Missing rows cause booking rejection; insert-only horizon extension creates missing rows without overwriting existing ones.

### Create a booking

Use `READ COMMITTED` with the explicit locks above. After the lock statement finishes, execute a separate allocation-count statement so a transaction that waited for another writer sees the newly committed allocations. Do not combine a pre-wait count with locking in one statement and assume it is fresh. PostgreSQL describes statement snapshots in [Read Committed isolation](https://www.postgresql.org/docs/18/transaction-iso.html).

Recheck publication, occupancy, current hotel date, every inventory/rate row, stop-sell, available quantity, reviewed price, and current policy. Build one booking, all nightly allocations, its creation event, and the completed idempotency result in the same transaction. Outbox intent is now included in that transaction. Any failed night rolls everything back.

Commit before returning confirmation. Set transaction and lock timeouts; handle known deadlock/serialization failures with bounded whole-transaction retries using the same idempotency key. Never call email, queue, or other network providers while holding inventory locks. Locks coordinate different API processes; an in-memory mutex cannot replace them. [PostgreSQL row locking and deadlocks](https://www.postgresql.org/docs/18/explicit-locking.html)

### Cancel a booking

Staff cancellation is implemented for ADMIN and RECEPTIONIST, with no deadline override. It uses the shared staff lock before the hierarchy below and checks the saved deadline using database time after nightly lock waits. A partially released or incomplete confirmed allocation set is rejected for review. Preview and command contracts are documented in [README](../README.md#staff-cancellation). Staff cancellation now saves its outbox intent in the same transaction. Guest-scoped cancellation and internal grant revocation are implemented in local preview. Public verification-email delivery remains planned.

Verify booking-scoped access or staff permission, acquire locks using the shared hierarchy, and recheck authorization, status, and the snapshotted cancellation deadline using current server/database time. A policy-eligible `CONFIRMED` booking transitions to `CANCELLED`. Set `released_at` on its active nights, append one cancellation event, revoke guest action grants as appropriate, and add notification intent when available, in the same transaction.

A repeated authorized cancellation returns the existing cancellation result without another release or event. A policy rejection changes nothing. Generic CRUD must not bypass this action. No online refund is created because no online payment is collected.

### Admin supply and price edits

After locking inventory rows, count active allocations and reject any change where `allotment - blocked < allocated`. Stop-sell prevents new sales without cancelling accepted bookings. Rate edits take the same ordered inventory locks before rate locks. Existing booking prices and policies remain unchanged. Multi-day batch edits are atomic: one invalid day rejects the entire submitted batch.

## 6 Duplicate submission

Migration `20261204000200_add_booking_idempotency` installs this table and its unique keys/FK. The internal service claims `CREATE_BOOKING` keys and completes them in the booking transaction. It validates a UUID key, hashes canonical normalized inputs and returns an acknowledgement without guest contact details. The service never deletes successful keys.

`idempotency_requests` initially serves booking creation and has UUID PK, operation, random client key, canonical request digest, nullable unique booking FK, and creation/completion timestamps. Unique `(operation, key)` arbitrates concurrent creation requests. Retain successful booking keys for the booking's retention lifetime; expiry is not permission to recreate a booking from an old retry.

Claim a key with `INSERT ... ON CONFLICT DO NOTHING`, then read/lock its row in the same transaction. The digest includes validated semantic input, reviewed price and policy version; normalize field representation before hashing. The original request creates the booking and links its result before commit. A concurrent duplicate waits, compares digests, and receives the same booking identity when they match; a different digest returns 409. Failed transactions leave no durable success result, allowing a safe retry.

The random key is a high-entropy retry capability and must be redacted. A public replay returns only the minimal confirmation acknowledgement, not guest contact details or reusable booking-access credentials. Sensitive retrieval still requires separate booking verification. Client retries must preserve the original key; deliberately using different keys is not deduplicated by this mechanism.

## 7 Staff and guest security records

Catalogue management adds a positive integer `room_types.version` through migration `20261207000100_add_room_type_version`. Protected writes recheck current ADMIN permission under a shared staff lock, then take the room-type row's exclusive lock before comparing `expectedVersion` and incrementing it. Booking creation's shared parent lock orders publication/capacity changes against allocations. Capacity reductions cannot exclude guests in active/upcoming confirmed stays. Catalogue edits never rewrite accepted room-name or price snapshots, and never modify daily rates or nightly inventory. The staff list uses bounded descending-ID cursor pagination over the existing PK; performance targets still require measurement.

`staff_users`, `refresh_sessions` and `auth_rate_limits` are implemented by migration `20261206000100_add_staff_identity`. Migration `20261209000100_add_booking_access_grants` adds the internal guest-access foundation; public verification/delivery/management endpoints remain planned. `auth_rate_limits` has a 64-character HMAC PK, positive attempt count, window start timestamp and a window index. Atomic PostgreSQL upserts enforce shared 15-minute per-IP/account limits. Retention maintenance is release work.

The root session ID equals its family UUID. Rotation and logout acquire a shared staff lock, then an exclusive family-root lock before reading/mutating session state. This serializes ancestor reuse against descendant rotation. Replacement creation and parent consumption commit together; reuse revokes all family rows and returns a failure only after commit. The family has a fixed 30-day expiry. Consumed ancestors must remain available through that expiry. Passwords use Argon2id; raw 256-bit refresh tokens are returned only as cookies and stored only as SHA-256 hashes.

| Table                   | Fields and indexes                                                                                                                                     | Behavior                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `staff_users`           | UUID PK; unique normalized email; password hash; role enum `ADMIN` or `RECEPTIONIST`; active flag; timestamps                                          | Maintained password-hashing library. Both roles manage bookings; only ADMIN edits catalogue, rates and supply. No public staff registration. |
| `refresh_sessions`      | UUID PK; staff FK; unique token hash; family UUID; expiry; consumed/revoked timestamps; replacement-session FK; indexes on family, staff and expiry    | Lock on rotation; consume parent and issue replacement atomically. Reuse revokes the family. Never store raw refresh tokens.                 |
| `booking_access_grants` | UUID PK; booking FK; unique random-token hash; kind `VERIFICATION` or `MANAGEMENT`; expiry; consumed/revoked timestamps; indexes on booking and expiry | Atomically consume a short-lived single-use verification grant and exchange it for a short-lived credential scoped to one booking.           |

Staff access tokens are short-lived JWTs validated for algorithm, issuer, audience and expiry. Every protected operation loads current staff status and role from PostgreSQL; disabling staff or changing permissions therefore affects the next protected request even if its JWT has not expired. Logout revokes refresh access; an issued access token can remain usable until expiry for an otherwise active account. Refresh-token reuse must commit family revocation before returning an authentication failure; throwing inside that transaction must not roll back the revocation.

Web access tokens stay in memory. Refresh tokens use HttpOnly cookies with production Secure settings, a narrow refresh path, and explicit SameSite/origin/CSRF defenses. Future native apps use OS secure storage. Booking management credentials use a separate scope and cannot authorize staff actions.

Reference plus email will initiate a generic verification response; possession of those two values does not grant access. Deliver verification through the guest's email channel when that increment is implemented; local development uses a controlled test sink. Do not release public booking management until delivery, throttling, expiry, replay prevention and scope enforcement work. Tokens and PII must be excluded from logs.

The internal `booking-access.service.ts` now issues 256-bit opaque verification credentials (`bv1_` prefix), valid for 15 minutes, then atomically consumes them to create 15-minute booking-scoped management credentials (`bm1_` prefix). Only SHA-256 hashes are stored. Token purpose and booking ID are checked independently; guest credentials cannot authenticate staff. Each issuance/exchange takes the same exclusive booking-row lock. A new issuance revokes pending verification links without revoking a verified session; a successful exchange revokes earlier management grants for that booking. A SQL-managed partial unique index permits only one unconsumed, unrevoked grant per booking/kind, including expired rows until replaced. Expiry/consumption/revocation/hash checks and a restricted booking FK protect stored state. All security timestamps come from PostgreSQL, with exchange time read after waiting for the booking lock. A failed management insertion rolls back verification consumption.

The issuer remains a trusted internal delivery boundary, not an API that returns verification tokens for a submitted reference/email. A default-off local API now supports requests and POST exchange through a private mailbox. Migration `20261209000200_add_booking_verification_delivery` adds delivery intent keyed by its grant FK, with availability, bounded attempts, lease ownership and terminal/error fields. Grant creation/revocation and delivery intent commit together. The local worker reconstructs stable HMAC-derived tokens using a separate secret; jobs contain no plaintext credentials or PII. Claim/acknowledgement use database time and lease fencing. Production/non-loopback startup rejects this preview. See [API and worker details](guest-booking-access.md). The Vue frontend consumes links only after an explicit action, removes credentials from browser history, keeps management credentials in memory and uses no-store requests/responses. Local guest cancellation revalidates its grant inside the inventory transaction after taking room-type/booking/nightly locks, then holds a shared grant lock through commit; a prior authorization read alone is insufficient. Expired-grant retention/cleanup remains planned.

Local guest agreement reads reuse the same management-grant checks inside a RepeatableRead transaction with the booking/nightly snapshot read. No schema change is required. The response excludes grant/delivery rows and staff history, uses no-store, and does not change inventory. Revocation applies to subsequent requests; a read already authorized under its transaction snapshot may finish. Local guest cancellation performs a fresh authority/deadline check inside the shared inventory transaction; see the [system walkthrough](booking-cancellation-walkthrough.md).

## 8 Durable notification intent

Migration `20261207000300_add_notification_outbox` implements `outbox_events` with UUID PK, booking FK, a BOOKING_CONFIRMED/BOOKING_CANCELLED enum, availability time, attempt count, lease token/expiry, processed/failed times and an allowlisted error code. The unique `(booking_id, event_type)` pair is the logical event key. The typed booking FK is the identifier-only payload; no redundant JSON, guest contact data or tokens are stored in jobs. A SQL-managed partial index covers `(delivery_channel, available_at, id)` where both `processed_at` and `failed_at` are null.

Workers claim bounded batches with `FOR UPDATE SKIP LOCKED` and expiring leases, commit the claim, then perform external delivery. Recover expired leases after a crash. BullMQ and Redis may transport jobs later, but PostgreSQL retains unfinished intent until processing completes. Use internal IDs in queue payloads and provider deduplication where available; external email delivery is not guaranteed exactly once.

The implemented worker handles one event per claim with 60-second leases, token-fenced completion, five-attempt retry cycles and retained failure state. Its CLI drains at most 20 events into ignored local files and exits; the separate Resend CLI processes one explicitly selected RESEND event. No recurring scheduler is configured, and no live send was performed during verification. Confirmation precedes cancellation for each booking, including when a failed confirmation needs manual retry. Booking creation and outbox scheduling explicitly use database timestamps so application-clock skew cannot create future work or invalid rapid cancellations. See [local worker commands and failure handling](../README.md#local-notification-outbox).

Migration `20261208000100_add_resend_delivery` persists each event's LOCAL/RESEND channel, the first provider-attempt timestamp, an opaque request/credential digest and the accepted provider UUID. Existing rows stay LOCAL. Resend preflight locks the outbox row and checks the current lease before HTTP; delivery and receipt persistence do not hold booking or inventory locks. Matching stored receipts permit acknowledgement without another provider call. Unknown results past a 23-hour retry window or changed request fingerprints require operator review, because provider deduplication expires after 24 hours. No email payloads or credentials are stored in these metadata columns. Provider transport is verified with mocked HTTP, not live sends.

## 9 Scaling and verification gates

API replicas share no correctness-critical process memory. PostgreSQL remains the write authority; search caches and read replicas must never authorize booking writes. Total API and worker connection pools must fit the database connection budget with operational headroom.

Inventory contention for the same type/date is deliberately serialized. More API replicas cannot remove that contention. Keep transactions short and measure waits before considering counters, partitioning, or another concurrency design. Shared throttling must also work across replicas before public write endpoints are exposed.

Before declaring the booking feature complete, run real PostgreSQL tests for the final-room race across two API instances, a missing middle night and rollback, identical/different-payload retries, a lost-response retry, repeated/concurrent cancellation, cancellation versus booking creation, supply reduction versus booking creation, price edits, policy expiry, and unauthorized access. Check persisted allocations and event counts, not only HTTP results.

Proposed benchmark fixtures are 30 room types, 365 dated supply/rate rows per type, and 100,000 historical bookings. These are test inputs, not expected demand. Run search-heavy traffic and bursts against the final room with one and two API instances. Record dataset, hardware, pool settings, request mix, throughput, p50/p95/p99 latency, errors, database CPU, query plans and lock wait time. Use the results to agree numeric service targets; no throughput or availability guarantee has been established.

Implement additive migrations in small increments, review constraints and query plans, and never reset non-disposable data. Rehearse backup restoration before any production use. This design provides an expansion path; completed load tests provide evidence of its operating limits.

The staff daily overview uses one RepeatableRead snapshot for arrival/departure
counts, active room-night allocations, sellable nightly inventory and a bounded
arrival list. Migration `20261210000100_add_booking_departures_index` adds
`bookings_departures_idx` on status/check-out/id and the SQL-managed partial
`booking_nights_active_date_idx` on stay-date/room-type for unreleased nights.
These supplement the existing arrival and inventory-lock lookup indexes; they
are not evidence of measured dashboard throughput.

## Payment data and concurrency

`booking_payments` is an immutable actual-funds ledger; positive whole VND,
FKs, unique operation UUIDs and request/receipt snapshots protect retry identity.
UPDATE/DELETE are rejected by a migration trigger. ADMIN refunds compensate
collections and cannot exceed net recorded funds. The booking row serializes
money writes with other booking changes; its version increases for each accepted
manual entry. Cancellation does not auto-settle money.

`payment_attempts` contains VNPAY Sandbox only. Its unique partial index permits
one PENDING attempt per booking; expiry is checked using database time. Successful
provider transaction IDs are unique. Callback processing locks the booking and
retains late/mismatched-state successes with a review flag. Sandbox results remain
separate from actual funds; no payment state is inferred from stay status. See
[payments](payments.md) for bounds, configuration and verification limits.

GuestAccount has a unique Google subject and owns many GuestSession and Booking rows. Booking.ownerId is nullable for historical stays. Account-issued BookingAccessGrant rows reference their issuing GuestSession with cascading deletion on logout. Payment choice records intent at booking creation. PaymentAttempt and BookingPayment retain their existing settlement semantics.

BookingViewLink stores a unique hash per new booking. BookingEmailChallenge stores a keyed hash of the one-time code and the hash/expiry of scoped recovery access. BookingAccessGrant links account and email recovery capabilities to their respective source rows. Google linking updates only ownerless bookings and appends OWNER_LINKED in the same transaction.
