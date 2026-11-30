# Hotel Website Technology Stack

Version: 1.0  
Status: Recommended baseline  
Prepared: 26 November 2026  
Architecture: [System Design](system-design.md)  
Requirements: [Business Specification](hotel-business-specification.md)

## 1 Selected stack

Use TypeScript across the frontend and backend, Next.js for the guest website and staff portal, NestJS for business APIs and workers, and PostgreSQL for transactional data. Redis and BullMQ support asynchronous work. This combination fits the proposed single-hotel MVP while keeping inventory and payment decisions explicit and testable.

| Layer                      | Selection                                                 | Project purpose                                                                     |
| -------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Runtime                    | Node.js 24 LTS                                            | Consistent supported runtime for web, API, and worker                               |
| Language                   | TypeScript in strict mode                                 | Typed contracts and safer refactoring                                               |
| Workspace                  | pnpm workspaces                                           | One lockfile and coordinated application/package scripts                            |
| Frontend                   | Next.js App Router with React                             | Public SEO pages, room discovery, checkout, and staff interface                     |
| Styling                    | Tailwind CSS and shadcn/ui components                     | Custom luxury design with reusable controls                                         |
| Forms                      | React Hook Form and Zod                                   | Form state and client-side validation                                               |
| Server data in the browser | TanStack Query                                            | Staff data tables, booking status polling, and mutations                            |
| Backend                    | NestJS with its Express adapter                           | Modular application services, guards, validation, APIs, worker bootstrap            |
| API                        | REST and OpenAPI using NestJS Swagger                     | Explicit external contract and generated frontend client                            |
| Database                   | PostgreSQL 18                                             | Transactions, constraints, row locking, and reporting                               |
| Data access                | Prisma ORM and reviewed SQL migrations                    | Typed routine queries plus explicit SQL for locking and advanced constraints        |
| Queue and throttling       | Redis and BullMQ                                          | Retriable jobs and shared rate limits                                               |
| Staff identity             | Auth0 OIDC with mandatory MFA                             | Staff authentication with application-owned authorization                           |
| Guest identity             | Booking-scoped verification and opaque server sessions    | Account-free checkout and secure booking management                                 |
| Payments                   | Provider adapter, fake implementation, then VNPAY sandbox | Deterministic development followed by a Vietnam-oriented hosted payment integration |
| File storage               | S3-compatible adapter; MinIO locally, S3 in production    | Hotel photos, approved menus, and private documents                                 |
| Email                      | Mailpit locally; SES production adapter                   | Transactional emails and delivery monitoring                                        |
| Content management         | Structured content in PostgreSQL and custom staff screens | Property pages, offers, media, and publication workflow                             |
| Backend tests              | Jest, Supertest, real PostgreSQL test containers          | Domain behavior, HTTP contracts, and transaction races                              |
| Frontend tests             | Vitest and React Testing Library                          | Form and component behavior                                                         |
| End-to-end tests           | Playwright                                                | Complete guest and staff journeys                                                   |
| Logs and telemetry         | Pino JSON logs and OpenTelemetry instrumentation          | Correlation, latency, errors, and operational diagnosis                             |
| Packaging and CI           | Docker, Docker Compose, GitHub Actions                    | Reproducible local services, checks, and release images                             |
| Production reference       | ECS Fargate, ALB, RDS, managed Redis, S3, CloudFront, SES | Managed container deployment; budget and region remain to be selected               |

Node's official release table lists Node 24 as LTS. Pin the latest compatible patched release within that major when scaffolding. PostgreSQL 18 is an intentional supported-major baseline rather than a request to adopt every newest database release. [Node releases](https://nodejs.org/en/about/previous-releases), [PostgreSQL supported documentation](https://www.postgresql.org/docs/18/explicit-locking.html)

## 2 Why these choices fit this project

### Next.js frontend

The public site needs searchable room and property pages alongside interactive booking forms. Use server-rendered or revalidated public content, with client components for date selection, forms, and status polling. Staff pages use the same design system but their own layouts and permission-aware navigation. The App Router supports the server/client rendering model described in the [official Next.js documentation](https://nextjs.org/docs/app).

One Next.js application is enough for the first release. Keep public, checkout, and staff route groups separate without creating a second frontend deployment. NestJS owns business state changes; Next.js server functions must not duplicate booking logic or access the database directly.

### NestJS backend and PostgreSQL

NestJS provides a consistent structure for the reservation, inventory, payment, and enquiry modules. A dedicated API makes the same use cases available to the guest interface, staff interface, provider notifications, and future integrations.

PostgreSQL is selected because this system needs atomic changes across several nights, reservations, payment records, and audit events. Prisma handles routine persistence. Explicit row locks, partial unique indexes, and check constraints remain visible in reviewed SQL where required. Transaction API details depend on the selected Prisma major; verify them during scaffolding against the [Prisma transaction documentation](https://www.prisma.io/docs/orm/fundamentals/transactions).

### Redis and BullMQ

Use Redis for job transport and rate limiting. PostgreSQL remains the authority for inventory, sessions, payment events, and durable work intent. Queue loss must be recoverable from database records. NestJS documents its [BullMQ integration](https://docs.nestjs.com/techniques/queues); configure Redis durability and eviction behavior using [BullMQ production guidance](https://docs.bullmq.io/guide/going-to-production).

### Payment and authentication providers

VNPAY is the first proposed real payment adapter because the product targets VND transactions in Vietnam. Its documentation describes payment notifications, transaction queries, and refunds. The actual merchant contract, sandbox access, accepted payment methods, refund permissions, and operational limits must be verified before live use. The provider's wire amount convention is handled only inside the adapter; internal amounts remain whole VND. [VNPAY integration documentation](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html), [official downloads](https://sandbox.vnpayment.vn/apis/downloads/)

Auth0 handles staff authentication; PostgreSQL stores staff roles and sessions. Mandatory MFA is part of the application requirement, and the selected Auth0 plan must support the required factors. Guest reservation access uses application-managed verification rather than forcing guests to register. [Auth0 MFA documentation](https://auth0.com/docs/secure/multi-factor-authentication)

## 3 Repository structure

```text
HotelWebApp/
  apps/
    web/                   Next.js public, checkout, and staff screens
    backend/
      src/
        main.ts            API entry point
        worker.ts          Worker entry point using shared modules
        modules/
          identity/
          catalogue/
          content/
          inventory/
          pricing/
          reservations/
          payments/
          enquiries/
          notifications/
          reporting/
  packages/
    api-client/            Generated OpenAPI client
    ui/                    Shared visual primitives
    config/                TypeScript and lint configuration
  database/
    prisma/                Schema and versioned migrations
    seeds/                 Fictional property and test data
  infra/
    docker/                Application container definitions
    compose/               Local dependencies
  tests/
    e2e/                   Playwright journeys
    integration/           Database and provider scenarios
  docs/
```

Keep server domain types inside the backend unless they are deliberately published as API schemas. The frontend depends on the generated contract, not Prisma models. API and worker share one backend package so their business rules cannot drift through copied implementations.

## 4 Version and dependency policy

Node 24 and PostgreSQL 18 are the proposed major baselines. At scaffold time, select mutually compatible stable releases of Next.js, React, NestJS, Prisma, Redis, and BullMQ; verify their engine requirements and database compatibility, then pin exact resolved versions in the lockfile and container definitions. Do not use prerelease packages by default or leave production container tags at `latest`.

Use the same Node, database major, and migration set in development, CI, and production. Commit the pnpm lockfile. Dependency upgrades must pass booking concurrency, payment callback, and browser smoke tests. Framework version numbers beyond the stated baselines are intentionally unresolved until the workspace is initialized and compatibility can be checked together.

## 5 Alternatives and tradeoffs

| Alternative                          | Decision for this MVP                                                                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| All backend logic inside Next.js     | Keep NestJS because staff actions, payment events, workers, and future integrations share substantial domain workflows          |
| Spring Boot or ASP.NET Core          | Both remain viable; TypeScript is selected to keep one language across the project without assuming an existing Java or C# team |
| MongoDB as the primary store         | Prefer PostgreSQL for the proposed relational transactions and inventory locking model                                          |
| Microservices and Kafka              | Defer; one backend and a worker meet current boundaries with fewer distributed workflows                                        |
| Kubernetes                           | Defer; container services are sufficient for the initial deployment                                                             |
| Separate headless CMS                | Defer; the small structured property catalogue can live in the existing staff portal                                            |
| Elasticsearch                        | Defer; one hotel's catalogue and operational filters fit indexed PostgreSQL queries                                             |
| Stripe as the first payment provider | Reconsider if merchant eligibility, settlement requirements, or operating country change                                        |

The selected stack introduces a Redis service and a managed staff identity dependency. Their operational value is retries, shared throttling, and staff MFA. Revisit hosting and provider cost before production; no account, paid plan, infrastructure, or live merchant setup is authorized or required by this document.

## 6 Readiness before scaffolding

The architecture and stack are ready to guide implementation. The next concrete deliverable is a runnable workspace with web, API, worker, local PostgreSQL and Redis, database migrations, OpenAPI generation, and initial CI checks. Live merchant credentials, final hosting budget, production identity configuration, tax values, and licensed hotel content remain launch dependencies rather than reasons to block local development.
