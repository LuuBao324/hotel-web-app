# Luxury Hotel Website Business Specification

Version: 1.0  
Status: Proposed implementation baseline  
Prepared: 26 November 2026  
Project: HotelWebApp  
Reference properties: New World Saigon Hotel and Sheraton Saigon Grand Opera Hotel

## 1 Product direction

Build an independent luxury hotel website that helps visitors discover the property, compare accommodation, book directly, manage reservations, and enquire about dining, wellness, meetings, and weddings. Provide a staff portal for the commercial operations that make those customer journeys work.

The proposed experience combines New World's editorial presentation of hospitality experiences with Sheraton's structured room search and rate selection. The hotel must have its own name, visual identity, photography, and copy. Brand names in this specification identify research references only.

Assume one hotel in Ho Chi Minh City, English as the initial interface language, VND as the transaction currency, and Asia/Ho_Chi_Minh as the property timezone. These are project defaults, not assertions about either reference hotel's implementation. All requirements after the reference review describe the proposed product.

## 2 Reference website review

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

## 3 Business objectives and measures

| Objective                      | Measurement                                                                               |
| ------------------------------ | ----------------------------------------------------------------------------------------- |
| Increase direct reservations   | Confirmed website bookings divided by valid booking-search sessions                       |
| Improve checkout completion    | Confirmed bookings divided by unique checkout starts                                      |
| Increase booking value         | Confirmed room revenue and optional-service revenue per booking, reported separately      |
| Generate qualified event leads | Valid event enquiries, qualified enquiries, and won enquiries                             |
| Improve service response       | Median first response time and enquiries outside the response target                      |
| Maintain reservation accuracy  | Oversells, duplicate confirmations, unresolved payment discrepancies, and refund failures |

Capture baseline measurements after launch before setting conversion targets. Exclude test activity and bots. Report booking revenue separately from settled payments and completed-stay revenue.

## 4 Scope and release boundaries

### MVP

- Public hotel pages, rooms and suites, dining, wellness, events, offers, gallery, location, contact, FAQ, and policies.
- Date-based room search, room and rate comparison, guest checkout, itemized pricing, and email confirmation.
- One room per reservation; adults and child ages entered for that room.
- Full prepayment and pay-at-hotel rate plans. Pay-at-hotel is available only when explicitly enabled by the hotel; an unsecured reservation must never be described as card-guaranteed.
- Secure reservation lookup, online cancellation when eligible, and staff-assisted change requests.
- Dining and wellness enquiries, event proposal requests, and contact enquiries.
- Staff administration of reservations, inventory, rates, content, enquiries, payments, and refunds within assigned permissions.
- Optional prepaid add-ons that have guaranteed capacity; other services remain requests requiring staff confirmation.

### Later releases

Multi-room checkout, guest accounts, membership pricing, Vietnamese and additional languages, multiple properties, corporate contracts, gift vouchers, automated date changes, live restaurant seating, spa scheduling, and loyalty benefits.

Property management system (PMS) and channel manager integrations are later work unless selected as launch dependencies. A PMS manages operational hotel records; a channel manager distributes inventory to booking channels. Before those integrations exist, staff must maintain a dedicated website allotment so other channels cannot sell the same rooms independently.

### Outside this product

Housekeeping task management, payroll, procurement, restaurant point of sale, hotel accounting, digital room keys, and a full operational PMS. Staff can record stay outcomes for website bookings without turning the website into a replacement PMS.

## 5 Actors and permissions

| Actor                  | Responsibilities and access                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------------- |
| Visitor                | Browse, search, make a booking, or submit an enquiry                                         |
| Verified booking guest | View their own booking, cancel when eligible, request changes, and resend confirmation       |
| Reservation agent      | Create and manage bookings, handle change requests, and record arrival or departure outcomes |
| Revenue manager        | Maintain room allotments, restrictions, rates, and promotional eligibility                   |
| Sales or service agent | Handle assigned event, dining, wellness, and contact enquiries                               |
| Content editor         | Maintain property content and media; no access to payment records or rate controls           |
| Finance officer        | Reconcile payments and execute approved refunds; cannot change room prices                   |
| Hotel administrator    | Assign staff roles, configure policy, approve exceptions, and review audit records           |

Every staff action must be checked on the server. Financial exceptions, policy overrides, role changes, and manual inventory corrections require an audit reason. Staff cannot delete financial history or silently overwrite accepted booking terms.

## 6 Information architecture

| Area                  | Pages or screens                                                          | Primary action                         |
| --------------------- | ------------------------------------------------------------------------- | -------------------------------------- |
| Home                  | Property introduction, featured rooms, experiences, offers, location      | Check Availability                     |
| Stay                  | Room catalogue, room detail, suite detail                                 | Find Available Rates                   |
| Booking               | Search results, rates, extras, guest details, review, payment, outcome    | Confirm and Pay or Confirm Reservation |
| Manage Booking        | Lookup, verification, reservation detail, cancellation, change request    | Manage Reservation                     |
| Dining                | Outlet listing, outlet detail, menus, enquiry                             | Request a Table                        |
| Wellness              | Facilities, treatments, service information                               | Enquire About a Service                |
| Meetings and Weddings | Venues, capacity by layout, packages, proposal form                       | Request a Proposal                     |
| Offers                | Offers listing, offer detail, eligibility and terms                       | Search This Offer                      |
| Discover              | Gallery, local attractions, location, transport                           | Plan Your Visit                        |
| Support               | Contact, FAQ, privacy, booking terms, accessibility information           | Contact the Hotel                      |
| Staff Portal          | Dashboard, bookings, inventory, rates, enquiries, content, finance, audit | Complete role-specific work            |

The header includes Stay, Dining, Wellness, Meetings and Weddings, Offers, Gallery, and Book Your Stay. Contact, location, policies, and Manage Booking remain easy to find in the footer and mobile navigation.

## 7 Core guest journeys

### 7.1 Discover and reserve a room

1. A visitor opens the homepage, a room page, or an offer page.
2. The visitor selects arrival, departure, adults, child ages, and an optional promotion code.
3. The system validates dates and occupancy, then checks each requested night for eligible room types and rate plans.
4. Results show available accommodation with photos, size, beds, capacity, benefits, total stay price, and rate options.
5. The visitor compares rates by meals, payment timing, cancellation deadline, and change restrictions.
6. Selecting a rate creates a time-limited quote and an inventory hold. The system displays the hold expiry.
7. The visitor optionally selects eligible extras, enters guest and contact details, and reviews the complete price and accepted terms.
8. The system revalidates the quote, hold, and commercial rules before confirming a pay-at-hotel booking or starting hosted prepayment.
9. A verified successful payment confirms a prepaid booking. A browser redirect alone is insufficient evidence of payment.
10. The outcome page shows the reservation reference, status, dates, room, total, amount paid, amount due, cancellation terms, and a secure management link. Email delivery is retried independently if needed.

If no room qualifies, show an explicit unavailable result, retain the search, and offer alternative dates or hotel contact. Never substitute a different room or rate without guest selection.

### 7.2 Manage or cancel a reservation

1. The guest provides the booking reference and booking email.
2. A generic response is shown whether or not a booking matches; matching guests receive a short-lived verification link or code.
3. After verification, the guest sees only the matching reservation and permitted actions.
4. For cancellation, show the exact penalty, refundable amount, non-refundable extras, and expected refund handling before the guest confirms.
5. Recheck the booking status and deadline when committing cancellation, release future room inventory once, and record a cancellation reference.
6. Process any refund separately and show its status. A cancelled booking can still have a pending refund.

Online cancellation is allowed before arrival for rate plans that permit it, including cancellation with a disclosed penalty. Rates that prohibit online cancellation route to staff. Date, room, and occupancy changes are requests in the MVP; the existing reservation remains valid until an agent completes an agreed amendment.

### 7.3 Handle a booking change

The agent checks the original policy, obtains a new availability and price quote, and presents the price difference and revised terms to the guest. Acceptance must be recorded. Secure replacement inventory and any required additional payment before atomically replacing the reservation allocation. If the amendment fails, preserve the original booking and reconcile any collected difference. Keep previous versions for audit.

### 7.4 Request dining or wellness service

The visitor selects an outlet or service, preferred date and time, party size where relevant, contact details, and optional notes. The system creates an enquiry and sends an acknowledgement. Staff check capacity, respond, and record acceptance or rejection. The initial acknowledgement must say that the service is requested and not yet confirmed. A room booking is not required.

### 7.5 Request an event proposal

The visitor selects a meeting or wedding, preferred and alternative dates, expected attendance, venue or layout preference, accommodation needs, contact details, and optional budget. Staff qualify the lead, check venue suitability, prepare a proposal, and track follow-up. Submission does not reserve a venue or commit to a price. Contracting, deposits, and venue allocation are handled by the sales team outside MVP checkout.

## 8 Functional requirements

| ID    | Requirement                                                                                              | Release                    |
| ----- | -------------------------------------------------------------------------------------------------------- | -------------------------- |
| FR-01 | Publish property information, facilities, location, transport, policies, and contact details             | MVP                        |
| FR-02 | Maintain room types with capacity, beds, size, amenities, accessibility attributes, photos, and benefits | MVP                        |
| FR-03 | Search availability for the entire stay and validate occupancy using child ages                          | MVP                        |
| FR-04 | Compare eligible rate plans with complete stay totals and explicit payment and cancellation terms        | MVP                        |
| FR-05 | Apply valid promotional eligibility and explain invalid or inapplicable codes                            | MVP                        |
| FR-06 | Hold inventory during checkout and prevent duplicate or oversold bookings                                | MVP                        |
| FR-07 | Complete guest checkout without requiring an account                                                     | MVP                        |
| FR-08 | Support hosted full prepayment and explicitly configured pay-at-hotel rates                              | MVP                        |
| FR-09 | Confirm bookings and retry transactional notifications without duplicating reservations                  | MVP                        |
| FR-10 | Verify booking access and support eligible cancellation, refund tracking, and change requests            | MVP                        |
| FR-11 | Capture and assign service, event, and contact enquiries                                                 | MVP                        |
| FR-12 | Maintain daily inventory, stop-sell controls, rates, and sales restrictions                              | MVP                        |
| FR-13 | Support staff booking creation using the same inventory and pricing rules as public checkout             | MVP                        |
| FR-14 | Publish and archive content and offers without erasing historical booking terms                          | MVP                        |
| FR-15 | Record payment reconciliation, refund outcomes, overrides, and audit history                             | MVP                        |
| FR-16 | Provide reservation, revenue, enquiry, and exception reports with restricted export access               | MVP                        |
| FR-17 | Record guaranteed add-ons separately from service requests                                               | MVP                        |
| FR-18 | Support multiple rooms and partial cancellation per room                                                 | Later                      |
| FR-19 | Provide accounts, loyalty, corporate rates, and additional languages                                     | Later                      |
| FR-20 | Synchronize inventory and reservations with a selected PMS or channel manager                            | Later or launch dependency |

## 9 Booking and inventory rules

| ID    | Business rule                                                                                                                                                                                                               |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BR-01 | A stay occupies nights from arrival inclusive to departure exclusive. Departure must be after arrival.                                                                                                                      |
| BR-02 | Arrival cannot be in the past in property local time. Same-day booking is allowed only before a configurable cutoff.                                                                                                        |
| BR-03 | MVP checkout accepts one room, at least one adult, and a maximum stay of 30 nights. Longer stays route to reservations.                                                                                                     |
| BR-04 | Occupancy limits are defined per room type, including adults, children, total persons, and extra-bed eligibility. An age is required for each child. Proposed child ages are 0–11; guests aged 12 or above count as adults. |
| BR-05 | Availability must pass for every occupied night. A room available for only part of the stay cannot be sold as available.                                                                                                    |
| BR-06 | Sellable rooms per type and date equal the website allotment minus confirmed allocations, active holds, and blocked allotment. Never count an allocation twice.                                                             |
| BR-07 | Different rate plans for the same room type share the same inventory pool. Room type describes accommodation; rate plan describes price, benefits, and policy.                                                              |
| BR-08 | Inventory holds last 10 minutes by default, measured by the server, and release automatically on expiry or abandonment. Search alone creates no hold.                                                                       |
| BR-09 | Concurrent attempts for the final room must produce at most one valid allocation. Overbooking is disabled.                                                                                                                  |
| BR-10 | Confirmed reservations do not require a physical room number. Physical room assignment remains an operational hotel responsibility.                                                                                         |
| BR-11 | Minimum stay, maximum stay, advance purchase, blackout dates, closed arrival or departure, and stop-sell rules are checked against the complete itinerary.                                                                  |
| BR-12 | Lowering allotment below existing allocations must be rejected and flagged for manual resolution. Stop-sell prevents new sales without cancelling existing bookings.                                                        |
| BR-13 | Early check-in, late checkout, preferred bed, adjacent rooms, and special requests remain unguaranteed unless explicitly sold and confirmed.                                                                                |
| BR-14 | Bookings retain immutable snapshots of room descriptions needed for the sale, prices, benefits, and policy versions accepted by the guest.                                                                                  |
| BR-15 | A pay-at-hotel booking consumes inventory when confirmed, even when no payment has been collected.                                                                                                                          |

## 10 Pricing and commercial policy

Each quote contains the nightly room amounts, occupancy supplements, discounts, selected extras, service charges, taxes, total, amount due now, and amount due at the hotel. Show the total stay price before the guest chooses a rate; an average nightly figure may appear as secondary information.

Use this conceptual calculation:

```text
Room subtotal = sum of applicable nightly room prices and occupancy supplements
Discounted room subtotal = room subtotal - eligible room discounts
Stay total = discounted room subtotal + extras + service charges + taxes
Amount due at hotel = stay total - settled payment applied to the booking
```

Actual charge bases, inclusive or exclusive pricing, ordering, and rounding must be configured and versioned per charge. Do not assume that one tax percentage applies to all room and service items. No production tax rates are specified here.

- VND amounts use whole currency units with explicit rounding rules. Other display currencies are deferred.
- Promotion codes have booking windows, stay windows, eligible room types and plans, usage limits, minimum stays, and blackout dates. The MVP applies at most one promotion to a booking; stacking is disabled.
- Included breakfast and club access specify the number of covered guests. Additional guest benefits must be priced explicitly.
- A valid inventory hold also locks its quoted price until expiry. Changes to dates, occupancy, room, rate, or extras produce a new quote and require review.
- Flexible and prepaid plans have separate cancellation and change policies. Deadlines are displayed as an exact date and time in property local time.
- Cancellation penalties and no-show charges follow the booked policy snapshot. Changing published policy does not retroactively change existing reservations.
- Full prepayment is collected online for prepaid plans. A pay-at-hotel plan collects nothing online and shows its payment deadline and any applicable hotel guarantee requirements.
- Monetary examples, room names, room counts, rates, and operational policy must use independent project data rather than copying a reference hotel's commercial settings.

## 11 Payment and recovery behavior

Use a hosted payment provider. The application stores transaction references and provider status, not raw card data. The business launch must select a provider that supports the required settlement currency, signed payment notifications, refunds, and reconciliation.

| Situation                                     | Required outcome                                                                                                                         |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Payment succeeds during a valid hold          | Confirm exactly once, convert the hold to a confirmed allocation, and issue the reservation reference                                    |
| Payment is declined                           | Keep checkout recoverable while the hold remains valid; show retry options without claiming confirmation                                 |
| Guest closes the browser                      | Resolve payment through provider notifications and reconciliation                                                                        |
| Browser returns before payment notification   | Show payment processing and retrieve authoritative status                                                                                |
| Duplicate or reordered provider notifications | Apply each provider event idempotently; never duplicate confirmation, charges, or inventory changes                                      |
| Payment remains unknown at hold expiry        | Release the hold, mark reconciliation required, and do not invite another charge until the first attempt is resolved                     |
| Payment succeeds after hold expiry            | Atomically recheck inventory; confirm only if capacity can be reacquired, otherwise create a refund exception and notify staff and guest |
| Booking confirms but email fails              | Keep the booking confirmed and queue email retry                                                                                         |
| Refund fails or is delayed                    | Keep cancellation valid, retain the financial exception, and expose refund status                                                        |

Before retrying an uncertain charge, check the existing payment attempt. Booking submission and payment creation each require stable deduplication identifiers. A staff refund must not exceed settled funds minus earlier refunds; repeated refund requests must not produce repeated payouts.

## 12 Lifecycle definitions

### Reservation lifecycle

```text
HOLD -> CONFIRMED -> CHECKED_IN -> CHECKED_OUT
HOLD -> EXPIRED
CONFIRMED -> CANCELLED
CONFIRMED -> NO_SHOW
```

Only server-validated payment success or an enabled pay-at-hotel policy can move HOLD to CONFIRMED. Only authorized staff record arrival, departure, and no-show outcomes. Cancellation releases the relevant future inventory once; expired holds never consume confirmed inventory. No-show processing releases remaining nights according to the booked policy and staff action.

### Payment lifecycle

```text
NOT_REQUIRED
PENDING -> SUCCEEDED | FAILED | CANCELLED
PENDING -> UNKNOWN -> SUCCEEDED | FAILED | CANCELLED
SUCCEEDED -> PARTIALLY_REFUNDED | REFUNDED
```

Refund attempts have their own PENDING, SUCCEEDED, and FAILED states. NOT_REQUIRED means no online collection is due, not that the guest has paid. Cancellation and payment states remain independent.

### Enquiry lifecycle

```text
NEW -> ASSIGNED -> IN_PROGRESS -> RESOLVED
NEW | ASSIGNED | IN_PROGRESS -> CLOSED
```

Event leads additionally record qualification and proposal outcomes: UNQUALIFIED, QUALIFIED, PROPOSAL_SENT, WON, or LOST. A WON lead indicates a sales outcome; it does not automatically create a room reservation or reserve a venue.

## 13 Data required by the business

| Entity                   | Key business information                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Property                 | Identity, timezone, address, contacts, check-in/out times, currency, policies                                    |
| Room type                | Name, beds, size, capacities, extra-bed rules, accessibility, benefits, media                                    |
| Daily inventory          | Room type, stay date, allotment, blocked quantity, hold quantity, confirmed quantity, sales status               |
| Rate plan and daily rate | Payment policy, cancellation policy, inclusions, nightly price, restrictions, validity                           |
| Offer                    | Public description, linked rate plans, eligibility, booking and stay windows, promotion code                     |
| Quote and hold           | Search inputs, nightly amounts, charge breakdown, selected extras, policy versions, expiry, inventory allocation |
| Reservation              | Internal ID, public reference, guest and contact details, stay, room, occupancy, status, accepted snapshots      |
| Payment and refund       | Provider references, amounts, currency, status, event IDs, timestamps, reconciliation outcome                    |
| Add-on                   | Charging unit, price, tax treatment, eligibility, capacity, cancellation policy, confirmation status             |
| Outlet or venue          | Description, hours, menus, location, capacity by event layout, contact, media                                    |
| Enquiry                  | Category, requested service/date, contact, requirements, consent, assignee, status, response history             |
| Content and media        | Slug, title, body, image rights, alt text, publication status, SEO fields                                        |
| Staff and audit record   | Role, actor, action, affected record, previous/new values, time, reason                                          |

Guest checkout needs first name, last name, email, phone with country code, adult count, and child ages. Requests and arrival time are optional. Billing address is collected only when required for payment or invoicing. A confirmation document is distinct from an official tax invoice; invoice fulfilment remains a hotel process in the MVP.

## 14 Staff operations

The dashboard shows arrivals, departures, new reservations, expiring or failed payments, unresolved refunds, low inventory, and enquiries awaiting a response.

Reservation agents search by reference, name, dates, or email; inspect the accepted price and policy; resend confirmations; handle changes; and record stay outcomes. Agents can create telephone or walk-in reservations against the website allotment using the same validation rules. Each booking records its source.

Revenue managers edit inventory and rates by date range, preview affected dates, and explicitly publish changes. Changes affect future sales and new quotes; accepted reservations keep their agreed terms. Content editors can draft, preview, publish, and archive pages and offers. Archived room types remain readable in historical bookings.

Enquiries receive an owner and a proposed first-response target of one business day. The administrator configures business hours, holidays, routing, and escalation. Financial and reservation exception queues must remain visible until resolved.

Required reports include bookings by source and status, booked room revenue, sold room nights, add-on revenue, cancellation counts and penalties, settled payments, refunds, payment discrepancies, and enquiries by stage. Website allotment utilization must not be labeled whole-hotel occupancy without complete property inventory and stay data.

## 15 Visual and interaction design

### Proposed visual identity

Use a warm ivory background, charcoal text, deep green primary actions, and restrained brass accents. Pair an elegant serif heading face with a highly readable sans-serif body face. These colors and typography are the project's proposed direction, not a claim about Sheraton's inspected rendering. Use original or licensed photography of rooms, dining, interiors, and local experiences.

The homepage sequence is hero and search → brief property introduction → featured rooms → dining and wellness → meetings and weddings → offers → gallery → location and contact. Use a consistent content grid, deliberate spacing, and concise captions. Booking screens use a compact header and clear form layout so the reservation task remains easy to follow.

### Reusable interaction patterns

| Pattern                   | Required behavior                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Persistent booking action | Keep Book Your Stay accessible; on mobile use a bottom action that does not obscure content                   |
| Date-range picker         | Distinguish arrival and departure, show night count, support keyboard input, and explain invalid dates        |
| Occupancy selector        | Collect adults and child ages, show limits, and preserve inputs after validation failures                     |
| Room cards                | Use consistent facts and images; separate room details from rate details                                      |
| Progressive disclosure    | Expand amenities and detailed policies while keeping price, cancellation, and payment timing visible          |
| Booking progress          | Show Search, Room and Rate, Extras, Guest Details, Review and Payment, and Confirmation                       |
| Booking summary           | Display selected dates, occupancy, room, rate, extras, total, and amount due now throughout checkout          |
| Explicit system states    | Provide loading, empty, unavailable, expired, failed, processing, and confirmed states                        |
| Context preservation      | Returning from checkout retains valid search and form data; sensitive payment inputs remain with the provider |

On mobile, stack fields and cards, collapse the summary with a visible total, and provide full-width primary actions. Required terms are visible before submission. Use distinct labels for Request a Table, Request a Proposal, and Confirm Reservation so an enquiry cannot be mistaken for a confirmed purchase.

## 16 Proposed application design patterns

These are implementation recommendations derived from the proposed business rules. They do not describe either reference site's private architecture.

| Pattern                                       | Application                                                                                                                         | Reason                                                                    |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Modular monolith                              | Separate catalogue, availability, pricing, reservations, payments, enquiries, and content modules within one deployable application | Keep an initial full-stack project manageable with clear responsibilities |
| Application service layer                     | Coordinate booking, cancellation, amendment, and refund use cases                                                                   | Keep business rules consistent across public and staff screens            |
| Strategy                                      | Encapsulate different pricing, cancellation, and payment policies                                                                   | Allow different rate plans without duplicating checkout flows             |
| Explicit state machines                       | Control reservation, payment, and enquiry transitions                                                                               | Prevent impossible or unauthorized lifecycle changes                      |
| Provider adapter                              | Wrap payment, email, and future PMS integrations                                                                                    | Isolate provider-specific behavior                                        |
| Transactional inventory allocation            | Atomically acquire and convert holds using database concurrency controls                                                            | Prevent sales of the final room to multiple guests                        |
| Transactional outbox and idempotent consumers | Queue confirmation and operational events after committing business changes                                                         | Retry notifications safely without losing confirmed work                  |
| Versioned commercial snapshots                | Store the price and terms accepted at purchase                                                                                      | Preserve historical agreements after policy edits                         |

Database engine, programming language, framework, hosting, and provider selection remain separate technical decisions. The business specification does not require microservices.

## 17 Quality and operational requirements

- Public content and primary guest journeys must work at 360 px mobile width, tablet widths, and desktop widths without horizontal overflow.
- Target WCAG 2.2 AA accessibility for delivered screens, including labeled forms, visible focus, keyboard navigation, sufficient contrast, and understandable error messages.
- Proposed performance budgets: main public content visible within 2.5 seconds at the 75th percentile on representative mobile traffic; availability response within 3 seconds at the 95th percentile under an agreed load profile. Measure provider delays separately.
- Proposed availability objective: 99.9% monthly for booking application endpoints, with monitoring for payment processing and inventory exceptions.
- Staff access requires individual accounts and multifactor authentication. Reservation access uses short-lived verification credentials, rate limits, and generic lookup responses.
- Validate dates, prices, permissions, promotion codes, and state transitions on the server. Verify payment notification signatures and amounts before applying success.
- Encrypt transport and sensitive stored data, restrict exports, and exclude guest details, verification tokens, and payment secrets from analytics and routine logs.
- Store marketing consent separately from booking acceptance; optional marketing consent is unchecked by default. Booking must not depend on newsletter subscription.
- Define and configure retention for enquiries, guest data, audit history, and finance records before production. Retention periods require an operational owner and applicable local requirements review.
- Use backups and verify restoration before launch. Proposed recovery objectives are at most 24 hours of data loss and 4 hours to restore service; financial reconciliation must account for provider events during any outage.
- Publish indexable property and room content with canonical URLs, metadata, sitemap, optimized images, and appropriate structured hotel data. Exclude booking management and staff pages from indexing.

## 18 Acceptance criteria

| ID    | Scenario                                                             | Expected result                                                                       |
| ----- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| AC-01 | Departure is before arrival or arrival is in the past                | Search is blocked with a field-specific explanation                                   |
| AC-02 | A room is unavailable for one night of a three-night stay            | That room cannot be booked for the complete stay                                      |
| AC-03 | Guest numbers exceed a room's occupancy rule                         | The room cannot be selected; the reason is shown                                      |
| AC-04 | Two guests attempt to hold the final available room                  | At most one hold succeeds; the other guest receives updated availability              |
| AC-05 | A guest selects another rate for the same room                       | Price, inclusions, payment timing, and cancellation terms update together             |
| AC-06 | A quote expires before confirmation                                  | The system obtains a new quote and asks the guest to review changes                   |
| AC-07 | Payment succeeds but the guest never returns to the website          | Provider verification confirms one booking and queues one logical confirmation        |
| AC-08 | A successful payment notification is delivered repeatedly            | No duplicate booking, allocation, charge, or confirmation is created                  |
| AC-09 | The browser reports success without verified payment                 | The booking remains processing rather than confirmed                                  |
| AC-10 | A payment succeeds after the hold expires and no room remains        | No oversell occurs; a refund exception is created and communicated                    |
| AC-11 | A guest confirms a pay-at-hotel rate                                 | Inventory is allocated and the confirmation shows zero paid and the hotel balance due |
| AC-12 | A guest cancels before a free-cancellation deadline                  | Future room inventory is released once and the applicable refund is requested         |
| AC-13 | A guest cancels after a penalty deadline                             | The penalty and refund are disclosed before confirmation and match the stored policy  |
| AC-14 | A cancellation is submitted twice                                    | One cancellation and at most one corresponding refund are applied                     |
| AC-15 | An unauthorized person has only a booking reference                  | Reservation details and actions remain unavailable without verification               |
| AC-16 | Confirmation email delivery fails                                    | The booking remains valid and email delivery can be retried                           |
| AC-17 | An event or dining enquiry is submitted                              | A request reference is issued without claiming a confirmed service or venue           |
| AC-18 | A staff editor attempts to change prices or issue refunds            | Server-side authorization rejects the action                                          |
| AC-19 | A published rate or policy changes after a booking                   | The existing booking retains its accepted price and terms                             |
| AC-20 | An amendment cannot secure replacement inventory or required payment | The original confirmed reservation remains intact                                     |
| AC-21 | A charge includes service fees, taxes, discounts, and extras         | Displayed line items reconcile exactly to total, paid amount, and balance             |
| AC-22 | A manager reduces allotment below active allocations                 | The change is rejected with an actionable inventory exception                         |

## 19 Delivery sequence

1. Establish independent hotel identity, content, room types, policies, inventory ownership, and staff roles.
2. Deliver responsive public pages and room discovery with representative project content.
3. Deliver inventory, rates, availability, quotes, and concurrency-safe checkout holds.
4. Deliver guest checkout, payment sandbox integration, confirmation, and recovery behavior.
5. Deliver booking verification, cancellation, refund handling, and staff-assisted amendments.
6. Deliver enquiries, staff work queues, content administration, reports, and audit history.
7. Validate acceptance scenarios, operational recovery, accessibility, mobile behavior, provider configuration, and launch data before enabling live transactions.

## 20 Decisions required before production

| Decision                          | Proposed baseline                                                           | Owner                         |
| --------------------------------- | --------------------------------------------------------------------------- | ----------------------------- |
| Hotel identity and media          | Independent brand and licensed project assets                               | Product owner                 |
| Property scope                    | One Ho Chi Minh City property                                               | Product owner                 |
| Inventory authority               | Dedicated website allotment until PMS integration                           | Hotel operations              |
| Checkout quantity                 | One room; multi-room enquiries handled by staff                             | Product owner                 |
| Currency and languages            | VND transactions and English UI                                             | Product owner                 |
| Payment provider                  | Hosted provider with verified notifications and refunds; vendor undecided   | Finance and engineering       |
| Rate types                        | Full prepayment and explicitly enabled pay-at-hotel                         | Revenue manager               |
| Flexible cancellation policy      | Configurable deadline and penalty; exact commercial values undecided        | Revenue manager               |
| Child and extra-bed pricing       | Age bands and supplements configurable; publish before sale                 | Hotel operations              |
| Taxes and service charges         | Versioned configured rules; production values undecided                     | Finance                       |
| Service reservations              | Staff-confirmed enquiries, with only capacity-guaranteed extras sold online | Service managers              |
| Booking changes                   | Staff-assisted in the MVP                                                   | Reservation manager           |
| Response and refund timing        | Publish operational targets supported by staffing and provider capability   | Operations and finance        |
| Production retention and recovery | Assign retention periods and validate recovery objectives                   | Administrator and engineering |

These decisions refine configuration and launch readiness. They do not prevent development of the proposed MVP using clearly labeled test inventory, policies, and sandbox payments.
