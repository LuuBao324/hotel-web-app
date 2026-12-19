# Booking Payments and VNPAY Sandbox

Updated: 14 December 2026. Local checkout includes VNPAY Sandbox holds and signed IPN tests. The Docker environment can enable the merchant through its ignored `infra/compose/.env`. Live provider acceptance requires a configured merchant and reachable registered IPN URL.

## Actual funds recorded at the hotel

Open a reservation under **Staff → Reservations → Payments**, then choose
**Record payment** or **Record refund**. The balance and history are visible
before opening an action form. ADMIN and
RECEPTIONIST can record funds already received, as cash or a bank transfer they
have independently verified. Transfers require an external transaction reference.
ADMIN can record funds already returned. Neither action calls a bank/payment API.
Do not put card numbers or bank account details in notes/references.

Each record has a UUID, actor, operation UUID, digest, positive exact whole-VND
amount, method, note and UTC timestamp. Database triggers reject UPDATE/DELETE;
refunds are compensating records, not edits. Rows are limited to 200 per booking.

The payable total is the accepted room agreement plus explicitly posted service charges.
`netPaid = collections - refunds`, `outstanding = max(payableTotal - netPaid, 0)`,
and `credit = max(netPaid - payableTotal, 0)`. All arithmetic uses BigInt. Collections
cannot exceed outstanding and are allowed for CONFIRMED/CHECKED_IN/CHECKED_OUT.
Refund records cannot exceed net actual funds received. Cancellation/no-show do
not calculate a penalty/settlement or automatically refund. A later accepted
price change may produce a credit; ADMIN reviews any actual refund separately.

A fulfilled paid service can be posted under **Services**. Posting records the saved estimate and actor, changes the payable total once and increments Booking.version without altering the room agreement. Unposted estimates are excluded. An ADMIN can reverse a posted charge under **Services** by entering a reason. The charge and correction remain visible, while only unreversed charges count toward the payable total. A reversal never records a refund. Actual overpayment appears as a credit. Sandbox results that exceed the corrected balance require review.

Writes lock the current actor for permission review, then the booking row. All
competing collections/refunds serialize there and increment Booking.version.
Same-actor retries with the original operation UUID/payload return the saved
receipt before checking the now-stale version. Reusing a key for changed input
fails. A race, invalid balance or authorization failure rolls back the entry and
version update. Stay status, physical rooms and sales inventory are not changed.

The browser saves a reviewed manual request in tab-scoped sessionStorage before
sending it, scoped by staff ID/booking ID; it stores no authentication credential.
Unknown/network/5xx results retain that request for explicit same-key retry,
including after reload. Confirmed replies must match booking, amount, kind,
operation and expected resulting version. Storage failure blocks new manual
records. This protects retries; it cannot prove that staff independently received
or returned money outside the application.

Example collection body for POST `/api/v1/staff/bookings/{id}/payments`:

```json
{
    "operationId": "aecc5cc7-a422-4f07-b7f0-8d83670ae051",
    "expectedVersion": 1,
    "amountVnd": "500000",
    "method": "CASH",
    "note": "Deposit received at reception.",
    "acknowledged": true
}
```

Use the same body shape with POST `/{id}/refunds` as ADMIN to record returned
funds. All endpoints are private/no-store, validate route/query/body and require
current staff authorization; POSTs also require the exact web Origin and JSON.
The [OpenAPI](openapi.json) and [screen contract](api-contract.md) describe all paths.

## Sandbox checkout and callbacks

Checkout offers Pay at hotel and VNPAY Sandbox. Pay at hotel confirms immediately. Online checkout creates a single pending booking, its booked room nights and a signed sandbox attempt in one transaction. The browser then opens the fixed VNPAY Sandbox checkout URL. The booking is visible in staff as awaiting payment and enters the guest reservation list when confirmed.

```mermaid
sequenceDiagram
    participant Guest
    participant API as Express
    participant DB as PostgreSQL
    participant VN as VNPAY Sandbox
    Guest->>API: Submit checkout with Idempotency-Key
    API->>DB: Allocate all nights and persist pending booking and attempt
    API-->>Guest: Checkout URL and 15-minute deadline
    Guest->>VN: Pay in sandbox
    VN->>API: Signed IPN
    API->>DB: Lock inventory, check expiry, confirm booking and queue email
    API-->>VN: Acknowledge
    VN-->>Guest: Browser return
    Guest->>API: Read checkout status
```

PostgreSQL inventory counts reserved room-nights through the hold deadline. Failed payments release an active hold immediately; expired holds stop counting automatically. An on-time signed IPN confirms every room and queues one confirmation email. A late signed success creates a review item without restoring the reservation or allocating inventory again. Replayed checkout IPNs return their original success acknowledgement. An unsigned return cannot change any state.

VNPAY uses HMAC-SHA512, a fixed sandbox host and VND amounts multiplied by 100. Server-side validation checks the merchant, attempt, amount and provider transaction number. The browser result reads the status and review flag by opaque checkout attempt ID; it receives no guest details or ledger amounts. The exact original checkout request can be replayed without a second hold or payment attempt.

Sandbox results remain separate from actual funds. Staff can record money received at the hotel and see the test payment history for reconciliation. Legacy sandbox start endpoints remain available to existing API clients during migration. Current guest and staff screens use the checkout flow and historical summaries.

## Local setup and provider configuration

1. Apply migrations to the intended local database: `cd backend`, then
   `npm run db:migrate`. Never reset a database to install this module.
2. Register your own merchant at [VNPAY developer sandbox](https://sandbox.vnpayment.vn/devreg/)
   and obtain sandbox TmnCode/HashSecret by the provider's registration process.
   Do not paste credentials into chat, issues, Git or frontend environment files.
3. For Docker, configure these values in ignored `infra/compose/.env`. For a standalone backend, use ignored `backend/.env`:

    ```dotenv
    VNPAY_SANDBOX_ENABLED=true
    VNPAY_TMN_CODE=your-sandbox-merchant-code
    VNPAY_HASH_SECRET=your-sandbox-hash-secret
    ```

4. Restart the backend. Enabled sandbox requires valid merchant configuration at
   startup. The Return URL is derived from the exact configured WEB_ORIGIN:
   `<WEB_ORIGIN>/api/v1/payments/vnpay/return`. IPN is
   `<WEB_ORIGIN>/api/v1/payments/vnpay/ipn` and must be registered with the provider.
   The public provider needs a reachable HTTPS endpoint; localhost is not reachable
   from VNPAY. Public deployment/tunneling requires its own explicit task. Existing
   Render deployment does not establish that these new routes are deployed.
5. At guest checkout, choose **Pay online with VNPAY (sandbox)**. Use a fictional guest and a disposable stay.
   Use only provider test payment details, never production credentials/cards.

Default is disabled: the UI says sandbox is unconfigured and creation returns
409 `PAYMENT_UNAVAILABLE` at guest checkout. No fabricated/shared demo credentials are installed.
Sandbox test payment URLs are not logged. No new package, Redis, RabbitMQ or
background worker is required for this implementation.

## Verification and known limits

The full local backend suite passed 233 checks; the frontend suite passed 97.
Payment checks use isolated PostgreSQL and cover partial collections, duplicate
submissions, concurrent balance races, immutable history, refunds/current roles,
rollback, origin/input validation, private guest scope, canonical HMAC encoding,
GMT+7 dates, expiry, signed amount/merchant checks, IPN replay, late/cancelled
results, and return-without-settlement. Client checks cover exact balance
projections, saved retry intent, uncertain receipts, private guest headers and
sandbox URL allowlisting. Both production builds and backend typecheck passed. After the final provider-bound changes, 9 focused payment checks and all 97 client checks passed again. These
tests do not prove real provider connectivity, payment handling or throughput.

An initial payment test run loaded environment configuration too early and wrote
fictional fixtures to the local application database. That import coupling was
removed; the shared test before-hook now checks `current_database()` equals the
generated isolated database name before any fixture writes. A read-only count
found 8 fictional finance bookings, 1 finance room type, 2 finance staff accounts
and 2 baseline test room types in the application database. They were not deleted.
The exact accidentally published fictional catalogue row was subsequently unpublished to remove it from public discovery; no rows were deleted. No real guest records or actual funds were changed by that failed test run.

Live VNPAY Sandbox acceptance still requires provider verification of the configured merchant, registered HTTPS callback URLs and an explicitly authorized public deployment/tunnel. Real
charges/refunds, invoices, automated provider reconciliation and financial
reporting are not implemented by this increment.

Local browser smoke also passed for the staff Payments tab: a separate fictional
booking H-6F882D5EE61E4EDC94650BEC recorded a simulated 100,000 VND collection and
100,000 VND ADMIN refund, returned net funds to zero and retained both history
entries. The sandbox-unconfigured message displayed correctly. Staff signed out;
the fictional booking was cancelled through the existing service with LOCAL-only
notification intent to release its two nights. No bank/provider request or
external email was made. Guest component rendering and real provider checkout
still need acceptance after sandbox configuration. Original fake fixtures from
the failed test run remain separately documented above.

The Render Blueprint declares VNPAY_SANDBOX_ENABLED, VNPAY_TMN_CODE and
VNPAY_HASH_SECRET with sync:false. For an existing service, enter the actual
sandbox values in its backend Environment settings; the local .env is ignored
and is not uploaded by Git. Set the enabled flag only after all sandbox fields
are configured. WEB_ORIGIN must be the deployed same-origin website URL so the
signed Return URL uses the registered HTTPS domain. No secret value is stored in
the Blueprint, repository or frontend bundle by this change.
