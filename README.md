# Serein Saigon

A full-stack booking and operations system for a fictional boutique hotel. Built with Vue 3, TypeScript, Express, Prisma, PostgreSQL, and Redis.

[Live demo](https://serein-hotel.onrender.com) · [Architecture](docs/system-design.md) · [API contract](docs/api-contract.md) · [Roadmap](docs/roadmap.md)

## Features

- **Guests** search dated availability, book a room, verify access by email, manage or cancel a stay, and chat with hotel staff.
- **Staff** manage daily operations, assign rooms, amend stays, check guests in and out, and record desk payments and refunds.
- **Administrators** manage the catalogue, rates, and inventory, and issue one-time staff recovery codes.
- **AI assistant** answers approved policy questions and looks up dated room availability when enabled.
- **Payments** support pay-at-hotel and optional VNPAY Sandbox checkout.

## Architecture

The Vue app and Express API share one origin on Render. Neon PostgreSQL stores bookings, inventory, sessions, chat, and email jobs. Redis can cache public dated searches for up to 10 seconds. Booking creation checks current prices and locks nightly inventory in PostgreSQL.

[Architecture diagram (standalone HTML)](docs/system-architecture.html) · [Context, containers, and modules](docs/system-design.md)

## Folder structure

```text
frontend/
  src/views/           Guest and staff screens
  src/components/      Shared UI and chat widget
  src/router/          Routes and navigation guards
  src/services/        API clients
  src/stores/          Pinia session state
backend/
  src/modules/        Availability, bookings, identity, rooms, payments, chat, and email
  prisma/schema.prisma Database models
  prisma/migrations/   Versioned PostgreSQL migrations
  tests/integration/   API and database tests
infra/compose/         Local Nginx, Express, PostgreSQL, Redis, and k6 setup
docs/                  Architecture, full ERD, OpenAPI, and operating guides
.github/workflows/     CI builds, tests, and Docker smoke checks
```

## Database ERD

The diagram shows the tables involved in searching and booking a room. A room type has dated supply and rates. Each booking night references the supply row for its room type and stay date and stores the agreed nightly price.

```mermaid
erDiagram
    room_types ||--o{ room_inventory_days : has
    room_types ||--o{ room_daily_rates : has
    room_types ||--o{ bookings : booked_as
    bookings ||--|{ booking_nights : includes
    room_inventory_days ||--o{ booking_nights : allocates
    bookings ||--o{ booking_payments : records

    room_types {
        int id PK
        string slug UK
    }
    room_inventory_days {
        int room_type_id PK, FK
        date stay_date PK
        int allotment
    }
    room_daily_rates {
        int room_type_id PK, FK
        date stay_date PK
        int price_per_night
    }
    bookings {
        uuid id PK
        int room_type_id FK
        string reference UK
    }
    booking_nights {
        uuid booking_id PK, FK
        int room_type_id FK
        date stay_date PK, FK
        int price_vnd
    }
    booking_payments {
        uuid id PK
        uuid booking_id FK
        bigint amount_vnd
    }
```

Multiple PK markers on one table indicate a single composite primary key. See the [complete ERD and foreign keys](docs/database-design.md#11-complete-system-erd) and [Prisma schema](backend/prisma/schema.prisma).

## Run locally

Start Docker. If `infra/compose/.env` is missing, copy `infra/compose/.env.example` to that path. Set a URL-safe database password and a random JWT secret of at least 64 characters.

```sh
docker compose --env-file infra/compose/.env -f infra/compose/compose.yaml up --build -d --wait
docker compose --env-file infra/compose/.env -f infra/compose/compose.yaml run --rm --build seed
```

Open [127.0.0.1:8080](http://127.0.0.1:8080). The seed command adds fictional room types, rates, and inventory.

## How to use

1. **Book a stay.** Search for dates and a guest count, choose a room, and complete pay-at-hotel checkout. Save the booking reference.
2. **Manage a booking.** On deployments with email verification enabled, open **Manage Booking**, enter the reference and booking email, and follow the verification link to view or cancel the stay.
3. **Run the staff dashboard.** Create a local staff account, then open [Staff Sign-In](http://127.0.0.1:8080/staff/login). Find the booking in **Bookings** to assign a physical room and manage the stay. An administrator can set up room numbers and maintain the nightly calendar.

[Local staff setup, hot reload, and deployment](docs/deployment.md#create-a-local-staff-account) · [Staff password recovery](docs/system-design.md#6-booking-correctness-and-security-boundaries) · [All project docs](docs/README.md)

For guest sign-in, checkout, local Google configuration and test stays, see [the guest booking guide](docs/guest-booking-flow.md).
