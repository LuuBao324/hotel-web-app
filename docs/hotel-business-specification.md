# Product Specification

Updated: 11 December 2026. Product: Serein Saigon, a fictional one-hotel booking and operations system. This is the current product document; [historical hotel research](hotel-reference-review.md) is retained separately and does not redefine scope.

## 1 Product boundary and current release

Guests discover the hotel, search by hotel dates/occupancy, book one room by room type with payment at the hotel, and manage a booking after email verification. Staff manage supply and numbered rooms, assign/move guests, perform stay actions and accept reviewed date amendments. The public UI is English, currency is VND and business dates use `Asia/Ho_Chi_Minh`.

The expanded full-system roadmap includes further hotel operations, accounts, pricing, billing and reporting. Current behavior remains one room/room type per booking. Manual collection/refund recording and VNPAY Sandbox checkout are implemented locally. Real online payments, multi-property operation, dining/spa reservation engines, event sales and external PMS/channel synchronization are not current implementations. Invoices are explicitly deferred by the user. AI/RAG is explicitly deferred. Use fictional guests, policies and approved imagery; do not copy a reference hotel's identity or commercial terms.

Code completion, enabled demo configuration and observed production behavior are different states. The booking core and staff workflows have automated PostgreSQL/HTTP/client checks. Guest verification inbox receipt and booking reads were confirmed by the user. Production cancellation/stay mutations, the latest staff UI visual inspection and ordinary notification inbox delivery still have separate verification items. Chat code is implemented but was last observed disabled on the demo. [Roadmap](roadmap.md) records these distinctions.

### Expanded delivery modules

| Module                       | Implemented behavior                                                                                                     | Remaining work                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Discovery and reservation    | Catalogue/detail, dated search, reviewed policy/total, atomic pay-at-hotel confirmation and retry recovery               | Additional commercial products                                                            |
| Guest booking management     | Email request/exchange, scoped read and eligible cancellation                                                            | Optional guest accounts and a less repetitive authenticated return journey                |
| Staff reservations           | List/detail, assignment/move/removal, check-in/out, early departure, no-show, cancellation                               | In-house extensions and occupancy/room-type changes                                       |
| Accepted agreements          | Reviewed date quotes/changes, immutable historical prices/terms, original notification/creation receipts                 | Guest self-service amendments and automatic amendment email                               |
| Catalogue and sales calendar | ADMIN room-type edits/publication and dated rates/allotment/blocked/stop-sell                                            | Multiple rate plans, discounts, extras and multi-room/group rules                         |
| Physical rooms               | Number, floor, type, active state and assignment safeguards                                                              | Cleaning/readiness, maintenance and housekeeping tasks                                    |
| Messaging                    | Private guest/staff messages, closure and authenticated realtime hints with fallback reads                               | Production chat activation/QA; attachments, presence and persistent guest history         |
| Notifications                | Durable PostgreSQL intent, local workers, opt-in Resend and processors                                                   | Ordinary inbox verification, delivery webhooks and operational failure UI                 |
| Accounts and administration  | Staff identity/roles and protected operations; CLI provisioning                                                          | Guest accounts, staff account-management UI, granular roles and expanded audit            |
| Finance/reporting            | Manual actual-fund collection/refund records, exact balances, VNPAY Sandbox attempts/IPN and daily reservation dashboard | Real provider activation/refunds, reconciliation and financial reports; invoices deferred |
| Knowledge/AI                 | No implementation                                                                                                        | Deferred RAG and conversational booking with explicit confirmation                        |

## 2 Actors and permissions

| Capability                                         | Visitor                 | Verified booking guest              | Chat-capability holder | RECEPTIONIST                               | ADMIN                                     |
| -------------------------------------------------- | ----------------------- | ----------------------------------- | ---------------------- | ------------------------------------------ | ----------------------------------------- |
| Published catalogue and availability               | Yes                     | Yes                                 | Yes                    | Yes                                        | Yes                                       |
| Create a pay-at-hotel booking                      | Yes                     | Yes                                 | Yes                    | Public guest flow                          | Public guest flow                         |
| Read/cancel a private booking                      | No                      | Own scoped booking; policy enforced | No                     | Staff-authorized bookings; policy enforced | Same                                      |
| Staff dashboard and booking records                | No                      | No                                  | No                     | Yes                                        | Yes                                       |
| Assign/move/remove room, check-in/out, no-show     | No                      | No                                  | No                     | Explicit valid actions                     | Same                                      |
| Quote/accept a date amendment                      | No                      | No current self-service             | No                     | Explicit reviewed guest acceptance         | Same                                      |
| Read physical-room directory                       | No                      | No                                  | No                     | Yes                                        | Yes                                       |
| Create/edit physical rooms                         | No                      | No                                  | No                     | No                                         | Yes                                       |
| Catalogue publication, capacity, rates and supply  | Public reads only       | Public reads only                   | Public reads only      | No                                         | Yes                                       |
| Guest chat transcript/send/close                   | Create capability first | Separate chat capability required   | Own conversation only  | Staff inbox/replies/closure                | Same                                      |
| Record actual funds / view staff financial history | No                      | No                                  | No                     | Collections and staff reads                | Collections, refunds and staff reads      |
| Sandbox checkout / own payment summary             | No                      | Own scoped booking only             | No                     | Staff-authorized bookings                  | Same                                      |
| Provision staff accounts                           | No                      | No                                  | No                     | No HTTP route                              | Operator CLI only; no public registration |

Permissions are enforced on the server, including current role/account status. A booking reference, chat display name, hidden Vue button or submitted role does not grant access. Staff sessions, verified booking access and guest chat capabilities are separate credentials. Disabling an account prevents subsequent protected requests, including operation replays.

## 3 Implemented user stories and acceptance criteria

Each story is mapped to actual screens and API operation IDs in [the contract guide](api-contract.md). The OpenAPI file also includes local-only UI actions so navigation/retry controls are not mistaken for missing backend endpoints.

| ID    | Actor and story                                 | Required acceptance behavior                                                                                                                                                                                                                                                                                                                 |
| ----- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| US-01 | Visitor: discover the hotel and inspect rooms   | Published types only; capacity/catalogue facts; missing/unpublished details use the same safe 404; static marketing/gallery content uses approved assets                                                                                                                                                                                     |
| US-02 | Visitor: search a complete stay                 | Real arrival/departure, 1–30 nights, 1–20 guests, arrival not past hotel day; every occupied night has an eligible rate and stock; show dated rates/total and preserve search on empty/error                                                                                                                                                 |
| US-03 | Guest: review and confirm one reservation       | Backend recalculates total/policy; accepted snapshot and all nightly allocations commit together; changed terms require review; repeated same key/payload creates one booking; unknown result retries the original request; Plan another stay begins a new local flow                                                                        |
| US-04 | Guest: securely return to a booking             | Generic reference/email request, bounded resend, single-use email link, scoped token, private details and accepted rates; reference/email alone cannot read the booking                                                                                                                                                                      |
| US-05 | Verified guest: cancel when allowed             | Preview the accepted deadline; explicit confirmation; fresh authority/state/deadline checks after locks; release capacity once and retain history; replay returns the committed outcome                                                                                                                                                      |
| US-06 | Staff: sign in, maintain a session and sign out | Current active account required; short access JWT and rotating refresh cookie; reuse/account-switch/unknown-write recovery; no credentials in browser storage; shared role-aware workspace navigation; backend controls permissions                                                                                                          |
| US-07 | Staff: review a hotel-day overview              | Consistent dated arrivals/departures/reserved/available quantities and bounded arrival links; counts are not collected revenue or room-cleaning readiness                                                                                                                                                                                    |
| US-08 | Staff: find and inspect a reservation           | Bounded arrival/status/reference filters and cursor pages; private detail includes accepted contact/price/policy, current physical room, lifecycle times and history                                                                                                                                                                         |
| US-09 | Staff: assign, move or remove a room            | Active matching physical room covers remaining nights; database prevents overlapping active room/night claims; overdue in-house occupants block arrival; an in-house guest must be moved rather than unassigned                                                                                                                              |
| US-10 | Staff: check in a guest                         | Confirmed booking, eligible assigned room, complete remaining allocation and valid hotel day; explicit staff confirmation and one audited transition                                                                                                                                                                                         |
| US-11 | Staff: check out, including early departure     | In-house booking only; record departure, release physical room and unused nights; preserve accepted charge; do not imply a payment/refund                                                                                                                                                                                                    |
| US-12 | Staff: record no-show                           | After arrival hotel day ends; confirmed state only; release reserved capacity/room allocations once; terminal state cannot reopen                                                                                                                                                                                                            |
| US-13 | Staff: accept a requested date change           | Before the accepted flexible-change deadline; quote current rates/policy, attest guest acceptance, recheck digest/version/capacity after locks; append immutable agreement, update nights and remove physical assignment atomically                                                                                                          |
| US-14 | Staff: cancel a reservation                     | Same accepted policy and allocation transaction as guest cancellation; reason and staff identity retained; in-house/terminal stays cannot be arbitrarily cancelled                                                                                                                                                                           |
| US-15 | ADMIN: manage room types                        | Create draft, read/edit versioned fields, publish/unpublish; unique slug; protect capacity required by active/upcoming bookings; accepted agreements remain unchanged                                                                                                                                                                        |
| US-16 | ADMIN: manage dated sales supply                | Read/edit 1–31 nights atomically; integer VND/ranges; blocked <= allotment; no capacity reduction below accepted allocations; stop-sell affects future sales, not existing agreements                                                                                                                                                        |
| US-17 | Staff/ADMIN: manage numbered rooms              | Staff read; ADMIN create/edit; normalized unique number including inactive records, bounded floor and existing type; stale saves fail; active assignments prevent inactivation/reclassification                                                                                                                                              |
| US-18 | Guest: message the hotel                        | Opt-in chat, separate memory-only capability, private bounded two-sided transcript, minimize/reopen with retained draft/history, unread realtime replies, scoped transient typing and reconnect recovery, safe same-message retry, retained read-only closure/expiry and clear human-support disclosure; no promise of instant staff replies |
| US-19 | Staff: handle guest conversations               | Current staff authentication; open/closed inbox and older pages; private ordered messages/replies/close and scoped transient guest typing; expired conversations read-only; chat identity cannot authorize a booking                                                                                                                         |
| US-20 | Staff: inspect activity and accepted agreements | Readable events and retained original/new dates, rates and policies; bounded latest records with overflow indicators; no silent agreement rewrite                                                                                                                                                                                            |
| US-21 | Staff: record hotel funds                       | ADMIN/RECEPTIONIST record actual cash/verified transfer collections; ADMIN records actual refunds. Exact VND, locked booking/version, immutable entries, saved same-actor retry receipts, bounded amounts and private history. Cancellation is not settlement; no invoices.                                                                  |
| US-22 | Guest/staff: VNPAY Sandbox checkout             | Verified booking capability/current staff access; server-calculated balance, one pending attempt, expiring signed test-host URL, verified HMAC/merchant/amount/IPN and replay safety. Return never settles. Late/changed-booking successes require review. Sandbox amounts remain separate from real money.                                  |

## 4 Booking lifecycle and commercial rules

```mermaid
stateDiagram-v2
    [*] --> CONFIRMED: atomic pay-at-hotel creation
    CONFIRMED --> CANCELLED: accepted cancellation policy
    CONFIRMED --> CHECKED_IN: room and hotel-day checks
    CONFIRMED --> NO_SHOW: arrival day has ended
    CHECKED_IN --> CHECKED_OUT: explicit departure
    CANCELLED --> [*]
    NO_SHOW --> [*]
    CHECKED_OUT --> [*]
```

Assignment/removal preserves CONFIRMED; an in-house room move preserves CHECKED_IN. Date amendments preserve CONFIRMED and append a new agreement after explicit acceptance. Terminal stays cannot be reopened through the current API. Generic arbitrary status patches are not available.

A room type is a category; a numbered room is a physical space. Website nightly allotment is managed separately from the directory and must be reconciled with other sales channels manually. Creating/inactivating a numbered room does not automatically edit sales inventory. A directory active flag does not certify cleaning/readiness.

Price is the sum of accepted nightly room amounts. The fictional demo has no tax/service/discount/extras line items; this is not a legal tax rule. Currency is VND, amounts are whole exact units, and totals are JSON decimal strings. No card guarantee or real online collection/refund is performed. Staff can record actual funds already received; ADMIN can record actual funds already returned. Sandbox success is displayed separately and never settles real balances. Checkout/no-show does not prove payment. Accepted prices and policy survive later catalogue/rate edits; reviewed amendments retain both agreements.

Arrival is inclusive, departure exclusive. Property dates are stored as dates, event instants as UTC. Search/quotes are not holds. Every inventory-changing path uses the shared database protocol; email/cache timing cannot determine confirmation. See [stay operations](booking-stay-operations.md), [date changes](booking-date-changes.md) and [database design](database-design.md).

## 5 Guest access and UX

Without a guest account, returning guests request an email verification link. The response does not disclose a match. Verification links are single-use/15 minutes; management credentials are scoped to one booking for 15 minutes after exchange. A fresh link replaces pending verification links; exchange replaces previous management access. Repeated requests are throttled; a request is not an unlimited resend facility.

Within a valid management session, the guest can read/preview/cancel without requesting a link for each action. Credentials are memory-only, so reload/expiry can require verification again. This protects private bookings but adds friction. Optional guest accounts with verified email and an owned-bookings session are a prioritized future journey; the documentation does not claim that UX has already been delivered.

## 6 Failure, privacy and accessibility expectations

Forms distinguish loading, validation, empty/missing, unavailable, changed-price/policy, success and unknown outcomes. Unknown writes never display success or silently replace their operation identity. Controls preserve input until an intentional refresh/review. Staff booking details use Overview/Operations/History, explicit named stay actions, room cards and outcome-specific confirmations. Destructive reservation operations show their consequences and accepted policy.

UI controls use labels, keyboard focus, readable status names and responsive layouts; real browser acceptance is tracked independently from type checks and client tests. Private responses are no-store, errors omit SQL/stacks/secrets and use request IDs, and logs redact guest credentials/contact data. Approved images/static content can be public-cached. Normal application paths retain booking, agreement, allocation and staff action history.

## 7 Proposed stories — not API promises

| ID     | Planned outcome                                   | Release acceptance gate                                                                                                                                       |
| ------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FUT-01 | Optional guest accounts and owned bookings        | Verified identity, ownership-safe linkage, recovery/logout and account privacy tests                                                                          |
| FUT-02 | Less repetitive authenticated guest return        | Explicit session lifecycle, revocation, CSRF/origin controls and safe device storage                                                                          |
| FUT-03 | Housekeeping/readiness/maintenance                | Dated operational blocks, permissioned tasks and assignment/check-in interaction                                                                              |
| FUT-04 | In-house extensions and occupancy/type amendments | Reviewed price/policy, all-night capacity, physical overlaps and atomic rollback                                                                              |
| FUT-05 | Rate plans, promotions and extras                 | Shared inventory, eligibility, exact totals and accepted snapshots                                                                                            |
| FUT-06 | Multi-room/group booking                          | Explicit line items, guest allocation and all-or-nothing capacity                                                                                             |
| FUT-07 | Further finance integrations                      | Real provider activation/refunds remain deferred; manual immutable fund records and VNPAY Sandbox are implemented locally. Invoices were excluded by the user |
| FUT-08 | Staff account management and granular permissions | Server-side authorization, disable/role-change semantics and audit                                                                                            |
| FUT-09 | Reports and controlled export                     | Defined metrics/time boundaries, privacy controls and exact financial meaning                                                                                 |
| FUT-10 | Notification delivery operations/webhooks         | Authenticated provider events, replay safety, failure review and retention                                                                                    |
| FUT-11 | Production operations                             | Readiness, retention, monitored service metrics, restore rehearsal and measured multi-instance tests                                                          |
| FUT-12 | RAG/conversational booking                        | Deferred; approved knowledge, live authorized tools, explicit guest confirmation and existing booking transaction                                             |

After confirmation, **Manage booking** pre-fills the reference and the email entered in the current checkout session.
Guests verify the email on the reservation before viewing its details.
The verified view leads with stay and payment summaries, keeps rates and guest
details expandable, and puts cancellation in its own section. Separate staff
actions record payments received and refunds issued. The latter requires ADMIN.
Sandbox checkout is displayed separately from the hotel balance. The result tab displays success only after reading the IPN-confirmed status through the authorized booking tab.

Signed-in administrators can change their password from the staff overview by providing the current password and confirming a new one. After the change, staff sign in again. Admin-assisted recovery remains separate.

Staff who forget a password request a recovery code from an administrator. An ADMIN reauthenticates and generates a single-use code for another active staff account. Staff redeem the code on the sign-in page. The last administrator still requires infrastructure recovery.

Future routes belong in a reviewed design increment. The current OpenAPI contains implemented endpoints only. Track task state, dependencies and verification in [the roadmap](roadmap.md).
