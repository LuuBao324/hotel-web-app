# Serein Saigon

Serein Saigon is a full-stack booking and hotel operations system for a fictional boutique hotel. Guests can reserve multiple rooms in one stay. Staff use a separate workspace to manage arrivals, room assignments, service requests and payments.

[Live demo](https://serein-hotel.onrender.com/) · [Architecture](docs/system-design.md) · [API contract](docs/api-contract.md) · [Roadmap](docs/roadmap.md)

## Run locally

Start Docker Desktop. From the repository root, create the local configuration if it is missing. Keep an existing configuration if your database is already initialized.

```powershell
if (!(Test-Path infra/compose/.env)) {
    Copy-Item infra/compose/.env.example infra/compose/.env
}
```

Set a URL-safe `POSTGRES_PASSWORD` and a random `STAFF_JWT_SECRET` of at least 64 characters in `infra/compose/.env`. Then start the app and seed fictional room types, rates and inventory for the next 90 hotel dates.

```sh
docker compose --env-file infra/compose/.env -f infra/compose/compose.yaml up --build -d --wait
docker compose --env-file infra/compose/.env -f infra/compose/compose.yaml run --rm --build seed
```

Open the [guest website](http://127.0.0.1:8080/) or the [staff sign-in](http://127.0.0.1:8080/staff/login). The backend applies database migrations on startup. Changing `APP_PORT` changes both local URLs.

## Try the booking flow

1. **Book as a guest.** Choose a future stay within the seeded dates, enter the number of rooms, adults and children, and select a room type for each room. Review the cart, enter a fictional guest's contact details and choose **Pay at the hotel**. Keep the confirmation reference.
2. **Operate the stay as staff.** Provision a local ADMIN or RECEPTIONIST account, sign in, and search for that reference in **Reservations**. An ADMIN can add a physical room in **Physical rooms** so staff can assign it to the booked room. Check-in and checkout follow the reservation dates. [Create a local staff account](docs/deployment.md#create-a-local-staff-account)
3. **Add a hotel service.** As ADMIN, create and publish a service in **Hotel Services**. In a reservation's **Services** tab, add the service and choose a date. The request appears in **Service requests**, where staff can filter by date, status and department. Staff can post a fulfilled paid service to the reservation balance.
4. **View your reservations.** Sign in to see current, past and cancelled stays in **My reservations**. When enabled, email verification can also recover a booking. Private stay details include staff-added services, their status and any posted charges. [Guest access and local provider setup](docs/guest-booking-flow.md)

Pay-at-hotel works with the basic local setup. VNPAY Sandbox, Google sign-in and external email delivery require their respective provider configuration. [Payment guide](docs/payments.md) · [Deployment guide](docs/deployment.md)

## How the system works

- **Frontend and API.** Vue 3, TypeScript, Vite and Pinia power the guest site and staff workspace. Express owns the REST API and business rules. Nginx proxies requests in local Compose. The Render image serves Vue and Express on one HTTPS origin.
- **Availability and booking.** Redis caches dated room searches for up to 10 seconds. Checkout rechecks rates and locks inventory in PostgreSQL before creating a booking, its nightly price snapshots and notification intent in one transaction. An idempotency key protects retried submissions.
- **Operations.** The PMS handles physical rooms, walk-in reservations, stay changes, payment records, service capacity and staff chat. PostgreSQL stores pending notification work for the email worker. VNPAY checkout uses a signed server callback to confirm sandbox payment.

[Architecture diagram](docs/system-architecture.html) · [System design](docs/system-design.md) · [OpenAPI](docs/openapi.json)

## Repository layout

```text
frontend/               Vue screens, components, API clients and tests
backend/src/modules/    Express API modules and business rules
backend/prisma/         Prisma schema, PostgreSQL migrations and seeds
backend/tests/          HTTP and PostgreSQL integration tests
infra/compose/          Local Nginx, Express, PostgreSQL, Redis and k6
docs/                   Architecture, data model, API contract and guides
.github/workflows/      Formatting, audits, tests and Docker smoke checks
```

## Database ERD

The diagram shows how a multi-room reservation connects to the room calendar, payments and hotel services. Each booking night stores its accepted price and references the inventory row for that room type and date.

```mermaid
erDiagram
    room_types ||--o{ room_inventory_days : supplies
    room_types ||--o{ room_daily_rates : prices
    room_types ||--o{ booking_rooms : booked_as
    bookings ||--|{ booking_rooms : contains
    booking_rooms ||--|{ booking_nights : spans
    room_inventory_days ||--o{ booking_nights : allocates
    bookings ||--o{ booking_payments : records
    bookings ||--o{ booking_service_requests : requests
    hotel_services ||--o{ booking_service_requests : supplies

    bookings {
        uuid id PK
        string reference UK
    }
    booking_rooms {
        uuid id PK
        uuid booking_id FK
        int position
        int room_type_id FK
    }
    booking_nights {
        uuid booking_id PK, FK
        date stay_date PK, FK
        int room_position PK, FK
        int room_type_id FK
        int price_vnd
    }
    room_inventory_days {
        int room_type_id PK, FK
        date stay_date PK
        int allotment
    }
    booking_service_requests {
        uuid id PK
        uuid booking_id FK
        int service_id FK
        date service_date
    }
```

Multiple PK markers on a table form one composite key. [Detailed ERD and foreign keys](docs/database-design.md#11-booking-and-operations-erd) · [Current Prisma schema](backend/prisma/schema.prisma)

## Development and checks

```sh
npm ci
npm --prefix frontend ci
npm --prefix frontend test
npm --prefix frontend run build
npm run docs:check -- --self-test
```

Backend tests require a local PostgreSQL connection with permission to create disposable test databases. With the local database configured, run `npm --prefix backend ci`, `npm --prefix backend test` and `npm --prefix backend run build`. [Hot reload and test setup](docs/deployment.md#hot-reload-with-vite-and-express)
