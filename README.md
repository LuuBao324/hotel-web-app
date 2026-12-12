# HotelWebApp

A hotel booking portfolio project built incrementally with Vue 3, Express, TypeScript, and PostgreSQL. The web application and a future native mobile client will use the same versioned backend API.

Live demo: [Serein Saigon](https://serein-hotel.onrender.com). Setup and activation are documented in [the Render and Neon deployment guide](docs/deployment.md).

## Project status

Start with the [documentation index](docs/README.md): current system architecture
(context/container/module diagrams), technology decisions, product stories and
permissions, the [delivery board](docs/roadmap.md), and the
[screen-to-API contract](docs/api-contract.md). The machine-readable contract is
[OpenAPI 3.1 JSON](docs/openapi.json). Run `npm run docs:check -- --self-test`
from the root to check source-route and screen coverage; CI runs the same gate.

The user has expanded this project into a full one-hotel system. The
[expanded business roadmap](docs/hotel-business-specification.md#expanded-delivery-modules)
covers guest accounts, physical room operations, housekeeping, rate plans,
payments, reporting and conversational AI. These planned modules are not all
implemented. The existing booking application is the foundation for that work.

The current guest chat has a floating circular launcher, two-sided messages,
minimized unread replies and retained history after sending or closure. It uses
the existing human support APIs plus authenticated Socket.IO hints, reconnect recovery and fallback reads. See
[floating guest chat](docs/guest-chat.md) for session/retry behavior and verification.

Staff date amendments use live requoting, explicit guest
acceptance, atomic capacity changes and immutable agreement history. Original
confirmation messages and creation receipts retain their accepted dates/prices.
See [booking date changes](docs/booking-date-changes.md) for the API and limitations.

Room assignment/moves, check-in, checkout (including early
departure) and no-show with PostgreSQL overlap protection, versioned actions and
persisted operation receipts. See [booking stay operations](docs/booking-stay-operations.md)
for rules, API and verification boundaries. Browser visuals and production
operational writes remain unverified.

The physical-room directory is at `/staff/physical-rooms`.
ADMIN can add/edit room numbers, floors, room types and active state; RECEPTIONIST
can read them. Directory edits do not change nightly sales inventory. Staff assign
rooms from booking details. See [physical-room management](docs/physical-room-management.md) for the
API, concurrency rules and migration. AI/RAG work is deferred while operational
features are built.

Guest/staff conversations provide private expiring chat
sessions, durable messages, staff replies, closure and retry-safe submissions.
Enable `CHAT_ENABLED=true` after applying migrations. It now uses Socket.IO push hints with protected HTTP reconciliation and does not call an AI model. See [the realtime contract](docs/chat-realtime.md) for local verification and multi-instance limits. The RAG and conversational booking
contract is described in [the conversation architecture](docs/system-design.md#hotel-conversations-and-the-ai-expansion-path).

The one-hotel MVP includes catalogue/search, atomic pay-at-hotel booking, verified
guest booking management, staff identity, catalogue/calendar management, staff
booking operations and a daily operations dashboard. Confirmation/cancellation
and verification emails have separate opt-in automatic processors backed by
PostgreSQL intent and leases. Manual actual-fund collection/refund records and VNPAY Sandbox are implemented locally; real online payments are not enabled. See [payments](docs/payments.md).

The daily dashboard and automatic ordinary notification processor are also
implemented. Tests cover their authorization, dated inventory counts, event order,
failure recovery and real Express startup with mocked provider HTTP. Browser visual
inspection of the latest dashboard remains pending because browser tooling was
unavailable; the built preview was checked through authenticated HTTP.

See [the current system review and CV scope](docs/system-design.md#portfolio-review)
for a compact review order and implementation boundaries. Older sections below
record individual increments; the current status and feature guides take precedence.

The repository contains a Vue/Vite frontend, an Express API, PostgreSQL through Docker Compose, and a Prisma-backed room-type catalogue. The public frontend presents Serein Saigon, a fictional boutique hotel concept with an ivory and olive palette, editorial typography, and original generated imagery. The responsive home page and room details load actual API data. Date and guest searches show eligible rooms, nightly rates, availability and room subtotals in VND, with loading, retry, empty, missing-room and invalid-ID states. Search parameters are preserved in the URL. Availability does not reserve inventory. A local pay-at-hotel checkout now collects guest details, reviews server-owned terms and creates a booking. Staff identity and its sign-in/session UI are implemented; ADMIN room-type and daily-rate/inventory management and protected staff booking reads are implemented; verified guest retrieval and policy-based cancellation are implemented; staff cancellation is implemented.

Run the frontend and backend using the local setup below to preview the design. The search form calls `GET /api/v1/availability`; the detail page displays each occupied night's rate. Images are illustrative, not photographs of a real property. Generation briefs and asset paths are recorded in [image provenance](frontend/public/images/provenance.json). Pages serve WebP derivatives at 480, 960 and 1536 pixels using responsive image candidates. The hero retains high fetch priority; below-the-fold imagery uses lazy loading. Original PNGs are retained for regeneration with `npm run images:optimize` from `frontend/`. Generated WebP files are committed, so deployments do not need to convert images. Increment the filename revision when replacing derivatives to avoid stale cached images. CDN configuration remains separate deployment work.

The current implementation baseline is defined in [AGENTS.md](AGENTS.md): Vue 3 with Vite, Vue Router, Pinia, Tailwind CSS, Express, Prisma, PostgreSQL, and npm. Staff authentication uses short-lived JWT access tokens and rotating opaque refresh tokens. Durable email intent and worker leases use PostgreSQL; Redis and BullMQ are not required by this implementation.

The four original PNGs total 10,920,323 bytes. Their 1536-pixel WebP derivatives total 892,322 bytes, an approximately 91.8% reduction at the same width. The 480-pixel derivatives total 120,202 bytes. These are asset-size measurements, not a measured public load-time improvement; the browser chooses candidates based on layout, display density and cache. Local browser checks covered the home page, mobile room detail and staff sign-in imagery. Render cold starts remain independent of image compression.

## Directory structure

```text
HotelWebApp/
  frontend/
    public/                   Assets served unchanged
    src/
      assets/
        images/               Imported application images
        styles/               Global styles and design tokens
      components/
        ui/                   Reusable visual controls
      composables/            Reusable Vue behavior
      layouts/                Guest and admin page shells
      router/                 Route definitions and navigation guards
      services/               HTTP client and API request functions
      stores/                 Pinia shared application state
      types/                  Frontend-specific types
      views/
        public/               Guest pages
        admin/                Staff pages
    tests/                    Frontend behavior tests
  backend/
    prisma/
      migrations/             Versioned database migrations
      seeds/                  Fictional development and test data
    src/
      config/                 Validated environment configuration
      middleware/             Authentication, authorization, errors, validation
      modules/
        identity/             Staff login, refresh rotation, logout and authorization
        room-types/           Accommodation catalogue
        inventory/            Daily room allotments and availability
        rates/                Daily prices and commercial policies
        bookings/             Booking creation, lookup, cancellation
      shared/
        errors/               Application error definitions
        types/                Shared backend types
        utils/                Small cross-module utilities
    tests/
      integration/            API and real PostgreSQL transaction tests
  docs/                       Specifications and architecture documents
  infra/
    compose/                  Future local PostgreSQL Compose configuration
  .editorconfig
  .gitignore
  AGENTS.md
  README.md
```

Empty directories contain `.gitkeep` so Git can preserve the intended structure. Remove an individual placeholder when that directory gains real files. Each module directory is a boundary for future work, not an implemented feature.

## Code placement

A backend feature can introduce files such as `room-types.routes.ts`, `room-types.schemas.ts`, `room-types.controller.ts`, and `room-types.service.ts` when implemented. Routes connect HTTP endpoints to controllers; schemas validate input; controllers translate HTTP requests and responses; services own business decisions and transaction boundaries. Database calls stay outside controllers. Do not add empty source files or generic repository wrappers merely to populate folders.

Frontend views render pages, components render reusable UI, services call the API, and composables share reusable behavior. Vue route guards help navigation; backend authorization remains mandatory. Pinia should not persist access or refresh tokens to browser storage.

```text
Vue view -> frontend service -> Express route -> controller -> service -> Prisma -> PostgreSQL
```

Use `/api/v1` for the backend API. A future mobile app will reuse these endpoints and authorization rules. No mobile application directory is created until mobile implementation is requested.

## Code formatting

Prettier is installed once in the repository root and uses `.prettierrc.json` for both applications. The root package contains shared formatting tooling; frontend and backend keep their own package manifests and dependencies.

From the repository root, run:

```powershell
npm install
npm run format:check
npm run format
```

`format:check` reports formatting differences without changing files. `format` rewrites supported files using the shared rules. Generated files, dependency lockfiles, local secrets, and Prisma migrations are excluded through `.prettierignore`.

Open the repository root in VS Code and install the recommended **Prettier - Code formatter** extension (`esbenp.prettier-vscode`). The checked-in workspace settings enable format on save for Vue, TypeScript, JavaScript, and other supported files. The Vue extension supplies Vue language support. Do not run formatting on every keystroke; save or explicitly format the document.

The formatting rules use four-space indentation, single quotes in JavaScript/TypeScript, semicolons, spaces inside nonempty object/import braces, trailing commas where supported, a preferred line width of 100, and LF line endings. Empty braces remain `{}`.

## Running locally

For a containerized preview, follow the [local Docker instructions](docs/deployment.md#local-container-preview). For hot reload, install dependencies in the repository root, `frontend`, and `backend` using `npm install` in each directory. Keep their lockfiles. Start Docker Desktop, prepare PostgreSQL as below, then run the application commands in two separate terminals.

### Database setup

From the repository root:

```powershell
if (-not (Test-Path infra/compose/.env)) {
    Copy-Item infra/compose/.env.example infra/compose/.env
}
```

Choose a local password in `infra/compose/.env`. Copy `backend/.env.example` to `backend/.env` only if it does not exist, and set `DATABASE_URL` to the same user, password, port, and database. Encode special characters in URL credentials. Both real environment files are ignored by Git. Keep existing local settings when updating them. The initial setup in this workspace has already created a random local password and matching URL.

Set `STAFF_JWT_SECRET` to a cryptographically random value of at least 64 characters in `backend/.env`. Generate 48 random bytes with Node's `crypto.randomBytes(48).toString('base64url')`; never commit or share the result. This workspace already has a generated local secret. Set `WEB_ORIGIN=http://127.0.0.1:5173` for the Vite proxy and use that exact origin in the browser. Production requires `NODE_ENV=production`, HTTPS and a matching HTTPS `WEB_ORIGIN`. All API replicas must share the signing secret. Startup rejects missing/invalid configuration.

```powershell
docker compose --env-file infra/compose/.env -f infra/compose/compose.yaml up -d --wait postgres
cd backend
npm run db:migrate
npm run db:generate
npm run db:seed
```

PostgreSQL is published only on `127.0.0.1:5433` by default, with a named volume for persistence. The Compose database role is for local development and migrations, not a production permission model. A production API must use a less privileged runtime role. Changing an initialization password in the environment does not change credentials in an existing PostgreSQL volume.

`db:migrate` applies committed migrations without resetting data. `db:generate` creates the typed Prisma client under `backend/src/generated/prisma`, which is ignored by Git. `db:seed` creates missing Standard, Deluxe, and Suite records by unique slug plus 90 days of dated inventory and rates beginning on the current hotel-local date. Rerunning it preserves existing room, inventory, and rate edits and fills only missing rows. Seed data is fictional development content. The sample allotments are 10 Standard, 6 Deluxe, and 2 Suite rooms per night; sample Friday and Saturday rates are 200,000 VND above each catalogue starting price.

To stop the local database without deleting its volume, run from the repository root:

```powershell
docker compose --env-file infra/compose/.env -f infra/compose/compose.yaml stop postgres
```

Do not use volume deletion or database reset commands to resolve connection or migration problems. Diagnose the environment, connection, and migration state first.

### Application processes

Backend terminal:

```powershell
cd D:\FullStackProject\HotelWebApp\backend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm run dev
```

The backend listens on `http://127.0.0.1:3000`. `GET /api/v1/health` returns a JSON object with `status` and `service` fields. This endpoint checks HTTP application availability only; it does not check a database connection.

Frontend terminal:

```powershell
cd D:\FullStackProject\HotelWebApp\frontend
npm run dev
```

Open `http://127.0.0.1:5173`. The room catalogue calls `/api/v1/room-types`; Vite forwards `/api` requests to the backend on port 3000. If `PORT` is changed in the backend environment, update the proxy target in `frontend/vite.config.ts` too. The frontend shows a recoverable error when the backend or database request fails.

The Vite proxy applies only to development. A deployed frontend will require the hosting ingress to route `/api` to Express, or an explicitly configured API origin and matching CORS policy. `vite preview` serves the built frontend for inspection; it is not the production deployment plan.

Both applications provide `npm run typecheck` and `npm run build`. Backend builds generate Prisma Client before compilation. The backend also provides `npm start` to run its compiled `dist/server.js`; the frontend provides `npm run preview` to inspect its build. Each application has an `npm test` command.

## Room catalogue implementation

```text
HomeView -> useRoomTypes -> frontend service -> Express route
    -> controller -> room-type service -> Prisma -> PostgreSQL
```

`GET /api/v1/room-types?guests=3` returns `{ "data": [...] }`, containing only published rooms with capacity for at least the requested number of guests. The optional `guests` parameter defaults to 1 and accepts decimal integers from 1 to 20. Empty, fractional, negative, repeated, and out-of-range guest values return a structured 422 `VALIDATION_ERROR` with `fieldErrors.guests` and a request ID. A valid search with no matching capacity returns HTTP 200 and an empty array.

Results are sorted by ascending price, then ascending ID to make ties deterministic. Each public item contains `id`, `name`, `description`, `pricePerNight`, and `maxGuests`, preserving the frontend contract. Slug, publication state, and database timestamps remain internal. Catalogue `pricePerNight` is an indicative whole-VND starting price stored as an integer, not a date-based quote or a payment total. This endpoint filters room-type capacity, not availability for specific dates. Dated searches and booking creation use nightly rates and server-side calculations.

The home page initially loads the catalogue. Its date and guest form calls the availability API and retains the selected stay in the URL. Composables cancel superseded requests and accept only their latest results. Filtering is performed by PostgreSQL.

`GET /api/v1/room-types/:id` returns `{ "data": { ... } }` with the same public room fields as the catalogue. Missing and unpublished rooms both return HTTP 404 with `ROOM_NOT_FOUND`. The ID must be a positive decimal integer without leading zeros, up to PostgreSQL's integer limit of 2147483647; malformed or larger values return HTTP 422 with `fieldErrors.id`.

The frontend `/rooms/:id` route validates its parameter, then loads that room through `useRoomType`. Responses from older requests cannot replace the current room. Missing or unpublished rooms show a not-found message; connection and server failures provide a retry action. An eligible dated result exposes a reservation link to `/reserve/:id`. Frontend checks supplement backend validation and do not replace it.

The migration enforces a unique slug, nonnegative integer price, positive occupancy, and a nonblank name. One shared Prisma client per backend process uses the PostgreSQL adapter with a bounded connection pool. Asynchronous query errors reach the central Express error handler, which returns a generic JSON error with a request ID rather than SQL, stack traces, or connection credentials. A missing endpoint returns a structured 404. Health remains a liveness check, not database readiness.

## Dated availability API

`GET /api/v1/availability?checkIn=2026-12-01&checkOut=2026-12-03&guests=2` searches one room for the full requested stay. Replace example dates with dates inside the seeded horizon. Dates use `YYYY-MM-DD`; check-in is inclusive and check-out exclusive. Arrival must be today or later in `Asia/Ho_Chi_Minh`, and the stay must be 1–30 nights. Guest validation matches the catalogue: an integer from 1 to 20, defaulting to 1. Invalid input returns HTTP 422 with field errors.

The response contains `stay` metadata (`checkIn`, `checkOut`, `guests`, `nights`, and `currency`) and a `data` array. Each result contains public `roomType` information, `nightlyRates`, a whole-VND `roomSubtotal`, and `availableRooms`, the minimum sellable quantity across occupied nights. Results sort by room subtotal, then room ID. Taxes, fees, extras, discounts, and cancellation terms are not calculated in this increment; `roomSubtotal` is not a final checkout total.

Every occupied night must have both a `RoomDailyRate` and a `RoomInventoryDay`. Missing rows, stop-sell, or zero remaining allotment on even one night exclude the room. Rates never fall back to the catalogue's starting price. A valid search without matches returns HTTP 200 with an empty `data` array. Reads use a repeatable-read transaction, and availability responses set `Cache-Control: no-store`.

Dates are stored as PostgreSQL `DATE` values. UTC midnight is only the JavaScript representation of each calendar date; it does not define the hotel's check-in hour. Day iteration uses UTC calendar arithmetic, while the current date is obtained explicitly in the property timezone.

Sellable quantity is allotment minus blocked rooms minus active nightly allocations. Counts are read in the same repeatable-read snapshot as rates and supply, and cancelled/released nights do not consume capacity. A search does not reserve inventory or guarantee a later booking. The booking-creation endpoint invokes a separate locked transaction.

## Backend integration checks

With local PostgreSQL running, execute from `backend`:

```powershell
npm test
```

The suite uses Node's built-in test runner and the installed TypeScript loader. It requires a localhost database URL and permission to create a database. Each run creates a uniquely named `hotelwebapp_test_*` database, applies the actual migrations, exercises the API over a temporary localhost port, then removes only its own test database. It does not change the development catalogue.

Checks cover published-only results and room details, missing/unpublished detail responses, invalid IDs, guest capacity filtering, deterministic price ordering, invalid query values, database changes reflected by the API, database constraints, safe query failures, structured 404 responses, and repeatable non-overwriting seeds. Availability checks cover hotel-local midnight, leap days, exclusive departure, invalid dates, missing nightly prices/inventory, blocked and closed nights, occupancy, and exact nightly subtotals. These are catalogue and search integration checks, not booking concurrency tests.

## Booking schema foundation

Migration `20261204000100_add_booking_schema` adds `bookings`, `booking_nights` and `booking_events`. It preserves existing catalogue, inventory and daily-rate rows. Run `npm run db:migrate` and `npm run db:generate` from `backend` to apply committed migrations and regenerate the client; never use a destructive reset for this upgrade.

Bookings preserve contact, room-name, policy and whole-VND price snapshots. Composite FKs require each nightly allocation to reference both the correct parent room type and an existing inventory date. Database checks reject invalid stay lengths, negative amounts, unsupported currency, malformed policy versions, inconsistent cancellation timestamps and invalid event shapes. Booking totals use `BIGINT`; future API responses must serialize them as decimal strings. A SQL-managed partial index supports active allocation counts.

The integration suite applies all migrations in a temporary PostgreSQL database and checks booking constraints, price preservation, restricted history deletion and supported Prisma schema agreement. Staff actor linkage is implemented by the staff-identity migration. The creation transaction below adds service-level concurrency checks; cancellation, authorization and notification delivery remain separate increments.

## Booking creation service

`createBookingService(sharedPrismaClient, serverPolicy)` in `backend/src/modules/bookings/bookings.service.ts` exposes `createBooking(input, idempotencyKey)`. The app constructs it once with the shared Prisma client and the fictional policy in `booking-policy.ts`, then injects it into the controller and router. Demo policy `demo-flexible-v1` permits free cancellation before 18:00 Asia/Ho_Chi_Minh on the day before arrival. Its exact deadline is snapshotted at creation; a cancellation endpoint is not implemented. Production commercial terms remain a separate decision.

Input includes numeric `roomTypeId` and `guests`, `checkIn`/`checkOut` calendar dates, `guest` name/email/phone, `reviewedTotalVnd` as a whole-VND decimal string, and `reviewedPolicyVersion`. The separate idempotency key is a client-generated random UUID retained across retries. Do not pass Prisma models, user-submitted policy definitions or arbitrary booking status. Zod validates runtime values and rejects extra fields.

The transaction claims a persisted operation/key pair, locks the room type and ordered inventory/rate rows, then counts active allocations in a separate fresh statement. It rechecks publication, capacity, every night, stop-sell, blocked stock, current hotel date, exact price and policy version. It commits the booking, price snapshots, all nightly allocations, creation event and completed idempotency result together. No network provider call occurs while holding these locks.

Matching retries return the same booking identity and a minimal acknowledgement with `bookingId`, `reference`, `status`, decimal-string `totalVnd` and `currency`. A different request digest with the same key returns `IDEMPOTENCY_CONFLICT`. Replays do not return contact details or guest-management credentials. Price and policy changes return review conflicts; failures leave no successful key or partial allocation. Recognized deadlock/serialization failures retry at most twice; lock and statement waits are bounded.

Real PostgreSQL tests synchronize two independent client pools behind an inventory lock to force concurrent final-room and duplicate-key attempts. They verify persisted counts, complete rollback on a sold-out night and an injected event-write failure, corrected retries, stop-sell, price/policy conflicts, invalid input, and updated availability. HTTP tests also cover creation, replay, conflicting payloads, final-room requests and safe body-parser errors. These run in one API process; two-process HTTP races and throughput benchmarks remain future verification. Guest verification, external email delivery and multi-process verification remain unimplemented; the booking feature is not release-ready.

## Booking HTTP API

`POST /api/v1/bookings` accepts `Content-Type: application/json` and an `Idempotency-Key` header containing a new random UUID. Keep the original key and payload when retrying an uncertain submission. The JSON parser runs after request-ID assignment and before routes, with an 8 KB limit. This endpoint is available through the local server bound to `127.0.0.1`; it has not been publicly deployed.

Example body below is illustrative. First search availability, then use an actual returned room ID, valid seeded dates, and the reviewed whole-VND total converted to a decimal string. Searching does not hold stock.

```json
{
    "roomTypeId": 2,
    "checkIn": "2026-12-10",
    "checkOut": "2026-12-12",
    "guests": 2,
    "guest": {
        "name": "Fictional Guest",
        "email": "guest@example.test",
        "phone": "+84000000000"
    },
    "reviewedTotalVnd": "3200000",
    "reviewedPolicyVersion": "demo-flexible-v1"
}
```

Success and matching replay both return HTTP 201 with `{ "data": { "bookingId", "reference", "status", "totalVnd", "currency" } }` (field names shown schematically). `totalVnd` is a decimal string; the response uses `Cache-Control: no-store` and contains no guest contact details. The service result, not request fields, supplies the response. There is no public guest booking lookup or cancellation endpoint, and the reference alone does not authorize management.

| Status | Code                               | Meaning                                                       |
| ------ | ---------------------------------- | ------------------------------------------------------------- |
| 400    | `INVALID_JSON`                     | Body cannot be parsed as JSON                                 |
| 413    | `PAYLOAD_TOO_LARGE`                | JSON body exceeds the configured limit                        |
| 415    | `UNSUPPORTED_ENCODING`             | Body charset or content encoding is unsupported               |
| 422    | `VALIDATION_ERROR`                 | Missing/invalid key or invalid booking input                  |
| 409    | `IDEMPOTENCY_CONFLICT`             | Key already belongs to a different request digest             |
| 409    | `ROOM_UNAVAILABLE`                 | Room unpublished, occupancy invalid, or any night unavailable |
| 409    | `PRICE_CHANGED` / `POLICY_CHANGED` | Guest must review current terms before resubmitting           |
| 409    | `STAY_EXPIRED`                     | Arrival is now in the past in property-local time             |

Errors use the shared `code`, `message`, optional `fieldErrors`, and `requestId` shape. Parser errors do not echo raw input or internal exception details.

## Local checkout flow

From a room detail page, check availability and select **Reserve this room**. `/reserve/:id?checkIn=YYYY-MM-DD&checkOut=YYYY-MM-DD&guests=2` refreshes availability and retrieves `GET /api/v1/bookings/policy?checkIn=YYYY-MM-DD`. The policy endpoint returns `{ data: { version, terms, cancellationDeadlineAt } }` from the same server policy used by creation, with `Cache-Control: no-store`. Missing, repeated or invalid calendar dates return 422. The deadline is displayed in hotel time; this endpoint does not authorize cancellation.

The guest reviews nightly prices, the whole-VND total and fictional cancellation terms, then supplies name, email and phone. In this local demo the booking total equals the sum of nightly room rates; no additional taxes, fees or extras are calculated. Confirmation submits the reviewed total and policy version. The backend recalculates and locks inventory before confirming. Changed prices or terms require a refreshed review and fresh acceptance; unavailable rooms return the guest to room/date selection.

Before the first POST, the browser creates a UUID and saves the exact request in tab-scoped `sessionStorage`. An uncertain network/server result freezes that request; retry and reload recovery use the same body and key. A confirmed response replaces the saved request with a minimal receipt and stay summary, removing guest contact data. A definitive rejection clears the attempt. Corrupt or unavailable storage blocks submission rather than silently replacing an unresolved request. This storage is not authentication or authoritative booking lookup. Closing the tab, clearing storage or starting an independent browser session loses recovery; secure retrieval remains future work. Use fictional guest details only in this local demo.

The confirmation view displays the booking reference, stay and total, and survives a reload of that checkout URL. It does not send email or expose a booking-management action. A reference alone grants no guest access. A new reservation requires an explicit new submission; no online payment is collected.

Run `npm test` from `frontend` with Node.js 22.21.0 or newer for request-recovery, conflict and malformed-response checks. These use Node's built-in test runner and TypeScript stripping without an additional test dependency. Browser verification covers the real local create flow, confirmation reload, changed inventory, unavailable rooms, invalid stay links and responsive checkout. Backend tests use isolated PostgreSQL for transactional behavior.

## Staff authentication API

The backend identity foundation, Vue staff sign-in page and Pinia session integration are implemented. ADMIN room-type and daily-rate/inventory management are implemented; staff booking list/detail reads are implemented for ADMIN and RECEPTIONIST, with policy-eligible staff cancellation also implemented. There is no public staff registration, default admin password, password reset or password-change endpoint. Guest booking access is a separate future feature.

Provision a staff account out of band from `backend`, after migration. This PowerShell example prompts for a password without displaying it or putting it in command history:

```powershell
$env:STAFF_CREATE_EMAIL = Read-Host 'Staff email'
$taskStaffPassword = Read-Host 'Staff password (12-128 characters)' -AsSecureString
$env:STAFF_CREATE_PASSWORD = [Net.NetworkCredential]::new('', $taskStaffPassword).Password
$env:STAFF_CREATE_ROLE = 'ADMIN'
try {
    npm run staff:create
} finally {
    Remove-Item Env:STAFF_CREATE_PASSWORD
    Remove-Item Env:STAFF_CREATE_EMAIL
    Remove-Item Env:STAFF_CREATE_ROLE
    Remove-Variable taskStaffPassword
}
```

The CLI hashes passwords using [node-argon2](https://github.com/ranisalt/node-argon2) with Argon2id. It never prints passwords or overwrites an existing email. Roles are `ADMIN` and `RECEPTIONIST`; omission defaults to `RECEPTIONIST`. Only use fictional staff identities for the local demo.

All paths below start with `/api/v1/staff/auth`:

| Method | Path       | Input and result                                                                                                                                           |
| ------ | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/login`   | JSON `{ "email": "admin@example.test", "password": "your-local-password" }`; returns an access token and public staff identity, and sets a refresh cookie. |
| POST   | `/refresh` | JSON `{}` and the refresh cookie; atomically consumes it and sets its replacement. Returns a fresh access token and identity.                              |
| POST   | `/logout`  | JSON `{}` and the refresh cookie; revokes the current family and clears the cookie. Returns 204, including for an absent or unknown cookie.                |
| GET    | `/me`      | Requires `Authorization: Bearer <accessToken>`; returns current staff ID, normalized email and role. Cookies alone cannot authorize it.                    |

Every POST requires `Content-Type: application/json` and an `Origin` exactly matching `WEB_ORIGIN`, including when testing with Postman or another HTTP client. Unsupported origins return 403; missing JSON content type returns 415; malformed/extra login fields and extra refresh/logout body fields return 422. This increment supports the same-origin web/proxy flow. Native mobile token delivery and separate-origin CORS configuration remain future work; do not bypass web Origin checks to emulate them.

Successful login/refresh returns `{ data: { accessToken, tokenType: "Bearer", expiresIn: 300, staff: { id, normalizedEmail, role } } }`. Raw refresh tokens and password hashes never appear in JSON. Auth responses use `Cache-Control: no-store`. The opaque 256-bit refresh token is carried by `hotel_staff_refresh`, with HttpOnly, SameSite=Strict, path `/api/v1/staff/auth`, and Secure in production. Do not log tokens or cookies. Future Vue integration must keep access tokens only in memory.

[JOSE](https://github.com/panva/jose) signs and verifies HS256 access JWTs with explicit issuer `hotel-api`, audience `hotel-staff`, token use, type and required expiry claims. Tokens last five minutes. `requireStaff(service, roles)` loads current active status and role from PostgreSQL for every protected operation. Disabled accounts are rejected, and role changes affect the next request. The middleware protects ADMIN catalogue and daily-rate/inventory management.

Each login creates a refresh family with a fixed 30-day expiry; rotation does not extend that deadline. The root refresh row has `id = family_id`. Login locks staff first; refresh/logout lock staff, then the family root, serializing every descendant's mutation. Parent consumption and replacement creation commit together. Reusing a consumed token revokes the whole family and commits that revocation before returning 401. The frontend serializes cookie mutations across tabs as described below. A lost refresh response requires signing in again. Logout/reuse revoke refresh access; issued access JWTs remain usable until expiry for active staff. This is not immediate session-level access-token revocation.

`auth_rate_limits` stores atomic PostgreSQL counters keyed by an HMAC of scope plus IP/account, shared across API processes. The 15-minute limits are 30 login attempts per IP, 10 per normalized email, and 90 refresh or logout attempts per IP per action. Exceeded limits return 429 and `Retry-After: 900`. Invalid credentials have a generic 401. Express does not trust proxy headers; select the exact trusted ingress topology before deployment rather than enabling arbitrary `X-Forwarded-For`. Old rate counters and expired session families need bounded retention maintenance before public operation; consumed ancestors must be retained through family expiry so reuse remains detectable. Cleanup scheduling, real TLS/browser-cookie deployment verification and load testing remain release work.

Integration tests provision staff in their isolated database, verify login and cookie flags, JWT rejection, role/status changes, shared throttling, refresh rotation/reuse, concurrent family mutations and logout. These are real PostgreSQL/HTTP tests; no production security or throughput guarantee is claimed. The dependency audit still reports the existing Prisma configuration/Effect advisory chain; the new cross-spawn critical warning was resolved with a compatible lockfile update.

## Administrator room types

An ADMIN can open **Manage room types** from `/staff`, or visit `/staff/room-types`. The page lists published and draft types, creates drafts, edits catalogue fields and publishes/unpublishes records. Receptionists cannot use these operations; server middleware checks the current role and status. No deletion or room-number assignment is implemented.

All API paths below start with `/api/v1/staff/room-types`. Every request needs a staff Bearer token, and write requests also require the exact configured Origin and JSON input. Responses are `Cache-Control: no-store`.

| Method | Path               | Contract                                                                                                                                                                |
| ------ | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/`                | Returns `{ data, pagination: { nextCursor } }`, newest ID first. `limit` defaults to 20, maximum 50. Send the last returned `nextCursor` as `cursor` for the next page. |
| GET    | `/:id`             | Returns one room type, including drafts, or 404.                                                                                                                        |
| POST   | `/`                | Accepts `slug`, `name`, `description`, `pricePerNight`, `maxGuests`. Creates a draft and returns 201. Publication cannot be set through this body.                      |
| PUT    | `/:id`             | Accepts all five editable fields and `expectedVersion`. Returns the updated record with an incremented version.                                                         |
| PATCH  | `/:id/publication` | Accepts `{ isPublished, expectedVersion }`. Preserves existing bookings when hiding the room type.                                                                      |

Admin records contain `id`, `slug`, `name`, `description`, `pricePerNight`, `maxGuests`, `isPublished`, `version` and `updatedAt`. Slugs are unique lowercase alphanumeric words separated by hyphens, maximum 100 characters. Names and descriptions are trimmed and limited to 120 and 2000 characters. Starting prices are exact whole VND from 0 to 2147483647; maximum guests is 1–20. Extra fields, malformed IDs, invalid queries and unsupported values return 422. Duplicate slugs return 409 `SLUG_CONFLICT`. Public room routes still use numeric IDs; their response shape does not expose slug/version/publication fields.

Migration `20261207000100_add_room_type_version` adds a positive integer `version` to existing rows with initial value 1. Two editors may read version 2; after one saves version 3, a save using expected version 2 returns 409 `ROOM_TYPE_CHANGED`. The UI preserves unsaved inputs and offers an explicit reload. It does not merge or silently overwrite another administrator's changes.

All writes acquire a shared staff lock and recheck ADMIN permission. Updates then lock the existing room-type row exclusively before checking its version and changing it; creation inserts a new draft under the unique slug constraint. Booking creation already takes the parent room-type lock in shared mode before nightly locks. This orders publication/capacity edits against booking creation. Capacity reductions are rejected with 409 `CAPACITY_IN_USE` if a CONFIRMED booking whose departure is after the current hotel-local date requires more guests. No inventory, nightly prices or accepted booking snapshots are changed by catalogue editing. Future catalogue writers must use this version/locking protocol.

Starting price is a catalogue display amount, not a replacement for daily rates. Publishing a newly created room type does not create daily prices or inventory; it will not appear in dated availability until those records exist. Use the Rates & inventory link to configure nightly prices and inventory. Existing agreements keep their accepted room name and nightly prices when catalogue fields change.

### Administrator nightly calendar

Open **Rates & inventory** on a room type at `/staff/room-types/:id/calendar`. ADMIN can read a calendar, apply one set of values to a range of 1–31 nights, or load a single night to edit it individually. The form initially uses the first loaded night's values and explicitly replaces every night in the loaded range. Missing inventory/rates are shown as unset; zero is a configured amount. A room type must also be published to appear in public availability.

- `GET /api/v1/staff/room-types/:id/calendar?start=2027-01-10&end=2027-01-12` returns `{ data: { room: { id, name, version }, start, end, days } }`. Each day contains `date`, nullable `pricePerNight`, `allotment`, `blocked`, `stopSell`, plus computed `booked` and `available`. End dates are excluded. Reads use one PostgreSQL repeatable-read snapshot, so the version and daily values belong to the same snapshot; availability is informational and can change after reading.
- `PUT /api/v1/staff/room-types/:id/calendar` accepts exactly `{ start, end, expectedVersion, pricePerNight, allotment, blocked, stopSell }` and returns the saved calendar. Prices are whole VND, 0–2147483647. Total and blocked rooms are integers, 0–10000, with blocked no greater than total. Dates must be valid ISO dates, with 1–31 nights. Past hotel nights are readable but cannot be changed. Both endpoints use the existing staff authorization, no-store responses, and write Origin/JSON defenses.

For example, total 10 minus blocked 2 minus booked 3 leaves 5 rooms. Stop-sell makes availability zero without cancelling existing bookings. Sold inventory is counted from unreleased booking nights; clients cannot submit that count. Saving a range that would make `allotment - blocked` smaller than its active allocation count returns 409 `INVENTORY_IN_USE`, and no day is changed. Past writes return 409 `PAST_DATE`. Malformed ranges/bodies return 422.

Writes lock staff in shared mode and recheck ADMIN, lock the parent room type exclusively, then lock inventory nights and rate nights in ascending date order, matching booking creation's parent/inventory/rate protocol. The parent lock also covers missing rows while upserts create new dates. Counts are read after acquiring locks. All nightly upserts and the room's version increment commit together; accepted booking totals, policies and nightly snapshots remain untouched. Catalogue and calendar saves share `room_types.version`; stale saves return 409 `ROOM_TYPE_CHANGED`. Bookings do not increment this version, and every save independently rechecks current allocations. A connection failure or unknown save result is never automatically retried: the UI requires a reload before another save. Reloading replaces the form with the first night's current values.

The calendar adds no schema migration or dependency. PostgreSQL integration tests cover bounds, authorization, missing nights, atomic range rejection, accepted-price preservation, stale versions and both lock orderings of a booking/admin inventory race. Rich calendar grids, per-weekday bulk patterns and an administrator audit trail are separate follow-up work.

Protected API calls use the session client's `authorized` helper. A 401 can trigger one coordinated refresh/retry because the backend rejects unauthorized catalogue writes before performing them. Network failures, 5xx and business conflicts are not retried automatically. If a save result is unknown, inspect the catalogue before retrying; a repeated create with the same slug cannot create another row, and an already-applied update invalidates its old expected version. An account switch/logout cancels replay under another session. A late identity read cannot overwrite a role obtained by a newer refresh.

PostgreSQL tests cover ADMIN-only access, strict validation, unique slugs, pagination, stale editor races across independent clients, publication versus booking creation, capacity protection and unchanged accepted prices. Browser checks use fictional local data to exercise create/edit/publication, public visibility, two-tab conflicts, responsive layout and permission revocation. No load-test or public deployment claim is made.

## Staff booking reads

ADMIN and RECEPTIONIST can open **View bookings** from `/staff` to use `/staff/bookings`. The page initially shows arrivals in the next seven hotel-local calendar days. It supports an arrival range, optional status and an optional exact reference; a reference still intersects the selected arrival range. Editing filters does not change the displayed query until Search is submitted. Load more uses the last applied filters. Opening a booking loads private contact details and the accepted agreement into an in-page panel. Refreshing the page starts a fresh search; filters, results and guest contacts are not persisted in browser storage.

Both endpoints require a valid staff Bearer token and current active status/role in PostgreSQL on every request. A refresh cookie, a reference or a booking ID alone grants no access. Responses are `Cache-Control: no-store`. Missing or disabled staff credentials return 401; unauthorized roles return 403. Guest retrieval remains unavailable.

| Method | Endpoint                                                             | Contract                                                                                                                                                                                                                                  |
| ------ | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/staff/bookings?arrivalFrom=2027-01-10&arrivalTo=2027-01-17` | Required ISO arrival range of 1–93 days, start inclusive/end exclusive. Optional `status=CONFIRMED` or `CANCELLED`, exact `reference=H-` followed by 24 hex characters (normalized uppercase), `limit` (default 20, max 50) and `cursor`. |
| GET    | `/api/v1/staff/bookings/:id`                                         | A UUID identifies one booking, including cancelled bookings. Returns `{ data: ... }`; a valid missing UUID returns 404 `BOOKING_NOT_FOUND`, malformed input returns 422.                                                                  |

Lists return `{ data, pagination: { nextCursor } }`. Each summary contains only `id`, `reference`, `status`, `checkIn`, `checkOut`, `guests`, `guestName`, `roomNameSnapshot`, `totalVnd` and `currency`. VND totals are decimal strings, preserving exact integer values. Contact details, policies, token families and idempotency data are excluded from lists. Dates are arrival dates, not a stay-overlap filter; a booking that arrives earlier than the range is excluded even if its stay overlaps it.

Rows are ordered by `(check_in ASC, id ASC)`. The cursor is the last date and UUID joined by `_`; send the returned value unchanged with the same filters. Queries fetch at most `limit + 1` rows and perform no total-count query. Existing `(status, check_in, id)` and migration `20261207000200_add_booking_arrival_index`'s `(check_in, id)` indexes support the two list variants. This is live keyset pagination, not a fixed export snapshot: refresh to see new records inserted before the cursor or changed statuses. No throughput claim has been measured.

Details add guest email/phone, `roomSubtotalVnd`, `policySnapshot`, `cancellationDeadlineAt`, `createdAt`, `cancelledAt`, ordered `nights` (`date`, `priceVnd`, `releasedAt`), the 20 most recent `events` (`eventType`, `previousStatus`, `newStatus`, `reason`, `createdAt`) and `hasMoreEvents`. Details use a repeatable-read transaction so the agreement, allocations and history come from one snapshot. Snapshotted room names, nightly prices and policies are shown rather than current catalogue/rate data. Hotel dates use `YYYY-MM-DD`; timestamp responses are UTC instants and the UI formats them in `Asia/Ho_Chi_Minh`.

These routes are read-only. They do not expose generic status updates, guest-contact edits, check-in, physical room assignment or full event-history pagination. Staff cancellation uses the separate explicit action below. The UI clears private data on logout/account change, hides it during session coordination, and handles loading, validation, empty, missing and retry states. HTTP/PostgreSQL tests cover both roles, unauthenticated and disabled-account access, tied-date pagination, filter intersection, strict inputs, accepted-price preservation and private DTO boundaries.

### Staff cancellation

Open a confirmed booking and choose **Review cancellation**. Both ADMIN and RECEPTIONIST follow the accepted cancellation deadline; there is no administrator override. The preview displays the deadline and number of occupied nights that would be released. It does not reserve eligibility or change inventory. Staff must enter a trimmed reason of 1–500 characters and explicitly acknowledge cancelling the whole stay before submitting. Avoid sensitive information in reasons. Notification intent is saved with cancellation. Email acceptance is handled separately and is not inferred from the cancellation response.

| Method | Endpoint                                          | Contract                                                                                                                                                                                                                                              |
| ------ | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/staff/bookings/:id/cancellation-preview` | Returns `{ data: { bookingId, reference, status, canCancel, unavailableReason, deadlineAt, evaluatedAt, nightsToRelease } }` from a repeatable-read snapshot. Reasons are `ALREADY_CANCELLED`, `DEADLINE_PASSED`, or `null` when eligible.            |
| POST   | `/api/v1/staff/bookings/:id/cancellation`         | Requires the configured Origin, JSON body exactly `{ "reason": "Guest requested cancellation" }`, a valid Bearer token and current staff permission. Returns 200 `{ data: { bookingId, reference, status: "CANCELLED", cancelledAt } }` after commit. |

The command rechecks current staff permission under a shared staff row lock, then takes the parent room-type shared lock, the booking's exclusive lock and nightly inventory locks in date order. The first lookup reads only immutable room-type routing data; the booking is read again after locking. Eligibility uses the saved `cancellation_deadline_at` and `clock_timestamp()` after all inventory locks are acquired. Cancellation is permitted strictly before the deadline; equal timestamps are rejected. The current catalogue, publication state and current policy version do not change an accepted agreement.

One transaction marks every occupied booking night as released, changes CONFIRMED to CANCELLED and appends one event with the verified staff ID, trimmed reason and the same cancellation timestamp. It does not increment allotment or change blocked/stop-sell values: availability already subtracts unreleased allocations. Nightly prices, totals, accepted terms and history are retained. Cancellation does not initiate a charge or refund; separate manual fund records and sandbox results are described in [payments](docs/payments.md). An incomplete or partially released allocation set returns 409 `BOOKING_ALLOCATION_CONFLICT` for review, with no additional changes.

Repeated or concurrent authorized requests return the original cancellation receipt without another release or event, even after the deadline. A changed retry reason does not replace the original event/actor. No separate idempotency key is required because the locked booking has a single allowed cancellation transition. Missing bookings return 404, invalid IDs/bodies 422, expired policy 409 `CANCELLATION_DEADLINE_PASSED`, and recognized lock timeouts 503 `BOOKING_BUSY`. Authorization, Origin and JSON failures retain the shared 401/403/415 behavior.

The frontend never automatically replays a connection failure or malformed save response. It requires a fresh booking read before another attempt; a confirmed cancellation remains reported even if reloading details fails. Session recovery may retry a rejected 401 once under the existing account, after authorization was rejected before mutation. The read-only list/detail endpoints remain available independently of this action. Guest access grants, guest cancellation, full event-history pagination, scheduled sending, provider webhooks and deadline overrides remain separate work. Local outbox processing is documented below. This increment adds no migration or dependency.

Real PostgreSQL tests cover repeated/concurrent cancellation, final-room rebooking after release, cancellation versus inventory edits in both lock orders, deadline expiry while waiting on inventory locks, event-write rollback, invalid allocations, actor attribution and unauthorized/disabled staff. Frontend tests verify explicit action payloads, receipt validation and unknown-result handling; browser checks use a fictional booking and staff account only.

## Local notification outbox

Migration `20261207000300_add_notification_outbox` adds durable notification intent. New bookings insert BOOKING_CONFIRMED and first cancellations insert BOOKING_CANCELLED in the same transaction as booking state, allocations and history. A failed intent insert rolls that business transaction back; a later delivery failure does not change the committed booking. Replays do not enqueue another intent. Historical bookings are not backfilled.

The LOCAL channel does **not send external emails** and needs no provider key. It installs no Resend SDK, Redis or BullMQ. The local worker resolves guest data from PostgreSQL and renders plain-text preview messages into private, ignored JSON files. The separate opt-in Resend worker is described below; guest verification/access is not implemented by either worker.

From `backend`, with the same local `.env` as the API:

```powershell
npm run db:migrate
npm run db:generate
npm run notifications:work -- --once
```

Create a new fictional booking or cancel one to produce work, then run the command. It processes up to 20 due events and exits. Run it again for later events/retries; it is not a scheduled daemon and is not started with the API. Files appear at `backend/.local/mailbox/<outbox UUID>.json`, containing the fictional recipient, subject and text. They are not served over HTTP and are ignored by Git. Keep this folder private; mailbox/temp-file retention is manual in this development increment. The worker refuses production mode and non-loopback databases.

The outbox stores only internal identifiers and lifecycle fields, with unique `(booking_id, event_type)`, a restricted booking FK and checks for attempt/lease/completion/error states. Claims use `FOR UPDATE SKIP LOCKED`, receive a random lease token, increment the attempt count and commit before reading message data or delivering. Leases expire after 60 seconds. Only the current unexpired lease owner can acknowledge success or record failure; stale workers cannot overwrite a newer result. Database time determines availability, lease expiry and completion. Booking creation/history timestamps also explicitly use database time rather than Prisma's application-clock defaults, avoiding clock-skew failures during rapid cancellation.

Failed attempts back off for 30, 60, 120 and 240 seconds. After five attempts the event is retained as failed; an expired fifth lease also becomes failed on the next claim. Only allowlisted error codes are stored, never exception text or guest data. Console output contains aggregate processing counts only. To retry a retained failed event, inspect its UUID through the local database tools, then run:

```powershell
npm run notifications:work -- --retry <outbox-uuid>
npm run notifications:work -- --once
```

Retry resets the attempt budget for that failed event; it cannot reset a completed or actively leased event. Confirmation must be processed before the same booking's cancellation can be claimed. A failed confirmation therefore blocks its cancellation notification until the failed confirmation is resolved. This ordering affects notifications only, never booking cancellation or inventory release.

Templates use accepted room names, nightly prices, totals and policies. They describe the historical event even if the booking is already cancelled when a delayed confirmation is processed. The local sink publishes a complete temporary file through an atomic hard link; the final outbox-ID filename is never replaced. Identical retries reuse the file. Different content under that ID raises LOCAL_MESSAGE_CONFLICT for review. A crash after writing but before acknowledging can repeat delivery work, while leaving just one complete local message. The Resend adapter adds bounded provider deduplication and receipt persistence; this implementation does not claim exactly-once email delivery.

Real isolated PostgreSQL tests cover atomic intent rollback, creation/cancellation replay, independent worker claims, per-booking ordering, retry/backoff/exhaustion, stale leases, lost acknowledgements, immutable message data, conflicting files, and an application clock intentionally two minutes ahead of the database. There are no notification administration endpoints or provider webhooks yet.

## Opt-in Resend delivery

Migration `20261208000100_add_resend_delivery` adds `delivery_channel`, `delivery_started_at`, `request_digest` and `provider_message_id` to the outbox. Existing events remain LOCAL. New events get their channel from the API's validated `NOTIFICATION_CHANNEL`, default LOCAL, when enqueued. Restart the API after changing it. Workers filter the persisted channel, so a local worker cannot consume a RESEND retry, and an external worker cannot resend a completed local preview. The partial pending index now starts with `delivery_channel`.

The adapter uses Node.js native fetch against the fixed `https://api.resend.com/emails` endpoint with a 20-second timeout, JSON plain-text messages, TLS and rejected redirects. No SDK/dependency is added. Provider responses and API keys are never logged or saved in the outbox. Resend acceptance is not a guarantee of inbox delivery; bounce/delivery webhooks are not implemented.

Keep credentials only in the backend's ignored `.env`, using the names from `.env.example`:

```dotenv
NOTIFICATION_CHANNEL=RESEND
RESEND_API_KEY=replace-with-your-private-key
RESEND_FROM_EMAIL=onboarding@resend.dev
```

The API only needs the channel to enqueue work. The Resend worker validates its key and sender before claiming a job. The default test sender can send to the email associated with your Resend account; other recipients require a verified sending domain and its sender address. See [Resend's test sender restrictions](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain). For initial verification, create a fictional booking addressed to your own account email after restarting the API, locate that booking's RESEND outbox UUID in local database tools, and explicitly select it:

```powershell
# From backend; apply the migration before starting the updated API/worker.
npm run db:migrate
npm run db:generate
npm run notifications:resend -- --id <outbox-uuid>
```

This command can send a real external email when deliberately run with valid credentials. It attempts one selected RESEND event and exits; it does not drain a backlog or run automatically with the API. No live email was sent during implementation checks. `idle` means the selected event is not currently claimable: it may have the wrong channel, already be completed/failed, not yet be due, have an active lease, or be waiting for confirmation-first ordering. Earlier LOCAL events are not converted or backfilled. Set `NOTIFICATION_CHANNEL=LOCAL` and restart the API to return new work to local preview mode; existing RESEND events retain their channel.

Each request uses `Idempotency-Key: hotel-notification/<outbox UUID>`. Resend retains deduplication keys for [24 hours](https://resend.com/docs/dashboard/emails/idempotency-keys). Before making a request, the adapter validates its current unexpired outbox lease, persists a database-time start timestamp and hashes the exact request plus the credential. Changed sender, recipient, text or credentials after an attempted send produce permanent PROVIDER_CONFIG_CHANGED for operator review. This conservative credential check prevents moving an uncertain request to another Resend account; rotating a key on a pending attempted event also needs review. No plaintext credential or message payload is stored in these fields.

Successful provider UUIDs are persisted before marking the outbox processed. If the worker crashes after saving that receipt, the next attempt acknowledges it without calling Resend again, even outside the deduplication window. If acceptance is uncertain and no receipt exists, automatic HTTP retries are allowed only within 23 hours of the first attempt, leaving a margin within the provider's 24-hour window. After that the event fails with PROVIDER_REVIEW_REQUIRED, including after a manual retry. Do not clear timestamps/digests or change channels to force a send; inspect the provider's records and resolve the delivery explicitly. These measures do not claim exactly-once external delivery.

Network failures, malformed success responses, 429, 5xx and the documented concurrent_idempotent_requests 409 remain retryable under the existing backoff/attempt limits. Other HTTP rejections become retained failures immediately with RESEND_REJECTED. Only allowlisted codes are stored; provider error bodies are discarded. The local CLI's `--retry <UUID>` can requeue a failed event after its cause has been reviewed, but preserves the delivery timestamp, fingerprint and receipt. Confirmation must still be processed before cancellation, including when their persisted channels differ.

Tests use real isolated PostgreSQL and injected HTTP responses exclusively: channel separation, targeted claims, fixed request headers/body, lost acknowledgement recovery, payload/key changes, expired provider windows, stale leases, throttling, permanent rejection, malformed responses, actor/booking invariants and redaction are covered. Live provider acceptance, domain verification and inbox delivery remain unverified until an explicitly selected test message is sent.

## Staff web session

Open `/staff/login`, or select **Staff sign in** in the public footer. `/staff` is the protected staff landing page. It displays the current email and role from `GET /api/v1/staff/auth/me`, a server-access check action and sign out. It contains no management CRUD or fabricated operational statistics. Both ADMIN and RECEPTIONIST can use it. Navigation guards improve the web flow; server middleware remains the authorization boundary.

The flow is `Vue view -> Pinia -> staff session client -> staff API -> Express`. The session client's closure keeps the JWT only in memory; even the Pinia public snapshot excludes it. Staff email/role are held in memory for display. Passwords are cleared after submission. Refresh tokens stay in HttpOnly cookies and are never read by Vue.

On a staff route's first visit, the client attempts cookie refresh once. Concurrent requests within a tab share that refresh promise. Before expiry, or after the identity endpoint rejects an access token with 401, it refreshes and retries the identity read at most once. Tokens renew on demand rather than by a background timer. Identity reads have an epoch guard so a late response cannot restore a signed-out account or overwrite a newer identity. Catalogue API calls use the same session protocol; future rate/inventory/booking clients must do so when introduced.

The [Web Locks API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API) serializes login, refresh and logout across same-origin tabs. Each tab reads the shared cookie only through the browser's next request after acquiring that lock. A small localStorage marker contains only phase, action, an instance ID and a revision; it carries no password, token, email, role or authorization capability. [Storage events](https://developer.mozilla.org/en-US/docs/Web/API/Window/storage_event) synchronize account switches and sign-out. Event handlers read the latest marker rather than trusting an older queued event. Tabs obtain their own JWTs; JWTs are not broadcast or persisted.

Before a cookie mutation the marker changes to `changing`; it becomes `active` or `signed-out` after a verified result. If a previous page was interrupted or a refresh result is uncertain, automatic refresh stops and the user signs in again. Failed server logout clears local access but retains an `uncertain` logout marker: the UI offers **Retry sign out**, and a fresh login is blocked until sign-out succeeds. Explicit login/logout may replace corrupt non-secret markers under the lock. Cookies are never silently treated as revoked when server sign-out is unconfirmed.

Staff sessions require a browser supporting Web Locks in a secure context (HTTPS, or local development at `http://127.0.0.1:5173`) and writable site storage. If coordination is unavailable the client blocks cookie mutations rather than falling back to unsafe concurrent refreshes. Browser-context coordination is limited to the same origin/storage partition; it is not a replacement for PostgreSQL's server-side rotation checks or an authorization control.

Frontend tests cover single-flight refresh, two simulated tabs, late responses, concurrent 401s, expiry, interrupted rotation, uncertain logout, storage failure and runtime response validation. Browser checks against the local API verify real sign-in/reload, two-tab reload, sign-out propagation, invalid credentials, protected routing, disabled staff and responsive pages. HTTPS deployment and frozen-browser lifecycle testing remain release work.

## Continuous integration

The GitHub Actions workflow in `.github/workflows/ci.yml` runs on pushes to any branch, pull requests targeting `main`, and manual dispatch. It uses Node.js 22.21.0 and installs dependencies with `npm ci` from the three committed lockfiles. The applications keep separate package installations; npm workspaces are not required for this workflow.

Four independent jobs check formatting, build and test Vue, validate Prisma and build/test Express, and build and smoke-test the Docker image. The Docker smoke test requests the rendered HTML shell and reads the PostgreSQL-backed catalogue. Backend integration tests apply migrations to an isolated PostgreSQL database. CI uses fixture credentials. Render's Blueprint builds the Dockerfile from the linked Git repository after CI passes.

The workflow does not deploy anything. Its hosted execution must be verified after committing and pushing it to GitHub. Open the repository's **Actions** tab, select **CI**, then open a job and step to inspect its output. A local commit alone does not trigger GitHub Actions. If a pull request branch is pushed, both push and pull-request runs may appear.

Commit a coherent change after reviewing its diff and running relevant checks. Push commits to back them up on GitHub and trigger CI. Use `git log --oneline` for commit history and `git show <commit>` for the associated changes. Commit history and CI execution logs serve different purposes; neither records edits that were never committed.

## Internal guest booking-access foundation

Migration `20261209000100_add_booking_access_grants` and `backend/src/modules/bookings/booking-access.service.ts` implement a trusted internal credential service. `issueVerification(bookingId)` returns a 256-bit opaque verification token for a future private delivery channel. Never expose that return value from a public reference/email lookup. `exchangeVerification(token)` consumes it once and returns a management credential for that booking; both credentials expire after 15 minutes, based on database time. Only hashes are persisted. New links revoke earlier pending links; successful exchange replaces older management grants. `authorizeManagement(token, bookingId)` checks scope, kind, expiry and revocation. `revokeManagement(token)` revokes access idempotently.

Issuance and exchange serialize on the booking row; verification consumption and management creation commit together. Real PostgreSQL tests cover independent-client exchange/resend races, purpose and booking isolation, staff-auth rejection, expiry, revocation, application-clock skew and rollback on insertion failure. A default-off local preview now provides POST `/api/v1/bookings/access/verification-requests`, POST `/api/v1/bookings/access/verification-exchanges`, verified GET `/api/v1/bookings/:id`, transactional delivery intent and `npm run verification:work -- --once`. Guest reads require that booking's management bearer token, return accepted prices/policy and verified guest contact details, and exclude staff/internal records. Development/test verification requires a loopback database. Production activation requires HTTPS, RESEND, valid provider configuration and the automatic verification processor. Follow the [local setup, API examples and private mailbox instructions](docs/guest-booking-access.md). The local preview also implements GET `/api/v1/bookings/:id/cancellation-preview` and POST `/api/v1/bookings/:id/cancellation` using the same atomic cancellation service as staff. The Vue `/manage-booking` page now connects the local lookup, explicit one-time verification, private agreement read and cancellation flow. Navigation follows the backend capability flag; credentials remain in memory and uncertain cancellations require a safe status read. The verification Resend adapter, manual single-grant worker and opt-in automatic processor are implemented. One real verification email and the local guest flow were confirmed by the user; Render activation and automatic provider acceptance are verified; the user confirmed production inbox receipt, token exchange and booking reads; production cancellation still awaits a disposable-booking check. See the [cancellation/system walkthrough](docs/booking-cancellation-walkthrough.md) for the locking protocol and interview preparation.

## First implementation milestone

The database-backed list, responsive hotel home and room-detail pages, dated availability UI, local pay-at-hotel checkout, booking-creation API and backend staff identity foundation are implemented. ADMIN room-type and daily-rate/inventory management are also implemented. Staff booking list/detail reads are also implemented. Policy-eligible staff cancellation is implemented. Local verified guest retrieval is implemented behind the preview flag. Local guest cancellation is implemented; the guest-management UI is connected in local preview; the Resend verification adapter and opt-in automatic processor are implemented, and a manually selected live email was confirmed locally; Render activation and automatic provider acceptance are verified; the user confirmed production inbox receipt, verification and booking reads; production cancellation remains unverified. The complete booking feature is not release-ready.

## Planning documents

- [Project rules](AGENTS.md) define the current stack and scope.
- [Business specification](docs/hotel-business-specification.md) defines the one-hotel, pay-at-hotel MVP and preserves the historical reference review.
- [System design](docs/system-design.md) defines Vue/Express boundaries, deployment direction and multi-instance verification.
- [Technology stack](docs/tech-stack.md) records current tooling and deferred services.
- [Database design](docs/database-design.md) defines the target ERD, allocation protocol, constraints, indexes and scaling verification gates.

The planning documents follow the current project rules. Catalogue/search, booking foundation and idempotency tables have migrations; creation is available through the local HTTP API. Staff authentication is implemented; local notification outbox/worker are implemented; the opt-in Resend adapter is implemented with mocked HTTP verification; guest retrieval/cancellation and opt-in automatic verification processing are implemented behind feature flags; Render activation and automatic provider acceptance are verified; the user confirmed production inbox receipt, verification and booking reads; production cancellation remains unverified. Automatic ordinary booking notifications are implemented behind an opt-in flag and tested with mocked HTTP; provider webhooks remain planned. The demo is deployed on Render with Neon PostgreSQL; the internal guest-access foundation is described above. One manually selected live verification email and its local guest flow were confirmed; production automatic provider acceptance is verified, while inbox receipt and the private management flow await user verification. No measured throughput guarantee has been established.
