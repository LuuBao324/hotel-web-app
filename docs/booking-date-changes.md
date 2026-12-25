# Booking Date Changes and Agreement History

Staff can change a confirmed booking's dates after reviewing a fresh quote and
attesting that the guest accepted the new dates, nightly prices, total and policy.
This increment keeps the same booking ID/reference and room type/occupancy.
Staff can also extend an occupied stay while keeping the same arrival and room assignments. Both actions preserve guest contact data and recorded payments.

## Business flow

1. Open a booking at `/staff/bookings` and choose new arrival/departure dates.
2. Request a quote. The backend checks the old flexible-change deadline, new
   hotel dates (1–30 nights), room eligibility, rates and every night's capacity.
   The booking's own current allocation is excluded when counting competitors.
3. Review the exact nightly rates, new total and cancellation deadline with the
   guest. Enter a reason and explicitly attest their acceptance.
4. Submit the reviewed quote digest and booking version with a new operation UUID.
   The backend locks and recalculates everything. Changed prices/policy require a
   new quote; insufficient inventory leaves the original booking untouched.
5. Success preserves the previous agreement, releases the old nightly capacity,
   allocates the new stay, clears physical-room assignment and records the new
   agreement and staff event atomically. Assign a room again for the new dates.

The project's fictional flexible-change rule permits changes before the currently
accepted cancellation deadline. New arrival must be on or after the current hotel
day. The new agreement uses current dated rates and the server's current demo
policy, which the guest must accept. Identical dates are rejected rather than
silently repricing an existing agreement. The quote is not a capacity hold.
There is no online payment, automatic refund, fee collection or automatic amendment
email in this increment. Staff must inform the guest of the accepted change.

## Extend an occupied stay

Open **Extend stay** on the reservation, pick a later departure and request a quote. All rooms in a multi-room reservation must be checked in with active physical assignments. A stay that is overdue cannot be extended through this action. The whole stay retains the 30-night limit.

Each extra night needs dated stock and a rate for each requested room type, including enough units for repeated room types. The assigned rooms must be free of other allocations and maintenance. The quote keeps the accepted prices and policy for the existing stay and shows the exact additional charge. Staff record the guest's acceptance before confirming.

The server locks the booking, assigned rooms and the additional inventory rows, then checks the quote again. It adds those nightly allocations, leaves the current rooms checked in and appends one agreement and event. A conflict for one room rejects the whole extension. Existing ledger entries remain in place and the additional room charge updates the reservation balance.

## API

Both endpoints require current ADMIN/RECEPTIONIST Bearer authentication, the
configured web Origin, JSON content type and strict inputs. Responses are no-store.

`POST /api/v1/staff/bookings/:id/change-quote`:

```json
{ "checkIn": "2027-01-10", "checkOut": "2027-01-13" }
```

Returns `data` containing booking ID, expected version, evaluation timestamp,
`quoteDigest` and an agreement snapshot. The snapshot contains room type/name,
dates, occupancy, ordered nightly VND prices, exact total, currency, policy and
cancellation deadline. It contains no guest contact information or credentials.

`POST /api/v1/staff/bookings/:id/stay-change`:

```json
{
    "operationId": "ea25804b-4066-42a3-9b77-6935ff0d1b6a",
    "expectedVersion": 3,
    "checkIn": "2027-01-10",
    "checkOut": "2027-01-13",
    "reviewedQuoteDigest": "<64-character SHA-256 digest from the quote>",
    "guestConfirmed": true,
    "reason": "Guest requested and accepted the new stay."
}
```

Returns `{ data: { bookingId, operationId, action: "CHANGE_STAY", version,
agreementId } }`. Exact same-actor replays return the persisted receipt, including
after later cancellation. Different input cannot reuse the key. Unknown results
keep the same pending payload in Vue until explicit retry or authoritative reload.

Invalid input returns 422. Important 409 codes include `BOOKING_CHANGED`,
`QUOTE_CHANGED`, `ROOM_UNAVAILABLE`, `CHANGE_DEADLINE_PASSED`, `STAY_UNCHANGED`,
`INVALID_BOOKING_STATE` and `IDEMPOTENCY_CONFLICT`. Extensions can also return `INVALID_EXTENSION_DATES`, `EXTENSION_ROOMS_NOT_IN_HOUSE`, `PHYSICAL_ROOM_UNAVAILABLE` or `ROOM_UNDER_MAINTENANCE`. The server never accepts a
submitted price or policy as the source of truth.

## Data and transaction decisions

`booking_agreements` stores append-only accepted snapshots, linked to the booking,
booking version, optional accepting staff member, reason and acceptance timestamp.
SQL rejects updates to snapshots. New bookings create an original agreement.
Legacy bookings capture their existing agreement before their first amendment;
the migration does not reinterpret historical prices or send any messages.

The booking row and current nightly allocations represent the latest agreement.
Night rows outside the current date range remain released, retaining FK targets
for physical allocation history. Dates reused by a later agreement may have new
current nightly rates; original accepted values remain immutable in agreement
snapshots. Staff/guest reads, cancellation and no-show use the current stay range.
Staff detail shows up to the 10 most recent agreements and an explicit overflow
indicator; all agreements are retained in PostgreSQL.

Notification intent references an agreement ID, not copied guest data. The worker
resolves contact information privately and renders that event's accepted snapshot.
Before amending legacy data, existing notification intent is bound to the previous
agreement in the same transaction. An old confirmation or uncertain provider retry
therefore keeps its original dates/prices. Cancellation after amendment references
the newest agreement. A composite FK prevents linking another booking's agreement.
Creation idempotency replays also retain the original total after later amendments.

Lock order remains staff, room type, booking, assigned physical room, then the union
of old/new inventory dates in stable order. Capacity and the old deadline are
rechecked after locks. Competing creates, calendar edits, cancellation and staff
operations share the same inventory/booking protocol. Agreement, price, allocation,
physical-room release and event failures roll back the entire change.

The existing agreement migration created the snapshot store. Migration `20261225000100_allow_in_house_stay_changes` widens the booking event check to permit a stay change that leaves the booking checked in. It alters a constraint without rewriting booking rows.

## Verification and limits

PostgreSQL tests cover own overlapping capacity, immutable agreements, original
notification/creation receipts, changed quotes, the final added-night race,
cancellation after amendment, deadline expiry while waiting for locks, rollback,
guest reads and disabled staff. Frontend tests verify quote continuity/totals,
response identity, explicit acceptance, unknown-result handling and private headers.
The extension integration cases cover single and mixed three-room stays, repeated room types, partial check-in, stock shortage, changed rates, newly scheduled maintenance, rollback and exact replay.

Guest self-service amendments, occupancy/room-type changes, fees/refunds,
automatic amendment email and unbounded history pagination remain
separate workflows. Guest accounts and booking-scoped email verification use separate access flows.
