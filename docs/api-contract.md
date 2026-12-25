# API Contract and Screen Coverage

Updated: 11 December 2026. Canonical machine-readable contract: [OpenAPI 3.1 JSON](openapi.json). This guide maps implemented user stories and screen controls to backend operations. Planned capabilities stay in the product/roadmap and do not acquire fictional endpoints.

## 1 Read and verify the contract

The current contract has **89 HTTP operations on 78 paths**, **75 reusable schemas**, **28 routed Vue screens**, a public chat widget and platform liveness. All application paths below are relative to `/api/v1`. OpenAPI specifies request fields, query/path/header parameters, response schemas/statuses, credentials, roles and feature gates. Its `x-ui-screens` section is the machine-readable coverage matrix; `x-ui-features` provides the reverse mapping.

Open `openapi.json` in an OpenAPI 3.1-compatible Swagger/editor/viewer for browsing. This increment provides the document; it does not install or expose a `/docs` Swagger UI endpoint. Do not upload secret environment files or credentials to an editor. Cross-origin Try it out is not a supported deployment flow; web mutations enforce `WEB_ORIGIN` and the app is same-origin.

Run `npm run docs:check` at the repository root. It compares source routes and Vue route paths with the contract, validates local references/operation IDs/security links and checks screen/story coverage. `npm run docs:check -- --self-test` demonstrates missing-route, missing-screen and broken-reference detection using in-memory copies only. The check is intentionally static; it is not an official OpenAPI semantic validator, browser test or a replacement for real HTTP/PostgreSQL tests. It does not prove that a feature was enabled, a provider delivered email or a screen looked correct.

## 2 Common request and response rules

- JSON bodies use `Content-Type: application/json`; the application parser limit is 8 KB. Bodies marked strict reject unknown fields. Some public query schemas strip unused fields, while staff/guest-management filters are strict; do not assume every endpoint rejects every unknown query parameter.
- Property dates use `YYYY-MM-DD`; arrival is inclusive, departure exclusive. Timestamps are UTC ISO instants. Stay lengths are 1–30 nights, calendar edits 1–31 nights and staff arrival filters 1–93 days.
- Per-night bounded database integer prices are JSON numbers; booking totals, accepted snapshot amounts and guest nightly amounts are exact decimal strings. Always recalculate prices on the backend.
- Most successful responses wrap `data`. Availability adds top-level `stay`; staff resource pages add top-level `pagination`; room options return top-level `data/nextCursor`; health is unwrapped; logout is 204 without a body. See each schema rather than assuming one global envelope.
- Errors contain `code`, `message`, `requestId` and optional `fieldErrors`. Validation is usually 422; invalid guest verification exchange is deliberately 401. Other intentional categories include 401/403/404/409/429/503. Raw SQL, stack traces and secrets are excluded.
- Booking/staff/chat private endpoints use no-store. Reference IDs, request IDs and room numbers are identifiers, not authentication credentials.
- Origin-protected actions require exact configured `WEB_ORIGIN` plus JSON. Public booking creation also requires the configured Origin. Staff/guest/chat action requirements are per operation.

### Credential boundaries

| Scheme             | Used for                   | Transport and lifecycle                                                                                         |
| ------------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------- |
| StaffBearer        | Current active staff APIs  | Authorization Bearer JWT, five-minute access; role checks remain server-side                                    |
| StaffRefreshCookie | Staff refresh/logout       | HttpOnly rotating opaque cookie; fixed 30-day family; production Secure/Strict/auth-path scope; Origin defenses |
| BookingBearer      | One verified guest booking | Authorization Bearer `bm1_`, 15 minutes, memory-only browser access                                             |
| ChatBearer         | One guest conversation     | Authorization Bearer `hc1_`, 24 hours; never grants booking access                                              |
| Verification input | One link exchange only     | `bv1_` credential in the exchange body; single use, 15 minutes; not a management bearer                         |

Login/refresh sets a refresh cookie but returns only an access JWT and projected staff identity in JSON. Logout clears the cookie and revokes refresh access; active-account access JWTs may remain valid until expiry. Guest access requests return a generic 202 and never return a verification link. Frontend fragments are removed before rendering and credentials are not stored in localStorage.

### Gates, versions and retries

`GUEST_VERIFICATION_ENABLED` gates request/exchange/private guest management routes; production also requires valid Resend verification processing. `CHAT_ENABLED` gates human guest/staff conversation endpoints. Public capability endpoints remain available when private feature routes are off. Disabled routes return 404; that is different from an empty inbox. Assistant availability is reported separately and follows the assistant configuration.

Booking creation requires `Idempotency-Key` UUID. Same normalized input/key returns the original creation acknowledgement and total even after amendments; different input with that key conflicts. Staff operations and date changes carry a body operation UUID and reviewed booking version. Exact same-actor replays return saved receipts, including after later state transitions. Unknown responses preserve the original client payload/key until explicit retry or authoritative reload. Chat append uses a separate `clientMessageId` UUID and exact-content/actor replay.

## 3 Screen-to-backend matrix

Each feature row below is included in the OpenAPI extension. All authenticated staff screens also share local workspace navigation: Overview, Reservations, Physical rooms, ADMIN Room types/rates and Conversations. The active section is identified; the navigation strip scrolls on narrow screens. Reservation detail returns keyboard focus to the opening result (or the results heading if that result no longer exists). These are local navigation behaviors and do not add endpoints. Shared staff refresh/current-identity/logout operations apply to every staff screen. Local-only controls are explicit rather than being assigned invented endpoints.

### home

Route: `/`. Source: [HomeView.vue](../frontend/src/views/public/HomeView.vue).

| Feature                           | Stories | Backend operations or local behavior                       |
| --------------------------------- | ------- | ---------------------------------------------------------- |
| Hotel content and room carousel   | US-01   | `listPublishedRoomTypes`                                   |
| Stay search and results           | US-02   | `searchAvailability`                                       |
| Room titles and hotel guide links | US-01   | Local carousel controls, public images and Vue navigation. |

Home search opens the first room-selection result with dates and party in the URL. Results reuse `searchAvailability` and `getBookingPolicy`, sort and filter the returned options locally, and keep the existing room cart. Room detail links can return to the same search and slot. The account shortcut links to the existing sign-in, reservation list and verification routes.

### room-cart

Route: `/cart`. The navigation cart opens the cart and checkout page. Guests see each selected room with occupancy and dated rates, edit or remove rooms, enter contact details and review the total. The app refreshes the quote and policy in the background. Checkout validates inventory and prices.

### add-room

Route: `/cart/add-room`. Guests enter adults and children for the next room and can change the dates shared by all rooms. `searchAvailability` validates the proposed group stay. The cart changes only when guests choose an eligible room that fits alongside every existing selection. One booking supports up to four rooms, with the same stay dates.

### stay-search

Route: `/stay`. Validates stay dates, room count and guest mix with the shared search form (US-02). The URL retains submitted values for Back and Forward. The screen opens the first room-selection step, which requests availability.

### rooms

Route: `/rooms`. The [room catalogue](../frontend/src/views/public/RoomsView.vue) lists published room types using `listPublishedRoomTypes` (US-01).

### compare-rooms

Route: `/rooms/compare?compare=1,2`. Guests choose two or three room types from the catalogue. The comparison reads `listPublishedRoomTypes` (US-01), shows published features and starting rates, and links to room detail and dated search. Unpublished room types are excluded when reopening a comparison link.

### hotel-guide

Route: `/hotel-guide`. The [hotel guide](../frontend/src/views/public/HotelGuideView.vue) uses local content and approved images (US-01). Home links directly to the courtyard, arrival checklist and neighbourhood sections. The checklist links to existing reservation and email-verification screens.

### room-detail

Route: `/rooms/:id`. Source: [RoomDetailView.vue](../frontend/src/views/public/RoomDetailView.vue).

| Feature                                | Stories | Backend operations or local behavior                                    |
| -------------------------------------- | ------- | ----------------------------------------------------------------------- |
| Published room detail                  | US-01   | `getPublishedRoomType`                                                  |
| Search dates, review terms and reserve | US-02   | `searchAvailability`, `getBookingPolicy`                                |
| Gallery and reserve navigation         | US-01   | Approved image content and Vue route parameters; no upload/gallery API. |

### checkout

Route: `/reserve/:id`. Source: [BookingView.vue](../frontend/src/views/public/BookingView.vue).

| Feature                                             | Stories             | Backend operations or local behavior                                                                                                                                  |
| --------------------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Room, dated availability and current policy         | US-01, US-02, US-03 | `getPublishedRoomType`, `searchAvailability`, `getBookingPolicy`                                                                                                      |
| Guest fields, confirmation and unknown-result retry | US-03               | `createBooking`. The optional `children` count is included in `guests`. For occupied carts, supply a child count on every room and leave at least one adult per room. |
| Plan another stay and local attempt recovery        | US-03               | Clear/start a new local attempt only after explicit intent; preserve key/payload for an uncertain old submission.                                                     |

### manage-booking

The verified stay view can copy the displayed booking reference to the clipboard for sharing with the front desk.

Booking-scoped reads include staff-added service snapshots and distinguish estimated, posted and reversed charges. This section uses the same private read as the stay details. The room total excludes service charges, which are displayed separately in Payments.

Route: `/manage-booking`. Source: [ManageBookingView.vue](../frontend/src/views/public/ManageBookingView.vue).

| Feature                                               | Stories | Backend operations or local behavior                                                                         |
| ----------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| Capability, reference/email request and link exchange | US-04   | `getGuestManagementCapability`, `requestBookingAccess`, `exchangeBookingAccess`                              |
| Accepted booking and authoritative reload             | US-04   | `getGuestBooking`                                                                                            |
| Carry the confirmed booking reference into lookup     | US-04   | Reference comes from router state and the newly entered email from memory. Email verification still applies. |
| Hotel balance and separate sandbox checkout           | US-21   | See the Payments contract below. The result page polls the checkout outcome after return.                    |
| Review and confirm policy-eligible cancellation       | US-05   | `previewGuestCancellation`, `cancelGuestBooking`                                                             |
| Remove link fragment, expire/clear local access       | US-04   | Memory-only session and early fragment removal; no public guest login/account/logout API.                    |

### guest-sign-in

Route: `/account/sign-in`. Uses `guestSession`, `guestStart` and `guestCallback` (US-23). The OAuth callback still returns to `/my-reservations`, and the browser resumes an allowed local checkout or reservation path. The email button opens the existing booking lookup (US-04). That verification grants booking access only.

### account

Route: `/my-reservations`. Uses `guestSession`, `guestCallback`, `guestLogout`, `guestReservations` and `resumeGuestCheckout` (US-22, US-23). Signed-out visitors continue to the sign-in page. The list includes owned pending online bookings with an effective checkout state. Resume checks ownership, same origin, payment state and both expiry timestamps using PostgreSQL time before returning the original sandbox URL. The action neither creates a new attempt nor extends the hold. Expired or failed holds link to a new search with valid stay criteria. A payment requiring hotel review shows a message without presenting a retry. Confirmed bookings continue to the ownership-checked detail route.

### guest-profile

Route: `/account/profile`. Read contact defaults through `guestSession` and save name and phone through `updateGuestProfile` (US-23). The same-origin PATCH takes `{ "name": "Example Guest", "phone": "" }`. An empty phone clears the default. The verified email is read-only. A guest session authorizes edits for its own account, and future checkout reads the updated values. Saved booking contacts remain the original snapshot.

### payment-result

Route: `/payment-result`. The return page reads settlement status from the server. With a matching same-tab checkout receipt, it shows the reference, stay dates and total after confirmation. A signed-in checkout links to its ownership-checked reservation, and other guest checkouts open booking lookup by email. Failed and expired checkouts can start a fresh availability search with the previous valid dates and party. A payment requiring hotel review does not offer a retry.

### staff-login

Route: `/staff/login`. Source: [StaffLoginView.vue](../frontend/src/views/admin/StaffLoginView.vue).

| Feature                      | Stories | Backend operations or local behavior |
| ---------------------------- | ------- | ------------------------------------ |
| Staff credentials            | US-06   | `loginStaff`                         |
| Activate an invited account  | US-25   | `activateStaffEmployee`              |
| Show/hide the password field | US-06   | Local input presentation only.       |

Shared session: `refreshStaffSession`, `getCurrentStaff`, `logoutStaff`.

Staff verify their work mailbox once in Overview via `requestStaffRecoveryEmailVerification` and `verifyStaffRecoveryEmail`. At sign-in, `requestStaffEmailReset` gives the same acknowledgement for any well-formed email. An active account with a verified mailbox receives a ten-minute code. `redeemStaffRecoveryCode` accepts the email and code, or a previously issued administrator code, and revokes refresh sessions when the password changes.

### staff-overview

Route: `/staff`. Source: [StaffHomeView.vue](../frontend/src/views/admin/StaffHomeView.vue).

Signed-in employees can change their own password through
`changeStaffPassword`. The API requires the current password and revokes all refresh sessions.

| Feature                                            | Stories | Backend operations or local behavior                                         |
| -------------------------------------------------- | ------- | ---------------------------------------------------------------------------- |
| Hotel-day picker, Today, refresh and arrival links | US-07   | `getStaffOverview`                                                           |
| Workspace navigation                               | US-06   | Vue navigation to protected staff pages; role checks also happen on the API. |

Shared session: `refreshStaffSession`, `getCurrentStaff`, `logoutStaff`.

### hotel-services

Route `/services`. The guest catalogue reads published services and their current VND prices through `listPublicHotelServices`. Offers can be arranged with the front desk.

### staff-hotel-services

Route `/staff/hotel-services`. ADMIN can read all rows, create a draft, edit details and publish or hide each service. The catalogue accepts and returns advance notice in whole hotel calendar days (0 to 365). Omitting the field on creation defaults to zero, and omitting it on update preserves the current setting. Staff catalogue responses include optional daily capacity (1 to 10,000 units or null for unlimited). Pass null to clear the limit, or omit it on update to preserve it. The same update semantics apply to the nullable department. Public catalogue responses omit the department.

| Feature                      | Story | Operations                                 |
| ---------------------------- | ----- | ------------------------------------------ |
| Browse the service catalogue | US-26 | `listStaffHotelServices`                   |
| Create or update a service   | US-26 | `createHotelService`, `updateHotelService` |
| Publish or hide a service    | US-26 | `setHotelServicePublication`               |

Shared session operations are `refreshStaffSession`, `getCurrentStaff` and `logoutStaff`.

### staff-employees

Route `/staff/employees`. See [StaffEmployeesView.vue](../frontend/src/views/admin/StaffEmployeesView.vue).

| Feature                                              | Stories | Backend operation     |
| ---------------------------------------------------- | ------- | --------------------- |
| Filter and page employee accounts by role and status | US-25   | `listStaffEmployees`  |
| Invite or reissue a pending employee                 | US-25   | `inviteStaffEmployee` |

Only an active administrator can disable another active account using `deactivateStaffEmployee`. The confirmation requires the administrator’s current password.

Shared session: `refreshStaffSession`, `getCurrentStaff`, `logoutStaff`. The API independently requires a current ADMIN account.

### staff-catalogue

Route: `/staff/room-types`. Source: [StaffRoomTypesView.vue](../frontend/src/views/admin/StaffRoomTypesView.vue).

| Feature                                            | Stories | Backend operations or local behavior                         |
| -------------------------------------------------- | ------- | ------------------------------------------------------------ |
| List, page and open draft/published records        | US-15   | `listStaffRoomTypes`, `getStaffRoomType`                     |
| Create draft, save reviewed fields and publication | US-15   | `createRoomType`, `updateRoomType`, `setRoomTypePublication` |

Shared session: `refreshStaffSession`, `getCurrentStaff`, `logoutStaff`.

### staff-calendar

Route: `/staff/room-types/:id/calendar`. Source: [StaffCalendarView.vue](../frontend/src/views/admin/StaffCalendarView.vue). Calendar days return `maintenanceBlocked` as a separate count. Staff edit `blocked` for manual blocks.

| Feature                                           | Stories | Backend operations or local behavior  |
| ------------------------------------------------- | ------- | ------------------------------------- |
| Type context and dated range                      | US-16   | `getStaffRoomType`, `getRoomCalendar` |
| Save price/allotment/blocked/stop-sell atomically | US-16   | `updateRoomCalendar`                  |

Shared session: `refreshStaffSession`, `getCurrentStaff`, `logoutStaff`.

### staff-room-timeline

Route `/staff/room-timeline`. See [StaffRoomTimelineView.vue](../frontend/src/views/admin/StaffRoomTimelineView.vue).

| Feature                                          | Stories | Backend operation         |
| ------------------------------------------------ | ------- | ------------------------- |
| Read seven nights of assignments and maintenance | US-17   | `getStaffRoomTimeline`    |
| Schedule a maintenance block                     | US-17   | `scheduleRoomMaintenance` |
| Cancel a maintenance block                       | US-17   | `cancelRoomMaintenance`   |

Shared session: `refreshStaffSession`, `getCurrentStaff`, `logoutStaff`. An assignment links to Reservations with the booking reference and arrival range applied. A maintenance assignment conflict links to the same filter and identifies the booked room position. A block that would displace booked stock or an unexpired hold returns 409 MAINTENANCE_INVENTORY_CONFLICT. Creating a block reduces sales by one unit for each covered night. Cancelling returns the current and remaining nights to sale subject to other inventory limits.

Both maintenance actions require staff Bearer access (ADMIN or RECEPTIONIST),
the web Origin and JSON. Paths are relative to `/api/v1`.

| Method | Path                                                      |
| ------ | --------------------------------------------------------- |
| POST   | `/staff/physical-rooms/{id}/maintenance`                  |
| POST   | `/staff/physical-rooms/{id}/maintenance/{blockId}/cancel` |

### staff-physical-rooms

Route: `/staff/physical-rooms`. Source: [StaffPhysicalRoomsView.vue](../frontend/src/views/admin/StaffPhysicalRoomsView.vue).

| Feature                                      | Stories | Backend operations or local behavior                             |
| -------------------------------------------- | ------- | ---------------------------------------------------------------- |
| Filter, page and read physical rooms         | US-17   | `listPhysicalRooms`, `getPhysicalRoom`                           |
| Update active-room housekeeping status       | US-17   | `updatePhysicalRoomHousekeeping`                                 |
| Claim and complete room cleaning tasks       | US-17   | `applyRoomCleaningTask`                                          |
| ADMIN type options, create and reviewed edit | US-17   | `listStaffRoomTypes`, `createPhysicalRoom`, `updatePhysicalRoom` |
| Restrict room directory edits to ADMIN       | US-17   | The server enforces ADMIN for room configuration changes.        |

Shared session: `refreshStaffSession`, `getCurrentStaff`, `logoutStaff`.

Use `state=CLEANING` on `listPhysicalRooms` to list rooms with open tasks.
`POST /api/v1/staff/physical-rooms/{id}/cleaning-tasks/{taskId}/actions`
accepts `{"action":"CLAIM"}` or `{"action":"COMPLETE"}` with a staff Bearer
token and the configured Origin. The room response includes its open
`cleaningTasks` entry when present. Manual updates reject rooms with an open
task. Completion requires the claimant or an ADMIN.

### staff-payment-report

`GET /api/v1/staff/bookings/payment-report?start=YYYY-MM-DD&end=YYYY-MM-DD` returns ADMIN-only aggregates with one row per hotel date, including dates with zero activity. The end date is exclusive and ranges are limited to 31 days. `collected`, `refunded` and `net` are exact whole-VND strings. Dates follow `Asia/Ho_Chi_Minh` and refer to when entries were recorded. The report and CSV exclude guest identities, ledger notes and VNPAY Sandbox attempts.

### staff-room-night-report

`GET /api/v1/staff/bookings/room-night-report?start=YYYY-MM-DD&end=YYYY-MM-DD` returns one aggregate row per hotel night. ADMIN and RECEPTIONIST may read it. The end date is exclusive and ranges are limited to 31 nights. Reserved counts include confirmed, checked-in and checked-out unreleased nights. Payment holds are counted separately and only before expiry. Available stock includes open, published and priced inventory after manual blocks, maintenance and booked nights. The CSV is generated from the displayed rows and contains no guest information.

### staff-service-worklist

Route `/staff/service-worklist`. ADMIN and RECEPTIONIST use `listServiceWorklist` to filter service requests by property date, status, service catalogue department and optional exact booking reference. The reference is case-insensitive. OPEN includes REQUESTED and SCHEDULED. Omit department for all departments, or pass UNASSIGNED for services without a department. Use the same filters when continuing with a cursor. Rows show department, quantity, request and reservation statuses and booking reference. Select the reservation link to open its Services tab.

### staff-bookings

The **Services** tab reads and creates requests on a reservation, then dispatches explicit schedule, reschedule, fulfill or cancel actions. Creation and rescheduling reject dates earlier than today plus the current service advance notice in the hotel timezone. Daily capacity applies on creation and on a move to a different date. A full date returns HTTP 409 with code SERVICE_CAPACITY_REACHED. Reschedule validates the active stay and expected schedule version and preserves request identity and the accepted price. The estimate becomes payable after an explicit post-charge action on a fulfilled paid service. The payment read exposes the room agreement, posted charges and their combined total. Posting twice leaves one charge. An ADMIN can reverse a posted charge with a reason. An identical reversal preserves the first correction, while a changed reason or repost returns 409. See `listBookingServiceRequests`, `createBookingServiceRequest` and `applyBookingServiceAction`.

Overview links to the selected date's unassigned arrivals. The Reservations filter sends `needsRoom=true` to `listStaffBookings`. It includes active reservations with at least one confirmed room without a physical room assignment. The same filter applies to pagination and CSV export.

Route: `/staff/bookings`. Source: [StaffBookingsView.vue](../frontend/src/views/admin/StaffBookingsView.vue).

| Feature                                                                   | Stories      | Backend operations or local behavior                                                                                                                                                         |
| ------------------------------------------------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create a walk-in or phone reservation in the two-step dialog              | US-24        | `searchAvailability`, `getBookingPolicy`, `createStaffBooking`, `listStaffBookings`, `getStaffBooking`                                                                                       |
| Arrival/status/reference and unassigned room filters, paging and Overview | US-08        | `listStaffBookings`, `getStaffBooking`                                                                                                                                                       |
| Export filtered reservation CSV                                           | US-08        | `listStaffBookings` pages through the applied filters using the current staff session. CSV includes reference, dates, room, guests, status and total, without guest name or contact details. |
| Readable activity and accepted agreements                                 | US-20        | `getStaffBooking`                                                                                                                                                                            |
| Eligible room cards, assign/move/remove                                   | US-09        | `listEligiblePhysicalRooms`, `applyStayOperation`                                                                                                                                            |
| Check in guest                                                            | US-10        | `applyStayOperation`                                                                                                                                                                         |
| Check out and early departure                                             | US-11        | `applyStayOperation`                                                                                                                                                                         |
| Mark no-show                                                              | US-12        | `applyStayOperation`                                                                                                                                                                         |
| Quote/review/confirm date changes                                         | US-13        | `quoteStayChange`, `acceptStayChange`                                                                                                                                                        |
| Policy preview and cancellation                                           | US-14        | `previewStaffCancellation`, `cancelStaffBooking`                                                                                                                                             |
| Overview/Operations/History, return to results and authoritative refresh  | US-08, US-20 | `getStaffBooking`                                                                                                                                                                            |

Shared session: `refreshStaffSession`, `getCurrentStaff`, `logoutStaff`.

### staff-chat

Route: `/staff/conversations`. Source: [StaffChatView.vue](../frontend/src/views/admin/StaffChatView.vue).

| Feature                                                | Stories | Backend operations or local behavior                              |
| ------------------------------------------------------ | ------- | ----------------------------------------------------------------- |
| Capability, open/closed filter and older conversations | US-19   | `getChatCapability`, `listStaffConversations`                     |
| Realtime read/reconcile, reply/retry and close         | US-19   | `readStaffMessages`, `sendStaffMessage`, `closeStaffConversation` |

Shared session: `refreshStaffSession`, `getCurrentStaff`, `logoutStaff`.

### guest-chat

The first guest submission creates a conversation and appends the message using the existing chat operations. The staff inbox shows a separate thread view on narrow screens and preserves the current reply draft when returning to the inbox.

Route: `cross-page widget`. Source: [GuestChat.vue](../frontend/src/components/chat/GuestChat.vue).

| Feature                                                              | Stories | Backend operations or local behavior                                                                                                                                                                          |
| -------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Opt-in human-support widget                                          | US-18   | `getChatCapability`                                                                                                                                                                                           |
| Start, realtime exchange/retry, reconnect reads and retained closure | US-18   | `createGuestConversation`, `readGuestMessages`, `sendGuestMessage`, `closeGuestConversation`                                                                                                                  |
| Floating launcher, minimize/reopen and scroll/focus controls         | US-18   | Local panel/draft/focus/unread/scroll state; minimize, send and close retain loaded history. A successful explicit new start replaces it; full refresh loses private access. See [guest chat](guest-chat.md). |

### platform

Route: `platform-only`. Source: [app.ts](../backend/src/app.ts).

| Feature              | Stories  | Backend operations or local behavior |
| -------------------- | -------- | ------------------------------------ |
| Render health checks | Platform | `getHealth`                          |

## 4 Complete implemented endpoint index

| Method | Relative path                                       | Operation ID                     | Credential / role                 | Feature gate            |
| ------ | --------------------------------------------------- | -------------------------------- | --------------------------------- | ----------------------- |
| GET    | `/health`                                           | `getHealth`                      | Public                            | —                       |
| GET    | `/conversations/status`                             | `getChatCapability`              | Public                            | —                       |
| GET    | `/bookings/access/status`                           | `getGuestManagementCapability`   | Public                            | —                       |
| GET    | `/room-types`                                       | `listPublishedRoomTypes`         | Public                            | —                       |
| GET    | `/room-types/{id}`                                  | `getPublishedRoomType`           | Public                            | —                       |
| GET    | `/availability`                                     | `searchAvailability`             | Public                            | —                       |
| GET    | `/bookings/policy`                                  | `getBookingPolicy`               | Public                            | —                       |
| POST   | `/bookings`                                         | `createBooking`                  | Public                            | —                       |
| POST   | `/staff/auth/login`                                 | `loginStaff`                     | Public                            | —                       |
| POST   | `/staff/auth/refresh`                               | `refreshStaffSession`            | StaffRefreshCookie                | —                       |
| POST   | `/staff/auth/logout`                                | `logoutStaff`                    | StaffRefreshCookie                | —                       |
| GET    | `/staff/auth/me`                                    | `getCurrentStaff`                | StaffBearer                       | —                       |
| POST   | `/staff/auth/change-password`                       | `changeStaffPassword`            | StaffBearer, Origin               | —                       |
| GET    | `/staff/room-types`                                 | `listStaffRoomTypes`             | StaffBearer · ADMIN               | —                       |
| POST   | `/staff/room-types`                                 | `createRoomType`                 | StaffBearer · ADMIN               | —                       |
| GET    | `/staff/room-types/{id}`                            | `getStaffRoomType`               | StaffBearer · ADMIN               | —                       |
| PUT    | `/staff/room-types/{id}`                            | `updateRoomType`                 | StaffBearer · ADMIN               | —                       |
| PATCH  | `/staff/room-types/{id}/publication`                | `setRoomTypePublication`         | StaffBearer · ADMIN               | —                       |
| GET    | `/staff/room-types/{id}/calendar`                   | `getRoomCalendar`                | StaffBearer · ADMIN               | —                       |
| PUT    | `/staff/room-types/{id}/calendar`                   | `updateRoomCalendar`             | StaffBearer · ADMIN               | —                       |
| POST   | `/staff/auth/activations`                           | `activateStaffEmployee`          | Public                            | Required                |
| POST   | `/staff/employees/{id}/deactivations`               | `deactivateStaffEmployee`        | StaffBearer · ADMIN               | Required                |
| POST   | `/staff/employees/invitations`                      | `inviteStaffEmployee`            | StaffBearer · ADMIN               | Required                |
| GET    | `/hotel-services`                                   | `listPublicHotelServices`        | Public                            | —                       |
| GET    | `/staff/hotel-services`                             | `listStaffHotelServices`         | StaffBearer · ADMIN               | —                       |
| POST   | `/staff/hotel-services`                             | `createHotelService`             | StaffBearer · ADMIN               | Required                |
| PUT    | `/staff/hotel-services/{id}`                        | `updateHotelService`             | StaffBearer · ADMIN               | Required                |
| PATCH  | `/staff/hotel-services/{id}/publication`            | `setHotelServicePublication`     | StaffBearer · ADMIN               | Required                |
| GET    | `/staff/employees`                                  | `listStaffEmployees`             | StaffBearer · ADMIN               | —                       |
| GET    | `/staff/physical-rooms/timeline`                    | `getStaffRoomTimeline`           | StaffBearer · ADMIN, RECEPTIONIST | —                       |
| GET    | `/staff/physical-rooms`                             | `listPhysicalRooms`              | StaffBearer · ADMIN, RECEPTIONIST | —                       |
| POST   | `/staff/physical-rooms`                             | `createPhysicalRoom`             | StaffBearer · ADMIN               | —                       |
| GET    | `/staff/physical-rooms/{id}`                        | `getPhysicalRoom`                | StaffBearer · ADMIN, RECEPTIONIST | —                       |
| PATCH  | `/staff/physical-rooms/{id}/housekeeping`           | `updatePhysicalRoomHousekeeping` | StaffBearer (ADMIN, RECEPTIONIST) | Required                |
| PUT    | `/staff/physical-rooms/{id}`                        | `updatePhysicalRoom`             | StaffBearer · ADMIN               | —                       |
| GET    | `/staff/bookings/service-worklist`                  | `listServiceWorklist`            | StaffBearer (ADMIN, RECEPTIONIST) | -                       |
| GET    | `/staff/bookings/{id}/services`                     | `listBookingServiceRequests`     | StaffBearer (ADMIN, RECEPTIONIST) | -                       |
| POST   | `/staff/bookings/{id}/services`                     | `createBookingServiceRequest`    | StaffBearer (ADMIN, RECEPTIONIST) | Required                |
| POST   | `/staff/bookings/{id}/services/{requestId}/actions` | `applyBookingServiceAction`      | StaffBearer (ADMIN, RECEPTIONIST) | Required                |
| GET    | `/staff/bookings`                                   | `listStaffBookings`              | StaffBearer · ADMIN, RECEPTIONIST | —                       |
| POST   | `/staff/bookings`                                   | `createStaffBooking`             | StaffBearer · ADMIN, RECEPTIONIST | Origin, idempotency key |
| GET    | `/staff/bookings/overview`                          | `getStaffOverview`               | StaffBearer · ADMIN, RECEPTIONIST | —                       |
| GET    | `/staff/bookings/{id}`                              | `getStaffBooking`                | StaffBearer · ADMIN, RECEPTIONIST | —                       |
| GET    | `/staff/bookings/{id}/room-options`                 | `listEligiblePhysicalRooms`      | StaffBearer · ADMIN, RECEPTIONIST | —                       |
| POST   | `/staff/bookings/{id}/operations`                   | `applyStayOperation`             | StaffBearer · ADMIN, RECEPTIONIST | —                       |
| GET    | `/staff/bookings/{id}/cancellation-preview`         | `previewStaffCancellation`       | StaffBearer · ADMIN, RECEPTIONIST | —                       |
| POST   | `/staff/bookings/{id}/cancellation`                 | `cancelStaffBooking`             | StaffBearer · ADMIN, RECEPTIONIST | —                       |
| POST   | `/staff/bookings/{id}/change-quote`                 | `quoteStayChange`                | StaffBearer · ADMIN, RECEPTIONIST | —                       |
| POST   | `/staff/bookings/{id}/stay-change`                  | `acceptStayChange`               | StaffBearer · ADMIN, RECEPTIONIST | —                       |
| POST   | `/bookings/access/verification-requests`            | `requestBookingAccess`           | Public                            | Guest verification      |
| POST   | `/bookings/access/verification-exchanges`           | `exchangeBookingAccess`          | Public                            | Guest verification      |
| GET    | `/bookings/{id}`                                    | `getGuestBooking`                | BookingBearer                     | Guest verification      |
| GET    | `/bookings/{id}/cancellation-preview`               | `previewGuestCancellation`       | BookingBearer                     | Guest verification      |
| POST   | `/bookings/{id}/cancellation`                       | `cancelGuestBooking`             | BookingBearer                     | Guest verification      |
| POST   | `/conversations`                                    | `createGuestConversation`        | Public                            | Chat                    |
| GET    | `/conversations/{id}/messages`                      | `readGuestMessages`              | ChatBearer                        | Chat                    |
| POST   | `/conversations/{id}/messages`                      | `sendGuestMessage`               | ChatBearer                        | Chat                    |
| POST   | `/conversations/{id}/close`                         | `closeGuestConversation`         | ChatBearer                        | Chat                    |
| GET    | `/staff/conversations`                              | `listStaffConversations`         | StaffBearer · ADMIN, RECEPTIONIST | Chat                    |
| GET    | `/staff/conversations/{id}/messages`                | `readStaffMessages`              | StaffBearer · ADMIN, RECEPTIONIST | Chat                    |
| POST   | `/staff/conversations/{id}/messages`                | `sendStaffMessage`               | StaffBearer · ADMIN, RECEPTIONIST | Chat                    |
| POST   | `/staff/conversations/{id}/close`                   | `closeStaffConversation`         | StaffBearer · ADMIN, RECEPTIONIST | Chat                    |

Dated availability uses a server-side Redis cache when configured. Results may
reflect a snapshot up to 10 seconds old. The API still returns HTTP
`no-store` and booking rechecks inventory and price in PostgreSQL.

### One endpoint, several explicit stay actions

| UI control                       | Body action   | Important server decision                                                                   |
| -------------------------------- | ------------- | ------------------------------------------------------------------------------------------- |
| Assign/change/move physical room | ASSIGN_ROOM   | Matching active room, all remaining nights and current occupancy; physical-room ID required |
| Remove assignment                | UNASSIGN_ROOM | Confirmed only; preserves room-type sales inventory; room ID must be omitted                |
| Check in guest                   | CHECK_IN      | Confirmed, assigned room marked Ready, all-night allocation and valid hotel day             |
| Check out guest                  | CHECK_OUT     | In-house only; releases room/unused nights and preserves accepted charge                    |
| Mark as no-show                  | NO_SHOW       | Confirmed after arrival day ends; release capacity once; terminal outcome                   |

These use `applyStayOperation` with a discriminated request schema. They are not five missing routes or arbitrary status CRUD. Date amendment has separate quote/accept operations and explicit guest-acceptance attestation. Agreement history is embedded in `getStaffBooking`; no separate public history endpoint exists.

## 5 Input limits, cursors and intentional API-only capability

| Resource                 | Pagination / range                                                                       |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| Public room catalogue    | Published matching types, ordered by starting price/ID; no cursor endpoint               |
| Availability             | Complete 1–30-night stay; no inventory hold                                              |
| Staff catalogue          | Default 20, max 50; descending numeric ID cursor                                         |
| Physical rooms           | Default 30, max 50; descending ID; ALL/ACTIVE/INACTIVE and optional type filter          |
| Staff bookings           | Default 20, max 50; arrival-date + UUID cursor and 1–93-day range                        |
| Eligible physical rooms  | Fixed 30; ascending ID cursor                                                            |
| Calendar                 | 1–31 nights; end excluded; null values identify unconfigured rate/supply                 |
| Staff conversation inbox | Fixed 30; descending activity timestamp + UUID; open/closed filter                       |
| Transcript               | Up to 50 messages after sequence; max 200 total; 2000 characters/message                 |
| Embedded history         | Latest 20 events and 10 agreements, with overflow flags; older rows remain in PostgreSQL |

Keep filters unchanged while following a cursor. Results are not a cross-request snapshot; writes may change eligibility/order. The physical-room API supports a room-type filter while its current UI exposes state filtering and type choice during editing. API parameter support does not by itself establish a corresponding visible control.

Public access-request, exchange, guest-management and guest-chat throttles are documented per operation. Staff auth and booking submission also use shared PostgreSQL counters. Cookie/credential mutation recovery lives in the common session client, not a hidden extra endpoint.

## 6 Internal work and future work

Staff provisioning, Prisma migrations/seeds, notification/mailbox workers, provider adapters and automatic processors have CLI/configuration boundaries, not HTTP administration endpoints. Guest identity, VNPAY IPN, recorded collections/refunds and the read-only assistant are mapped in this contract. Public media upload remains planned. [Product stories](hotel-business-specification.md) and [roadmap](roadmap.md) distinguish these additions from missing documentation for implemented functions.

## 7 Maintenance contract

For every new or changed feature: update the product story and roadmap state; add/update OpenAPI schemas, parameters, responses, security, gate and source binding; map every screen/use case or mark it local-only/platform-only; refresh this readable matrix; run documentation checks plus the relevant application tests. Never mark a route implemented merely because a planned schema is written. The static audit catches omissions in its declared Express/Vue source patterns; changing routing style requires extending the audit deliberately.

## 8 Realtime event contract

The HTTP inventory remains 45 operations. Socket.IO `/socket.io/` is a separate transport, documented in OpenAPI `x-realtime` and [the event contract](chat-realtime.md). Guest and staff chat screens use `chat:ready`, `conversation:updated` and (staff only) `inbox:updated` to trigger the existing authorized reads; all writes remain HTTP. Source-event coverage is checked by `docs:check`. Auth expiry/revocation, trusted-origin/rate controls, reconnect and best-effort single-process delivery are described in that contract.

Typing adds client `typing:update` and server `conversation:typing`, documented in `x-realtime`. Both chat UIs display the opposite actor only; packets contain ID/boolean metadata and server-attributed sender, never draft content. See [typing lifecycle](chat-realtime.md#typing-indicators).

Both screens render composing as a three-dot bounce bubble without visible sender
text. Screen readers retain a status announcement; reduced-motion preferences
disable the bounce. The event payload and active-draft lifecycle are unchanged.

The client starts Socket.IO with HTTP long-polling and upgrades to WebSocket where
available. Staff toolbar and guest header show live connection status, including
rejected/throttled namespace access versus unavailable transport. Long-polling
delivery is separate from eight-second HTTP reconciliation when disconnected.

## Payments: implemented local contract

| Screen/action                  | API                                          | Authority                                                     |
| ------------------------------ | -------------------------------------------- | ------------------------------------------------------------- |
| Staff booking Payments tab     | GET `/staff/bookings/{id}/payments`          | Active ADMIN/RECEPTIONIST                                     |
| Record actual received funds   | POST `/staff/bookings/{id}/payments`         | Active ADMIN/RECEPTIONIST + Origin                            |
| Record actual returned funds   | POST `/staff/bookings/{id}/refunds`          | Active ADMIN + Origin                                         |
| Legacy staff sandbox checkout  | POST `/staff/bookings/{id}/payment-attempts` | Active staff + Origin + sandbox config                        |
| Verified guest payment summary | GET `/bookings/{id}/payments`                | Booking MANAGEMENT capability                                 |
| Legacy guest sandbox checkout  | POST `/bookings/{id}/payment-attempts`       | Booking MANAGEMENT capability + Origin + sandbox config       |
| Public online checkout         | POST `/bookings`                             | Origin and Idempotency-Key; sandbox config for online payment |
| Checkout result                | GET `/payments/vnpay/checkouts/{id}`         | Opaque attempt ID; status and review flag only                |
| Provider sandbox result        | GET `/payments/vnpay/ipn`                    | Valid HMAC, merchant, amount and attempt                      |
| Browser return                 | GET `/payments/vnpay/return`                 | 303 to `/payment-result` with correlation fragment if signed  |

All paths above are under `/api/v1`. POST bodies, response schemas and provider
query fields are in OpenAPI. Manual writes use a persisted UUID/digest/receipt
and current booking version; uncertain clients retry the saved request. Guest
summary omits staff notes, identities and external references. Money is whole-VND
decimal strings. Sandbox funds never enter the real-fund ledger. Invoices and real
provider charges/refunds are absent. See [payments](payments.md) for examples and
configuration. Pending checkout returns an attempt URL and hold expiry; confirmation is sent after an on-time IPN.

## Guest AI questions

`POST /api/v1/assistant/questions` accepts `{ "question": "..." }` from the configured web origin when AI is enabled.
The response contains `data.answer` and an optional action for public availability or Manage Booking.
Provider errors return `503 ASSISTANT_UNAVAILABLE`; staff chat remains available when enabled.

The assistant may return `action.kind=staff_handoff`. With staff chat enabled,
the guest widget uses the existing conversation-create and message-send APIs
to forward the latest question. Earlier AI replies stay in the browser.

My reservations uses a one-day HttpOnly session. Checkout requires the configured Origin. A Google guest session is optional. The owned-detail screen exchanges session ownership for short-lived booking access, then reuses the existing detail, cancellation and payment API. Legacy verification remains available for reservations created before the read-only links were introduced. See [guest booking flow](guest-booking-flow.md).

### Phase 1 booking email access

| Method | Path                               | Purpose                                                                       |
| ------ | ---------------------------------- | ----------------------------------------------------------------------------- |
| POST   | /booking-email/view                | Read a summary using the confirmation link.                                   |
| POST   | /booking-email/codes               | Request a code using an email or view token. Returns an opaque challenge ID.  |
| POST   | /booking-email/codes/exchange      | Verify the code once and issue email-scoped access.                           |
| POST   | /booking-email/reservations        | List reservations for a verified email.                                       |
| POST   | /booking-email/reservations/access | Exchange verified email access for an existing booking-management capability. |

### Phase 2 group availability

`GET /api/v1/availability` accepts an optional `rooms` query parameter from 1 to 4. With more than one room, the API checks whether the highest-capacity combination available across the entire stay can fit the party. It returns candidate room types, per-room rates and the available count for each type. A given combination still needs validation, and the search creates no allocation. Omitting the parameter preserves the original single-room response.

### Phase 2 group checkout

The existing booking creation endpoint accepts either a single roomTypeId or a rooms array of room type IDs and quantities. The total quantity is limited to four. All nights use the same dates. Repeat equivalent mixed selections with the same Idempotency-Key to receive the original receipt. A successful order stores per-unit prices and one confirmation intent. Group cancellation releases all nights together. For a multi-room reservation, staff detail returns an ordered rooms array. Fetch physical room options with the roomPosition query and include the same roomPosition in assignment, unassignment, check-in and checkout requests. Operation receipts report that room’s status and the new order version. Staff can reuse the operation ID with the same input to retrieve its original receipt. The first check-in starts the reservation and the last checkout closes it. Each check-in requires its own assigned room to be Ready and returns HTTP 409 with code ROOM_NOT_READY otherwise. Checkout and actual in-house moves mark the vacated room Dirty and create a cleaning task. In-house moves require a Ready destination. A destination that is not Ready returns HTTP 409 with code ROOM_MOVE_NOT_READY. The room list exposes the open task source as CHECKOUT or ROOM_MOVE. Exact retries preserve later housekeeping work. Pre-arrival date changes and no-show actions currently apply to single-room bookings. The same quote and acceptance endpoints support extending a checked-in reservation, including multi-room bookings where every room is occupied. The original arrival, accepted past rates and physical assignments remain in place. Every added night is validated before the change is saved atomically.

For bookings from the room cart, each line includes one room and its guest count. When assigned occupancy is supplied, all lines require it, each count must fit its room and the counts must sum to the order guest count. Room order and guest assignments are stored with the accepted multi-room snapshot.
