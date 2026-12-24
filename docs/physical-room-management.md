# Physical Room Management

Implemented locally on 10 December 2026. Production rollout and browser visual verification are separate checks.

## Purpose and boundaries

A room type is a sellable category such as Deluxe. A physical room is a specific
space such as 301. This increment adds the room directory needed before assigning
rooms to stays, check-in/out and housekeeping. A subsequent increment now implements
[assignment, moves and stay operations](booking-stay-operations.md).
AI/RAG work is deferred at the user's request.

ADMIN can create rooms and update their number, floor, type and active state.
ADMIN and RECEPTIONIST can read the directory and update housekeeping for active
rooms. In **Staff -> Physical rooms**, choose **Dirty**, **Cleaning** or **Ready**
from the room's Housekeeping menu when there is no open cleaning task. Rooms without a recorded status display
**Not checked**. The room version protects concurrent housekeeping and directory
updates. Refresh the directory if another staff member changed the room.

Room numbers are trimmed and converted to uppercase. They contain 1–12 ASCII
letters, digits or hyphens, beginning with a letter or digit. A number remains
unique across active and inactive rooms. Floors are whole numbers from -5 to 200.
Every room must reference an existing room type, including an unpublished type
when needed for internal preparation. No endpoint deletes room records.

`isActive` means active in the directory. It is not a housekeeping state, dated
maintenance block, availability guarantee or statement that the room is empty.
Creating, reclassifying or inactivating a physical room does not change rates,
nightly allotment, blocked nights, existing bookings or accepted prices. Admins
continue to manage sellable supply through the inventory calendar. Do not infer
sellable capacity by counting directory rows. Assignment now has its own overlap
constraints and shared transactions. Directory writes reject inactivation or
reclassification while a room is assigned to a confirmed or checked-in booking.

Staff check-in requires Ready. Checkout marks the departed room Dirty.

## Cleaning tasks

In **Staff → Physical rooms**, select **Open cleaning tasks** to see rooms
awaiting cleaning. Checkout or an in-house move creates a task for the vacated
physical room, including one room in a group reservation. The directory labels
each task by its source.
Claiming a task changes the room to **Cleaning**. The claimant or an
administrator can complete the work to set the room to **Ready**. The task
records the claimant, completer and timestamps. Room operation and cleaning action replays
preserve the existing task and room transition.

The manual status menu applies to rooms without an open task. Rooms already
marked Dirty before this release remain available through the manual process.

## Dated maintenance

In **Staff → Room timeline**, ADMIN and RECEPTIONIST choose a physical room,
the first blocked night, the reopening date and a reason. A block starting on
the 24th and reopening on the 26th covers nights 24 and 25. Staff can schedule
blocks starting today or later and cancel them from the timeline. Cancellation
keeps the original record and staff actor.

A conflict identifies the booking reference and room position. Open the
reservation and move the assigned room or remove a confirmed room assignment
before retrying. An in-house stay requires a move or checkout before staff can
block an overlapping date. Rejection preserves the booking.

Blocked rooms are excluded from assignment options. The API still checks
the range under the room lock when saving from a stale screen. Each block
subtracts one unit from its room type for each covered night. Staff see the
deduction in the sales calendar under **Maintenance**. The manual block count
stays separate. A block that would displace a confirmed reservation or active
payment hold is rejected with HTTP 409 and code MAINTENANCE_INVENTORY_CONFLICT.
Cancelling releases the remaining nights, including the current hotel night.
Staff must cancel current or upcoming maintenance before changing the room type.

## HTTP contract

All routes use `/api/v1/staff/physical-rooms` and require a staff Bearer access
token. Responses are private (`Cache-Control: no-store`, `Vary: Authorization`).
Mutations additionally require the configured web Origin and JSON content type.

| Method | Path                               | Permission          | Behavior                                                             |
| ------ | ---------------------------------- | ------------------- | -------------------------------------------------------------------- |
| GET    | `/`                                | ADMIN, RECEPTIONIST | Filter and paginate the directory                                    |
| GET    | `/:id`                             | ADMIN, RECEPTIONIST | Read one physical room                                               |
| POST   | `/`                                | ADMIN               | Create a physical room; return 201                                   |
| PUT    | `/:id`                             | ADMIN               | Replace editable fields using the reviewed version                   |
| POST   | `/:id/maintenance`                 | ADMIN, RECEPTIONIST | Schedule dated maintenance                                           |
| POST   | `/:id/maintenance/:blockId/cancel` | ADMIN, RECEPTIONIST | Cancel a block and retain the audit record                           |
| PATCH  | `/:id/housekeeping`                | ADMIN, RECEPTIONIST | Record cleaning status for an active room using the reviewed version |

List query parameters are `state=ALL|ACTIVE|INACTIVE|CLEANING` (default ALL), optional
`roomTypeId`, `limit=1..50` (default 30) and optional `cursor` (positive room ID).
Rows are ordered by ID descending. A non-null `pagination.nextCursor` is the last
returned ID; keep the same filters when fetching the next page. The UI deduplicates
rows and provides an explicit refresh. This is not a cross-request snapshot.

Create request:

```json
{
    "number": "301",
    "floor": 3,
    "roomTypeId": 2,
    "isActive": true
}
```

Update uses the same fields plus `expectedVersion`, the version obtained from
the latest detail read. Successful writes return `{ "data": { ... } }` containing
ID, editable fields, version, update timestamp and the referenced room-type ID/name.
List responses return `data` and `pagination.nextCursor`.

Unknown fields, invalid parameters and unsupported query strings return 422.
A missing physical room returns 404. Duplicate numbers return 409
`ROOM_NUMBER_CONFLICT`; stale saves return 409 `PHYSICAL_ROOM_CHANGED`.
An invalid room type returns 422 `ROOM_TYPE_NOT_FOUND`. Errors use the common
error envelope and do not expose database exception contents.

## Request flow and concurrency

The router authenticates and checks the current role; Zod validates input in the
controller. The service owns the write transaction. It locks the staff account
for sharing and rechecks active status and ADMIN permission before writing.
This prevents a concurrent demotion from crossing an authorized write.

The database provides a unique number constraint, restricted foreign key,
floor/number/version checks and an index on `(room_type_id, id)`. Updates match
both ID and expected version and increment the version atomically. Two admins
saving version 4 cannot both succeed: one saves version 5 and the other must
reload. Duplicate-number failures roll back every changed field and the version.

The browser does not automatically retry uncertain network writes. It keeps the
form, blocks another save and asks the user to refresh the directory or reload
the selected room. Session changes discard local data and ignore late results.
Credentials stay in the shared in-memory staff session, not browser storage.

## Setup and verification

Apply migration `20261210000300_add_physical_rooms` using `npm run db:migrate`
from `backend/` before starting the new server version. It only adds the directory
table; it creates no fictional production room numbers and changes no bookings.
Create the room types first, then add actual directory entries through the staff UI.

PostgreSQL integration tests cover role/origin boundaries, strict validation,
canonical uniqueness, filters and cursor pagination, no inventory side effects,
independent-client update/create races, rollback, foreign keys and disabled/demoted
staff. Frontend client tests cover versions, runtime response checks, authorization
failures and uncertain writes. Production operations and visual browser checks must
be reported separately from these automated checks.
