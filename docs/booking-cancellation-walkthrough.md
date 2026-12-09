# Booking cancellation: code and system walkthrough

## Current delivery boundary

The public demo supports guest booking creation and protected staff workflows.
Guest verification, agreement retrieval and cancellation are implemented and
tested behind a local-only preview flag. The Vue guest management page is now
connected to that local flow; external verification-email delivery is not implemented. Do not describe those guest
features as publicly released or claim a measured traffic capacity.

## Follow the frontend flow

- `ManageBookingView.vue` renders lookup, explicit verification, accepted booking
  details, cancellation review/confirmation and an unknown-result recovery state.
  It follows the hotel's existing typography/colors and supports narrow screens.
- `guest-verification-link.ts` runs before router creation, strips the private
  fragment from URL/history and holds it in memory. It rejects ambiguous/query
  credentials and preserves the accessible skip anchor. A GET never exchanges it.
- `guest-booking-session.ts` coordinates requests without exposing credentials
  in reactive view state. A revision counter prevents a late promise from
  restoring private details after the view closes. Cancellation requires review;
  an unknown result blocks another POST until a successful safe status read.
- `guest-booking-api.ts` owns HTTP and runtime response validation, including
  booking scope, date-ordered nights and exact BigInt price reconciliation. It
  uses bearer headers, omitted cookies, no-store and no-referrer requests.

The backend remains authoritative even if someone edits Vue state. Client
validation improves feedback and avoids rendering malformed data; it cannot
replace database authorization or the cancellation transaction below. Closing a
view discards its credentials locally; it is not a remote logout endpoint.

## Follow one request through the backend code

1. `guest-bookings.routes.ts` applies no-store headers, throttling and the POST
   Origin/media-type guard. There is no authentication through cookies or a
   reference alone.
2. `guest-bookings.controller.ts` validates the booking ID, bearer header, query
   and empty cancellation body. It handles HTTP rather than database queries.
3. `guest-bookings.service.ts` supplies a server-owned GUEST actor and audit
   reason to the shared cancellation service. Staff has a separate thin wrapper
   supplying its authenticated staff ID.
4. `booking-cancellation.service.ts` owns the transaction, locking order, accepted
   policy evaluation, inventory release, status change, history and outbox intent.
5. `booking-access.service.ts` checks the credential's hash, MANAGEMENT purpose,
   booking scope, expiry and revocation. The cancellation write uses a grant-row
   lock and rechecks database time after waiting.
6. `enqueue-notification.ts` inserts the ordinary cancellation event in that same
   transaction. A separately invoked worker handles delivery later.

```mermaid
sequenceDiagram
    participant Client as API client
    participant HTTP as Guest controller
    participant Service as Cancellation service
    participant DB as PostgreSQL
    Client->>HTTP: POST cancellation + management bearer
    HTTP->>HTTP: Validate Origin, input and rate limit
    HTTP->>Service: cancel(bookingId, verified guest actor)
    Service->>DB: Begin transaction; preflight credential
    Service->>DB: Lock room type, booking, ordered nights
    Service->>DB: Lock grant; recheck authority and deadline
    alt Invalid credential or policy
        Service->>DB: Roll back
        Service-->>Client: Safe rejection; no inventory change
    else Eligible cancellation
        Service->>DB: Release nights; update status; append event; insert outbox intent
        Service->>DB: Commit
        Service-->>Client: Original cancellation receipt
    end
```

## Why each mechanism exists

### Atomicity

A cancellation changes several records. They belong to one transaction: either
all nightly releases, status, history and notification intent commit, or none do.
The integration test deliberately rejects the outbox insertion and verifies the
booking remains confirmed with every night still allocated. This is different
from an email-delivery failure after commit: that must not restore a cancelled
booking or reallocate inventory.

### Concurrency

Two HTTP requests can run in separate processes. An in-memory boolean or disabled
button cannot serialize them. The booking row's exclusive lock makes competing
cancellations observe the committed status in sequence. The later authorized
request sees CANCELLED and returns the existing receipt. Staff and guest use the
same code path, so the rule also holds when the actors differ.

The nightly inventory rows are locked in ascending room-type/date order, using
the same inventory protocol as booking creation and staff edits. A new booking
waiting for the final room rechecks allocation after cancellation commits.
PostgreSQL remains the source of truth across application instances. Stable
ordering reduces deadlock risk; lock/statement timeouts bound waits.

### Inventory is allocation, not a growing counter

`allotment` is the hotel's sellable supply, not the number of cancellation calls.
Cancellation sets `booking_nights.released_at` once. Availability subtracts active
allocations, so released nights become sellable again. The total supply is not
incremented and booking/nightly history is not deleted.

### Authorization can change while waiting

A token valid when the request starts can expire or be revoked while the request
waits on another transaction. Preflight authorization is not enough. After the
inventory locks, guest cancellation locks its management grant FOR SHARE and
rechecks scope, kind, revocation and expiry with PostgreSQL time. Revocation then
waits until this authorized write commits or rolls back. An exchange replacing
management access follows the booking lock, so it cannot cross cancellation's
decision unnoticed.

Tests hold parent, nightly and grant locks using another database connection,
invalidate the credential, then release the lock. Cancellation must reject and
leave status, history, outbox and allocations unchanged. The accepted policy
deadline is also checked after lock waits rather than using the preview time or
the application server's local clock.

### Idempotency has two forms here

Booking creation uses a persisted idempotency key and request digest because a
retry must not create another booking. Cancellation uses the booking's committed
state under its row lock: repeated authorized requests return one stored outcome.
It does not need a separate key for this single terminal action. Authorization is
still required on every replay, even when cancellation already succeeded.

### Scaling claims need evidence

The API uses database-backed credentials, shared throttling, inventory locks and
durable notification intent, so correctness does not depend on one process's
memory. The independent-client race tests demonstrate specific invariants; they
are not a load test or proof of high availability. There is no measured requests
per second, concurrent-user capacity, autoscaling or production guest-mail
delivery claim in this increment.

## Portfolio wording

Use statements supported by the implementation and be ready to open the tests:

- Built a hotel booking application using Vue 3, TypeScript, Express, PostgreSQL
  and Prisma, with atomic multi-night allocation and persisted booking idempotency.
- Implemented staff authentication using short-lived JWT access tokens and
  rotating hashed refresh tokens with reuse detection.
- Implemented and integration-tested booking-scoped guest verification and
  cancellation in a local preview, including row-level locking, expiry/revocation
  checks and transactional notification intent.

For a demo/application deadline, prioritize verifying one controlled external
verification-email delivery path, releasing the guest flow only after that works,
and documenting the exact
public/demo boundary. Keep test evidence and setup instructions accessible in the
repository. Rehearse explaining one final-room race, one rollback, and why token
authorization is repeated after lock waits.
