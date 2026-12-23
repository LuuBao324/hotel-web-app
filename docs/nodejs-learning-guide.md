# Learn Node.js with Serein Saigon

Start with the front-desk service worklist. It is a read-only route with real authentication, validation and PostgreSQL access. A guest can share their booking reference, and a staff member can find requests for that reference on the selected hotel date.

## Node.js concepts in this project

| Concept                       | What it does                                                                                                               | Where to learn it here                                                                                                                                                                                     |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js                       | Runs JavaScript on the server and provides HTTP, filesystem and crypto APIs.                                               | The HTTP server uses `createServer(app)` from `node:http`. [Server](../backend/src/server.ts)                                                                                                              |
| TypeScript and ES modules     | Compile-time types document contracts. `import` and `export` connect modules.                                              | The controller imports Express types and schema definitions. [Controller](../backend/src/modules/hotel-services/booking-services.controller.ts)                                                            |
| npm and scripts               | Install a locked dependency tree and define build, development and test commands.                                          | `npm ci` uses the lockfile. `npm run build` generates Prisma Client and compiles TypeScript. [Backend package](../backend/package.json)                                                                    |
| Express routes and middleware | Match an HTTP method and path and run shared checks before the handler.                                                    | The staff router checks the bearer token and role before the worklist executes. [Staff router](../backend/src/modules/bookings/staff-bookings.routes.ts)                                                   |
| Zod                           | Validate and normalize values that arrive at runtime.                                                                      | The reference schema trims whitespace, uppercases the input and verifies its format. [Staff booking schemas](../backend/src/modules/bookings/staff-bookings.schemas.ts)                                    |
| Promises and `async/await`    | Suspend the current async function while I/O completes. Other requests can run while the application waits for PostgreSQL. | The controller awaits the service, which awaits Prisma's `findMany`. [Service](../backend/src/modules/hotel-services/booking-services.service.ts)                                                          |
| Prisma and PostgreSQL         | Prisma builds queries from JavaScript objects. PostgreSQL stores reservation and service records.                          | The worklist matches a date and filters by the linked booking reference when present. [Prisma schema](../backend/prisma/schema.prisma)                                                                     |
| Transactions                  | Keep related writes atomic and coordinate concurrent requests.                                                             | Adding or moving a service can claim limited capacity. The write transaction locks the relevant rows before making the claim. [Service](../backend/src/modules/hotel-services/booking-services.service.ts) |
| HTTP tests                    | Check the real route, authorization and database behavior together.                                                        | The integration test checks invalid input, exact matching and pagination. [Integration checks](../backend/tests/integration/booking-operations.checks.ts)                                                  |

## Trace one request

1. Open **Staff -> Service requests**. Choose a date, enter a booking reference and apply the filters. Vue builds the query string and sends a GET request to `/api/v1/staff/bookings/service-worklist`. [Vue view](../frontend/src/views/admin/StaffServiceWorklistView.vue) and [API client](../frontend/src/services/booking-services.ts)
2. The Express router runs `requireStaff`. Without a valid staff session the request ends before the controller reads the filter. [Staff router](../backend/src/modules/bookings/staff-bookings.routes.ts)
3. The controller validates `req.query` and uses the hotel date when the date is omitted. A malformed reference returns HTTP 422. The normalized filter is passed to the service. [Controller](../backend/src/modules/hotel-services/booking-services.controller.ts)
4. The service filters the service requests through their linked booking. It selects only the fields the inbox needs and reads one extra row to determine whether another page exists. The frontend reuses the applied filter when it requests that next page. [Service](../backend/src/modules/hotel-services/booking-services.service.ts)
5. The controller serializes the result with `res.json`. The frontend validates the response and renders the matching rows. A valid reference with no matching requests returns an empty list.

## Write a small Node.js example

Run `node` in the terminal and paste these lines. `URL` and `URLSearchParams` are built in, so this example needs no npm packages.

```js
const request = new URL(
    'http://localhost/api/v1/staff/bookings/service-worklist?reference=h-0123456789abcdef01234567',
);
const reference = request.searchParams.get('reference');
const normalized = reference?.trim().toUpperCase();

console.log(normalized);
console.log(/^H-[0-9A-F]{24}$/.test(normalized ?? ''));
```

Expected output:

```text
H-0123456789ABCDEF01234567
true
```

Try changing the query to `?reference=invalid`, then remove the parameter. In the real application, Express provides `req.query` and Zod handles normalization and validation.

## Practice in VS Code

1. Open the controller and set a breakpoint at `validate(worklistQuery, req.query)`. Compare the raw query string, the parsed filter and the service input. Use a fictional booking or test database.
2. In the service, find `booking: { reference }`. Predict the result for an empty input, a lowercase valid reference and a different valid reference. Then check those cases in the browser.
3. Read the integration test and trace which assertion confirms that a second page belongs to the same reservation. Run `npm --prefix backend test` after configuring a disposable local PostgreSQL instance. [Local development](deployment.md#hot-reload-with-vite-and-express)
4. Read `lockService` and `assertCapacity` before following the service creation transaction. Explain what could happen if two receptionists both read the last available slot before either of them writes.

Try saying it aloud: ?Express checks who can access the worklist. Zod verifies the query. Prisma reads the matching records, and the service returns a capped page.?
