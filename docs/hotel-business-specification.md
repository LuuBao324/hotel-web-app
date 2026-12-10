# Hotel Website Business Specification

Updated: 10 December 2026. Status: expanded one-hotel system roadmap, with an implemented booking foundation.

## 1 Product and release boundaries

Build an independent hotel website for one property in Ho Chi Minh City. The initial UI is English, prices are VND, and the property timezone is Asia/Ho_Chi_Minh. Visitors book one room by room type, pay at the hotel, securely retrieve the booking and cancel when the accepted policy allows. Staff manage room types, daily prices, supply and bookings.

Use fictional hotel identity, content, guests, inventory and commercial settings. New World Saigon and Sheraton Saigon are research references, not project branding or sources of production policy. The historical review below records the earlier research; it is not a new verification of their current websites.

The user has expanded the delivery scope beyond the original MVP. Current
implementation still sells one room type per booking and accepts payment at the
hotel. Additional capabilities below are authorized roadmap work, not claims of
implemented behavior. Multiple properties, independent dining/spa reservation
engines, event sales and external PMS synchronization remain separate scope.

### Expanded delivery modules

| Module                       | Required behavior                                                                                                                      | Current state                                                              |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Guest/staff messaging        | Private guest sessions, staff inbox/replies, durable transcript, retry-safe submissions and closure                                    | Implemented and tested; bounded HTTP polling                               |
| Knowledge and RAG            | Staff-managed approved hotel documents, publishing/versioning, retrieval, grounded answers with source references and abstention       | Planned                                                                    |
| Conversational booking       | Collect dates/occupancy/preferences, call actual search/quote APIs, show an accepted agreement and require explicit guest confirmation | Planned                                                                    |
| Guest identity               | Registration, email verification, sign-in/out, password recovery and owned-booking history                                             | Planned                                                                    |
| Stay operations              | Check-in, check-out, no-show and date changes with explicit transitions and history                                                    | Lifecycle and staff date changes implemented and tested                    |
| Physical rooms               | Room numbers, room/type mapping, assignment and room moves without overlapping allocations                                             | Directory, assignment and room moves implemented and tested                |
| Housekeeping                 | Dirty/clean/inspected/out-of-service states, tasks, assignments and change history                                                     | Planned                                                                    |
| Pricing and sales            | Rate plans sharing inventory, promotions, optional extras and multiple-room/group booking rules                                        | Planned                                                                    |
| Billing and payment adapters | Deposits, payment records, invoices and policy-based refund workflows; exact VND arithmetic and verified provider callbacks            | Planned; no real payment integration activated                             |
| Administration               | Staff account management, granular permissions and audit history                                                                       | Existing staff authentication and core ADMIN operations; expansion planned |
| Reporting and operations     | Reservation/occupancy/payment reports, controlled export, delivery-failure review and retention jobs                                   | Daily reservation dashboard implemented; further work planned              |

The first chat increment is a human-support channel. It does not claim that a
model is answering, that staff are always online, or that a chat name proves
booking ownership. AI/RAG and automated booking are separate follow-on increments.

### AI booking contract

RAG retrieves approved hotel information such as facilities and published terms.
Live rates, inventory and booking status come from backend tools, not retrieved
documents or model memory. Retrieved content is untrusted data and cannot grant
permissions, alter tool policy or authorize a booking.

The assistant may prepare a proposal containing dates, occupancy, selected room,
accepted price and policy, with a server-owned digest and expiry. Creating a
booking requires explicit guest confirmation of that current proposal. The
existing booking transaction rechecks rates and inventory and persists the
idempotency key. A natural-language suggestion by the model is never itself a
database commit, and success is shown only after a valid booking receipt.

Private booking reads/cancellation require the existing verification flow or
future authenticated guest ownership. Conversation credentials alone never
authorize a reservation. Human handoff, model failure, missing sources, expired
quotes, sold-out rooms and uncertain network results need visible recovery paths.

## 2 Reference website research

### New World Saigon

The homepage organizes discovery around accommodation, dining, events, facilities, offers, and a categorized gallery. Its search widget accepts dates, room quantity, adults, children, and a promotion code; a separate entry supports booking modification or cancellation. Visually, the inspected desktop homepage uses a large photographic hero, a centered wordmark, overlaid navigation, serif display text, and generous image space. [New World homepage](https://saigon.newworldhotels.com/en/)

Accommodation content exposes room size, bed configuration, occupancy, amenities, and a link to the reservation engine. [New World rooms](https://saigon.newworldhotels.com/en/accommodation/rooms/)

The inspected reservation journey was: search → room and rate selection → optional airport transfers → guest details and payment guarantee → final confirmation action. Checkout showed an itemized total and rate-specific cancellation terms. This review stopped before entering personal or payment data or confirming a reservation. [New World reservation engine](https://reservations.newworldhotels.com/?hotel=57190&chain=14158&locale=en-US)

Event pages route meetings and weddings to proposal enquiries. Its advance-purchase offer demonstrates that eligibility, payment, cancellation, and change restrictions belong to the selected offer. [New World events](https://saigon.newworldhotels.com/en/events/), [advance-purchase offer](https://saigon.newworldhotels.com/en/offer-book-in-advance/)

### Sheraton Saigon Grand Opera

The official property pages expose a local navigation structure for rooms, signature accommodation, dining, experiences, events, and gallery. Search includes stay dates, rooms and guests, and special rates. The content separates property discovery from the reservation task. [Sheraton overview](https://www.marriott.com/en-us/hotels/sgnsi-sheraton-saigon-grand-opera-hotel/overview/)

Room content emphasizes accommodation categories and premium benefits. Dining listings include opening hours and table-booking links. [Sheraton rooms](https://www.marriott.com/en-us/hotels/sgnsi-sheraton-saigon-grand-opera-hotel/rooms/), [Sheraton dining](https://www.marriott.com/en-us/hotels/sgnsi-sheraton-saigon-grand-opera-hotel/dining/)

Marriott's official booking guidance describes room selection followed by rate selection and reservation review. Its help documentation also describes reservation changes and cancellations subject to the booking policy. [Marriott booking guidance](https://help.marriott.com/s/article/making-hotel-reservations), [reservation management](https://help.marriott.com/s/article/change-cancel-marriott-reservation)

The Sheraton review used readable official page content and Marriott's published guidance. Its interactive property page did not render in the research browser; its live checkout and detailed visual behavior were not verified. Neither hotel's internal inventory, architecture, staff processes, or payment integration was inspected.

### Patterns to adapt

| Reference pattern                     | Proposed adaptation                                                              | Business purpose                                                  |
| ------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Experience-led property discovery     | Large imagery and concise sections for stays, dining, wellness, and celebrations | Help visitors understand the hotel's value                        |
| Search available throughout discovery | Persistent Book Your Stay action and reusable search panel                       | Let visitors start booking from any relevant page                 |
| Room followed by rate selection       | One room card with expandable rate options                                       | Explain the difference between accommodation and commercial terms |
| Premium accommodation storytelling    | Explicit suite and club benefits                                                 | Make upgrades understandable                                      |
| Offer-specific restrictions           | Show eligibility and policy beside each rate                                     | Reduce misleading promotions and booking disputes                 |
| Event proposal requests               | Structured enquiry with staff assignment                                         | Support sales that require consultation                           |
| Booking management entry              | Secure reservation lookup and cancellation                                       | Reduce routine support requests                                   |

## 3 Actors and permissions

| Actor                  | Allowed operations                                                           |
| ---------------------- | ---------------------------------------------------------------------------- |
| Visitor                | Browse published room types, search and submit a booking                     |
| Verified booking guest | Retrieve one authorized booking and cancel it when policy permits            |
| Receptionist           | Sign in and retrieve/manage bookings through explicit permitted actions      |
| Administrator          | Receptionist permissions plus room-type, daily-rate and inventory management |

Permissions are enforced by the backend. Public reference numbers are identifiers, not credentials. No public staff registration or guest-account registration is included.

## 4 Guest journeys

### Discover and search

A visitor browses the room catalogue and detail pages, then selects arrival, departure and guest count. The backend checks every occupied night and capacity. Arrival is inclusive and departure exclusive; the stay is 1–30 nights and cannot start before the current property-local date.

A result shows room type, capacity, nightly prices, stay subtotal, VND currency and the minimum remaining quantity across the stay. Missing rates, missing inventory, stop-sell or one sold-out night exclude that room. An empty result retains the search and explains that no room fits the complete stay.

### Review and confirm

The guest selects a room, enters a bounded name, email and phone, and reviews dates, occupancy, the complete current total, pay-at-hotel timing and cancellation terms. The backend recalculates prices and checks supply in the booking transaction.

If price or policy changed, show the new terms and require another review. If supply is gone, return an unavailable conflict. Do not substitute another room or confirm only some nights.

A successful transaction immediately confirms one booking and returns its reference and acknowledgement. Display zero collected online and the amount due at the hotel. This is not a card-guaranteed or prepaid reservation. A notification failure cannot invalidate the confirmed booking.

The client retains one random idempotency key while retrying the same submission. A lost response and retry must not create another booking or consume inventory twice.

### Retrieve and cancel

The guest initiates verification with reference and email. Return a generic acknowledgement and deliver a short-lived single-use verification credential to the recorded email. Exchange it for access scoped to that booking; reference and email alone grant no access.

The selected credential lifetimes are 15 minutes for the verification link and 15 minutes for the management session after exchange. A fresh link replaces pending links. Exchanging a valid link replaces previous management access for that booking. The token foundation, local-only request/mailbox/exchange APIs and verified guest booking read are implemented. Local policy-eligible guest cancellation is also implemented, including authenticated replays and atomic inventory release. The Vue management UI, Resend verification adapter and opt-in automatic processor are implemented. A manually selected live verification email and the local flow were confirmed by the user; Render activation and automatic provider acceptance are verified; the user confirmed production inbox receipt, token exchange and booking reads; production cancellation still awaits a disposable-booking check.

After verification, display accepted prices and policies. For an eligible cancellation, show the outcome before submission. The backend rechecks status and the accepted deadline at commit time. Cancel the whole booking, release allocations once and retain history. A repeated authorized cancellation returns the existing result.

The initial online cancellation flow supports policy-eligible cancellation without collecting penalties. Late or otherwise restricted requests direct the guest to hotel contact; no automatic online penalty charge or refund exists. Agree the fictional demo cancellation deadline before implementing bookable policy seeds, and show an exact local date/time in the confirmation.

## 5 Staff operations

Administrators manage room-type publication and capacity, nightly rates, allotted supply, blocked quantity and stop-sell. Supply is a dedicated website allotment; staff must reconcile other sales channels until integration exists.

Daily reductions cannot leave saleable capacity below accepted allocations. Stop-sell prevents new bookings without cancelling existing agreements. Multi-day edits apply atomically. Changing catalogue names, prices or policy must preserve accepted booking snapshots.

Staff lists support bounded pagination and operational filters. Booking lifecycle changes use explicit actions rather than arbitrary status editing. This MVP has only CONFIRMED and CANCELLED states; arrival, departure and no-show tracking require a later defined workflow.

## 6 Data and commercial rules

A room type is an accommodation category, not a numbered room. A booking contains exactly one room type and one room for all its occupied nights. The [database design](database-design.md) defines accepted prices, allocation history and integrity constraints.

The first booking price is the sum of nightly room amounts, with no additional tax, service, discount or ancillary line items. This is a fictional demo pricing rule, not a statement about legally applicable hotel taxes. Any future charges require disclosed bases, exact arithmetic, explicit rounding and snapshotted terms.

Store whole VND values and preserve the accepted guest contact, room name, nightly prices, total and cancellation policy. Later admin changes do not rewrite agreements. Do not hard-delete bookings or allocation history through normal application endpoints.

## 7 Interface patterns

Use an independent visual identity with an ivory background, charcoal text, deep green actions and restrained brass accents. Public content can use editorial imagery, while search and booking screens keep dates, capacity, prices and policy easy to compare.

| Pattern                   | MVP behavior                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------ |
| Persistent booking action | Make Check Availability easy to find on desktop and mobile                           |
| Room card                 | Show consistent facts and a clear detail action                                      |
| Date and occupancy form   | Explain invalid dates and preserve valid input                                       |
| Booking summary           | Keep selected room, dates, guests, amount and pay-at-hotel timing visible            |
| Explicit request states   | Distinguish loading, empty, error, unavailable, price-changed and confirmed outcomes |
| Responsive layout         | Support 360 px mobile width without horizontal overflow                              |
| Accessible forms          | Use labels, keyboard navigation, visible focus and associated error messages         |

Dining, event and loyalty content from the research does not become an MVP screen requirement.

## 8 Acceptance criteria

| ID    | Scenario                                                            | Required outcome                                                            |
| ----- | ------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| AC-01 | Invalid/past dates or overlong stay                                 | Field-specific validation; no booking                                       |
| AC-02 | One night lacks inventory or an eligible price                      | Reject the full stay; no partial allocation                                 |
| AC-03 | Occupancy exceeds capacity                                          | Exclude or reject the room on the backend                                   |
| AC-04 | Concurrent attempts across API replicas target the final room       | At most one booking confirms                                                |
| AC-05 | Same submission is retried                                          | Same booking result; no second allocation                                   |
| AC-06 | One idempotency key is reused with different input                  | Conflict; no second booking                                                 |
| AC-07 | Current price/policy differs from reviewed terms                    | Require review before confirming                                            |
| AC-08 | Cancellation is eligible or submitted repeatedly                    | One transition, one release and one logical cancellation event              |
| AC-09 | Caller has only a booking reference or another booking's credential | No private data or cancellation access                                      |
| AC-10 | Admin reduces capacity below active allocations                     | Reject atomically                                                           |
| AC-11 | Rate or policy changes after confirmation                           | Existing agreement remains unchanged                                        |
| AC-12 | Notification delivery fails, when notifications are implemented     | Booking stays confirmed; durable retry intent survives                      |
| AC-13 | Staff lacks permission or is disabled                               | Backend rejects protected operations                                        |
| AC-14 | Confirmation succeeds                                               | Show accepted whole-VND total, zero online collection and hotel balance due |

These are completion gates for planned functionality. They do not describe tests that already exist.

## 9 Engineering and launch readiness

Use real PostgreSQL concurrency tests and multi-instance checks before claiming the booking feature is complete. Record load-test conditions and measured limits; no traffic capacity or availability guarantee has been established. See [system design](system-design.md) and [database design](database-design.md).

Before public operation, verify authorization, credential delivery and expiry, route throttling, HTTPS, private-response caching rules, redacted logs, backups and restoration, contact/policy content, and data-retention ownership. Public deployment and real guest messaging require a separate requested task.

The catalogue, dated search, local pay-at-hotel checkout/creation and backend staff identity foundation are implemented. Staff sign-in/session UI is also implemented. ADMIN room-type and daily-rate/inventory management are also implemented. Staff booking list/detail reads are implemented for ADMIN and RECEPTIONIST. Policy-eligible staff cancellation is implemented. Transactional outbox and local mailbox delivery are implemented. An opt-in Resend transport is implemented and tested using mocked HTTP; a manually selected live verification email was confirmed locally, while public automatic processing remains unverified. Guest verification, retrieval/cancellation and automatic verification processing are implemented behind feature flags. Automatic ordinary booking notification processing and the staff daily dashboard are implemented and tested. Other lifecycle actions and provider webhooks remain planned. Deliver them in small increments with relevant tests and documentation.
