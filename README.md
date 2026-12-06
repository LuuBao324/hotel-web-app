# HotelWebApp

A hotel booking portfolio project built incrementally with Vue 3, Express, TypeScript, and PostgreSQL. The web application and a future native mobile client will use the same versioned backend API.

## Project status

The repository contains a Vue/Vite frontend, an Express API, PostgreSQL through Docker Compose, and a Prisma-backed room-type catalogue. The public frontend presents Serein Saigon, a fictional boutique hotel concept with an ivory and olive palette, editorial typography, and original generated imagery. The responsive home page and room details load actual API data. Date and guest searches show eligible rooms, nightly rates, availability and room subtotals in VND, with loading, retry, empty, missing-room and invalid-ID states. Search parameters are preserved in the URL. Availability does not reserve inventory. The backend supports a pay-at-hotel booking-creation endpoint for the local demo; checkout UI, authentication, guest retrieval and cancellation are not implemented.

Run the frontend and backend using the local setup below to preview the design. The search form calls `GET /api/v1/availability`; the detail page displays each occupied night's rate. Images are illustrative, not photographs of a real property. Generation briefs and asset paths are recorded in [image provenance](frontend/public/images/provenance.json). Original PNGs are used for the local design preview; image compression and responsive delivery remain deployment work.

The current implementation baseline is defined in [AGENTS.md](AGENTS.md): Vue 3 with Vite, Vue Router, Pinia, Tailwind CSS, Express, Prisma, PostgreSQL, and npm. Authentication will use short-lived JWT access tokens and rotating opaque refresh tokens. Redis and BullMQ are deferred until a background email feature is implemented.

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
        auth/                 Login, refresh rotation, logout, token verification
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

Install dependencies in the repository root, `frontend`, and `backend` using `npm install` in each directory. Keep their lockfiles. Start Docker Desktop, prepare PostgreSQL as below, then run the application commands in two separate terminals.

### Database setup

From the repository root:

```powershell
if (-not (Test-Path infra/compose/.env)) {
    Copy-Item infra/compose/.env.example infra/compose/.env
}
```

Choose a local password in `infra/compose/.env`. Copy `backend/.env.example` to `backend/.env` only if it does not exist, and set `DATABASE_URL` to the same user, password, port, and database. Encode special characters in URL credentials. Both real environment files are ignored by Git. Keep existing local settings when updating them. The initial setup in this workspace has already created a random local password and matching URL.

```powershell
docker compose --env-file infra/compose/.env -f infra/compose/compose.yaml up -d --wait
cd backend
npm run db:migrate
npm run db:generate
npm run db:seed
```

PostgreSQL is published only on `127.0.0.1:5433` by default, with a named volume for persistence. The Compose database role is for local development and migrations, not a production permission model. A production API must use a less privileged runtime role. Changing an initialization password in the environment does not change credentials in an existing PostgreSQL volume.

`db:migrate` applies committed migrations without resetting data. `db:generate` creates the typed Prisma client under `backend/src/generated/prisma`, which is ignored by Git. `db:seed` creates missing Standard, Deluxe, and Suite records by unique slug plus 90 days of dated inventory and rates beginning on the current hotel-local date. Rerunning it preserves existing room, inventory, and rate edits and fills only missing rows. Seed data is fictional development content. The sample allotments are 10 Standard, 6 Deluxe, and 2 Suite rooms per night; sample Friday and Saturday rates are 200,000 VND above each catalogue starting price.

To stop the local database without deleting its volume, run from the repository root:

```powershell
docker compose --env-file infra/compose/.env -f infra/compose/compose.yaml stop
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

Both applications provide `npm run typecheck` and `npm run build`. Backend builds generate Prisma Client before compilation. The backend also provides `npm start` to run its compiled `dist/server.js`; the frontend provides `npm run preview` to inspect its build. The frontend placeholder `test` script is not configured as a test suite.

## Room catalogue implementation

```text
HomeView -> useRoomTypes -> frontend service -> Express route
    -> controller -> room-type service -> Prisma -> PostgreSQL
```

`GET /api/v1/room-types?guests=3` returns `{ "data": [...] }`, containing only published rooms with capacity for at least the requested number of guests. The optional `guests` parameter defaults to 1 and accepts decimal integers from 1 to 20. Empty, fractional, negative, repeated, and out-of-range guest values return a structured 422 `VALIDATION_ERROR` with `fieldErrors.guests` and a request ID. A valid search with no matching capacity returns HTTP 200 and an empty array.

Results are sorted by ascending price, then ascending ID to make ties deterministic. Each public item contains `id`, `name`, `description`, `pricePerNight`, and `maxGuests`, preserving the frontend contract. Slug, publication state, and database timestamps remain internal. Catalogue `pricePerNight` is an indicative whole-VND starting price stored as an integer, not a date-based quote or a payment total. This endpoint filters room-type capacity, not availability for specific dates. Booking pricing will require nightly rates and server-side calculations in a later increment.

The guest selector on the home page sends its value to the API. The composable cancels a superseded request, accepts results only from its latest request, and cancels active work when its component scope is disposed. Selection is cleared when reloading. Filtering is performed by PostgreSQL rather than duplicated in the view.

`GET /api/v1/room-types/:id` returns `{ "data": { ... } }` with the same public room fields as the catalogue. Missing and unpublished rooms both return HTTP 404 with `ROOM_NOT_FOUND`. The ID must be a positive decimal integer without leading zeros, up to PostgreSQL's integer limit of 2147483647; malformed or larger values return HTTP 422 with `fieldErrors.id`.

The frontend `/rooms/:id` route validates its parameter, then loads that room through `useRoomType`. Parameter changes cancel previous work and clear the educational form. Responses from older requests cannot replace the current room. Missing or unpublished rooms show a not-found message; connection and server failures provide a retry action. Guest fields are shown only after a room has loaded successfully. Frontend checks supplement backend validation and do not replace it.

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

The integration suite applies all migrations in a temporary PostgreSQL database and checks booking constraints, price preservation, restricted history deletion and supported Prisma schema agreement. Staff actor linkage is deferred until staff identity is introduced. The creation transaction below adds service-level concurrency checks; cancellation, authorization and notification delivery remain separate increments.

## Booking creation service

`createBookingService(sharedPrismaClient, serverPolicy)` in `backend/src/modules/bookings/bookings.service.ts` exposes `createBooking(input, idempotencyKey)`. The app constructs it once with the shared Prisma client and the fictional policy in `booking-policy.ts`, then injects it into the controller and router. Demo policy `demo-flexible-v1` permits free cancellation before 18:00 Asia/Ho_Chi_Minh on the day before arrival. Its exact deadline is snapshotted at creation; a cancellation endpoint is not implemented. Production commercial terms remain a separate decision.

Input includes numeric `roomTypeId` and `guests`, `checkIn`/`checkOut` calendar dates, `guest` name/email/phone, `reviewedTotalVnd` as a whole-VND decimal string, and `reviewedPolicyVersion`. The separate idempotency key is a client-generated random UUID retained across retries. Do not pass Prisma models, user-submitted policy definitions or arbitrary booking status. Zod validates runtime values and rejects extra fields.

The transaction claims a persisted operation/key pair, locks the room type and ordered inventory/rate rows, then counts active allocations in a separate fresh statement. It rechecks publication, capacity, every night, stop-sell, blocked stock, current hotel date, exact price and policy version. It commits the booking, price snapshots, all nightly allocations, creation event and completed idempotency result together. No network provider call occurs while holding these locks.

Matching retries return the same booking identity and a minimal acknowledgement with `bookingId`, `reference`, `status`, decimal-string `totalVnd` and `currency`. A different request digest with the same key returns `IDEMPOTENCY_CONFLICT`. Replays do not return contact details or guest-management credentials. Price and policy changes return review conflicts; failures leave no successful key or partial allocation. Recognized deadlock/serialization failures retry at most twice; lock and statement waits are bounded.

Real PostgreSQL tests synchronize two independent client pools behind an inventory lock to force concurrent final-room and duplicate-key attempts. They verify persisted counts, complete rollback on a sold-out night and an injected event-write failure, corrected retries, stop-sell, price/policy conflicts, invalid input, and updated availability. HTTP tests also cover creation, replay, conflicting payloads, final-room requests and safe body-parser errors. These run in one API process; two-process HTTP races and throughput benchmarks remain future verification. Guest verification, staff access, cancellation, distributed throttling and notification workers remain unimplemented; the booking feature is not release-ready.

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

Success and matching replay both return HTTP 201 with `{ "data": { "bookingId", "reference", "status", "totalVnd", "currency" } }` (field names shown schematically). `totalVnd` is a decimal string; the response uses `Cache-Control: no-store` and contains no guest contact details. The service result, not request fields, supplies the response. There is no booking lookup or cancellation endpoint, and the reference alone does not authorize management.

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

## Continuous integration

The GitHub Actions workflow in `.github/workflows/ci.yml` runs on pushes to any branch, pull requests targeting `main`, and manual dispatch. It uses Node.js 22.21.0 and installs dependencies with `npm ci` from the three committed lockfiles. The applications keep separate package installations; npm workspaces are not required for this workflow.

Four independent jobs check shared Prettier formatting, type-check and build Vue, validate the Prisma schema and build/test the backend, and validate Docker Compose with the example environment file. Backend integration tests use a disposable PostgreSQL 18.7 service and apply migrations to their own temporary database. CI does not read development credentials or modify the local database. The existing frontend build includes its type check; frontend tests and ESLint are not configured yet.

The workflow does not deploy anything. Its hosted execution must be verified after committing and pushing it to GitHub. Open the repository's **Actions** tab, select **CI**, then open a job and step to inspect its output. A local commit alone does not trigger GitHub Actions. If a pull request branch is pushed, both push and pull-request runs may appear.

Commit a coherent change after reviewing its diff and running relevant checks. Push commits to back them up on GitHub and trigger CI. Use `git log --oneline` for commit history and `git show <commit>` for the associated changes. Commit history and CI execution logs serve different purposes; neither records edits that were never committed.

## First implementation milestone

The database-backed list, responsive hotel home and room-detail pages, dated availability UI, and local booking-creation API are implemented. Checkout UI, authentication, secure retrieval and cancellation will follow in separate increments.

## Planning documents

- [Project rules](AGENTS.md) define the current stack and scope.
- [Business specification](docs/hotel-business-specification.md) defines the one-hotel, pay-at-hotel MVP and preserves the historical reference review.
- [System design](docs/system-design.md) defines Vue/Express boundaries, deployment direction and multi-instance verification.
- [Technology stack](docs/tech-stack.md) records current tooling and deferred services.
- [Database design](docs/database-design.md) defines the target ERD, allocation protocol, constraints, indexes and scaling verification gates.

The planning documents follow the current project rules. Catalogue/search, booking foundation and idempotency tables have migrations; creation is available through the local HTTP API. Authentication, retrieval, cancellation, notification and deployment remain planned. No measured throughput guarantee has been established.
