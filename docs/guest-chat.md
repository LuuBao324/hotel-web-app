# Floating Guest Chat

Updated: 11 December 2026. This is human guest/staff messaging, not an AI assistant.
`CHAT_ENABLED` still gates the existing APIs and widget. Socket.IO 4.8.4 now supplies authenticated push hints on the same HTTP server; no new external service or database migration is introduced. See [the realtime contract](chat-realtime.md).

## Guest experience

- A circular launcher opens a compact, non-modal conversation panel.
- Guest messages appear on the right; hotel replies appear on the left, with hotel-time timestamps.
- Minimize/Escape hides the panel and returns keyboard focus to its launcher. It keeps the conversation, messages and draft.
- Authenticated socket hints trigger immediate HTTP transcript reads, including when the panel is minimized. Visible tabs retain eight-second fallback reads and a roughly 60-second connected safety reconciliation. New incoming messages increment the unread badge; opening clears that count. Scoped typing indicators now show when the other side is composing; online presence and read receipts remain unimplemented.
- Enter sends; Shift+Enter inserts a line break. Background reads do not disable typing.
- A nonempty active draft renews the opposite-side composing indicator every 1.5 seconds, without requiring more keystrokes. Input events read the textarea directly, including during IME composition. Clear/send/minimize/closure stop it; lost connections or suspended tabs still expire through short leases.
- An acknowledged outgoing message is displayed immediately. Sending and uncertain messages have explicit states. Retry reuses the same message UUID/content; a transcript can settle a lost acknowledgement without another send.
- Scrolling up to read history prevents automatic jumps on incoming replies. A New messages control returns to the latest messages.
- End chat requires a separate inline confirmation and retains the loaded transcript. Closed/expired conversations become read-only; starting another conversation is an explicit action. A failed new start preserves the previous transcript.

## State and data flow

`GuestChat.vue` owns presentation, focus, scroll and reconciliation scheduling; `chat-realtime.ts` owns the authenticated socket lifecycle and deferred update queue.
`useGuestChatSession.ts` owns the conversation, loaded messages, unread count,
draft, pending write and request lifecycle. `conversations.ts` validates API
responses and holds the guest capability privately in the client closure.

The server stores messages in PostgreSQL. A send acknowledgement can have a higher
sequence than staff replies that have not been loaded yet. The session therefore
keeps a separate contiguous transcript cursor and merges visible messages by ID;
it never uses the newest displayed acknowledgement to skip unread history.
Writes wait for an in-flight transcript read. Disposal prevents delayed reads or
closure receipts from restoring a discarded conversation.

Credentials remain in memory. Public Vue navigation and minimizing retain access;
a full page refresh, tab closure or leaving the public application loses it.
There is no account-based history or capability recovery endpoint. Expiry blocks
further private requests; already loaded text is retained in the current view.
No chat token, transcript or draft is written to browser storage by this feature.

## Existing API contract

The guest uses capability status, creation, transcript, append and close endpoints.
Staff use the protected inbox/transcript/append/close endpoints. Request/response
shapes and permissions are unchanged. See [OpenAPI](openapi.json) and
[screen coverage](api-contract.md). Booking access remains a separate identity
boundary; a chat name cannot authorize a booking or cancellation.

## Verification

Frontend type checking/production build, all 84 client checks (including 11 new session regressions), contract coverage/self-checks and root formatting passed locally. No remote CI/deployment result is claimed for this increment.

- Session regression tests cover retained multi-message/two-way history, minimization, unread deduplication, acknowledgement/transcript ordering, refresh failure, uncertain retry/reconciliation, closure/expiry, concurrent read/write, stale disposal and failed new-chat recovery.
- A fictional conversation was exercised against the running local API/PostgreSQL: guest send, authenticated staff reply, minimized unread synchronization, second guest send and closure with all three messages retained. The verification conversation was left closed. No external email or production data was involved.
- The initial widget increment was blocked by a browser helper error. On 11 December, browser tooling recovered and the realtime follow-up passed a two-tab guest/staff DOM smoke with screenshots: four messages retained, unread minimization and closure confirmed. Exact mobile-keyboard/full-breakpoint acceptance is still pending.

For manual review, open the guest site and `/staff/conversations` in separate tabs.
Start a conversation, exchange several messages, minimize it, reply from staff,
reopen it and check the badge/history. Check a long message, scrolling older
history, Enter/Shift+Enter, a temporary network failure and read-only closure at
390px and desktop widths. Use fictional content only.

The realtime follow-up passed 218 backend checks and 88 frontend checks; see [transport verification and limitations](chat-realtime.md). Earlier counts above describe the original floating-widget increment.
