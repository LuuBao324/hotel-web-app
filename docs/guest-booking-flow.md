# Guest booking flow and debugging guide

## Try a stay locally

Open [Serein Saigon](http://127.0.0.1:8080/) with the Compose stack running. Search as a visitor and choose **Reserve this room**. Checkout accepts anonymous reservations. Google sign-in is optional and adds My reservations. Configure the client below to try Google.

| Step                       | Guest action                                                          | What the system acknowledges                                                                                                                                                                                                                    |
| -------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Search                     | Choose arrival, departure and party size                              | A quote for one room across every occupied night. The last room can still be booked by someone else.                                                                                                                                            |
| Identify                   | Continue with Google                                                  | Express checks the callback, exchanges its code and verifies Google's signed identity. The API issues a one-day hotel session.                                                                                                                  |
| Review                     | Confirm the lead guest name, email, contact number, price and terms   | The return path retains dates and occupancy. The room is quoted again after login. For a signed-in guest, the email comes from Google. Anonymous guests enter a contact email.                                                                  |
| Pay at the hotel           | Confirm the stay                                                      | A committed reservation has one reference, one accepted price and one allocation per occupied night. Staff can subsequently record funds collected at reception.                                                                                |
| Pay online                 | Choose VNPAY sandbox and confirm                                      | The same transaction confirms the room first. The reservation page opens its payment section. Review the test amount, acknowledge and start VNPAY. Closing or failing checkout leaves the confirmed reservation recoverable in My reservations. |
| Return from VNPAY          | Read the result, then return to the booking                           | The signed IPN determines the attempt status. A browser redirect alone cannot confirm payment. Test money stays separate from actual hotel collections.                                                                                         |
| Return later               | Open My reservations and choose a stay                                | The API filters by account ID, including multiple stays with the same guest email. Review nightly prices, payment history and cancellation eligibility without typing a reference.                                                              |
| Cancel or operate the stay | Guest reviews cancellation, or staff handles the stay in Reservations | Eligible cancellation releases capacity once. Reception can assign a physical room, check in/out, amend dates or record no-show according to the existing rules.                                                                                |

Reservations created before Phase 1 retain the original verification route when enabled. New confirmation emails include a read-only link that expires at midnight after the checkout day in hotel time. The link or Find booking can start email-code verification. Codes expire in 10 minutes and grant 15 minutes of email-scoped access after one successful exchange. On Google sign-in, a verified Gmail or Google Workspace email links matching ownerless bookings without changing existing ownership. Each linked reservation emits an OWNER_LINKED event. The read-only hotel assistant and human chat remain available independently. Automated AI booking is deferred.

## Local Google setup

1. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview) in your Google Cloud project. Configure **Branding** with an app name and support email. Under **Audience**, choose External for personal Gmail users. In Testing, add your own Google address as a test user.
2. Under **Clients**, create an OAuth client of type **Web application**. Add this exact authorized redirect URI for Compose: `http://127.0.0.1:8080/api/v1/guest/google/callback`. For the Vite dev server, add `http://127.0.0.1:5173/api/v1/guest/google/callback` and use a backend whose WEB_ORIGIN matches that origin. Keep the same host spelling from the initial visit through the callback.
3. In the ignored `infra/compose/.env` file add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` from that OAuth client. Local Vite plus standalone Express instead reads `backend/.env`. The server requests only openid, email and profile. The Gemini API key is separate.
4. From the repository root run the following command after changing Compose environment variables.

```powershell
docker compose --env-file infra/compose/.env -f infra/compose/compose.yaml up -d --build --wait frontend
```

5. Open the hotel and choose **My reservations → Continue with Google**. Use a verified Gmail or Google Workspace identity. The current implementation requires Google to be authoritative for the mailbox. Google accounts backed by unrelated third-party email need a separate mailbox-verification flow.
6. To exercise online checkout set `VNPAY_SANDBOX_ENABLED=true`, `VNPAY_TMN_CODE` and `VNPAY_HASH_SECRET` in the same ignored file. Recreate the backend. A real provider IPN requires a reachable registered public URL for that same test environment. The provider cannot call a laptop loopback address. Use the [sandbox integration guide](payments.md) for provider-side configuration.

See [Google's OpenID Connect server flow](https://developers.google.com/identity/openid-connect/openid-connect) and [server-side token verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).

## Data and acceptance exercises

The local seed adds missing rows across 90 hotel dates starting today. It preserves existing daily rates, allotments and staff-edited descriptions. Friday and Saturday nights have a 200,000 VND supplement on newly seeded dates. Each test uses the Asia/Ho_Chi_Minh calendar. Booking examples should use future dates within the seeded window.

| Room type      | Guests | Base VND/night | Seed allotment |
| -------------- | -----: | -------------: | -------------: |
| Standard Room  |      2 |      1,000,000 |             10 |
| Courtyard Twin |      2 |      1,250,000 |              4 |
| Deluxe Room    |      3 |      1,500,000 |              6 |
| Garden Deluxe  |      3 |      1,850,000 |              2 |
| Suite          |      4 |      2,500,000 |              2 |
| Family Suite   |      4 |      3,200,000 |              1 |

- Search for four guests. Only the two suites qualify if they have stock on every night. Search for five to see an empty result.
- With the single Family Suite available, open two valid sessions for the same dates. Only one competing booking can commit. Retry the winning request with its original key and check that stock is consumed once.
- Book two different stays under one Google account. Both should appear in My reservations. Another guest account should see neither and cannot open them by ID.
- Cancel an eligible booking and repeat the original availability search. The occupied nights should become available again. Existing price snapshots remain unchanged when the calendar is edited.
- Close the bank tab before returning. Reopen the reservation and review attempt history before retrying. Staff can separately record a real collection at reception.

## Follow the code when debugging

| Symptom                                            | First observation                                                                                                                                                                   | Code and concept                                                                                                                                                                                                                                                                 |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rooms fail to load                                 | Check GET /api/v1/room-types on the same origin. A 200 list and an empty dated search are distinct results.                                                                         | [Availability module](../backend/src/modules/availability/) and [seed](../backend/prisma/seeds/room-types.ts). PostgreSQL owns capacity; Redis only caches short-lived search results.                                                                                           |
| Google button unavailable or callback fails        | Read GET /api/v1/guest/session. For redirect_uri_mismatch compare exact scheme, hostname, port and path. A declined consent or incomplete callback must leave the guest signed out. | [Guest router](../backend/src/modules/guest-accounts/guest-account.routes.ts). State binds the browser, PKCE binds the code exchange, nonce binds the ID token, and jose checks Google's signing keys, issuer, audience and expiry. Google sub identifies the returning account. |
| Retrying seems to create a second booking          | Compare the original Idempotency-Key and payload. Inspect the stored request and booking nights in the same transaction.                                                            | [Booking service](../backend/src/modules/bookings/bookings.service.ts) and [client retry state](../frontend/src/services/booking-attempt.ts). Locks serialize overlapping writes; accepted price, inventory, owner and notification intent commit together.                      |
| Confirmed stay shows unpaid                        | Inspect Booking.paymentChoice, PaymentAttempt.status and BookingPayment separately. Use the provider transaction reference when checking IPN delivery.                              | [Online payments](../backend/src/modules/payments/online-payments.service.ts). Reservation confirmation, sandbox settlement and real funds describe different facts.                                                                                                             |
| My reservations is empty or private access expired | Inspect session status, booking owner and expiry. Reopen the owned stay to issue fresh short-lived access.                                                                          | [Account screen](../frontend/src/views/public/GuestAccountView.vue) and [management session](../frontend/src/services/guest-booking-session.ts). Logout removes the hashed session row and its account-issued grants.                                                            |
| A staff action fails after a booking changes       | Refresh the record and compare its current status, assigned room, agreement and version.                                                                                            | [Stay operations](booking-stay-operations.md) and [date changes](booking-date-changes.md). Version checks prevent overwriting a concurrent action.                                                                                                                               |

For API errors record the requestId, endpoint and status. Keep tokens, OAuth codes, cookies, phone numbers and merchant secrets out of debugging screenshots and issue reports.

## Phase 1 local acceptance

Use a private local database and the existing six room fixtures. From the repository root apply the pending Phase 1 migrations with the normal development stack or `npm --prefix backend run db:migrate` after confirming that the backend connection points at the intended local database. The first migration adds the view-link and email-code tables, the recovery relation and the OWNER_LINKED event type. The second permits that event with identical previous and new booking states.

1. Open the hotel in a private browser window. Choose future dates and reserve as an anonymous guest with pay at the hotel. Retry using the existing request identity after an interrupted response. Verify one reservation and one allocation per night.
2. Use the local notification worker against your local PostgreSQL instance. In the backend environment for the worker, set the same WEB_ORIGIN and signing secrets used by the API. Run `npm --prefix backend run notifications:work -- --once` and open the confirmation message in `backend/.local/mailbox`. Follow View booking twice. The summary should show the stay and total, and managing it should ask for a code.
3. Choose Find booking and enter the same test email. The standalone backend puts codes in `backend/.local/booking-codes`. In Docker, the equivalent private location is `/app/.local/booking-codes` inside the backend container. Verify the code and open the stay. Cancel an eligible booking without a second code. A new exchange of the same code should fail.
4. With a configured Google test account, first place an anonymous booking using that Gmail or Workspace address. Sign in with Google and verify the booking appears in My reservations and staff History records a Guest account linked event. Try a different Google account and verify ownership does not change.
5. To verify delivery to a real test inbox other than the Resend account owner's inbox, use a Resend-verified sender domain and send to an address you control. Check the provider delivery status and the inbox. Resend's onboarding sender is restricted to the account email. [Resend domain verification](https://resend.com/docs/dashboard/domains/introduction).

Some bookings contain sensitive contact details. The reusable link shows a limited reservation summary. Email-code access expires after 15 minutes. A scoped HttpOnly cookie lets a verified guest reopen a matching confirmation link during that window. Earlier verification links retain their existing behavior when legacy verification is enabled.
