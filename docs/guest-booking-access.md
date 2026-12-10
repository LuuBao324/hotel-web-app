# Guest booking access and verification delivery

## Implemented scope

Request, delivery, exchange, verified booking-read and cancellation APIs and the
Vue management page are implemented. Local delivery is the default. One manually
selected Resend verification email was accepted by the provider; the user confirmed
inbox receipt and the local verification/read flow on December 9, 2026. Automated
tests use mocked HTTP and do not send real email.

The feature remains disabled by default. Production configuration requires HTTPS,
RESEND delivery, the automatic worker, a guest secret and valid provider settings.
Development/test verification still requires a loopback database. The automatic
processor is enabled on Render: one public request created intent and the production worker persisted provider acceptance. The user confirmed production inbox receipt, token exchange and booking reads on December 10, 2026; production cancellation remains unverified. Private
guest routes remain unavailable while the feature is disabled. Public GET
`/api/v1/bookings/access/status` returns `{ "data": { "enabled": false } }` with
no-store so the frontend can hide unavailable navigation. This metadata is not
authorization.

```text
Reference + email
    -> Shared PostgreSQL rate limits and matching booking lookup
    -> One transaction: revoke pending verification, insert grant hash + delivery intent
    -> Generic HTTP 202 for matching and nonmatching details
    -> Local mailbox worker or opt-in automatic Resend worker
    -> Private JSON mailbox or recorded guest email containing a verification link
    -> POST verification token to exchange endpoint
    -> Management credential for one booking, valid for 15 minutes
```

## Local setup

Use fictional guests and Docker PostgreSQL. Do not use `.env.deploy` or Neon.
In the ignored `backend/.env`, set:

```dotenv
GUEST_VERIFICATION_ENABLED=true
GUEST_VERIFICATION_CHANNEL=LOCAL
GUEST_VERIFICATION_WORKER_ENABLED=false
GUEST_VERIFICATION_SECRET=replace-with-a-new-random-secret-of-at-least-64-characters
WEB_ORIGIN=http://127.0.0.1:5173
```

Generate the separate secret locally with
`node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"`.
Keep it private and stable across API/worker restarts; do not reuse the staff JWT
secret. Use the same guest secret for both processes.

From `backend/`:

```sh
npm run db:migrate
npm run db:generate
npm run dev
```

For Postman, set `Origin` to the exact configured `WEB_ORIGIN` and
`Content-Type: application/json`. The API port remains 3000 by default. A future
browser page can use the existing Vite `/api` proxy.

## Try the Vue flow locally

Start the backend as above, then run `npm run dev --prefix frontend` from the
repository root. Open `http://127.0.0.1:5173/manage-booking`. Keep `WEB_ORIGIN`
at that exact origin so the Vite proxy forwards the expected Origin header.

1. Create a fictional booking using the normal local checkout, and keep its
   reference and recorded email.
2. Open **Your stay / Manage your stay** and request verification. Matching and
   nonmatching details show the same acknowledgement. The page explicitly marks
   instructions without claiming a real email has already been sent.
3. Run `npm run verification:work -- --once` from `backend/`. Open the private
   mailbox JSON locally and copy its complete link into the browser. Do not paste
   that link into chat or commit the file.
4. The page removes the fragment before Vue Router initializes. It does not
   exchange the token automatically. Choose **Verify access** to consume it.
5. Review accepted nightly prices, dates, contact details and policy. Choose
   **Review cancellation**, then **Keep my stay** or **Yes, cancel my stay**.
6. If a cancellation response is lost, use **Check booking status**. The UI does
   not automatically repeat POST or announce cancellation without a valid receipt.
7. Refresh, leave or close the private view to discard the page's credentials and
   guest details. Reopening requires a fresh link. Closing the view is a local
   privacy action, not server-side revocation; issued grants retain their expiry.

Guest credentials live only in private JavaScript closures, not localStorage,
sessionStorage, route parameters or a persistent Pinia store. Fragment cleanup
also covers link navigation while the page is already open; duplicate or
query-based credentials are rejected. A referrer policy protects requests before
and after startup. Page disposal/pagehide aborts pending reads and prevents late
responses from restoring cleared access. Aborting a POST is never treated as
proof that the database transaction rolled back.

When guest management is disabled, the menu and checkout link are hidden; direct
navigation shows an unavailable page. A failed capability request has a retry
state. The metadata request is shared within the current page lifetime and
contains no guest information.

## API contracts

### Request verification

`POST /api/v1/bookings/access/verification-requests`

```json
{
    "reference": "H-0123456789ABCDEF01234567",
    "email": "fictional-guest@example.test"
}
```

References are trimmed and uppercased; email addresses are lowercased. Unknown
fields are rejected. A matching booking, wrong email and unknown reference return
the same HTTP 202 body with `Cache-Control: no-store`:

```json
{
    "data": {
        "message": "If the booking details match, verification instructions will be sent to the recorded email."
    }
}
```

There is no token, guest contact data, booking ID or match flag in this response.
This does not promise constant-time responses. Invalid input returns 422,
rejected Origin 403, unsupported media type 415, throttling 429 and unexpected
failures a safe 500. Matching and nonmatching requests consume the same budgets:
10 attempts per IP and three per normalized reference/email pair in a shared
15-minute window. Rate-limit keys are HMAC digests, not raw inputs.

### Preview delivery

In another backend terminal:

```sh
npm run verification:work -- --once
```

This drains at most 20 due events and exits. It is not a daemon or scheduled job.
Files appear at `backend/.local/verification-mailbox/<grant UUID>.json`, ignored
by Git and never served over HTTP. They contain private recipients and bearer
links; do not share or commit them. Retention is manual. The worker logs aggregate
counts only.

The link targets `/manage-booking` and carries the token in the URL fragment,
not a query string. The Vue page strips it from the address/router history,
keeps it in memory, and exchanges it only after **Verify access** is clicked.
For a Postman-only preview, copy its `bv1_...` fragment value into the following
POST request. Opening a link or making a GET does not consume it. Public release
remains a separate rollout step.

### Opt-in Resend verification worker

Migration `20261209000300_add_verification_resend_delivery` adds a persisted
LOCAL/RESEND channel, first-attempt timestamp, request digest and provider receipt.
Existing rows remain LOCAL. `GUEST_VERIFICATION_CHANNEL` is separate from
`NOTIFICATION_CHANNEL`: changing booking-notification settings does not switch
verification delivery. Restart the API after changing either setting; existing
intent retains its channel.

For an explicitly chosen test recipient only, configure the ignored backend
environment with `GUEST_VERIFICATION_CHANNEL=RESEND`, `RESEND_API_KEY` and
`RESEND_FROM_EMAIL`. Keep the local-database preview guards and use the same guest
secret and WEB_ORIGIN in API and worker processes. Request verification for that
test booking. Inspect its grant UUID locally, then select only that intent:

```sh
npm run verification:resend -- --id <grant UUID>
```

This command can send a real email. It does not drain other grants, retry in a
loop or enable the feature. The LOCAL worker ignores RESEND intents and vice
versa. Missing provider configuration is rejected before claiming an intent.
There is no real sending in the automated tests.

The adapter sends a stable `hotel-verification/<grant UUID>` idempotency key,
freezes a digest of credentials and payload before I/O, and persists the provider
UUID before worker acknowledgement. A stored receipt prevents a second provider
request after lease loss. Changing sender, recipient, link origin or API key
after an uncertain attempt fails with `PROVIDER_CONFIG_CHANGED`. Changing the
guest secret fails earlier with `KEY_CHANGED`.

Resend retains email idempotency keys for [24 hours](https://resend.com/changelog/idempotency-keys).
Unknown attempts stop at 23 hours; the verification grant's original 15-minute
expiry is also enforced and is never extended. The HTTP transport is shared
with ordinary booking notifications: fixed HTTPS endpoint, no redirects,
20-second timeout, retryable network/429/5xx/concurrent-idempotency failures,
and permanent rejection for other provider errors. Responses and private
message contents are not logged or stored as error text. Provider acceptance
does not prove inbox delivery; delivery webhooks remain unimplemented.

Revocation or expiry can occur after the final preflight while HTTP is in
flight. An email may arrive with an unusable link; exchange always checks the
current grant. The adapter never holds a database transaction open during HTTP.

### Automatic verification processing

`GUEST_VERIFICATION_WORKER_ENABLED=true` starts a verification processor after
Express begins listening. It requires enabled RESEND guest verification and
valid provider configuration. It handles verification intents only. Ordinary confirmation/cancellation notifications
have an independent NOTIFICATION_WORKER_ENABLED processor; both use the same
shutdown lifecycle and provider transport.

The loop awaits one attempt before starting another, pauses one second after an
attempt and two seconds when idle, and waits five seconds after unexpected
database errors. Durable intent, retry availability, attempt caps and expiring
leases remain in PostgreSQL. Multiple processes claim with SKIP LOCKED; this is
not a claim of globally rate-limited provider traffic or measured throughput.

Shutdown stops new claims, aborts an idle wait and waits for the active delivery
before disconnecting Prisma. A forced shutdown is still recovered through lease
expiry and provider idempotency. The process has a 30-second shutdown deadline.

This uses the current Express compute; there is no additional worker service or
Redis. When Render Free sleeps, this processor sleeps too. Pending work is
rechecked on startup and expired grants are rejected rather than extended.
See [production rollout and limitations](deployment.md#enable-guest-management-after-deploy).

### Exchange verification

`POST /api/v1/bookings/access/verification-exchanges`

```json
{
    "token": "replace-with-the-private-bv1-token"
}
```

A valid token returns HTTP 200, no-store, with `data.bookingId`,
`data.accessToken` (an opaque `bm1_...` value), `data.tokenType: "Bearer"` and
`data.expiresAt` (UTC). It exposes no guest contact details. Malformed, expired,
revoked, unknown, consumed or wrong-purpose tokens return the same 401. Exchange
is limited to 30 attempts per IP per 15 minutes. A successful transaction consumes
verification, revokes earlier management credentials for this booking and creates
the new hash. The Vue client keeps management credentials in memory.
Guest credentials cannot authenticate staff endpoints.

### Read the verified booking

`GET /api/v1/bookings/:id`

Use the `bookingId` and `accessToken` from exchange:

```http
GET /api/v1/bookings/replace-with-the-booking-uuid
Authorization: Bearer replace-with-the-private-bm1-token
```

This route is mounted only when guest verification is enabled. It
accepts no query parameters. Cookies, verification tokens, booking references and
staff JWTs do not authenticate this route. Missing, invalid, expired, consumed,
revoked or wrong-booking management credentials return the same 401 access
denial, including for a nonexistent booking UUID. A malformed UUID or unexpected
query parameter with a bearer header returns 422. Known and unknown IDs do not
produce different 401 messages. No Origin header is needed for this bearer-only
read; the request and exchange POST endpoints still require their configured
Origin.

HTTP 200 returns `data` with the following fields only:

| Field                                     | Meaning                                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------ |
| `id`, `reference`, `status`               | This booking's identity and current state                                |
| `checkIn`, `checkOut`, `guests`           | Hotel calendar dates (`YYYY-MM-DD`) and accepted occupancy               |
| `guest`                                   | Verified booking's name, email and phone                                 |
| `room.name`                               | Accepted room-name snapshot                                              |
| `nightlyRates`                            | Date-ordered `{ date, priceVnd }` snapshots; amounts are decimal strings |
| `roomSubtotalVnd`, `totalVnd`, `currency` | Accepted exact whole-VND totals as strings and `VND`                     |
| `policy`, `cancellationDeadlineAt`        | Accepted policy JSON and deadline as a UTC timestamp                     |
| `createdAt`, `cancelledAt`                | UTC event timestamps; cancellation may be null                           |

Current catalogue/rate edits never change the accepted values returned here.
Cancelled bookings remain readable with a valid management credential, including
their original price agreement. Staff notes, actor IDs, history events, token
hashes, grants, outbox jobs, idempotency records, physical room assignment and
internal allocation/release fields are excluded. Reading changes neither
booking status nor inventory; only the operational read-rate counter advances.

Successful and failed responses use `Cache-Control: no-store`. Responses vary on
Authorization and use `Referrer-Policy: no-referrer`. Read attempts have a shared
PostgreSQL budget of 60 per IP per 15 minutes, separate from request/exchange
limits. A 429 includes `Retry-After: 900`.

The service reuses the management-grant authorization rule inside the same
`RepeatableRead` transaction as the booking/nightly snapshot read. Subsequent
requests observe revocation or replacement; an already authorized in-flight read
may complete using its transaction snapshot. This read authorization is not a
substitute for rechecking a credential inside a future cancellation transaction.
No schema migration is added for the read endpoint.

Tests cover exact field exposure, accepted-price/policy preservation,
cross-booking isolation, reference/cookie/query-token/staff-JWT rejection,
revocation/replacement/expiry, shared read throttling and cancelled history.

### Preview cancellation

`GET /api/v1/bookings/:id/cancellation-preview`

Supply the same booking-scoped management bearer token. The response is no-store
and contains `bookingId`, `reference`, `status`, `canCancel`, `unavailableReason`,
`deadlineAt`, `evaluatedAt` and `nightsToRelease`. Reasons are
`ALREADY_CANCELLED`, `DEADLINE_PASSED` or null. Dates/times use the accepted policy
snapshot and PostgreSQL time. Preview never releases rooms or guarantees a later
cancellation will still be eligible. It has a separate 60-attempt/IP/15-minute
budget.

### Cancel the verified booking

`POST /api/v1/bookings/:id/cancellation`

```http
POST /api/v1/bookings/replace-with-the-booking-uuid/cancellation
Authorization: Bearer replace-with-the-private-bm1-token
Origin: http://127.0.0.1:5173
Content-Type: application/json

{}
```

The configured Origin, JSON media type, UUID path and empty body are validated.
Do not submit actor IDs, status, release counts or policy decisions. The server
derives the guest actor from the verified token and writes the fixed audit reason
`Cancelled by verified guest.` with a null `staff_user_id`. This does not create a
guest account or let a caller impersonate staff. Malformed JSON/scalar JSON is
rejected by the existing parser; unexpected object fields return 422.

A successful cancellation returns HTTP 200 with no-store:

```json
{
    "data": {
        "bookingId": "the-booking-uuid",
        "reference": "H-0123456789ABCDEF01234567",
        "status": "CANCELLED",
        "cancelledAt": "2026-12-09T10:00:00.000Z"
    }
}
```

Only the accepted cancellation deadline applies. At or after the deadline, an
uncancelled booking returns 409 `CANCELLATION_DEADLINE_PASSED`. Inconsistent nightly
allocations return 409 without partial changes. Missing, revoked, expired,
wrong-purpose or wrong-booking credentials return 401, including authenticated
replays of an already-cancelled booking after their credential expires. Invalid
Origin is 403; unsupported media type is 415. The shared IP budget is 20 POST
attempts per 15 minutes, including failures and idempotent replays. Lock timeout
may return 503 `BOOKING_BUSY`; reload/retry the same booking, without assuming the
previous operation succeeded.

Staff and guest cancellation call the same transaction implementation. It takes
the room-type shared lock, booking exclusive lock and ordered nightly inventory
locks. Guest authority is checked again after waiting on these locks. A shared
grant-row lock fences concurrent revocation until commit; expiry is evaluated
using fresh database time after lock acquisition. A preview or earlier read is
never sufficient authorization for the write. The transaction releases every
night, changes status, appends one cancellation event and saves notification
intent atomically. It preserves accepted prices/policy and all history. An
authorized replay returns the original receipt and does not release inventory
again. This uses the persisted booking state, not a new cancellation idempotency
key.

The local preview uses the configured booking notification channel to enqueue
the ordinary cancellation event. Enqueuing failure rolls back the cancellation;
a later delivery failure does not undo a committed cancellation. This endpoint
does not send email, charge a penalty or issue refunds. It adds no schema
migration and remains disabled on Render by the same preview guard.

Real PostgreSQL tests cover guest/staff races, repeated cancellation, token
revocation/expiry while waiting for parent/nightly/grant locks, a deadline passing
after preview, outbox failure rollback and a final-room booking waiting for guest
cancellation to release its nights. See the [code and system walkthrough](booking-cancellation-walkthrough.md).

## Durable intent and retry behavior

Migration `20261209000200_add_booking_verification_delivery` adds a delivery
record whose PK is also a restricted FK to its verification grant. Jobs store an
internal grant ID and lifecycle fields only. Recipients are resolved from the
booking inside the worker. A separate table allows repeated verification without
changing the confirmation/cancellation outbox's one-event-per-booking invariant.

The API derives the credential with HMAC-SHA256 over a versioned purpose and a
random grant UUID, using the private guest verification secret. It stores only
the credential hash. The worker reconstructs the identical credential on retry;
no plaintext/encrypted token is persisted in the job. The 15-minute expiry starts
at issuance and is never extended by retry. Changing the secret makes pending
delivery fail with `KEY_CHANGED`; request a fresh link rather than silently
changing the previous delivery.

Claims use `FOR UPDATE SKIP LOCKED`, with a 60-second lease committed before file/network
I/O. Preflight checks purpose, expiry, consumption, revocation and lease ownership.
Completion/failure updates require the current unexpired lease. Stale workers
cannot acknowledge another worker's delivery. The existing atomic, no-overwrite
mailbox publishes one complete file; identical retries reuse it and conflicting
content fails for review. Resends can revoke old links while an earlier delivery
is in flight; exchange still rejects those old links.

Retryable failures wait 30 seconds and stop after five attempts. An expired fifth
lease is terminal on the next claim. Expired/revoked grants, changed secrets and
conflicting files fail permanently. Error storage contains bounded codes only.
Verification failure never changes booking status or inventory. Queue timing and
grant expiry use PostgreSQL time. Cleanup and administrative retries are future
work; request a new link when an old delivery can no longer be used.

Real isolated PostgreSQL tests cover generic lookup responses, input/Origin
validation, grant/intent rollback, local mailbox exchange, single-use scope,
independent claims, lost acknowledgement, stable retries, expiry, resends, key
changes, backoff/exhaustion, rate limits and application-clock skew. Default-off
routing and production configuration guards are checked. Provider tests cover
channel isolation, stable uncertain retries, receipt persistence after lease
loss, configuration changes, bounded retry windows, error classification and
expiry between preflight and sending. Scheduler tests cover serial processing,
error recovery, interruptible waits and waiting for an active send at shutdown.
An isolated Express startup test verifies automatic delivery and graceful shutdown
using mocked provider HTTP. No real provider email is
sent or verified by these tests.
