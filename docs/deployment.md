# Demo deployment

Deploy the Vue and Express applications as one Docker-backed Render web service,
with PostgreSQL hosted on Neon. Express serves `frontend/dist` and `/api/v1` on
the same HTTPS origin. No frontend API URL or cross-origin cookie configuration
is required. This is a portfolio demo deployment, not a production availability
commitment.

## Hosting and delivery

- [Render Free](https://render.com/docs/free) web services sleep after 15 minutes
  without inbound traffic. The first visit after sleeping can take longer.
- [Neon Free](https://neon.com/pricing) provides PostgreSQL with usage limits and
  automatic suspension when idle. Check current quotas before creating a project.
- The root `render.yaml` selects the free plan. No paid worker, custom
  domain, object storage or CDN configuration is needed for this increment.
- Render's filesystem is ephemeral. PostgreSQL holds bookings, inventory,
  sessions, rate-limit counters and notification intent. Do not save uploads,
  mailbox files or database backups on the service filesystem.

## Local container preview

The local services and environment file live together in `infra/compose`.
Keep the existing PostgreSQL credentials in `infra/compose/.env`. For a fresh
checkout, copy `infra/compose/.env.example` there and set a URL-safe database
password and a random JWT secret of at least 64 characters. Existing installations
should add `STAFF_JWT_SECRET` if it is missing. From the repository root, run:

```sh
docker compose --env-file infra/compose/.env -f infra/compose/compose.yaml up --build -d --wait
```

Open http://127.0.0.1:8080. The frontend image serves Vue with Nginx and proxies
`/api` and `/socket.io` to the backend image. The backend applies migrations on
startup and its port stays inside Compose. The same PostgreSQL service and `hotelwebapp_postgres_data` volume serve both
preview and hot reload. Append `postgres` to the Compose `up` command to start
only the database for host-run development.
PostgreSQL stays available on loopback port 5433 for host-run development.

If the old `serein-docker` project is still running, stop its app and PostgreSQL
containers before starting the split stack. Keep its volume for any data that
was written there. The split stack uses the original development database and
does not merge records from the old preview volume.

To populate a fresh database with fictional rooms and dated inventory, use:

```sh
docker compose --env-file infra/compose/.env -f infra/compose/compose.yaml run --rm --build seed
```

Stop only the preview app with
`docker compose --env-file infra/compose/.env -f infra/compose/compose.yaml stop frontend backend`
to keep the shared database available. Guest email verification and external
delivery remain disabled in this preview. Render uses the root Dockerfile to
serve both applications from its single web service.

To benchmark availability on the running local stack, run:

```sh
docker compose --env-file infra/compose/.env -f infra/compose/compose.yaml run --rm k6
```

k6 sends 100 read requests per second for 30 seconds through Nginx to Express.
The setup check requires at least one available room for the next three nights.
Seed an empty local catalogue first. The benchmark checks for p95 below 200 ms,
under 1% HTTP errors, valid room results and zero dropped iterations. It targets
the Compose frontend hostname. The benchmark measures one local read endpoint.
The tool is opt-in.

### Hot reload with Vite and Express

Start only the Compose database using the `up -d --wait postgres` arguments
with the same Compose file and environment file above. Copy
`backend/.env.example` to `backend/.env` if it is missing. Set `DATABASE_URL`
to match the Compose database credentials and loopback port (5433 by default),
set a random `STAFF_JWT_SECRET` of at least 64 characters, and use
`WEB_ORIGIN=http://127.0.0.1:5173`.

From `backend/`, run `npm ci`, `npm run db:generate`, `npm run db:migrate`,
`npm run db:seed`, and `npm run dev`. In a second terminal under `frontend/`,
run `npm ci` and `npm run dev`. Open http://127.0.0.1:5173. Vite proxies
`/api` and `/socket.io` to Express on port 3000.

### Availability cache

Use the [availability query profiler](availability-query-profiling.md) to inspect PostgreSQL execution during a cache miss.

The full local Compose stack starts a disposable Redis service. For a
host-run backend, start Compose Redis and set
`AVAILABILITY_REDIS_URL=redis://127.0.0.1:6379` in `backend/.env`.
If you set `REDIS_PORT` in the Compose environment, use that port in the URL.

The Render Blueprint defines a Free private Key Value instance in Singapore and injects its internal URL. For a standalone web service, set `AVAILABILITY_REDIS_URL` after provisioning a
private or TLS-enabled Redis endpoint. Redis uses a 10-second TTL for dated
availability and falls back to PostgreSQL when disabled or unavailable. Search
responses keep their HTTP `no-store` header. To run the focused checks against a
local Redis instance, set `TEST_AVAILABILITY_REDIS_URL` to its loopback URL and run
`node --import tsx --test tests/integration/availability-cache.test.ts` from `backend/`.

### Create a local staff account

Install backend dependencies with `npm ci` and set up `backend/.env` with the
loopback Compose database URL and JWT secret as described in the hot-reload steps.
Set `STAFF_CREATE_EMAIL`, `STAFF_CREATE_PASSWORD` (12–128 characters), and
`STAFF_CREATE_ROLE=ADMIN` in that ignored file, then run `npm run db:generate`
and `npm run staff:create` from `backend/`. Remove the staff creation values
from the file after provisioning the account.

## 1. Create the database

1. Sign in to Neon and create a **Free** project dedicated to this demo.
2. Select a region close to the Render service (Singapore where available).
3. Copy the **direct/unpooled** PostgreSQL connection string from Connect.
   Keep the supplied TLS parameters. The existing application uses a pool of five
   connections; this initial single-instance demo does not require a pooler.
4. Keep the connection string private. Do not paste it into chat, commit it or
   reuse the local development database as the public database.

## 2. Create the web service

Push the deployment files to `main`, then sign in to Render, connect the GitHub
repository and create a **Blueprint** from its root `render.yaml`. Review that the
service plan is **Free** before applying it. Keep the repository root as the
working directory. The root Dockerfile installs each lockfile and builds Vue and
Express, then copies the build outputs and backend dependencies into the runtime
image. For the existing service, confirm the Render runtime is Docker, the source
is still Git, and the existing environment values are retained when switching
runtime. The older Node build script remains available for rollback.

Render prompts for two private environment variables:

| Variable           | Value                                                                     |
| ------------------ | ------------------------------------------------------------------------- |
| `DATABASE_URL`     | The Neon direct connection string, including its TLS parameters           |
| `STAFF_JWT_SECRET` | A new random secret of at least 64 characters, different from development |

Generate the JWT secret locally with Node, then paste it only into Render's
environment settings. Never send its output to another person:

```sh
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
```

The Blueprint sets production mode, static frontend serving, one trusted proxy
hop and 20 booking POST attempts per client IP per 15 minutes. Forwarded headers
must be overwritten by the hosting proxy; do not expose this configuration on a
server that can also be reached directly. Local development trusts no proxies.
Counters are shared in PostgreSQL, with HMAC keys rather than raw IP addresses.
Staff authentication retains its separate existing limits. Successful bookings
and repeated idempotent submissions also consume this abuse-prevention budget.

`WEB_ORIGIN` defaults to Render's trusted `RENDER_EXTERNAL_URL` environment
variable. When adding a custom domain, explicitly set `WEB_ORIGIN` to its exact
HTTPS origin without a trailing slash and use that domain for staff sessions.
Do not derive the allowed origin from a request header.

The image command applies versioned migrations before starting Express. It never
runs a schema reset or seeds automatically. A migration failure prevents startup.
Keep subsequent migrations compatible with the previous application version,
because it can still be serving requests while a replacement instance starts.
Render [auto-deploys after CI passes](https://render.com/docs/blueprint-spec#autodeploytrigger)
on `main`; review the initial deployment logs separately.

## 3. Initialize fictional data and staff

Once migrations have completed, create a private `backend/.env.deploy` file on
your computer. This filename is ignored by Git. Populate it with `DATABASE_URL`
and `STAFF_JWT_SECRET` from the deployment settings. Keep the existing `.env`
unchanged. Do not upload either file.

From `backend/`, run these commands using Node 22.21.0 or a compatible version:

```sh
node --env-file=.env.deploy --import tsx prisma/seeds/room-types.ts
node --env-file=.env.deploy --import tsx scripts/create-staff.ts
```

Before the staff command, add `STAFF_CREATE_EMAIL`, `STAFF_CREATE_PASSWORD`
(12–128 characters) and `STAFF_CREATE_ROLE=ADMIN` to the private `.env.deploy`
file. Remove these three provisioning values after the account is created.
The seed inserts fictional room types and dated rates/inventory without
overwriting existing records. These commands intentionally write to the public
demo database; check the target in your private file first. Do not run integration
tests against that database. The test runner is restricted to disposable local
databases.

## 4. Verify the deployed instance

- Open the assigned `https://...onrender.com` URL and a room detail page.
- Refresh a nested Vue route directly; it should load the application.
- Request `/api/v1/health`; expect JSON with status `Ok`.
- Request `/api/v1/does-not-exist`; expect a JSON 404, not the Vue HTML page.
- Search dates covered by the seed and create a fictional guest booking.
- Sign in as staff, inspect the booking and test a policy-eligible cancellation.
  Verify that availability returns after cancellation.
- Confirm that the refresh cookie has `HttpOnly` and `Secure`, and staff sessions
  recover after a page refresh. Authentication credentials must not be in localStorage.
- Verify the hosting proxy's client-IP forwarding before treating the limits as
  per-visitor isolation: two different client IPs should have independent budgets,
  and changing a forged `X-Forwarded-For` prefix must not bypass a blocked budget.
  One trusted hop is the initial configuration, not proof of the live proxy topology.
- Confirm GitHub CI passes and a subsequent `main` push triggers a Render deploy.

These are deployment checks to perform after accounts and secrets are configured;
they are not a claim that a public instance has already passed them.

## Current boundaries

The Render Blueprint enables human messaging through `CHAT_ENABLED=true`.
On a standalone Render web service, set the same variable under Environment and
deploy the service. Apply the conversation migrations before serving chat.
The guest widget and staff inbox use PostgreSQL, authenticated Socket.IO hints
and fallback reads. Human chat runs independently of the AI assistant settings.
Check `GET /api/v1/conversations/status` for `data.enabled`, then verify both sides
with a disposable conversation.

`NOTIFICATION_CHANNEL=LOCAL` preserves ordinary notification intent in the PostgreSQL
outbox. Guest management and automatic verification require explicit activation;
the demo has now been activated through the Render environment settings.
The local mailbox worker is for development and cannot run in production mode.
Resend delivery remains a separate, explicitly configured worker step; an API key
alone does not enable automatic delivery.

Guest verification, retrieval/cancellation and automatic Resend verification
processing are enabled on Render. A live request created durable intent, which
the production worker processed with a persisted provider acceptance receipt.
The user confirmed production inbox receipt, token exchange and booking reads
on December 10, 2026. Production cancellation still requires a disposable-booking
check. The full local flow was confirmed during development.
The booking reference alone does not grant access to guest data. Staff workflows
remain protected by the existing backend authentication and permissions.

Render currently runs one application instance. Stateless HTTP handling and
PostgreSQL inventory transactions support later application replicas, but the
free service has not been load-tested or demonstrated to provide high availability.
Upgrade compute or split asset delivery only when actual traffic justifies it.

## Enable guest management after deploy

First deploy the code with both guest flags disabled. The existing start command
runs pending non-destructive migrations before starting Express. Do not use
`migrate reset`, seed production automatically or connect local preview workers
to Neon.

Configure these variables in Render's environment settings, keeping secrets out
of Git and chat:

```dotenv
GUEST_VERIFICATION_ENABLED=true
GUEST_VERIFICATION_CHANNEL=RESEND
GUEST_VERIFICATION_WORKER_ENABLED=true
GUEST_VERIFICATION_SECRET=replace-with-a-new-random-secret-at-least-64-characters
RESEND_API_KEY=replace-with-your-private-provider-key
RESEND_FROM_EMAIL=replace-with-your-verified-sender-email
```

Keep `WEB_ORIGIN` equal to the exact public HTTPS origin with no trailing slash.
If omitted, Render's `RENDER_EXTERNAL_URL` supplies it. Use the same guest secret
across replicas and deployments; rotating it invalidates pending verification
links. Do not reuse the staff JWT secret. Both activation flags use `sync: false`
so later Blueprint syncs preserve their dashboard values. For a new Blueprint,
enter `false` for both prompts until configuration is ready. The application
also defaults both flags to false if absent. Existing services are not prompted
again; configure new variables directly in the dashboard. See the
[Blueprint environment-variable reference](https://render.com/docs/blueprint-spec).

The test sender `onboarding@resend.dev` is restricted to the account's own email.
Use a verified sender domain before sending to other guests; see
[Resend's domain guidance](https://resend.com/docs/dashboard/domains/introduction).
An API key passing local validation does not prove sender authorization or
available quota.

Save the settings together and redeploy. Startup rejects enabled production
verification without its RESEND worker, HTTPS, secret or valid provider settings.
The verification processor runs inside the web process. Ordinary booking
notifications have their own opt-in processor, described below. No extra paid
service is created.

After rollout, check `/api/v1/bookings/access/status` returns enabled, request
verification for your own test booking/email, and check inbox receipt, link origin,
explicit exchange, accepted agreement and unauthorized access rejection. Test
cancellation on a disposable booking. Never copy bearer links into logs or chat.
Resend acceptance is distinct from inbox delivery; webhooks are not implemented.

The in-process worker stops whenever the free web service sleeps or restarts.
Intent stays in PostgreSQL; restart resumes due work and rejects expired links.
If a link expires before processing, request a fresh one. This demo does not
guarantee continuous or timely delivery. Always-on processing requires a later
hosting decision; queue correctness does not depend on the process staying alive.

To disable the feature, set both ENABLED flags to false and restart. This hides
navigation and unmounts private guest routes; existing intent is retained. Do not
delete booking or grant data as a rollout workaround.

## Automatic confirmation and cancellation emails

The existing provider credentials can also serve ordinary booking notifications.
Enable their separate processor explicitly:

```dotenv
NOTIFICATION_CHANNEL=RESEND
NOTIFICATION_WORKER_ENABLED=true
```

Save together and redeploy. The channel is captured when each intent is created;
old LOCAL rows remain LOCAL and are never automatically converted or sent. The
worker processes pending RESEND rows, including earlier RESEND intent, so review
that queue before enabling. Both settings use `sync: false` in the Blueprint;
new services should start with LOCAL and false until sending is ready.

The processor shares the tested polling/shutdown lifecycle and Resend transport
with verification. Confirmation normally precedes cancellation. A confirmation
that has failed permanently no longer blocks the cancellation notice forever;
its failed record remains available for review. Manual retry cannot reopen an
older confirmation once cancellation intent exists; retry serializes with the
booking's cancellation transaction. Ordinary email failure does not undo booking
or cancellation. Provider idempotency and stored receipts handle uncertain sends.

Automatic ordinary notification delivery is tested with mocked HTTP. Live
confirmation/cancellation inbox delivery is not yet verified, and production
activation of this processor is a separate step. The verification processor
remains independently controlled by its existing flags.

For the realtime follow-up, keep `/socket.io/` on the same web service and preserve WebSocket upgrades through ingress. Vite handles this through its development proxy. Local socket tests do not verify Render ingress; perform a deployment-specific guest/staff smoke check before claiming live realtime. See [realtime chat](chat-realtime.md).

## VNPAY Sandbox follow-up

The payment migration and API/UI are implemented locally, not deployed by this
increment. Apply the versioned migration through the release process before
serving payment routes. Configure VNPAY_SANDBOX_ENABLED, VNPAY_TMN_CODE and
VNPAY_HASH_SECRET only on the backend. Register reachable HTTPS IPN/Return URLs
under WEB_ORIGIN; localhost is not reachable by the provider. The implementation
uses the fixed sandbox host and never books real online funds from sandbox
notifications. See [payments](payments.md). Real payments, provider refunds and
public activation require a separate explicit task; no invoice service is added.

## Enable the guest AI assistant

Create a Gemini key in [Google AI Studio](https://aistudio.google.com/apikey).
Add these values to the ignored `backend/.env` for host-run Express, or
`infra/compose/.env` for the Docker preview.

```dotenv
HOTEL_AI_ENABLED=true
HOTEL_AI_PROVIDER=gemini
HOTEL_AI_MODEL=gemini-3.1-flash-lite
GEMINI_API_KEY=<your Gemini API key>
```

Restart Express or rerun Compose with `up --build -d --wait`. Open the chat
widget to ask a question. When `CHAT_ENABLED=true`, the same chat forwards unresolved questions to the staff inbox.
Existing OpenAI setups can select `openai` with a compatible model and
`OPENAI_API_KEY`. The backend uses the key for the selected provider.

Try a cancellation question, then ask for a room using two future YYYY-MM-DD
dates and a count such as `2 guests`. The availability result links to the
regular booking UI. To activate on a hosted service, set the same variables in
its private environment after reviewing provider usage limits.

## Test an employee invitation with Docker

Run these commands from the checkout containing the employee activation change. Set the variable to your existing local Compose environment file. The backend applies migration `20261216000100_add_staff_activation` on startup. It adds nullable columns and an invitation-state constraint to `staff_users`. Existing password hashes, roles and sessions remain intact. Local Compose uses the file mailbox for activation emails.

```powershell
$composeEnv = 'infra/compose/.env'
docker compose --env-file $composeEnv -f infra/compose/compose.yaml up -d --build
```

1. Sign in as ADMIN. Open **Employees → Invite employee** and enter a fictional work email, a name, a role and your current staff password.
2. Save the displayed eight-character invitation code. The account appears as **Pending activation**. Reissuing to the same pending work email replaces both codes.
3. From the same PowerShell session, open the newest local message and check the recipient. The activation subject is **Activate your Serein staff account**.

```powershell
$mailbox = "/app/.local/staff-recovery-mailbox"
$message = docker compose --env-file $composeEnv -f infra/compose/compose.yaml exec -T backend ls -t $mailbox | Select-Object -First 1
if ($message) {
    docker compose --env-file $composeEnv -f infra/compose/compose.yaml exec -T backend cat "$mailbox/$($message.Trim())"
}
```

4. Sign out or open a private window. At **Staff sign in → Activate staff account**, enter the work email, the invitation code and the six-digit email code. Set a password with at least 12 characters, then sign in.
5. For a negative check, reissue before activating and try the older pair. Use the latest pair within 30 minutes.

For production, this feature shares the staff recovery email provider controlled by `STAFF_RECOVERY_EMAIL_ENABLED`, `NOTIFICATION_CHANNEL` and the Resend sender configuration. Successful activation verifies the mailbox for later password resets. Send real invitations only after confirming provider delivery on the intended deployment.

## Test the hotel services catalogue

Build and start local Compose from the updated checkout. The backend applies migration `20261216000300_add_hotel_service_catalogue` at startup. It creates an empty table and does not change prior bookings or payment totals.

1. As ADMIN, open **Staff → Services → New service**. Use a fictional item such as **Breakfast in the courtyard**, **175000** VND per guest, and a short description. Choose **Create draft**.
2. Open **Services** on the guest site. The draft should stay hidden. Back in the staff workspace, publish the service and refresh the guest page. The public catalogue shows the name, description, price and unit.
3. Edit the price, then hide the service. The guest list reflects both changes on its next load. A receptionist visiting the staff route returns to the workspace.

The catalogue helps guests review available options and contact the front desk. Adding services to a reservation and charging them through checkout remain separate increments.

## Test reservation service requests

Local Compose adds `booking_service_requests` on startup. Use a confirmed reservation arriving today and a published service. Open a reservation from the staff workspace, choose **Services**, select the service and today's date, then add a request. Check the estimate, schedule the request and mark it fulfilled. Choose **Post charge** and confirm the amount. In **Payments**, check the included service charge and the new balance. Refresh and verify the charge appears once. To test a correction, sign in as ADMIN, choose **Reverse charge**, enter a reason and confirm. Verify the original charge is marked reversed, the payable amount drops and any recorded collection is unchanged. If the booking is overpaid, **Payments** shows a credit. Record a refund separately only after money has actually been returned. Create another request to test cancellation before posting. The business date uses Asia/Ho_Chi_Minh.

## Test the daily service worklist

Start local Compose from the updated checkout. The migration adds a date and ID index to service requests. As an ADMIN or RECEPTIONIST, open **Service requests** in the staff navigation. Pick a hotel date and filter by status. **Open requests** lists Requested and Scheduled items. When a date contains more than 25 results, use **Load more requests**. Select the reservation reference to open its **Services** tab. To test rescheduling, use a stay that covers two hotel dates. Set a new service date under **Reschedule**, then check that the request moved to the new worklist date with its prior status and estimate.
