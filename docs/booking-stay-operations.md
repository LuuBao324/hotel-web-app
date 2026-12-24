# Booking Stay Operations

This module extends one-room, pay-at-hotel booking with physical-room assignment,
room moves, check-in, checkout (including early departure) and no-show.
ADMIN and RECEPTIONIST have the same operational permissions. AI/RAG is deferred.

## State machine

```mermaid
stateDiagram-v2
    [*] --> CONFIRMED: atomic booking creation
    CONFIRMED --> CANCELLED: accepted cancellation policy
    CONFIRMED --> CHECKED_IN: assigned room and valid hotel date
    CONFIRMED --> NO_SHOW: arrival hotel day has ended
    CHECKED_IN --> CHECKED_OUT: explicit departure
    CANCELLED --> [*]
    CHECKED_OUT --> [*]
    NO_SHOW --> [*]
```

Assigning/removing a room keeps a confirmed booking confirmed. Moving an in-house
guest keeps it checked in and requires a Ready destination. An in-house guest can be moved or checked out. Terminal states
cannot be reopened. Creation replays acknowledge the original confirmation;
retrieve the verified booking or staff detail for the current lifecycle state.

## Room and date rules

The room must be active and belong to the booked room type. Assignment covers every
remaining night from the later of arrival and the current hotel day, excluding
departure. Room choices are suggestions, not holds. PostgreSQL partial unique
indexes enforce one active assignment per physical room/night and booking/night.
Adjacent stays may use the same room; overlapping stays cannot. Released allocation
rows remain as history when a room changes. An in-house move creates a cleaning task for the vacated room and marks it Dirty. The move preserves the room-type allocation, accepted price and check-in time.

An arriving or in-house guest cannot use a room occupied by another checked-in
booking, even if that guest's scheduled departure is in the past. Check-in rechecks
this under the room lock. Future assignments do not automatically check anyone out.
Check-in is allowed from arrival until the day before scheduled departure. No-show
is allowed only after the arrival hotel day ends. These decisions use fresh
PostgreSQL time in `Asia/Ho_Chi_Minh` after lock waits, never client timestamps.

Checkout records actual departure. Early checkout releases unused nightly capacity
from that hotel day onward, while preserving accepted dates, prices, total and
policy. It does not calculate a refund or record payment. No-show releases reserved
capacity and physical allocations once and retains the accepted agreement. Normal
cancellation releases physical allocations in its existing inventory/outbox
transaction. Directory changes cannot inactivate or reclassify a room assigned
to a confirmed or checked-in booking; move/remove assignments first.

Checkout creates a cleaning task and marks the assigned physical room Dirty in the same transaction.
For a multi-room booking, each departure creates a task only for its own physical room.
Retrying a move or checkout with the original operation ID preserves newer housekeeping
updates. Staff set Cleaning and Ready in Physical rooms. Check-in requires the
assigned physical room to be Ready at the time of the transaction. Each room in
a group is checked separately. A room marked Not checked, Dirty or Cleaning
returns HTTP 409 with code ROOM_NOT_READY. Assignment and check-in reject a
[maintenance block](physical-room-management.md#dated-maintenance) that overlaps
the remaining booked nights.

## HTTP and UI

All endpoints require current staff Bearer authentication and no-store responses.
Mutations additionally require the configured web Origin and JSON content type.

- `GET /api/v1/staff/bookings/:id/room-options?cursor=<room id>` returns up to 30
  eligible `{ id, number, floor }` rows in ascending ID order and `nextCursor`.
- `POST /api/v1/staff/bookings/:id/operations` applies one action and returns
  `{ data: { bookingId, operationId, action, status, version, assignedRoomId } }`.
- Staff detail includes version, assigned room and lifecycle timestamps. Status
  filters and verified guest displays support all five states. Dashboard arrival/
  departure counts include checked-in/completed scheduled stays, not payment or
  housekeeping outcomes.

```json
{
    "operationId": "b1de7d53-7c29-43c1-9896-345751f64011",
    "expectedVersion": 1,
    "action": "ASSIGN_ROOM",
    "physicalRoomId": 3,
    "reason": "Guest preference reviewed by reception."
}
```

Actions are `ASSIGN_ROOM`, `UNASSIGN_ROOM`, `CHECK_IN`, `CHECK_OUT`, `NO_SHOW`.
Only assignment accepts `physicalRoomId`. Reasons contain 1–300 characters without
control characters. Invalid/unknown inputs return 422. Stale versions, invalid
states/dates and occupied-room conflicts return intentional 409 errors.

Open a booking at `/staff/bookings`, review the state, choose an action, enter a
reason and explicitly confirm. Vue preserves an immutable pending UUID/payload for
an explicit retry after lost acknowledgements. Success reloads authoritative
details; conflicts require reload. Network failures are not blindly resubmitted.

Staff details are grouped into Overview, Operations and History. Overview shows
the guest, accepted dates, assigned room, price breakdown and policy. Operations
uses explicit action cards rather than a generic action dropdown. Selecting room
assignment loads live eligible room choices; the final button names the chosen
room or stay action. Check-in is visibly unavailable until a room is assigned.
Each action explains its effect before confirmation, and a successful action
reloads authoritative details with a specific success message. Date changes and
cancellation use separate expandable workflows. History uses readable event names
and expandable accepted agreements. Switching sections preserves unsubmitted forms
and pending operation identity; controls are disabled during an active request.

## Transactions, history and setup

Lock order: staff for sharing, room type for sharing, booking for update, physical
rooms in ascending ID order, then inventory nights in date order when capacity
changes. Cancellation retains its existing parent/booking/nightly protocol; it
does not acquire physical parent locks and shares the same booking lock. Directory
writes lock their physical row before checking active assignments.

Each action appends an event with staff identity, old/new state, reason, unique
operation UUID, request digest and a small receipt. Same-actor exact replays return
the saved receipt, even after later transitions. Different payloads/actors cannot
reuse the key. Staff status is rechecked before replay. Booking version changes,
nightly releases, room allocations and events commit or roll back together.
Cancellation increments the version too. No Redis lock is needed.

Apply `20261210000400_add_booking_stay_operations` before starting the new server.
It adds statuses, timestamps/version, restricted room references, event receipts
and `booking_room_nights`, retaining existing bookings and agreements. No production
bookings are modified for tests.

Real PostgreSQL tests cover room races, replay, competing versions, adjacent stays,
overdue occupancy, moves, early/scheduled checkout, no-show, cancellation, rollback,
SQL constraints and disabled staff. Frontend tests cover acknowledgement identity,
retry behavior, runtime validation and authorization. Browser visuals and production
operational writes remain separate checks.

Staff date amendments are now implemented in [booking date changes](booking-date-changes.md).

Occupancy changes, recurring housekeeping and an external PMS integration remain planned. For online checkout and payment reconciliation,
see the [API contract](api-contract.md).
