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
- The root `render.yaml` selects the free plan. No paid worker, Redis, custom
  domain, object storage or CDN configuration is needed for this increment.
- Render's filesystem is ephemeral. PostgreSQL holds bookings, inventory,
  sessions, rate-limit counters and notification intent. Do not save uploads,
  mailbox files or database backups on the service filesystem.

## Local container preview

With Docker Desktop or Docker Engine and Compose running, copy
`.env.docker.example` to `.env.docker`. Set a random URL-safe database password
and a separate random JWT secret of at least 64 characters in the copied file.
From the repository root, run:

```sh
docker compose --env-file .env.docker up --build -d --wait
docker compose --env-file .env.docker run --rm --build seed
```

Open http://127.0.0.1:8080. Compose rebuilds the app image when requested,
starts a separate PostgreSQL container, and waits for the app's health check.
The app applies migrations on startup. The optional seed command populates the
catalogue and 90 days of fictional stock and rates. Only the local app port is
published. The existing development Compose file and its database are separate.
The container preview leaves guest email verification and external delivery
disabled. Use `docker compose --env-file .env.docker down` to stop the preview
while preserving its data volume.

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

The conversation module is opt-in through `CHAT_ENABLED=true`. Apply the
conversation migration before enabling it. The guest widget and protected staff
inbox use PostgreSQL, authenticated Socket.IO hints and bounded fallback reads; no external model is called. Its code
and local verification do not constitute evidence of live chat operation on
Render. This flag uses `sync: false` so existing dashboard settings are preserved;
new services should start with false until the module has been checked.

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
