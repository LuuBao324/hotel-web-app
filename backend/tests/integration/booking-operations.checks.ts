import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import { hash, argon2id } from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createBookingOperationsService } from '../../src/modules/bookings/booking-operations.service.js';
import { createBookingCancellationService } from '../../src/modules/bookings/booking-cancellation.service.js';
import { createPhysicalRoomsService } from '../../src/modules/physical-rooms/physical-rooms.service.js';
import { createIdentityService } from '../../src/modules/identity/identity.service.js';
import {
    addCalendarDays,
    getStayDates,
    toCalendarDate,
} from '../../src/shared/utils/stay-dates.js';
import type { BookingOperation } from '../../src/modules/bookings/booking-operations.schemas.js';

export async function runBookingOperationsChecks(
    context: TestContext,
    db: PrismaClient,
    url: string,
    baseUrl: string,
) {
    const secret = process.env.STAFF_JWT_SECRET;
    assert.ok(secret);
    const password = 'Fictional-stay-operations-2027';
    const passwordHash = await hash(password, { type: argon2id });
    const admin = await db.staffUser.create({
        data: { normalizedEmail: 'stay-admin@example.test', passwordHash, role: 'ADMIN' },
    });
    const receptionist = await db.staffUser.create({
        data: {
            normalizedEmail: 'stay-reception@example.test',
            passwordHash,
            role: 'RECEPTIONIST',
        },
    });
    const identity = createIdentityService(db, secret);
    const token = (await identity.login({ email: admin.normalizedEmail, password }, 'stay-tests'))
        .accessToken;
    const receptionToken = (
        await identity.login({ email: receptionist.normalizedEmail, password }, 'stay-tests')
    ).accessToken;
    const service = createBookingOperationsService(db);
    const otherDb = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 3 }) });
    const other = createBookingOperationsService(otherDb);
    const directory = createPhysicalRoomsService(db);
    const [clock] = await db.$queryRaw<
        { today: string }[]
    >`SELECT (clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS today`;
    const today = clock.today;
    async function fixture(arrival = today, departure = addCalendarDays(today, 2)) {
        const type = await db.roomType.create({
            data: {
                slug: `operations-${randomUUID()}`,
                name: 'Fictional Operations Room',
                description: 'Test only.',
                pricePerNight: 1000000,
                maxGuests: 2,
                isPublished: true,
            },
        });
        const room = await db.physicalRoom.create({
            data: {
                number: randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase(),
                floor: 1,
                roomTypeId: type.id,
                housekeepingStatus: 'READY',
            },
        });
        const dates = getStayDates(arrival, departure);
        await db.roomInventoryDay.createMany({
            data: dates.map((date) => ({
                roomTypeId: type.id,
                stayDate: toCalendarDate(date),
                allotment: 2,
            })),
        });
        await db.roomDailyRate.createMany({
            data: dates.map((date) => ({
                roomTypeId: type.id,
                stayDate: toCalendarDate(date),
                pricePerNight: 1000000,
            })),
        });
        async function book(from = arrival, to = departure) {
            const bookedDates = getStayDates(from, to);
            await db.roomInventoryDay.createMany({
                data: bookedDates.map((date) => ({
                    roomTypeId: type.id,
                    stayDate: toCalendarDate(date),
                    allotment: 2,
                })),
                skipDuplicates: true,
            });
            const booking = await db.booking.create({
                data: {
                    reference: `H-${randomUUID().replaceAll('-', '').slice(0, 24).toUpperCase()}`,
                    roomTypeId: type.id,
                    checkIn: toCalendarDate(from),
                    checkOut: toCalendarDate(to),
                    guests: 1,
                    guestName: 'Fictional Operations Guest',
                    guestEmail: 'operations@example.test',
                    guestPhone: '+84000000000',
                    roomNameSnapshot: type.name,
                    createdAt: toCalendarDate(addCalendarDays(today, -10)),
                    roomSubtotalVnd: BigInt(bookedDates.length * 1000000),
                    totalVnd: BigInt(bookedDates.length * 1000000),
                    policySnapshot: { version: 'test-v1', terms: 'Test only.' },
                    cancellationDeadlineAt: toCalendarDate(addCalendarDays(today, 30)),
                },
            });
            await db.bookingNight.createMany({
                data: bookedDates.map((date) => ({
                    bookingId: booking.id,
                    roomTypeId: type.id,
                    stayDate: toCalendarDate(date),
                    priceVnd: 1000000,
                })),
            });
            return booking;
        }
        return { type, room, dates, book, booking: await book() };
    }
    function input(
        action: BookingOperation['action'],
        expectedVersion = 1,
        physicalRoomId?: number,
    ): BookingOperation {
        return {
            operationId: randomUUID(),
            action,
            expectedVersion,
            reason: 'Fictional staff operation.',
            ...(physicalRoomId ? { physicalRoomId } : {}),
        };
    }
    function request(
        id: string,
        body?: unknown,
        credential: string | null = token,
        origin = 'http://127.0.0.1:5173',
        suffix = 'operations',
    ) {
        return fetch(`${baseUrl}/api/v1/staff/bookings/${id}/${suffix}`, {
            method: body ? 'POST' : 'GET',
            headers: {
                ...(credential ? { Authorization: `Bearer ${credential}` } : {}),
                ...(body ? { Origin: origin, 'Content-Type': 'application/json' } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
        });
    }
    function maintenance(
        id: number,
        body: unknown,
        path = '',
        credential: string | null = receptionToken,
        origin = 'http://127.0.0.1:5173',
    ) {
        return fetch(baseUrl + '/api/v1/staff/physical-rooms/' + id + '/maintenance' + path, {
            method: 'POST',
            headers: {
                ...(credential ? { Authorization: 'Bearer ' + credential } : {}),
                Origin: origin,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
        });
    }
    function sendCleaningAction(
        roomId: number,
        taskId: string,
        action: 'CLAIM' | 'COMPLETE',
        credential: string | null = receptionToken,
    ) {
        return fetch(
            baseUrl +
                '/api/v1/staff/physical-rooms/' +
                roomId +
                '/cleaning-tasks/' +
                taskId +
                '/actions',
            {
                method: 'POST',
                headers: {
                    ...(credential ? { Authorization: 'Bearer ' + credential } : {}),
                    Origin: 'http://127.0.0.1:5173',
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ action }),
            },
        );
    }

    try {
        await context.test(
            'maintenance deducts only its nights and makes mixed checkout atomic',
            async () => {
                const checkIn = addCalendarDays(today, 6);
                const middle = addCalendarDays(checkIn, 1);
                const checkOut = addCalendarDays(checkIn, 2);
                const first = await fixture(checkIn, checkOut);
                const otherType = await fixture(checkIn, checkOut);
                await db.roomInventoryDay.updateMany({
                    where: { roomTypeId: first.type.id },
                    data: { allotment: 4, blocked: 1 },
                });
                async function available(id: number, from: string, to: string) {
                    const query = new URLSearchParams({ checkIn: from, checkOut: to, guests: '1' });
                    const result = await fetch(baseUrl + '/api/v1/availability?' + query);
                    assert.equal(result.status, 200);
                    const { data } = await result.json();
                    return (
                        data.find((entry: { roomType: { id: number } }) => entry.roomType.id === id)
                            ?.availableRooms ?? 0
                    );
                }
                assert.equal(await available(first.type.id, checkIn, checkOut), 2);
                const input = { startDate: middle, endDate: checkOut, reason: 'Fictional repair.' };
                const scheduled = await maintenance(first.room.id, input);
                assert.equal(scheduled.status, 201);
                const { data: block } = await scheduled.json();
                assert.equal(await available(first.type.id, checkIn, middle), 2);
                assert.equal(await available(first.type.id, middle, checkOut), 1);
                assert.equal(await available(otherType.type.id, middle, checkOut), 1);

                const calendar = await fetch(
                    baseUrl +
                        '/api/v1/staff/room-types/' +
                        first.type.id +
                        '/calendar?' +
                        new URLSearchParams({ start: checkIn, end: checkOut }),
                    { headers: { Authorization: 'Bearer ' + token } },
                );
                assert.equal(calendar.status, 200);
                assert.deepEqual(
                    (await calendar.json()).data.days.map(
                        (day: {
                            blocked: number;
                            maintenanceBlocked: number;
                            available: number;
                        }) => [day.blocked, day.maintenanceBlocked, day.available],
                    ),
                    [
                        [1, 0, 2],
                        [1, 1, 1],
                    ],
                );
                const { data: policy } = await (
                    await fetch(baseUrl + '/api/v1/bookings/policy?checkIn=' + checkIn)
                ).json();
                const submit = () =>
                    fetch(baseUrl + '/api/v1/bookings', {
                        method: 'POST',
                        headers: {
                            Origin: 'http://127.0.0.1:5173',
                            'Content-Type': 'application/json',
                            'Idempotency-Key': randomUUID(),
                        },
                        body: JSON.stringify({
                            checkIn,
                            checkOut,
                            guests: 3,
                            paymentChoice: 'HOTEL',
                            rooms: [
                                { roomTypeId: first.type.id, quantity: 2 },
                                { roomTypeId: otherType.type.id, quantity: 1 },
                            ],
                            guest: {
                                name: 'Fictional Mixed Booking',
                                email: 'maintenance-booking@example.test',
                                phone: '+84000000000',
                            },
                            reviewedTotalVnd: '6000000',
                            reviewedPolicyVersion: policy.version,
                        }),
                    });
                const rejected = await submit();
                assert.equal(rejected.status, 409);
                assert.equal((await rejected.json()).code, 'ROOM_UNAVAILABLE');
                assert.equal(
                    await db.booking.count({
                        where: { guestEmail: 'maintenance-booking@example.test' },
                    }),
                    0,
                );
                assert.equal(await available(otherType.type.id, checkIn, checkOut), 1);

                const cancelPath = '/' + block.id + '/cancel';
                assert.equal((await maintenance(first.room.id, {}, cancelPath)).status, 200);
                assert.equal((await maintenance(first.room.id, {}, cancelPath)).status, 200);
                assert.equal(await available(first.type.id, checkIn, checkOut), 2);

                const [group, competingBlock] = await Promise.all([
                    submit(),
                    maintenance(first.room.id, input),
                ]);
                assert.equal(
                    Number(group.status === 201) + Number(competingBlock.status === 201),
                    1,
                );
                if (group.status !== 201) {
                    assert.equal(group.status, 409);
                    assert.equal((await group.json()).code, 'ROOM_UNAVAILABLE');
                    const { data: replacement } = await competingBlock.json();
                    assert.equal(
                        (await maintenance(first.room.id, {}, '/' + replacement.id + '/cancel'))
                            .status,
                        200,
                    );
                    assert.equal((await submit()).status, 201);
                } else {
                    assert.equal(competingBlock.status, 409);
                    assert.equal(
                        (await competingBlock.json()).code,
                        'MAINTENANCE_INVENTORY_CONFLICT',
                    );
                }
                const saved = await db.booking.findFirstOrThrow({
                    where: { guestEmail: 'maintenance-booking@example.test' },
                    include: { rooms: true, nights: true },
                });
                assert.equal(saved.rooms.length, 3);
                assert.equal(saved.nights.length, 6);
                const conflict = await maintenance(first.room.id, input);
                assert.equal(conflict.status, 409);
                assert.equal((await conflict.json()).code, 'MAINTENANCE_INVENTORY_CONFLICT');
            },
        );
        await context.test(
            'maintenance conflicts are serialized with single-room assignment',
            async () => {
                const { booking, room, dates } = await fixture();
                const startDate = dates[0];
                const endDate = dates[1];
                const blockInput = { startDate, endDate, reason: 'Fictional repair.' };
                const assign = input('ASSIGN_ROOM', 1, room.id);
                assert.equal((await maintenance(room.id, blockInput, '', null)).status, 401);
                assert.equal(
                    (await maintenance(room.id, blockInput, '', token, 'https://other.test'))
                        .status,
                    403,
                );
                assert.equal(
                    (await maintenance(room.id, { ...blockInput, endDate: startDate })).status,
                    422,
                );
                assert.equal(
                    (
                        await maintenance(room.id, {
                            ...blockInput,
                            startDate: addCalendarDays(startDate, -1),
                        })
                    ).status,
                    422,
                );

                const [assigned, blocked] = await Promise.all([
                    request(booking.id, assign),
                    maintenance(room.id, blockInput),
                ]);
                assert.equal(Number(assigned.status === 200) + Number(blocked.status === 201), 1);
                if (assigned.status === 200) {
                    assert.equal(blocked.status, 409);
                    assert.equal((await blocked.json()).code, 'MAINTENANCE_BOOKING_CONFLICT');
                    assert.equal(
                        (await request(booking.id, input('UNASSIGN_ROOM', 2))).status,
                        200,
                    );
                } else {
                    assert.equal(assigned.status, 409);
                    assert.equal((await assigned.json()).code, 'ROOM_UNDER_MAINTENANCE');
                }

                const saved =
                    blocked.status === 201 ? blocked : await maintenance(room.id, blockInput);
                assert.equal(saved.status, 201);
                const { data: block } = await saved.json();
                assert.equal((await maintenance(room.id, blockInput)).status, 409);
                const week = await fetch(
                    baseUrl + '/api/v1/staff/physical-rooms/timeline?start=' + startDate,
                    {
                        headers: { Authorization: 'Bearer ' + receptionToken },
                    },
                );
                assert.equal(week.status, 200);
                const rows = (await week.json()).data;
                assert.deepEqual(
                    rows.find((row: { id: number }) => row.id === room.id).maintenance,
                    [block],
                );

                const departure = booking.checkOut.toISOString().slice(0, 10);
                assert.equal(
                    (
                        await maintenance(room.id, {
                            startDate: departure,
                            endDate: addCalendarDays(departure, 1),
                            reason: 'Adjacent repair.',
                        })
                    ).status,
                    201,
                );
                const cancelPath = '/' + block.id + '/cancel';
                assert.equal((await maintenance(room.id, {}, cancelPath)).status, 200);
                assert.equal((await maintenance(room.id, {}, cancelPath)).status, 200);
                assert.equal(
                    (
                        await request(
                            booking.id,
                            input('ASSIGN_ROOM', assigned.status === 200 ? 3 : 1, room.id),
                        )
                    ).status,
                    200,
                );
            },
        );
        await context.test(
            'staff operate each room independently and close the order after the final departure',
            async () => {
                const { booking, room, type, dates } = await fixture();
                await db.roomInventoryDay.updateMany({
                    where: { roomTypeId: type.id },
                    data: { allotment: 3 },
                });
                const queue = `${baseUrl}/api/v1/staff/bookings?arrivalFrom=${today}&arrivalTo=${addCalendarDays(today, 1)}&reference=${booking.reference}`;
                const headers = { Authorization: `Bearer ${receptionToken}` };
                async function expectInQueue(expected: boolean) {
                    const response = await fetch(`${queue}&needsRoom=true`, { headers });
                    assert.equal(response.status, 200);
                    const { data } = await response.json();
                    assert.deepEqual(
                        data.map((row: { id: string }) => row.id),
                        expected ? [booking.id] : [],
                    );
                }
                assert.equal((await fetch(`${queue}&needsRoom=true`)).status, 401);
                assert.equal((await fetch(`${queue}&needsRoom=false`, { headers })).status, 422);
                await expectInQueue(true);
                const second = await db.physicalRoom.create({
                    data: {
                        number: randomUUID().slice(0, 8).toUpperCase(),
                        floor: 1,
                        roomTypeId: type.id,
                    },
                });
                await db.bookingRoom.create({
                    data: {
                        bookingId: booking.id,
                        position: 2,
                        roomTypeId: type.id,
                        roomNameSnapshot: type.name,
                        status: 'CONFIRMED',
                    },
                });
                await db.bookingNight.createMany({
                    data: dates.map((date) => ({
                        bookingId: booking.id,
                        roomPosition: 2,
                        roomTypeId: type.id,
                        stayDate: toCalendarDate(date),
                        priceVnd: 1000000,
                    })),
                });
                async function operate(
                    roomPosition: number,
                    action: BookingOperation['action'],
                    version: number,
                    physicalRoomId?: number,
                ) {
                    return request(booking.id, {
                        ...input(action, version, physicalRoomId),
                        roomPosition,
                    });
                }
                assert.equal(
                    (await request(booking.id, input('ASSIGN_ROOM', 1, room.id))).status,
                    409,
                );
                assert.equal((await operate(1, 'ASSIGN_ROOM', 1, room.id)).status, 200);
                await expectInQueue(true);
                const weekBlock = {
                    startDate: dates[0],
                    endDate: dates[1],
                    reason: 'Fixture HVAC work.',
                };
                const scheduled = await maintenance(second.id, weekBlock);
                assert.equal(scheduled.status, 201);
                const { data: block } = await scheduled.json();
                const optionsForSecond = () =>
                    request(booking.id, undefined, token, undefined, 'room-options?roomPosition=2');
                const excluded = await optionsForSecond();
                assert.equal(excluded.status, 200);
                assert.deepEqual((await excluded.json()).data, []);
                const blockedAssignment = await operate(2, 'ASSIGN_ROOM', 2, second.id);
                assert.equal(blockedAssignment.status, 409);
                assert.equal((await blockedAssignment.json()).code, 'ROOM_UNDER_MAINTENANCE');
                assert.equal(
                    (await maintenance(second.id, {}, '/' + block.id + '/cancel')).status,
                    200,
                );
                const options = await optionsForSecond();
                assert.equal(options.status, 200);
                assert.deepEqual(
                    (await options.json()).data.map((entry: { id: number }) => entry.id),
                    [second.id],
                );
                assert.equal((await operate(2, 'ASSIGN_ROOM', 2, room.id)).status, 409);
                assert.equal((await operate(2, 'ASSIGN_ROOM', 2, second.id)).status, 200);
                const bookingConflict = await maintenance(second.id, weekBlock);
                assert.equal(bookingConflict.status, 409);
                const conflictResponse = await bookingConflict.json();
                assert.equal(conflictResponse.code, 'MAINTENANCE_BOOKING_CONFLICT');
                assert.deepEqual(conflictResponse.fieldErrors.reference, [booking.reference]);
                assert.deepEqual(conflictResponse.fieldErrors.roomPosition, ['2']);
                await expectInQueue(false);
                const arrival = { ...input('CHECK_IN', 3), roomPosition: 2 };
                const blocked = await request(booking.id, arrival, receptionToken);
                assert.equal(blocked.status, 409);
                assert.equal((await blocked.json()).code, 'ROOM_NOT_READY');
                const beforeArrival = await db.booking.findUniqueOrThrow({
                    where: { id: booking.id },
                });
                assert.equal(beforeArrival.status, 'CONFIRMED');
                assert.equal(beforeArrival.version, 3);

                await directory.updateHousekeeping(
                    second.id,
                    { status: 'READY', expectedVersion: second.version },
                    receptionist.id,
                );
                const arrived = await request(booking.id, arrival, receptionToken);
                assert.equal(arrived.status, 200);
                const receipt = await arrived.json();
                assert.equal(receipt.data.roomPosition, 2);
                assert.deepEqual(
                    await (await request(booking.id, arrival, receptionToken)).json(),
                    receipt,
                );
                const units = () =>
                    db.bookingRoom.findMany({
                        where: { bookingId: booking.id },
                        orderBy: { position: 'asc' },
                    });
                assert.deepEqual(
                    (await units()).map((unit) => unit.status),
                    ['CONFIRMED', 'CHECKED_IN'],
                );
                const detail = await fetch(`${baseUrl}/api/v1/staff/bookings/${booking.id}`, {
                    headers: { Authorization: `Bearer ${token}` },
                });
                assert.equal(detail.status, 200);
                assert.deepEqual(
                    (await detail.json()).data.rooms.map((unit: { status: string }) => unit.status),
                    ['CONFIRMED', 'CHECKED_IN'],
                );
                const destination = await db.physicalRoom.create({
                    data: {
                        number: randomUUID().slice(0, 8).toUpperCase(),
                        floor: 1,
                        roomTypeId: type.id,
                    },
                });
                const move = { ...input('ASSIGN_ROOM', 4, destination.id), roomPosition: 2 };
                const rejectedMove = await request(booking.id, move, receptionToken);
                assert.equal(rejectedMove.status, 409);
                assert.equal((await rejectedMove.json()).code, 'ROOM_MOVE_NOT_READY');
                assert.equal((await units())[1].assignedRoomId, second.id);
                assert.deepEqual((await directory.detail(second.id)).cleaningTasks, []);
                await directory.updateHousekeeping(
                    destination.id,
                    { status: 'READY', expectedVersion: destination.version },
                    receptionist.id,
                );
                assert.deepEqual(
                    (await (await optionsForSecond()).json()).data.map(
                        (option: { id: number }) => option.id,
                    ),
                    [destination.id],
                );

                const moved = await request(booking.id, move, receptionToken);
                assert.equal(moved.status, 200);
                const moveReceipt = await moved.json();
                assert.deepEqual(
                    await (await request(booking.id, move, receptionToken)).json(),
                    moveReceipt,
                );
                assert.equal(moveReceipt.data.roomPosition, 2);
                assert.equal((await units())[0].assignedRoomId, room.id);
                assert.equal((await units())[0].status, 'CONFIRMED');
                assert.equal((await units())[1].assignedRoomId, destination.id);
                assert.equal((await units())[1].status, 'CHECKED_IN');
                assert.equal(
                    (await db.booking.findUniqueOrThrow({ where: { id: booking.id } }))
                        .assignedRoomId,
                    destination.id,
                );
                assert.equal((await directory.detail(destination.id)).housekeepingStatus, 'READY');
                const vacated = await directory.detail(second.id);
                assert.equal(vacated.housekeepingStatus, 'DIRTY');
                assert.equal(vacated.cleaningTasks.length, 1);
                assert.equal(vacated.cleaningTasks[0].source, 'ROOM_MOVE');
                assert.deepEqual((await directory.detail(room.id)).cleaningTasks, []);

                const secondDeparture = { ...input('CHECK_OUT', 5), roomPosition: 2 };
                const departed = await request(booking.id, secondDeparture);
                assert.equal(departed.status, 200);
                const departureReceipt = await departed.json();
                assert.deepEqual(
                    await (await request(booking.id, secondDeparture)).json(),
                    departureReceipt,
                );
                const secondTask = (await directory.detail(destination.id)).cleaningTasks[0];
                assert.ok(secondTask);
                assert.equal(secondTask.claimedById, null);
                assert.equal(secondTask.source, 'CHECKOUT');
                assert.deepEqual((await directory.detail(room.id)).cleaningTasks, []);
                assert.equal(
                    (await sendCleaningAction(room.id, secondTask.id, 'CLAIM')).status,
                    404,
                );
                const unclaimed = await sendCleaningAction(
                    destination.id,
                    secondTask.id,
                    'COMPLETE',
                );
                assert.equal(unclaimed.status, 409);
                assert.equal((await unclaimed.json()).code, 'CLEANING_TASK_UNCLAIMED');
                assert.equal(
                    (await db.physicalRoom.findUniqueOrThrow({ where: { id: destination.id } }))
                        .housekeepingStatus,
                    'DIRTY',
                );
                assert.equal(
                    (await db.physicalRoom.findUniqueOrThrow({ where: { id: room.id } }))
                        .housekeepingStatus,
                    room.housekeepingStatus,
                );
                const claimed = await sendCleaningAction(destination.id, secondTask.id, 'CLAIM');
                assert.equal(claimed.status, 200);
                assert.equal((await claimed.json()).data.housekeepingStatus, 'CLEANING');
                const completed = await sendCleaningAction(
                    destination.id,
                    secondTask.id,
                    'COMPLETE',
                );
                assert.equal(completed.status, 200);
                assert.equal((await completed.json()).data.housekeepingStatus, 'READY');
                const parent = () => db.booking.findUniqueOrThrow({ where: { id: booking.id } });
                assert.equal((await parent()).status, 'CHECKED_IN');
                assert.equal(
                    await db.bookingNight.count({
                        where: { bookingId: booking.id, roomPosition: 1, releasedAt: null },
                    }),
                    dates.length,
                );
                assert.equal(
                    await db.bookingNight.count({
                        where: { bookingId: booking.id, roomPosition: 2, releasedAt: null },
                    }),
                    0,
                );
                const cleaning = await directory.updateHousekeeping(
                    room.id,
                    { status: 'CLEANING', expectedVersion: room.version },
                    receptionist.id,
                );
                const firstArrival = { ...input('CHECK_IN', 6), roomPosition: 1 };
                const firstBlocked = await request(booking.id, firstArrival, receptionToken);
                assert.equal(firstBlocked.status, 409);
                assert.equal((await firstBlocked.json()).code, 'ROOM_NOT_READY');
                assert.equal((await parent()).version, 6);
                assert.equal((await units())[0].status, 'CONFIRMED');
                await directory.updateHousekeeping(
                    room.id,
                    { status: 'READY', expectedVersion: cleaning.version },
                    receptionist.id,
                );
                assert.equal((await request(booking.id, firstArrival, receptionToken)).status, 200);
                assert.equal((await operate(1, 'CHECK_OUT', 7)).status, 200);
                assert.equal(
                    (await db.physicalRoom.findUniqueOrThrow({ where: { id: room.id } }))
                        .housekeepingStatus,
                    'DIRTY',
                );
                assert.equal((await parent()).status, 'CHECKED_OUT');
                const firstTask = (await directory.detail(room.id)).cleaningTasks[0];
                assert.ok(firstTask);
                assert.notEqual(firstTask.id, secondTask.id);
                assert.deepEqual((await directory.detail(destination.id)).cleaningTasks, []);
                assert.equal((await directory.detail(destination.id)).housekeepingStatus, 'READY');
                assert.equal(
                    await db.roomCleaningTask.count({
                        where: { bookingRoom: { bookingId: booking.id } },
                    }),
                    3,
                );
                const worklist = await fetch(
                    baseUrl + '/api/v1/staff/physical-rooms?state=CLEANING',
                    { headers },
                );
                assert.equal(worklist.status, 200);
                const listed = (await worklist.json()).data;
                assert.ok(listed.some((item: { id: number }) => item.id === room.id));
                assert.ok(!listed.some((item: { id: number }) => item.id === destination.id));
                await expectInQueue(false);
                assert.equal((await parent()).totalVnd, booking.totalVnd);
                assert.equal(
                    await db.bookingEvent.count({
                        where: { bookingId: booking.id, eventType: 'BOOKING_ROOM_UPDATED' },
                    }),
                    7,
                );
            },
        );
        await context.test(
            'staff and Origin boundaries reject forged lifecycle writes and strict inputs',
            async () => {
                const f = await fixture();
                const body = input('ASSIGN_ROOM', 1, f.room.id);
                assert.equal((await request(f.booking.id, body, null)).status, 401);
                assert.equal(
                    (await request(f.booking.id, undefined, null, undefined, 'room-options'))
                        .status,
                    401,
                );
                assert.equal(
                    (await request(f.booking.id, body, token, 'https://untrusted.example')).status,
                    403,
                );
                for (const data of [
                    { ...body, action: 'CANCEL' },
                    { ...body, expectedVersion: 0 },
                    { ...body, reason: '' },
                    { ...body, reason: 'x\u0000' },
                    { ...body, operationId: 'bad' },
                    { ...body, action: 'CHECK_IN' },
                    { ...body, status: 'CHECKED_OUT' },
                ])
                    assert.equal((await request(f.booking.id, data)).status, 422);
                assert.equal((await request(f.booking.id, body, receptionToken)).status, 200);
            },
        );
        await context.test(
            'assignment allocates every remaining night, preserves prices and replays once across database clients',
            async () => {
                const f = await fixture();
                const body = input('ASSIGN_ROOM', 1, f.room.id);
                const [first, replay] = await Promise.all([
                    service.apply(f.booking.id, body, admin.id),
                    other.apply(f.booking.id, body, admin.id),
                ]);
                assert.deepEqual(first, replay);
                assert.equal(first.version, 2);
                assert.equal(
                    await db.bookingRoomNight.count({
                        where: { bookingId: f.booking.id, releasedAt: null },
                    }),
                    f.dates.length,
                );
                assert.equal(
                    await db.bookingEvent.count({ where: { operationId: body.operationId } }),
                    1,
                );
                assert.equal(
                    (await db.booking.findUniqueOrThrow({ where: { id: f.booking.id } })).totalVnd,
                    f.booking.totalVnd,
                );
                await assert.rejects(
                    service.apply(f.booking.id, { ...body, reason: 'Changed payload' }, admin.id),
                    { code: 'IDEMPOTENCY_CONFLICT' },
                );
                await assert.rejects(service.apply(f.booking.id, body, receptionist.id), {
                    code: 'IDEMPOTENCY_CONFLICT',
                });
            },
        );
        await context.test(
            'the staff timeline shows assigned nights only and clears released nights',
            async () => {
                const f = await fixture();
                const path = `${baseUrl}/api/v1/staff/physical-rooms/timeline`;
                const headers = { Authorization: `Bearer ${receptionToken}` };
                assert.equal((await fetch(path)).status, 401);
                assert.equal((await fetch(`${path}?start=2026-02-30`, { headers })).status, 422);

                await service.apply(f.booking.id, input('ASSIGN_ROOM', 1, f.room.id), admin.id);
                const read = async () => {
                    const response = await fetch(`${path}?start=${today}`, { headers });
                    assert.equal(response.status, 200);
                    assert.equal(response.headers.get('cache-control'), 'no-store');
                    const result = await response.json();
                    assert.deepEqual(result.dates, getStayDates(today, addCalendarDays(today, 7)));
                    const row = result.data.find((room: { id: number }) => room.id === f.room.id);
                    assert.ok(row);
                    return row.assignments;
                };
                assert.deepEqual(
                    await read(),
                    f.dates.map((date) => ({
                        date,
                        reference: f.booking.reference,
                        checkIn: today,
                        checkOut: addCalendarDays(today, 2),
                    })),
                );
                await service.apply(f.booking.id, input('UNASSIGN_ROOM', 2), admin.id);
                assert.deepEqual(await read(), []);
            },
        );
        await context.test(
            'staff service requests keep accepted estimates and follow their reservation lifecycle',
            async () => {
                const f = await fixture();
                const otherBooking = await f.book();
                const service = await db.hotelService.create({
                    data: {
                        name: 'Service request breakfast',
                        description: 'Fictional service.',
                        priceVnd: 150000,
                        unit: 'PER_GUEST',
                        isPublished: true,
                    },
                });
                const path = `${baseUrl}/api/v1/staff/bookings`;
                const headers = {
                    Authorization: `Bearer ${receptionToken}`,
                    'Content-Type': 'application/json',
                    Origin: 'http://127.0.0.1:5173',
                };
                function send(
                    suffix: string,
                    body: object,
                    bookingId = f.booking.id,
                    bearer = receptionToken,
                ) {
                    return fetch(`${path}/${bookingId}/services${suffix}`, {
                        method: 'POST',
                        headers: { ...headers, Authorization: `Bearer ${bearer}` },
                        body: JSON.stringify(body),
                    });
                }
                const body = {
                    requestId: randomUUID(),
                    serviceId: service.id,
                    serviceDate: today,
                    quantity: 1,
                    expectedUnitPriceVnd: 150000,
                    expectedUnit: 'PER_GUEST',
                };
                assert.equal((await fetch(`${path}/${f.booking.id}/services`)).status, 401);
                assert.equal(
                    (await send('', { ...body, serviceDate: addCalendarDays(today, -1) })).status,
                    409,
                );
                assert.equal((await send('', { ...body, quantity: 999 })).status, 409);
                assert.equal((await send('', { ...body, expectedUnitPriceVnd: 1 })).status, 409);
                assert.equal((await send('', { ...body, totalVnd: 1 })).status, 422);
                await db.hotelService.update({
                    where: { id: service.id },
                    data: { advanceNoticeDays: 1 },
                });
                const tooSoon = await send('', body);
                assert.equal(tooSoon.status, 409);
                assert.match((await tooSoon.json()).message, /This service can be booked from/);
                assert.equal(
                    await db.bookingServiceRequest.count({ where: { id: body.requestId } }),
                    0,
                );
                await db.hotelService.update({
                    where: { id: service.id },
                    data: { advanceNoticeDays: 0 },
                });
                const first = await send('', body);
                assert.equal(first.status, 201);
                const firstRow = (await first.json()).data;
                assert.equal(firstRow.status, 'REQUESTED');
                assert.equal(firstRow.estimatedTotalVnd, '150000');
                await db.hotelService.update({
                    where: { id: service.id },
                    data: { priceVnd: 200000, isPublished: false },
                });
                const replay = await send('', body);
                assert.equal(replay.status, 201);
                assert.deepEqual((await replay.json()).data, firstRow);
                assert.equal((await send('', { ...body, quantity: 2 })).status, 409);
                assert.equal((await send('', { ...body, requestId: randomUUID() })).status, 409);
                assert.equal((await send('', body, otherBooking.id)).status, 409);
                const action = `/${body.requestId}/actions`;
                assert.equal(
                    (await send(action, { action: 'SCHEDULE' }, otherBooking.id)).status,
                    404,
                );
                assert.equal((await send(action, { action: 'FULFILL' })).status, 409);
                assert.equal((await send(action, { action: 'POST_CHARGE' })).status, 409);
                const scheduled = await send(action, { action: 'SCHEDULE' });
                assert.equal(scheduled.status, 200);
                assert.equal((await scheduled.json()).data.status, 'SCHEDULED');
                const fulfilled = await send(action, { action: 'FULFILL' });
                assert.equal(fulfilled.status, 200);
                const fulfilledRow = (await fulfilled.json()).data;
                assert.equal(fulfilledRow.status, 'FULFILLED');
                assert.equal(fulfilledRow.chargedAt, null);
                const paymentsPath = `${path}/${f.booking.id}/payments`;
                const balance = async () => {
                    const response = await fetch(paymentsPath, { headers });
                    assert.equal(response.status, 200);
                    return (await response.json()).data;
                };
                const beforeCharge = await balance();
                assert.equal(beforeCharge.serviceChargesVnd, '0');
                const posted = await Promise.all([
                    send(action, { action: 'POST_CHARGE' }),
                    send(action, { action: 'POST_CHARGE' }),
                ]);
                for (const response of posted) assert.equal(response.status, 200);
                const [charge, replayedCharge] = await Promise.all(
                    posted.map(async (response) => (await response.json()).data),
                );
                assert.ok(charge.chargedAt);
                assert.deepEqual(charge, replayedCharge);
                const afterCharge = await balance();
                assert.equal(afterCharge.bookingVersion, beforeCharge.bookingVersion + 1);
                assert.equal(afterCharge.agreementTotalVnd, f.booking.totalVnd.toString());
                assert.equal(afterCharge.serviceChargesVnd, '150000');
                const expectedDue = (f.booking.totalVnd + 150000n).toString();
                assert.equal(afterCharge.outstandingVnd, expectedDue);

                function collect(expectedVersion: number, amountVnd: string) {
                    return fetch(paymentsPath, {
                        method: 'POST',
                        headers,
                        body: JSON.stringify({
                            operationId: randomUUID(),
                            expectedVersion,
                            amountVnd,
                            method: 'CASH',
                            note: 'Fictional collection.',
                            acknowledged: true,
                        }),
                    });
                }
                assert.equal((await collect(beforeCharge.bookingVersion, expectedDue)).status, 409);
                assert.equal(
                    (
                        await collect(
                            afterCharge.bookingVersion,
                            (BigInt(expectedDue) + 1n).toString(),
                        )
                    ).status,
                    409,
                );
                assert.equal((await collect(afterCharge.bookingVersion, expectedDue)).status, 200);
                const settled = await balance();
                assert.equal(settled.outstandingVnd, '0');
                const reversal = {
                    action: 'REVERSE_CHARGE',
                    reason: 'Duplicate service recorded.',
                };
                assert.equal((await send(action, reversal)).status, 403);
                assert.equal(
                    (await send(action, { ...reversal, reason: '  ' }, f.booking.id, token)).status,
                    422,
                );
                const reversals = await Promise.all([
                    send(action, reversal, f.booking.id, token),
                    send(action, reversal, f.booking.id, token),
                ]);
                for (const response of reversals) assert.equal(response.status, 200);
                const [reversed, repeated] = await Promise.all(
                    reversals.map(async (response) => (await response.json()).data),
                );
                assert.deepEqual(reversed, repeated);
                assert.equal(reversed.chargedAt, charge.chargedAt);
                assert.ok(reversed.reversedAt);
                assert.equal(reversed.reversalReason, reversal.reason);
                assert.equal(
                    (
                        await send(
                            action,
                            { ...reversal, reason: 'Different reason.' },
                            f.booking.id,
                            token,
                        )
                    ).status,
                    409,
                );
                assert.equal((await send(action, { action: 'POST_CHARGE' })).status, 409);
                const afterReversal = await balance();
                assert.equal(afterReversal.bookingVersion, settled.bookingVersion + 1);
                assert.equal(afterReversal.serviceChargesVnd, '0');
                assert.equal(afterReversal.creditVnd, '150000');
                assert.equal(afterReversal.netPaidVnd, expectedDue);
                assert.deepEqual(afterReversal.entries, settled.entries);
                const stored = await db.bookingServiceRequest.findUniqueOrThrow({
                    where: { id: body.requestId },
                });
                assert.equal(stored.reversedById, admin.id);
                assert.equal((await send(action, { action: 'CANCEL' })).status, 409);
                await db.hotelService.update({
                    where: { id: service.id },
                    data: { isPublished: true },
                });
                const cancelInput = {
                    ...body,
                    requestId: randomUUID(),
                    expectedUnitPriceVnd: 200000,
                };
                assert.equal((await send('', cancelInput)).status, 201);
                const cancelled = await send(`/${cancelInput.requestId}/actions`, {
                    action: 'CANCEL',
                });
                assert.equal(cancelled.status, 200);
                assert.equal((await cancelled.json()).data.status, 'CANCELLED');
                assert.equal(
                    (await send(`/${cancelInput.requestId}/actions`, { action: 'POST_CHARGE' }))
                        .status,
                    409,
                );
                const listing = await fetch(`${path}/${f.booking.id}/services`, { headers });
                assert.equal(listing.status, 200);
                assert.equal((await listing.json()).data.length, 2);

                const worklistUrl = `${path}/service-worklist`;
                assert.equal((await fetch(worklistUrl)).status, 401);
                assert.equal(
                    (await fetch(`${worklistUrl}?date=2026-02-30`, { headers })).status,
                    422,
                );
                assert.equal((await fetch(`${worklistUrl}?status=BAD`, { headers })).status, 422);
                assert.equal(
                    (await fetch(worklistUrl + '?department=INVALID', { headers })).status,
                    422,
                );
                const openToday = await fetch(`${worklistUrl}?date=${today}`, { headers });
                assert.equal(openToday.status, 200);
                assert.equal(openToday.headers.get('cache-control'), 'no-store');
                const openRows = (await openToday.json()).data.items;
                assert.equal(
                    openRows.some(
                        (item) => item.id === body.requestId || item.id === cancelInput.requestId,
                    ),
                    false,
                );
                const completed = await fetch(`${worklistUrl}?date=${today}&status=FULFILLED`, {
                    headers,
                });
                const completedRows = (await completed.json()).data.items;
                assert.deepEqual(
                    completedRows.find((item) => item.id === body.requestId),
                    {
                        id: body.requestId,
                        name: service.name,
                        quantity: 1,
                        status: 'FULFILLED',
                        department: null,
                        booking: {
                            reference: f.booking.reference,
                            checkIn: today,
                            checkOut: addCalendarDays(today, 2),
                            status: 'CONFIRMED',
                        },
                    },
                );

                const tomorrow = addCalendarDays(today, 1);
                const ids = Array.from({ length: 26 }, () => randomUUID()).sort();
                await db.bookingServiceRequest.createMany({
                    data: ids.map((id) => ({
                        id,
                        bookingId: otherBooking.id,
                        serviceId: service.id,
                        serviceName: service.name,
                        unit: 'PER_GUEST',
                        unitPriceVnd: 200000,
                        quantity: 1,
                        serviceDate: toCalendarDate(tomorrow),
                        createdById: receptionist.id,
                        updatedById: receptionist.id,
                        status: 'SCHEDULED',
                    })),
                });
                const datedWorklist = worklistUrl + '?date=' + tomorrow;
                const unassignedUrl = datedWorklist + '&department=UNASSIGNED';
                const unassigned = (await (await fetch(unassignedUrl, { headers })).json()).data;
                assert.equal(unassigned.items.length, 25);
                assert.ok(unassigned.items.every((item) => item.department === null));
                await db.hotelService.update({
                    where: { id: service.id },
                    data: { department: 'FOOD_AND_BEVERAGE' },
                });
                assert.deepEqual(
                    (await (await fetch(unassignedUrl, { headers })).json()).data.items,
                    [],
                );
                const unrelatedUrl = datedWorklist + '&department=TRANSPORT';
                assert.deepEqual(
                    (await (await fetch(unrelatedUrl, { headers })).json()).data.items,
                    [],
                );
                const pageUrl = `${worklistUrl}?date=${tomorrow}&status=OPEN&department=FOOD_AND_BEVERAGE`;
                assert.equal(
                    (await fetch(pageUrl + '&reference=invalid', { headers })).status,
                    422,
                );
                const lookupUrl =
                    pageUrl +
                    '&reference=' +
                    encodeURIComponent(otherBooking.reference.toLowerCase());
                const firstPage = (await (await fetch(lookupUrl, { headers })).json()).data;
                assert.ok(
                    firstPage.items.every(
                        (item) => item.booking.reference === otherBooking.reference,
                    ),
                );
                assert.equal(firstPage.date, tomorrow);
                assert.ok(firstPage.items.every((item) => item.department === 'FOOD_AND_BEVERAGE'));
                assert.deepEqual(
                    firstPage.items.map((item) => item.id),
                    ids.slice(0, 25),
                );
                assert.equal(firstPage.nextCursor, ids[24]);
                const nextPage = (
                    await (
                        await fetch(`${lookupUrl}&cursor=${firstPage.nextCursor}`, { headers })
                    ).json()
                ).data;
                assert.deepEqual(
                    nextPage.items.map((item) => item.id),
                    [ids[25]],
                );
                assert.equal(nextPage.nextCursor, null);
                const moveInput = {
                    ...body,
                    requestId: randomUUID(),
                    expectedUnitPriceVnd: 200000,
                };
                const movable = await send('', moveInput);
                assert.equal(movable.status, 201);
                assert.equal((await movable.json()).data.scheduleVersion, 1);
                const moveAction = `/${moveInput.requestId}/actions`;
                assert.equal((await send(moveAction, { action: 'SCHEDULE' })).status, 200);
                const change = {
                    action: 'RESCHEDULE',
                    serviceDate: tomorrow,
                    expectedScheduleVersion: 1,
                };
                assert.equal(
                    (await send(moveAction, { ...change, serviceDate: addCalendarDays(today, 3) }))
                        .status,
                    409,
                );
                assert.equal((await send(action, change)).status, 409);
                await db.hotelService.update({
                    where: { id: service.id },
                    data: { advanceNoticeDays: 2 },
                });
                const tooEarlyToMove = await send(moveAction, change);
                assert.equal(tooEarlyToMove.status, 409);
                assert.match(
                    (await tooEarlyToMove.json()).message,
                    /This service can be booked from/,
                );
                await db.hotelService.update({
                    where: { id: service.id },
                    data: { advanceNoticeDays: 1 },
                });
                const moved = await send(moveAction, change);
                assert.equal(moved.status, 200);
                const movedRow = (await moved.json()).data;
                await db.hotelService.update({
                    where: { id: service.id },
                    data: { advanceNoticeDays: 0 },
                });
                assert.equal(movedRow.serviceDate, tomorrow);
                assert.equal(movedRow.originalServiceDate, today);
                assert.equal(movedRow.status, 'SCHEDULED');
                assert.equal(movedRow.unitPriceVnd, 200000);
                assert.equal(movedRow.scheduleVersion, 2);
                const secondBookingUrl = pageUrl + '&reference=' + f.booking.reference;
                const filtered = (await (await fetch(secondBookingUrl, { headers })).json()).data;
                assert.deepEqual(
                    filtered.items.map((item) => item.id),
                    [moveInput.requestId],
                );
                assert.deepEqual((await (await send(moveAction, change)).json()).data, movedRow);
                const stale = await send(moveAction, { ...change, serviceDate: today });
                assert.equal(stale.status, 409);
                assert.equal((await stale.json()).code, 'SERVICE_SCHEDULE_CHANGED');
                assert.deepEqual((await (await send('', moveInput)).json()).data, movedRow);
                assert.equal((await send('', { ...moveInput, serviceDate: tomorrow })).status, 409);
                const oldDay = (
                    await (
                        await fetch(`${worklistUrl}?date=${today}&status=SCHEDULED`, { headers })
                    ).json()
                ).data;
                assert.equal(
                    oldDay.items.some((item) => item.id === moveInput.requestId),
                    false,
                );
                assert.equal(
                    await db.bookingServiceRequest.count({
                        where: {
                            id: moveInput.requestId,
                            serviceDate: toCalendarDate(tomorrow),
                            status: 'SCHEDULED',
                        },
                    }),
                    1,
                );
                assert.equal((await balance()).totalVnd, afterReversal.totalVnd);
                const booking = await db.booking.findUniqueOrThrow({ where: { id: f.booking.id } });
                assert.equal(booking.totalVnd, f.booking.totalVnd);
                await db.hotelService.update({
                    where: { id: service.id },
                    data: { isPublished: false },
                });
            },
        );
        await context.test(
            'daily service capacity serializes requests and releases cancelled slots',
            async () => {
                const f = await fixture();
                const second = await f.book();
                const transfer = await db.hotelService.create({
                    data: {
                        name: 'Airport transfer with daily limit',
                        description: 'Fictional transfer.',
                        unit: 'PER_STAY',
                        priceVnd: 150000,
                        isPublished: true,
                        dailyCapacity: 1,
                    },
                });
                const dayAfter = addCalendarDays(today, 1);
                const requests = [f.booking, second].map(({ id }) => ({
                    bookingId: id,
                    input: {
                        requestId: randomUUID(),
                        serviceId: transfer.id,
                        serviceDate: today,
                        expectedUnit: 'PER_STAY',
                        expectedUnitPriceVnd: 150000,
                        quantity: 1,
                    },
                }));
                function send(bookingId: string, input: object, actionId?: string) {
                    const suffix = actionId ? `/${actionId}/actions` : '';
                    return fetch(
                        `${baseUrl}/api/v1/staff/bookings/${bookingId}/services${suffix}`,
                        {
                            method: 'POST',
                            headers: {
                                Authorization: `Bearer ${receptionToken}`,
                                'Content-Type': 'application/json',
                                Origin: 'http://127.0.0.1:5173',
                            },
                            body: JSON.stringify(input),
                        },
                    );
                }
                const responses = await Promise.all(
                    requests.map(({ bookingId, input }) => send(bookingId, input)),
                );
                assert.deepEqual(responses.map((r) => r.status).sort(), [201, 409]);
                const winnerIndex = responses.findIndex((r) => r.status === 201);
                const winner = requests[winnerIndex];
                const loser = requests[1 - winnerIndex];
                assert.equal(
                    (await responses[1 - winnerIndex].json()).code,
                    'SERVICE_CAPACITY_REACHED',
                );
                assert.equal((await send(winner.bookingId, winner.input)).status, 201);
                assert.equal(
                    (await send(loser.bookingId, { ...loser.input, serviceDate: dayAfter })).status,
                    201,
                );
                const move = {
                    action: 'RESCHEDULE',
                    serviceDate: dayAfter,
                    expectedScheduleVersion: 1,
                };
                const rejected = await send(winner.bookingId, move, winner.input.requestId);
                assert.equal(rejected.status, 409);
                assert.equal((await rejected.json()).code, 'SERVICE_CAPACITY_REACHED');
                assert.equal(
                    (await send(loser.bookingId, { action: 'CANCEL' }, loser.input.requestId))
                        .status,
                    200,
                );
                assert.equal(
                    (await send(winner.bookingId, move, winner.input.requestId)).status,
                    200,
                );
                const replacement = { ...loser.input, requestId: randomUUID() };
                assert.equal((await send(loser.bookingId, replacement)).status, 201);
                assert.equal(
                    (await send(loser.bookingId, { action: 'SCHEDULE' }, replacement.requestId))
                        .status,
                    200,
                );
                assert.equal(
                    (await send(loser.bookingId, { action: 'FULFILL' }, replacement.requestId))
                        .status,
                    200,
                );
                const afterFulfillment = await send(winner.bookingId, {
                    ...winner.input,
                    requestId: randomUUID(),
                });
                assert.equal(afterFulfillment.status, 409);
                assert.equal((await afterFulfillment.json()).code, 'SERVICE_CAPACITY_REACHED');
                await db.hotelService.update({
                    where: { id: transfer.id },
                    data: { isPublished: false },
                });
            },
        );
        await context.test(
            'two bookings racing for the same physical room have one winner and no partial allocation',
            async () => {
                const f = await fixture();
                const second = await f.book();
                const results = await Promise.allSettled([
                    service.apply(f.booking.id, input('ASSIGN_ROOM', 1, f.room.id), admin.id),
                    other.apply(second.id, input('ASSIGN_ROOM', 1, f.room.id), receptionist.id),
                ]);
                assert.equal(results.filter((row) => row.status === 'fulfilled').length, 1);
                assert.equal(
                    await db.bookingRoomNight.count({
                        where: { physicalRoomId: f.room.id, releasedAt: null },
                    }),
                    f.dates.length,
                );
                const failure = results.find((row) => row.status === 'rejected');
                assert.ok(failure?.status === 'rejected');
                assert.equal(failure.reason.code, 'ROOM_ASSIGNMENT_CONFLICT');
            },
        );
        await context.test(
            'room options exclude overlapping, inactive and wrong-type rooms but permit adjacent stays',
            async () => {
                const f = await fixture(addCalendarDays(today, 3), addCalendarDays(today, 5));
                await service.apply(f.booking.id, input('ASSIGN_ROOM', 1, f.room.id), admin.id);
                const adjacent = await f.book(addCalendarDays(today, 5), addCalendarDays(today, 6));
                await service.apply(adjacent.id, input('ASSIGN_ROOM', 1, f.room.id), admin.id);
                const otherBooking = await f.book();
                assert.equal((await service.roomOptions(otherBooking.id)).data.length, 0);
                await service.apply(f.booking.id, input('UNASSIGN_ROOM', 2), admin.id);
                assert.equal((await service.roomOptions(otherBooking.id)).data[0].id, f.room.id);
                await db.physicalRoom.update({
                    where: { id: f.room.id },
                    data: { isActive: false },
                });
                assert.equal((await service.roomOptions(otherBooking.id)).data.length, 0);
                await assert.rejects(
                    service.apply(otherBooking.id, input('ASSIGN_ROOM', 1, f.room.id), admin.id),
                    { code: 'ROOM_NOT_ELIGIBLE' },
                );
            },
        );
        await context.test(
            'same-version actions cannot cross and directory changes cannot invalidate assigned rooms',
            async () => {
                const f = await fixture();
                await service.apply(f.booking.id, input('ASSIGN_ROOM', 1, f.room.id), admin.id);
                await assert.rejects(
                    directory.update(
                        f.room.id,
                        {
                            number: f.room.number,
                            floor: 1,
                            roomTypeId: f.type.id,
                            isActive: false,
                            expectedVersion: 1,
                        },
                        admin.id,
                    ),
                    { code: 'ROOM_IN_USE' },
                );
                const results = await Promise.allSettled([
                    service.apply(f.booking.id, input('CHECK_IN', 2), admin.id),
                    other.apply(f.booking.id, input('UNASSIGN_ROOM', 2), receptionist.id),
                ]);
                assert.equal(results.filter((row) => row.status === 'fulfilled').length, 1);
                const failure = results.find((row) => row.status === 'rejected');
                assert.ok(failure?.status === 'rejected');
                assert.equal(failure.reason.code, 'BOOKING_CHANGED');
            },
        );
        await context.test(
            'check-in requires a Ready room and valid hotel dates; in-house moves preserve history',
            async () => {
                const f = await fixture();
                await assert.rejects(service.apply(f.booking.id, input('CHECK_IN'), admin.id), {
                    code: 'ROOM_REQUIRED',
                });
                await service.apply(f.booking.id, input('ASSIGN_ROOM', 1, f.room.id), admin.id);
                const notReady = await directory.updateHousekeeping(
                    f.room.id,
                    { status: 'DIRTY', expectedVersion: f.room.version },
                    receptionist.id,
                );
                const arrival = input('CHECK_IN', 2);
                const blocked = await request(f.booking.id, arrival, receptionToken);
                assert.equal(blocked.status, 409);
                assert.equal((await blocked.json()).code, 'ROOM_NOT_READY');
                const pending = await db.booking.findUniqueOrThrow({ where: { id: f.booking.id } });
                assert.equal(pending.status, 'CONFIRMED');
                assert.equal(pending.version, 2);
                assert.equal(pending.checkedInAt, null);
                await directory.updateHousekeeping(
                    f.room.id,
                    { status: 'READY', expectedVersion: notReady.version },
                    receptionist.id,
                );
                const checkedIn = await service.apply(f.booking.id, arrival, receptionist.id);
                assert.equal(checkedIn.status, 'CHECKED_IN');
                await assert.rejects(
                    service.apply(f.booking.id, input('UNASSIGN_ROOM', 3), admin.id),
                    { code: 'INVALID_BOOKING_STATE' },
                );
                const newRoom = await db.physicalRoom.create({
                    data: {
                        number: randomUUID().slice(0, 12).toUpperCase(),
                        floor: 2,
                        roomTypeId: f.type.id,
                    },
                });
                const move = input('ASSIGN_ROOM', 3, newRoom.id);
                await assert.rejects(service.apply(f.booking.id, move, admin.id), {
                    code: 'ROOM_MOVE_NOT_READY',
                });
                assert.deepEqual((await directory.detail(f.room.id)).cleaningTasks, []);
                await directory.updateHousekeeping(
                    newRoom.id,
                    { status: 'READY', expectedVersion: newRoom.version },
                    admin.id,
                );
                const moved = await service.apply(f.booking.id, move, admin.id);
                const vacated = await directory.detail(f.room.id);
                assert.equal(vacated.housekeepingStatus, 'DIRTY');
                assert.equal(vacated.cleaningTasks.length, 1);
                const task = vacated.cleaningTasks[0];
                assert.equal(task.source, 'ROOM_MOVE');
                assert.equal((await sendCleaningAction(f.room.id, task.id, 'CLAIM')).status, 200);
                assert.equal(
                    (await sendCleaningAction(f.room.id, task.id, 'COMPLETE')).status,
                    200,
                );
                assert.deepEqual(await other.apply(f.booking.id, move, admin.id), moved);
                assert.equal((await directory.detail(f.room.id)).housekeepingStatus, 'READY');
                assert.equal(
                    await db.bookingRoomNight.count({
                        where: {
                            bookingId: f.booking.id,
                            physicalRoomId: f.room.id,
                            releasedAt: { not: null },
                        },
                    }),
                    f.dates.length,
                );
                assert.equal(
                    (await db.booking.findUniqueOrThrow({ where: { id: f.booking.id } }))
                        .assignedRoomId,
                    newRoom.id,
                );
                const cancellation = createBookingCancellationService(db);
                assert.equal(
                    (await cancellation.preview(f.booking.id, { kind: 'STAFF' })).unavailableReason,
                    'NOT_CONFIRMED',
                );
                await assert.rejects(
                    cancellation.cancel(f.booking.id, 'Invalid cancellation', {
                        kind: 'STAFF',
                        staffId: admin.id,
                    }),
                    { code: 'BOOKING_NOT_CANCELLABLE' },
                );
                const returned = await service.apply(
                    f.booking.id,
                    input('ASSIGN_ROOM', 4, f.room.id),
                    admin.id,
                );
                assert.equal(returned.status, 'CHECKED_IN');
                await service.apply(f.booking.id, input('CHECK_OUT', 5), receptionist.id);
                const tasks = await db.roomCleaningTask.findMany({
                    where: { bookingRoom: { bookingId: f.booking.id } },
                });
                assert.equal(tasks.length, 3);
                assert.equal(tasks.filter((entry) => entry.source === 'ROOM_MOVE').length, 2);
                assert.equal(tasks.filter((entry) => entry.source === 'CHECKOUT').length, 1);
                assert.equal((await directory.detail(f.room.id)).housekeepingStatus, 'DIRTY');
                assert.equal((await directory.detail(newRoom.id)).housekeepingStatus, 'DIRTY');

                const future = await fixture(addCalendarDays(today, 3), addCalendarDays(today, 4));
                await service.apply(
                    future.booking.id,
                    input('ASSIGN_ROOM', 1, future.room.id),
                    admin.id,
                );
                await assert.rejects(
                    service.apply(future.booking.id, input('CHECK_IN', 2), admin.id),
                    { code: 'STAY_DATE_INVALID' },
                );
            },
        );
        await context.test(
            'early departure releases unused nightly capacity without changing accepted charges',
            async () => {
                const f = await fixture();
                await service.apply(f.booking.id, input('ASSIGN_ROOM', 1, f.room.id), admin.id);
                await service.apply(f.booking.id, input('CHECK_IN', 2), receptionist.id);
                await db.$executeRaw`UPDATE bookings SET checked_in_at = clock_timestamp() + INTERVAL '1 minute' WHERE id = ${f.booking.id}::uuid`;
                const body = input('CHECK_OUT', 3);
                const receipt = await service.apply(f.booking.id, body, receptionist.id);
                assert.equal(receipt.status, 'CHECKED_OUT');
                const room = () => db.physicalRoom.findUniqueOrThrow({ where: { id: f.room.id } });
                assert.equal((await room()).housekeepingStatus, 'DIRTY');
                assert.equal((await room()).version, f.room.version + 1);
                const recorded = await db.booking.findUniqueOrThrow({
                    where: { id: f.booking.id },
                });
                assert.ok(
                    recorded.checkedOutAt &&
                        recorded.checkedInAt &&
                        recorded.checkedOutAt >= recorded.checkedInAt,
                );
                assert.equal(
                    await db.bookingNight.count({
                        where: { bookingId: f.booking.id, releasedAt: null },
                    }),
                    0,
                );
                assert.equal(
                    (await db.booking.findUniqueOrThrow({ where: { id: f.booking.id } })).totalVnd,
                    f.booking.totalVnd,
                );
                const task = (await directory.detail(f.room.id)).cleaningTasks[0];
                assert.ok(task);
                assert.equal(
                    (await sendCleaningAction(f.room.id, task.id, 'CLAIM', null)).status,
                    401,
                );
                await assert.rejects(
                    directory.updateHousekeeping(
                        f.room.id,
                        { status: 'READY', expectedVersion: f.room.version + 1 },
                        receptionist.id,
                    ),
                    { code: 'CLEANING_TASK_OPEN' },
                );
                const [staffClaim, adminClaim] = await Promise.all([
                    sendCleaningAction(f.room.id, task.id, 'CLAIM'),
                    sendCleaningAction(f.room.id, task.id, 'CLAIM', token),
                ]);
                assert.equal(
                    Number(staffClaim.status === 200) + Number(adminClaim.status === 200),
                    1,
                );
                const winner = staffClaim.status === 200 ? receptionToken : token;
                const losing = staffClaim.status === 200 ? adminClaim : staffClaim;
                assert.equal(losing.status, 409);
                assert.equal((await losing.json()).code, 'CLEANING_TASK_CLAIMED');
                assert.equal((await room()).housekeepingStatus, 'CLEANING');
                const claimVersion = (await room()).version;
                assert.equal(
                    (await sendCleaningAction(f.room.id, task.id, 'CLAIM', winner)).status,
                    200,
                );
                assert.equal((await room()).version, claimVersion);
                const complete = await sendCleaningAction(f.room.id, task.id, 'COMPLETE', winner);
                assert.equal(complete.status, 200);
                const cleaned = (await complete.json()).data;
                assert.deepEqual(cleaned.cleaningTasks, []);
                assert.equal(
                    (await sendCleaningAction(f.room.id, task.id, 'COMPLETE', winner)).status,
                    200,
                );
                assert.equal(
                    await db.roomCleaningTask.count({ where: { physicalRoomId: f.room.id } }),
                    1,
                );
                assert.deepEqual(await other.apply(f.booking.id, body, receptionist.id), receipt);
                assert.equal((await room()).housekeepingStatus, 'READY');
                assert.equal((await room()).version, cleaned.version);
            },
        );
        await context.test(
            'overdue in-house guests block a new arrival until checkout, which is replay-safe and terminal',
            async () => {
                const f = await fixture(addCalendarDays(today, -2), today);
                await db.booking.update({
                    where: { id: f.booking.id },
                    data: {
                        status: 'CHECKED_IN',
                        assignedRoomId: f.room.id,
                        checkedInAt: toCalendarDate(addCalendarDays(today, -2)),
                    },
                });
                await db.bookingRoomNight.createMany({
                    data: f.dates.map((date) => ({
                        bookingId: f.booking.id,
                        stayDate: toCalendarDate(date),
                        physicalRoomId: f.room.id,
                    })),
                });
                const next = await f.book(today, addCalendarDays(today, 2));
                await assert.rejects(
                    service.apply(next.id, input('ASSIGN_ROOM', 1, f.room.id), admin.id),
                    { code: 'ROOM_STILL_OCCUPIED' },
                );
                const body = input('CHECK_OUT');
                const receipt = await service.apply(f.booking.id, body, receptionist.id);
                assert.equal(receipt.status, 'CHECKED_OUT');
                assert.deepEqual(await other.apply(f.booking.id, body, receptionist.id), receipt);
                await assert.rejects(service.apply(f.booking.id, input('CHECK_IN', 2), admin.id), {
                    code: 'INVALID_BOOKING_STATE',
                });
                await service.apply(next.id, input('ASSIGN_ROOM', 1, f.room.id), admin.id);
            },
        );
        await context.test(
            'no-show releases capacity once, retains accepted money and cannot be cancelled or checked in',
            async () => {
                const f = await fixture(addCalendarDays(today, -1), addCalendarDays(today, 2));
                await service.apply(f.booking.id, input('ASSIGN_ROOM', 1, f.room.id), admin.id);
                const body = input('NO_SHOW', 2);
                const receipt = await service.apply(f.booking.id, body, admin.id);
                assert.equal(receipt.status, 'NO_SHOW');
                const roomAfterNoShow = await db.physicalRoom.findUniqueOrThrow({
                    where: { id: f.room.id },
                });
                assert.equal(roomAfterNoShow.housekeepingStatus, f.room.housekeepingStatus);
                assert.equal(roomAfterNoShow.version, f.room.version);
                assert.deepEqual((await directory.detail(f.room.id)).cleaningTasks, []);
                assert.deepEqual(await other.apply(f.booking.id, body, admin.id), receipt);
                assert.equal(
                    await db.bookingNight.count({
                        where: { bookingId: f.booking.id, releasedAt: null },
                    }),
                    0,
                );
                assert.equal(
                    await db.bookingRoomNight.count({
                        where: { bookingId: f.booking.id, releasedAt: null },
                    }),
                    0,
                );
                const saved = await db.booking.findUniqueOrThrow({ where: { id: f.booking.id } });
                assert.equal(saved.totalVnd, f.booking.totalVnd);
                await assert.rejects(service.apply(f.booking.id, input('CHECK_IN', 3), admin.id), {
                    code: 'INVALID_BOOKING_STATE',
                });
                const current = await fixture();
                await assert.rejects(
                    service.apply(current.booking.id, input('NO_SHOW'), admin.id),
                    { code: 'STAY_DATE_INVALID' },
                );
            },
        );
        await context.test(
            'cancellation releases physical allocations and stale operations cannot resurrect the booking',
            async () => {
                const f = await fixture(addCalendarDays(today, 3), addCalendarDays(today, 4));
                await service.apply(f.booking.id, input('ASSIGN_ROOM', 1, f.room.id), admin.id);
                await createBookingCancellationService(db).cancel(
                    f.booking.id,
                    'Fictional cancellation.',
                    { kind: 'STAFF', staffId: receptionist.id },
                );
                assert.equal(
                    await db.bookingRoomNight.count({
                        where: { bookingId: f.booking.id, releasedAt: null },
                    }),
                    0,
                );
                await assert.rejects(service.apply(f.booking.id, input('CHECK_IN', 2), admin.id), {
                    code: 'BOOKING_CHANGED',
                });
            },
        );
        await context.test(
            'operation event failures roll back room assignment, booking version and all nightly rows',
            async () => {
                const f = await fixture();
                await db.$executeRawUnsafe(
                    `CREATE FUNCTION reject_stay_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.operation_id IS NOT NULL THEN RAISE EXCEPTION 'test operation failure'; END IF; RETURN NEW; END $$`,
                );
                await db.$executeRawUnsafe(
                    'CREATE TRIGGER reject_stay_event BEFORE INSERT ON booking_events FOR EACH ROW EXECUTE FUNCTION reject_stay_event()',
                );
                try {
                    await assert.rejects(
                        service.apply(f.booking.id, input('ASSIGN_ROOM', 1, f.room.id), admin.id),
                    );
                } finally {
                    await db.$executeRawUnsafe('DROP TRIGGER reject_stay_event ON booking_events');
                    await db.$executeRawUnsafe('DROP FUNCTION reject_stay_event()');
                }
                assert.equal(
                    (await db.booking.findUniqueOrThrow({ where: { id: f.booking.id } })).version,
                    1,
                );
                assert.equal(
                    await db.bookingRoomNight.count({ where: { bookingId: f.booking.id } }),
                    0,
                );
            },
        );
        await context.test(
            'PostgreSQL rejects direct overlapping room allocations and impossible lifecycle states',
            async () => {
                const f = await fixture();
                const second = await f.book();
                await service.apply(f.booking.id, input('ASSIGN_ROOM', 1, f.room.id), admin.id);
                await assert.rejects(
                    db.bookingRoomNight.create({
                        data: {
                            bookingId: second.id,
                            physicalRoomId: f.room.id,
                            stayDate: toCalendarDate(f.dates[0]),
                        },
                    }),
                );
                await assert.rejects(
                    db.booking.update({ where: { id: second.id }, data: { status: 'CHECKED_IN' } }),
                );
                await assert.rejects(
                    db.bookingEvent.create({
                        data: { bookingId: second.id, eventType: 'NO_SHOW', newStatus: 'NO_SHOW' },
                    }),
                );
            },
        );
        await context.test(
            'disabled staff cannot replay a successful operation or bypass the service permission check',
            async () => {
                const f = await fixture();
                const body = input('ASSIGN_ROOM', 1, f.room.id);
                await service.apply(f.booking.id, body, receptionist.id);
                await db.staffUser.update({
                    where: { id: receptionist.id },
                    data: { isActive: false },
                });
                assert.equal((await request(f.booking.id, body, receptionToken)).status, 401);
                await assert.rejects(other.apply(f.booking.id, body, receptionist.id), {
                    code: 'INVALID_CREDENTIALS',
                });
            },
        );
    } finally {
        await otherDb.$disconnect();
    }
}
