# Realtime Chat Contract

Updated: 11 December 2026. Implemented and tested locally, including two-tab browser
smoke checks; no Render deployment is claimed by this increment. Human chat remains behind
`CHAT_ENABLED`; AI/RAG is deferred.

## Transport and flow

Socket.IO server/client 4.8.4 use the same HTTP server as Express, with the default
`/socket.io/` transport path. Browser clients start with HTTP long-polling and
upgrade to WebSocket when available; `tryAllTransports` also permits trying
WebSocket if initial polling setup fails. Long-polling is an authenticated live
transport: a pending request waits for events, independently of the eight-second
HTTP reconciliation fallback. Vite
proxies this path with `ws: true`; production uses the web origin. No additional
port, Nginx, Redis, schema migration or external service is introduced.

```mermaid
sequenceDiagram
    participant Guest as Guest Vue
    participant API as Express service
    participant DB as PostgreSQL
    participant Socket as Socket.IO
    participant Staff as Staff Vue
    Guest->>API: POST message with persisted retry identifier
    API->>DB: Authorize, lock, append and commit
    DB-->>API: Committed message
    API-->>Guest: HTTP acknowledgement
    API->>Socket: Process-local change hint after commit
    Socket->>DB: Recheck recipient authority
    Socket-->>Staff: conversation:updated / inbox:updated
    Staff->>API: Authorized read after last contiguous sequence
    API-->>Staff: Missing messages
```

The HTTP acknowledgement and push hint can arrive in either order. Hints contain
identifiers only and are not message receipts or durable delivery guarantees.
Failed writes do not publish. A hint/transport failure cannot undo a committed
message. HTTP endpoints remain authoritative for writes, transcripts and closure.

## Handshake and permissions

| Actor | `auth` shape                                              | Scope                                                                     |
| ----- | --------------------------------------------------------- | ------------------------------------------------------------------------- |
| Guest | `{ kind: 'GUEST', conversationId: UUID, token: 'hc1_…' }` | Exactly the owned conversation; legacy omission of guest kind is accepted |
| Staff | `{ kind: 'STAFF', token: '<access JWT>' }`                | Active ADMIN/RECEPTIONIST inbox and conversation-update hints             |

Runtime Zod validation rejects extra fields. Guest membership uses the existing
token hash and database clock; staff verification shares the HTTP JWT claims and
current-account checks. Credentials travel in handshake auth, not URL/query or
socket adapter metadata. When Origin is supplied it must equal the configured
`WEB_ORIGIN`; it is always required
for WebSocket upgrades. An Origin-less polling handshake is accepted only with
`Sec-Fetch-Site: same-origin`, no Upgrade header and Host equal to the configured
public origin's host/port. Missing fetch metadata, a different host and cross-site
metadata are rejected. These checks are additional controls, not identity;
namespace credentials and per-recipient checks still apply.

Each connection has an expiry timer. Authority is rechecked before every outgoing
hint batch, so expired/disabled staff cannot receive subsequent hints. Guest
timers use a database-derived remaining lifetime; staff timers use verified JWT
expiry. Raw credentials are held in a private process-local WeakMap and removed
on disconnect. No arbitrary client join or message-send socket event is registered. The only client metadata event is `typing:update`, documented below. Data reads/writes still independently authorize through HTTP.

Namespace handshake limits are persisted in PostgreSQL: 120 attempts/address and
60 attempts/credential per 15-minute window. At most 500 Engine.IO clients are
accepted by the namespace guard. Address extraction follows the application's
configured zero/one trusted proxy hop and never uses arbitrary leftmost forwarded
values. A one-hop deployment must actually enforce that trusted ingress; direct
untrusted bypass of that ingress is not supported. Limits do not replace edge-level
connection/DDoS controls for raw unauthenticated transport sockets.

## Server events

| Event                  | Payload                                                                 | Audience / behavior                                                               |
| ---------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `chat:ready`           | None                                                                    | Authenticated socket has joined its server-selected room; reconcile current state |
| `conversation:updated` | `{ conversationId: UUID }`                                              | Owning guest or authorized staff; fetch missing messages/current closure          |
| `inbox:updated`        | None                                                                    | Authorized staff; refresh the current inbox filter                                |
| `conversation:typing`  | `{ conversationId: UUID, sender: 'GUEST' or 'STAFF', typing: boolean }` | Authorized opposite actor; transient composing indicator                          |

Guest rooms are `conversation:<UUID>`; staff join `staff-inbox`. Recipients are
individually reauthorized before emit rather than blindly broadcasting to every
old room membership. Application handshake errors are `CHAT_ACCESS_DENIED` or
`CHAT_RATE_LIMITED`; transport/origin errors may be generic connection errors.
No private provider/database error is sent to the socket client.

The staff inbox toolbar and guest chat header display connection status. Namespace
access rejection and rate limiting are distinguished from transport fallback;
`chat:ready` is the only transition to connected. The backend's redacted error
codes are mapped to fixed UI text, without surfacing credentials or raw errors.

The OpenAPI file's `x-realtime` extension records this non-REST contract. It is not
an HTTP endpoint under `/api/v1`. `docs:check` compares event names with server and
client source in addition to its existing HTTP/screen coverage checks.

## Reconnect, fallback and lifecycle

`chat-realtime.ts` owns the Socket.IO lifecycle. A server-expired staff connection
reconnects using credentials obtained through the existing session coordinator,
which can rotate/renew the access token. Rejected namespace connections retry
after 30 seconds; transport reconnection uses Socket.IO backoff. Disposal removes
listeners/timers and clears the socket auth property. Guest closure/expired HTTP
access stops its update connection.

`chat:ready` and returning to a visible tab trigger reconciliation. Notifications
arriving during an HTTP send/read are marked dirty and drained after it finishes.
The guest uses its separate contiguous cursor; a visible send acknowledgement
cannot skip intervening staff replies. Staff preserve the current inbox filter
and loaded older-page mode while refreshing selected-thread data.

While visible, a disconnected/fallback view reads approximately every eight
seconds. A connected view performs a safety read after approximately 60 seconds
(checked on an eight-second timer). Thus ordinary delivery does not wait for a
poll, and missed process-local hints eventually converge. An already connected
socket is not a promise of staff presence, typing status or guaranteed response
time. Full browser refresh still loses the guest's in-memory capability.

## Scale and verification boundaries

The notification bus and socket registry are process-local. Multi-instance realtime
fan-out is not implemented: add a shared event adapter/pub-sub mechanism and test
each recipient's local authorization before claiming cross-instance immediate
updates. With the current safety reads, PostgreSQL history remains recoverable,
but a different instance's hint is not immediately propagated. No throughput or
high-availability guarantee is claimed.

Local verification: 218 backend checks, including real Socket.IO clients and
isolated PostgreSQL tests for origin/token scope, post-commit HTTP notifications,
guest isolation, retries, failed-write silence, reconnect/cursor recovery,
closure, staff disable, guest/JWT expiry and throttling; 88 frontend checks,
including deferred/coalesced updates, handshake handling, disposal and fresh
credential reconnect; backend/frontend production builds. Browser smoke also passed on 11 December: two local tabs exchanged four messages through the guest widget and staff inbox without manual refresh, minimization showed an unread badge, reopening retained history, and closure switched both views to read-only. The fictional conversation was closed and staff signed out. Desktop and a narrow window were inspected; exact 390px/mobile keyboard and full breakpoint acceptance remain separate. Render websocket ingress is unverified.

Dependency audit during installation reported six high findings overall. A
production-only audit reported three package findings in the Prisma/config/effect
chain. No forced/breaking dependency upgrade was performed as part of chat work;
triage remains open and successful functional tests do not establish dependency
security.

## Typing indicators

`typing:update` accepts only `{ conversationId: UUID, typing: boolean }` from an
already authenticated socket. The server derives GUEST/STAFF from credentials,
checks guest ownership or current staff JWT/account authority, and checks that the
conversation is open, unexpired and below the message limit. Forged sender fields
are rejected. Recipients are reauthorized and only the opposite actor receives
`conversation:typing` with `{ conversationId, sender, typing }`.

Typing leases live in process memory only. No draft text or typing state is
stored in PostgreSQL. Each socket holds at most one conversation lease. Multiple
typists on the same side aggregate: one stop does not hide another active typist.
Starts are limited to one per second per socket; stop packets are processed
immediately. A start under authorization cannot revive after a later stop,
disconnect or conversation-change hint.

Nonempty input publishes a volatile start, then renews the lease every 1.5 seconds
while the draft remains active, even without more keystrokes. Clearing the input
stops it immediately. Input is read from the textarea event so IME composition
does not depend on Vue's deferred model update. Focus loss and switching
browser/editor tabs do not send an immediate stop. Minimizing
the chat panel, sending, changing staff conversation/filter, closure and component
disposal stop local typing. A lost
stop expires after four seconds server-side and 4.5 seconds on the receiving
client. Disconnect clears received indicators immediately; reconnect never
replays old typing state. These advisory indicators do not imply online presence,
read receipts or a promise that a message will be sent.

Guest UI shows a compact three-dot composing bubble above the composer; staff
shows the same bubble inside the message history, directly after the last message.
The dots bounce with staggered timing, with no visible sender or
typing text. A screen-reader-only status says “Composing a message…”. The shared
reduced-motion rule disables the animation while retaining the dots. This indicates an active
draft, not continuous keystrokes. Indicators do not enter the
persisted message list or force an older transcript to scroll.

Typing verification: the full local suite passed 222 backend checks and 91 client
checks, including conversation scope, forged payload rejection, start throttling,
multi-staff aggregation, lease expiry, disconnect/closure cleanup and disabled
staff. Two local browser tabs displayed both typing indicators on 11 December,
cleared them after inactivity and retained unsent drafts. The fictional QA
conversation was closed and staff signed out. Production typing delivery and
multi-instance fan-out remain unverified.

Focus regression follow-up: the original immediate blur/hidden-tab stop made
typing disappear when switching VS Code editor tabs. It also placed staff status
below the visible transcript in short viewports. The client now keeps the
three-second idle grace period across focus changes and places staff status below
the thread heading. All 91 client checks and the frontend build passed again;
local browser smoke explicitly blurred each composer and verified the opposite
indicator remained visible, then expired without sending either draft. Direct
VS Code embedded-browser acceptance remains a user recheck.

The subsequent draft-presence increment replaces that three-second idle rule with
periodic renewal while a draft is present. Browser/OS suspension may delay timers;
the four-second server and 4.5-second receiving-client leases deliberately still
expire in that case. No persisted presence record or message broker is added.

Draft-presence verification: all 91 client checks and the frontend build passed;
two local browser tabs showed both indicators with Vietnamese draft text, retained
the guest indicator without more keystrokes across later browser actions, and
cleared the opposite indicator when each input was emptied. The fictional QA
conversation was closed and staff signed out. This does not verify native IME
keystrokes or the user's VS Code embedded browser.

## Disconnected embedded-browser diagnosis

The user reported delayed messages and missing composing indicators in VS Code.
The staff status confirmed no live connection, so eight-second HTTP reconciliation
was doing the delivery. The exact cause of the previous embedded-tab connection
failure was not captured; a blocked WebSocket is not established by that evidence.

A fictional probe against the running local API/Vite proxy measured 33ms message
POST, 34ms to the staff hint and 28ms to the composing hint. These are single local
observations, not performance guarantees. The fictional conversation was closed
and the separate probe session logged out.

The client now supports authenticated long-polling with WebSocket upgrade and
tries the alternate transport on initial setup failure. The staff toolbar and
guest header expose connection state. The focused PostgreSQL/socket suite passed
15 checks, including polling-only message/composing delivery and strict rejection
of Origin-less handshakes lacking exact Host/same-origin fetch metadata. All 92
client checks, frontend build and backend typecheck passed. A fresh local browser
staff session visibly reached Live chat connected. The user also confirmed that
status after reloading their VS Code staff tab; the user subsequently confirmed immediate message arrival and visible composing
status in that same embedded-browser workflow.

Visual follow-up: the user requested bouncing dots without visible participant
labels. The guest and staff composing bubbles now share a 1.2-second CSS bounce
with staggered 0/0.15/0.3-second delays. Browser smoke verified both bubbles,
screen-reader-only status text, computed animation styles and clearing/closure.
Frontend build, documentation coverage and formatting passed. The existing
reduced-motion override disables the animation; that path was reviewed in CSS,
not emulated during browser smoke. The earlier interface rule prohibiting new
animation was updated to explicitly allow this user-requested effect.

Staff placement follow-up: the user requested the bubble after the latest message
instead of under the heading. It now lives at the end of the staff message log.
Opening a different conversation or updating a near-bottom transcript follows the
latest content; scrolling up to read history preserves that position. Frontend
build, documentation coverage and formatting passed. Fresh browser verification
of this placement and scroll behavior remains unperformed.
