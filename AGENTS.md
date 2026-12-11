# HotelWebApp Project Rules

These instructions apply to the entire repository. Follow explicit user instructions first. This project is a learning portfolio intended for internship applications in January 2027.

When a repository's documentation and its existing code disagree, follow the conventions used in the existing code, and in your final reply point out each inconsistency you found between the documentation and the code.

## 1 Working language and learning approach

- Explain work and technical decisions to the user in Vietnamese unless requested otherwise.
- Write source code, identifiers, comments, commit messages, API messages, and project documentation in English.
- Build in small, runnable increments. Briefly explain the purpose, request/data flow, and important decisions for each feature.
- Explain unfamiliar concepts when they first matter. Use concrete examples from this hotel project.
- Keep code understandable enough for the user to explain in an interview. Prefer explicit control flow over clever abstractions.
- Complete the requested increment and its relevant verification. Do not generate the entire application in one pass or expand into unrelated features.
- Do not require repeated confirmation for routine, reversible implementation choices within the requested scope.

## 2 Current technical baseline

| Area                              | Baseline                                                                                              |
| --------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Frontend                          | Vue 3, Composition API, Single-File Components, Vite, TypeScript                                      |
| Frontend routing and shared state | Vue Router and Pinia                                                                                  |
| Styling                           | Tailwind CSS                                                                                          |
| Backend                           | Node.js and Express.js with TypeScript                                                                |
| Database                          | PostgreSQL                                                                                            |
| Data access                       | Prisma, versioned migrations, explicit SQL where transaction locking requires it                      |
| Validation                        | Zod at API input boundaries                                                                           |
| Authentication                    | Short-lived JWT access tokens and rotating opaque refresh tokens; hashed refresh tokens in PostgreSQL |
| Tests                             | Node.js test runner; real HTTP/PostgreSQL integration tests; client/session tests                     |
| Package manager                   | npm; commit package-lock.json files                                                                   |
| Local database                    | Docker Compose                                                                                        |

Use TypeScript strict mode. Select compatible stable package releases when scaffolding and pin the resolved versions with lockfiles. Do not install dependencies or provision services merely to write planning documents.

Next.js, React, NestJS, React Hook Form, and shadcn/ui are not part of this baseline. Do not introduce them through old plans or copied examples. Do not introduce Nuxt, an external identity provider, a different database, or a different package manager without discussing the material change with the user.

The documents in `docs/hotel-business-specification.md`, `docs/system-design.md`, `docs/tech-stack.md`, and `docs/database-design.md` follow this baseline. They distinguish existing implementation from planned booking, identity, cancellation and notification work. The historical hotel reference review does not expand MVP scope. Implement the design in small requested increments rather than generating every planned table or service at once.

## 3 Expanded system scope and original foundation

On December 10, 2026, the user explicitly expanded the project beyond the initial
MVP to a full system for one hotel. The expanded delivery roadmap includes guest
accounts, guest/staff chat, RAG assistance and conversational booking, physical
rooms and assignment, check-in/out and no-show, housekeeping, rate plans and
promotions, billing/payment adapters, reporting and audit history. Implement these
as coherent, runnable modules with verification, not as one untested scaffold.
The original foundation below describes current behavior; later-work labels do
not prohibit the now-authorized expansion. Planned modules must not be described
as implemented. Provider selection and real paid/payment activation still require
their own concrete configuration and authorization.

The user deferred AI/RAG on December 10, 2026 to prioritize hotel operations.
The physical-room directory is implemented with ADMIN writes, staff reads and
versioned edits. Assignment/moves, check-in/out (including early departure) and
no-show are implemented with versioned, idempotent staff actions and PostgreSQL
room-night overlap constraints. Staff date changes now use live requoting, explicit
guest-acceptance attestation, atomic capacity reallocation and immutable agreement
history. Housekeeping, guest accounts and in-house extensions remain further work.
Directory status changes do not alter nightly sales inventory.

Deliver one hotel with English UI, VND pricing, and one room per booking.

- Guest: browse room types, view room details, search by stay dates and occupancy, book with payment at the hotel, securely retrieve a booking, and cancel when policy allows.
- Admin: sign in, manage room types, daily rates and inventory, and manage bookings.
- Engineering outcomes: validation, authorization, clear errors, safe inventory transactions, meaningful tests, responsive pages, documented setup, and a working demo.
- Distinguish a room type from a physical room. The first release sells room-type inventory and does not assign physical room numbers.
- Guest accounts, physical-room operations, chat/RAG and payment adapters are part of the expanded roadmap. Multiple properties, dining/spa reservation engines and event sales are outside the current one-hotel scope unless separately requested.
- Redis/BullMQ email jobs are a follow-up after the core booking flow works. CDN configuration belongs to deployment and media delivery work.
- Do not add microservices, Kubernetes, Kafka, Elasticsearch, or a separate CMS to the MVP.

## 4 Repository and code organization

Use this initial layout when implementation is requested:

```text
frontend/                 Vue application
backend/                  Express application
  prisma/                 Prisma schema, migrations, and seed data
  src/
    modules/              Feature modules
    middleware/           Shared HTTP middleware
    config/               Validated environment configuration
    shared/               Small, genuinely shared utilities and errors
docs/                     English specifications and learning documentation
infra/                    Local service and deployment configuration
```

- Start with `room-types`, then introduce other feature modules as they are needed.
- Within a backend module, separate routes, input schemas, controllers, and services when those responsibilities exist. Controllers handle HTTP; services own business decisions and transaction boundaries.
- Keep Prisma/database access out of controllers. Add a focused data-access component only when it improves clarity; do not wrap every Prisma call in a generic repository.
- Use a shared Prisma client per process. Do not create a database connection pool for each request.
- Use Vue `<script setup lang="ts">` and Composition API. Keep components focused; use composables for reusable behavior and a dedicated API client for HTTP calls.
- Use local component state by default. Use Pinia for shared session or cross-page state rather than storing every API response globally.
- Avoid `any`, unchecked type assertions, duplicated business rules, and speculative abstractions. Validate untrusted values instead of assuming TypeScript types protect runtime input.
- Keep framework objects out of pure pricing and policy functions so those functions can be tested directly.
- Use the root `.prettierrc.json` as the shared formatting configuration for frontend, backend, and documentation. Use four spaces, single quotes in JavaScript/TypeScript, semicolons, spaces inside nonempty object/import braces, and LF line endings. Run root `npm run format:check` for formatting verification; use `npm run format` to apply formatting. Do not create conflicting per-application Prettier configurations.

## 5 API conventions

- Prefix application endpoints with `/api/v1`.
- Use plural resource names such as `/api/v1/room-types` and `/api/v1/bookings`.
- Validate bodies, query strings, and route parameters on the backend. Frontend validation is additional user feedback, not an authorization or business control.
- Return intentional status codes and a consistent error object containing `code`, `message`, optional `fieldErrors`, and `requestId`.
- Centralize error handling. Do not expose stack traces, raw SQL errors, or secrets in responses.
- Recalculate prices on the backend. Never trust submitted prices, totals, role names, or booking statuses.
- Use explicit business actions for confirmation and cancellation. Do not allow arbitrary booking-state updates through generic CRUD.
- Document implemented endpoints and examples as they are delivered. Do not claim an endpoint exists before it works.

## 6 Booking and data invariants

- Treat a stay as arrival inclusive and departure exclusive. Departure must be after arrival. Validate dates in the property's `Asia/Ho_Chi_Minh` timezone.
- Store hotel nights as dates and event timestamps as UTC instants. Do not infer hotel dates from the deployment server's local timezone.
- A room type must have enough inventory and an eligible rate for every occupied night, with occupancy rules satisfied.
- PostgreSQL is the source of truth for inventory. Different rate plans for one room type share its inventory pool.
- Creating a booking must atomically validate capacity and allocate every requested night. Use database row locks or an equivalently justified concurrency strategy. A prior availability search alone cannot guarantee a booking.
- All inventory-changing paths must use the same transaction and locking protocol, including admin actions and cancellation. Acquire nightly locks in a stable order.
- Prevent duplicate booking submissions with a persisted idempotency key and request digest. Repeated submissions must not allocate inventory twice.
- Release inventory once when cancellation is committed. Reject invalid state transitions and retain booking history.
- Preserve the accepted price and cancellation-policy snapshot; later admin edits must not silently change existing agreements.
- Represent VND amounts as exact whole units. Use exact arithmetic for taxes and percentages, with explicit rounding; do not use binary floating-point arithmetic for financial calculations.
- Use foreign keys, unique constraints, checks, and migrations. Never run a destructive schema reset against non-disposable data.
- Use fictional seed guests and hotel data. Do not copy reference-hotel branding, copyrighted photos, or commercial policies as production defaults.

Do not add checkout holds merely because the old architecture contains them. Immediate pay-at-hotel confirmation can use a single atomic transaction. If timed holds are introduced for an explicitly requested flow, store expiry in PostgreSQL and enforce it using server/database time; queue timing must not decide whether inventory remains held.

## 7 Security and privacy

- Enforce staff authentication and permissions on the server for every protected operation. Hiding Vue buttons is not authorization.
- Use a maintained password-hashing implementation for locally managed staff credentials; never store plaintext passwords or invent a hashing scheme.
- Use short-lived JWT access tokens with explicit algorithm, issuer, audience, and expiry validation. Keep access tokens in web application memory and send them through the Authorization Bearer header; do not store authentication credentials in localStorage.
- Use random opaque refresh tokens with rotation and reuse detection. Store only their hashes and token-family lifecycle in PostgreSQL. Revoke refresh access on logout; document that issued access tokens may remain usable until expiry unless an immediate-revocation check is implemented.
- On the web, deliver refresh tokens through HttpOnly cookies with production HTTPS/Secure settings, appropriate SameSite policy, a narrow path, and CSRF/origin defenses for cookie-authenticated endpoints. On a future native mobile client, use the operating system's secure credential storage instead of browser storage.
- Keep staff roles and account status authoritative on the backend. Define how disabled accounts and permission changes affect already-issued tokens before releasing protected admin actions. Redis is not required for refresh-token storage.
- Do not allow a booking reference alone to expose guest information or authorize cancellation. Implement booking-scoped verification before public booking management is released.
- Validate environment variables at startup. Commit `.env.example` with placeholders; never commit real `.env` files, credentials, tokens, or database dumps containing private data.
- Apply input size limits, route-specific throttling, and safe upload checks where needed. Use a narrow CORS allowlist if frontend and API use different origins.
- Redact personal data, credentials, cookies, and verification tokens from logs and analytics.
- Do not configure real payments, create paid infrastructure, deploy publicly, or send messages to real guests unless requested within the current task.

## 8 Background jobs and CDN

- Introduce BullMQ and Redis only with a concrete asynchronous feature, initially confirmation/cancellation email.
- Save durable task intent with the booking transaction before publishing a job. Jobs must tolerate retries and duplicate delivery; a failed email must not roll back a confirmed booking.
- Keep payloads limited to internal identifiers. Resolve private data inside the worker.
- Keep inventory correctness and booking confirmation in PostgreSQL transactions, not Redis locks or queue ordering.
- CDN-cache approved public images and versioned frontend assets. Do not publicly cache booking details, private guest data, admin responses, or checkout state.
- Use existing CDN/object-storage services rather than building a CDN. Select the provider during deployment planning.

## 9 Verification and completion

- Add tests for meaningful behavior introduced by the increment: business calculations, request validation, authorization boundaries, state transitions, and regressions.
- Use a real isolated PostgreSQL database for inventory races and transactional rollback tests; mocks cannot prove concurrency safety.
- Verify at least the final-room race, a multi-night availability failure, duplicate submission, cancellation release, and unauthorized booking access before calling the booking feature complete.
- Run the available checks appropriate to the change: type checks, lint, focused tests, builds, and browser checks where relevant. Do not invent command names before scripts exist.
- Do not write tests that merely repeat framework behavior, snapshot arbitrary markup, or verify documentation wording.
- A feature is complete when its intended flow works, important failure cases are handled, relevant checks pass, and setup/API documentation reflects the implementation.
- Report what changed, how the feature works, what was verified, and any actual limitation. Distinguish proposed, implemented, and verified behavior.
- Never claim deployment, successful tests, reliable payment handling, or security guarantees without evidence.

## 10 Change discipline

- Maintain `docs/roadmap.md` at the start/end of each increment, including concrete blockers and verification limits. Keep the three primary documents, `docs/openapi.json` and `docs/api-contract.md` aligned when behavior changes. Run `npm run docs:check -- --self-test` for API/screen changes; the static coverage gate does not replace behavior tests.

- Inspect the affected files and applicable instructions before editing. Preserve unrelated user work.
- Keep each increment limited to the requested objective. Explain material stack or architecture changes before adopting them.
- Prefer existing project tools over adding a dependency for a small task. Keep comments focused on non-obvious reasons and invariants.
- Do not commit, push, delete data, or rewrite Git history unless the user requests it. Routine local edits and relevant checks do not require an extra approval step.
- Do not delegate to sub-agents unless the user explicitly requests delegation or applicable instructions require it.
- The catalogue, dated availability, guest checkout/booking creation, staff identity/session UI, CI, ADMIN catalogue/calendar management, staff booking reads and shared staff/guest cancellation are implemented. Guest email verification and the Vue management page are enabled on Render; the user confirmed production inbox receipt, verification and booking reads. Production cancellation still needs a disposable-booking check. PostgreSQL notification intent, local workers, manual Resend delivery and automatic verification processing are implemented. Automatic confirmation/cancellation processing and the staff daily dashboard are implemented and tested; live ordinary sending and dashboard browser visuals remain unverified. Guest/staff conversation persistence, widget/inbox UI and retry-safe append/closure are implemented behind CHAT_ENABLED; AI/RAG and conversational booking remain planned. Other lifecycle actions and provider webhooks follow the expanded roadmap. Follow the aligned planning documents for subsequent increments.
