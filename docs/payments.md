# Booking Payments and VNPAY Sandbox

Updated: 11 December 2026. Implemented locally; no invoice module, real online
money movement, production migration, deployment or live provider acceptance is
claimed. The user selected VNPAY Sandbox. Sandbox merchant configuration is now present in the ignored local environment and passes startup format validation; it has not been verified against the provider or configured on Render by this increment.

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

`netPaid = collections - refunds`; `outstanding = max(agreementTotal - netPaid, 0)`;
`credit = max(netPaid - agreementTotal, 0)`. All arithmetic uses BigInt. Collections
cannot exceed outstanding and are allowed for CONFIRMED/CHECKED_IN/CHECKED_OUT.
Refund records cannot exceed net actual funds received. Cancellation/no-show do
not calculate a penalty/settlement or automatically refund. A later accepted
price change may produce a credit; ADMIN reviews any actual refund separately.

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

The implementation follows the official [VNPAY payment integration guide](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html).
The checkout host is fixed to `https://sandbox.vnpayment.vn`; no production switch
or configurable arbitrary payment destination is included.

```mermaid
sequenceDiagram
    participant Client as Verified guest or staff
    participant API as Express payments
    participant DB as PostgreSQL
    participant VN as VNPAY Sandbox
    Client->>API: Prepare checkout (operation UUID, reviewed version)
    API->>DB: Lock booking, authorize, recalculate amount, persist attempt
    API-->>Client: Signed sandbox URL and expiry
    Client->>VN: Open test checkout in a separate tab
    VN->>API: Signed IPN result
    API->>DB: Lock booking, validate merchant/attempt/amount, record sandbox result
    API-->>VN: Provider acknowledgement code
    VN-->>Client: Browser return (informational only)
    Client->>API: Refresh authorized payment summary
```

The backend derives the amount from the current agreement less net actual funds
and successful sandbox attempts. Browsers never submit a price. A booking has at
most one pending attempt, enforced by a partial unique index under its row lock.
Expiry uses the PostgreSQL clock; starting a new attempt marks elapsed pending
rows EXPIRED. Attempts are limited to 200 per booking. Retry with the original
key returns its original URL/status, including an expired result, rather than
creating another checkout. An expired original key does not silently create a new
attempt. No room hold or inventory allocation is added: bookings remain the
existing immediately confirmed pay-at-hotel agreements.

Requests use VNPAY 2.1.0, an eight-character merchant code, alphanumeric UUID references without hyphens, and VND multiplied by 100 with exact arithmetic. Provider amounts are limited to 12 digits after multiplication (at most 9,999,999,999 whole VND per attempt). Requests use GMT+7 date
strings, a 15-minute checkout window, sorted form-encoded parameters and
HMAC-SHA512. Secrets stay on the backend. IPN verifies the checksum before database
work, rejects array/duplicate query values, validates merchant/amount/attempt and
provider transaction identity, and treats success as response/status both `00`.
Provider transaction IDs are unique; same callback replay returns `02` without
double credit. Invalid signature returns `97`, unknown attempt `01`, wrong amount
`04`, and conflicts `99`. Processing errors use 5xx so the provider can retry.

Signed late successes and success after cancellation/insufficient current balance
are retained with `requiresReview`; they are not discarded because the local
attempt expired. Conflicting callbacks cannot overwrite a successful result.
Automatic query/reconciliation and provider refund APIs remain further work.

**Sandbox results never create actual collection records.** They appear in a
separate sandbox total/attempt list. A sandbox success does not settle real money,
change booking/stay status or release/allocate inventory. Actual refund controls
apply only to funds recorded at the hotel, not provider sandbox transactions.

Verified guests see only financial totals and minimal sandbox attempt status;
staff notes, transfer references and actor IDs are omitted. Their existing
booking-scoped management capability is checked inside the payment transaction.
A booking reference/chat capability alone cannot authorize checkout or reads.

From the verified guest page, the sandbox action prepares checkout and opens it
in another tab to preserve the memory-only booking session. If the browser blocks
the tab, use the checkout link shown on the page. The guest page refreshes a pending
attempt when it regains focus. Manual refresh remains available while waiting for
the callback. The provider return
route redirects to `/payment-result` and includes an attempt UUID fragment only when the return signature validates. The result tab queries the original authorized tab using a same-origin channel for that attempt. The original tab reads the existing payment API and shares only status and the review flag. A URL cannot establish payment success. The result tab can close and return the guest to the open booking. If that booking tab was closed or access expired, verification is required to read payment history. Configuration can be disabled while balances/history remain readable.

## Local setup and provider configuration

1. Apply migrations to the intended local database: `cd backend`, then
   `npm run db:migrate`. Never reset a database to install this module.
2. Register your own merchant at [VNPAY developer sandbox](https://sandbox.vnpayment.vn/devreg/)
   and obtain sandbox TmnCode/HashSecret by the provider's registration process.
   Do not paste credentials into chat, issues, Git or frontend environment files.
3. In ignored `backend/.env`, configure:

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
5. Verified guest management is required for guest checkout. Staff can prepare a
   checkout from the Payments tab with their existing authenticated session.
   Use only provider test payment details, never production credentials/cards.

Default is disabled: the UI says sandbox is unconfigured and creation returns
503 `VNPAY_NOT_CONFIGURED`. No fabricated/shared demo credentials are installed.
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
