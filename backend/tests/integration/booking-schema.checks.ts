import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { TestContext } from 'node:test';
import type { Pool, PoolClient } from 'pg';

type BookingFixture = {
    roomTypeId: number;
    otherRoomTypeId: number;
    bookingId: string;
    reference: string;
};

async function createFixture(client: PoolClient): Promise<BookingFixture> {
    const rooms = await client.query<{ id: number }>(
        `INSERT INTO room_types
            (slug, name, description, price_per_night, max_guests, updated_at)
         VALUES ($1, 'Schema Deluxe', 'Fictional schema fixture', 1500000, 3, now()),
                ($2, 'Schema Suite', 'Another fictional fixture', 2500000, 4, now())
         RETURNING id`,
        [`schema-deluxe-${randomUUID()}`, `schema-suite-${randomUUID()}`],
    );
    assert.equal(rooms.rows.length, 2);
    const [room, otherRoom] = rooms.rows;
    assert.ok(room);
    assert.ok(otherRoom);
    const roomTypeId = room.id;
    const otherRoomTypeId = otherRoom.id;

    await client.query(
        `INSERT INTO room_inventory_days (room_type_id, stay_date, allotment)
         SELECT room_id, stay_date, 6 FROM unnest($1::integer[]) AS room_id
         CROSS JOIN (VALUES (DATE '2030-12-10'), (DATE '2030-12-11')) AS days(stay_date)`,
        [[roomTypeId, otherRoomTypeId]],
    );

    const bookingId = randomUUID();
    const reference = `TEST-${randomUUID().replaceAll('-', '').slice(0, 24)}`;
    await client.query(
        `INSERT INTO bookings
            (id, reference, room_type_id, check_in, check_out, guests,
             guest_name, guest_email, guest_phone, room_name_snapshot,
             room_subtotal_vnd, total_vnd, policy_snapshot, cancellation_deadline_at, updated_at)
         VALUES ($1, $2, $3, '2030-12-10', '2030-12-12', 2,
                 'Fictional Guest', 'guest@example.test', '+84000000000', 'Schema Deluxe',
                 3200000000, 3200000000, $4::jsonb, '2030-12-09T11:00:00Z', now())`,
        [
            bookingId,
            reference,
            roomTypeId,
            JSON.stringify({ version: 'test-v1', terms: 'Test only' }),
        ],
    );
    return { roomTypeId, otherRoomTypeId, bookingId, reference };
}

async function expectConstraint(
    client: PoolClient,
    sql: string,
    values: unknown[],
    code: string,
    constraint: string,
): Promise<void> {
    // PostgreSQL aborts a transaction after a failed statement; isolate each expected failure.
    await client.query('SAVEPOINT expected_constraint_failure');
    try {
        await assert.rejects(client.query(sql, values), (error: unknown) => {
            assert.ok(error instanceof Error);
            assert.ok('code' in error);
            assert.ok('constraint' in error);
            assert.equal(error.code, code);
            assert.equal(error.constraint, constraint);
            return true;
        });
    } finally {
        await client.query('ROLLBACK TO SAVEPOINT expected_constraint_failure');
        await client.query('RELEASE SAVEPOINT expected_constraint_failure');
    }
}

export async function runBookingSchemaChecks(context: TestContext, pool: Pool): Promise<void> {
    await context.test('upgrade preserves existing catalogue, rates and inventory', async () => {
        const client = await pool.connect();
        const schema = `booking_upgrade_${randomUUID().replaceAll('-', '')}`;
        let createdSchema = false;
        try {
            const current = await client.query<{ name: string }>(
                'SELECT current_database() AS name',
            );
            assert.ok(current.rows[0]?.name.startsWith('hotelwebapp_test_'));
            // Generated identifier, isolated inside the suite-owned disposable database.
            await client.query(`CREATE SCHEMA "${schema}"`);
            createdSchema = true;
            await client.query(`SET search_path TO "${schema}"`);
            for (const migration of [
                '20261130000100_create_room_types',
                '20261130000200_add_nightly_rates_inventory',
            ]) {
                await client.query(
                    readFileSync(`prisma/migrations/${migration}/migration.sql`, 'utf8'),
                );
            }
            const room = await client.query<{ id: number }>(
                `INSERT INTO room_types
                 (slug, name, description, price_per_night, max_guests, updated_at)
                 VALUES ('upgrade-room', 'Existing Room', 'Existing description', 1234567, 2, now())
                 RETURNING id`,
            );
            assert.ok(room.rows[0]);
            const id = room.rows[0].id;
            await client.query(
                `INSERT INTO room_inventory_days (room_type_id, stay_date, allotment, blocked, stop_sell)
                 VALUES ($1, '2030-12-10', 7, 2, true)`,
                [id],
            );
            await client.query(
                `INSERT INTO room_daily_rates (room_type_id, stay_date, price_per_night)
                 VALUES ($1, '2030-12-10', 2345678)`,
                [id],
            );
            const before = await client.query(
                `SELECT r.name, r.description, r.price_per_night AS starting_price,
                        i.allotment, i.blocked, i.stop_sell, d.price_per_night AS dated_price
                 FROM room_types r JOIN room_inventory_days i ON i.room_type_id = r.id
                 JOIN room_daily_rates d ON (d.room_type_id, d.stay_date) = (i.room_type_id, i.stay_date)`,
            );
            await client.query(
                readFileSync(
                    'prisma/migrations/20261204000100_add_booking_schema/migration.sql',
                    'utf8',
                ),
            );
            const after = await client.query(
                `SELECT r.name, r.description, r.price_per_night AS starting_price,
                        i.allotment, i.blocked, i.stop_sell, d.price_per_night AS dated_price
                 FROM room_types r JOIN room_inventory_days i ON i.room_type_id = r.id
                 JOIN room_daily_rates d ON (d.room_type_id, d.stay_date) = (i.room_type_id, i.stay_date)`,
            );
            assert.deepEqual(after.rows, before.rows);
            assert.equal((await client.query('SELECT id FROM bookings')).rowCount, 0);
        } finally {
            await client.query('ROLLBACK');
            await client.query('RESET search_path');
            if (createdSchema) await client.query(`DROP SCHEMA "${schema}" CASCADE`);
            client.release();
        }
    });

    async function runCase(
        name: string,
        check: (client: PoolClient, fixture: BookingFixture) => Promise<void>,
    ): Promise<void> {
        await context.test(name, async () => {
            const client = await pool.connect();
            try {
                await client.query('BEGIN');
                await check(client, await createFixture(client));
            } finally {
                await client.query('ROLLBACK');
                client.release();
            }
        });
    }

    await runCase(
        'preserves accepted prices and exact totals after catalogue edits',
        async (db, f) => {
            await db.query(
                `INSERT INTO booking_nights (booking_id, room_type_id, stay_date, price_vnd)
             VALUES ($1, $2, '2030-12-10', 1500000000), ($1, $2, '2030-12-11', 1700000000)`,
                [f.bookingId, f.roomTypeId],
            );
            await db.query(
                `INSERT INTO room_daily_rates (room_type_id, stay_date, price_per_night)
             VALUES ($1, '2030-12-10', 999999)`,
                [f.roomTypeId],
            );
            await db.query('UPDATE room_types SET name = $1 WHERE id = $2', [
                'New name',
                f.roomTypeId,
            ]);
            const booking = await db.query<{ total: string; room_name_snapshot: string }>(
                'SELECT total_vnd::text AS total, room_name_snapshot FROM bookings WHERE id = $1',
                [f.bookingId],
            );
            assert.deepEqual(booking.rows, [
                { total: '3200000000', room_name_snapshot: 'Schema Deluxe' },
            ]);
            const nights = await db.query<{ price_vnd: number }>(
                'SELECT price_vnd FROM booking_nights WHERE booking_id = $1 ORDER BY stay_date',
                [f.bookingId],
            );
            assert.deepEqual(nights.rows, [{ price_vnd: 1500000000 }, { price_vnd: 1700000000 }]);
        },
    );

    await runCase('rejects invalid stay lengths and nonpositive guest counts', async (db, f) => {
        for (const departure of ['2030-12-09', '2030-12-10', '2031-01-10']) {
            await expectConstraint(
                db,
                'UPDATE bookings SET check_out = $1 WHERE id = $2',
                [departure, f.bookingId],
                '23514',
                'bookings_stay_length_valid',
            );
        }
        for (const guests of [0, -1]) {
            await expectConstraint(
                db,
                'UPDATE bookings SET guests = $1 WHERE id = $2',
                [guests, f.bookingId],
                '23514',
                'bookings_guests_positive',
            );
        }
        await db.query('UPDATE bookings SET check_out = $1 WHERE id = $2', [
            '2031-01-09',
            f.bookingId,
        ]);
    });

    await runCase(
        'rejects invalid money, currency, policy and blank contact snapshots',
        async (db, f) => {
            await expectConstraint(
                db,
                'UPDATE bookings SET total_vnd = -1 WHERE id = $1',
                [f.bookingId],
                '23514',
                'bookings_amounts_valid',
            );
            await expectConstraint(
                db,
                'UPDATE bookings SET total_vnd = total_vnd + 1 WHERE id = $1',
                [f.bookingId],
                '23514',
                'bookings_amounts_valid',
            );
            await expectConstraint(
                db,
                "UPDATE bookings SET currency = 'USD' WHERE id = $1",
                [f.bookingId],
                '23514',
                'bookings_currency_vnd',
            );
            for (const policy of [[], {}, { version: null }, { version: '' }]) {
                await expectConstraint(
                    db,
                    'UPDATE bookings SET policy_snapshot = $1::jsonb WHERE id = $2',
                    [JSON.stringify(policy), f.bookingId],
                    '23514',
                    'bookings_policy_version_valid',
                );
            }
            await expectConstraint(
                db,
                "UPDATE bookings SET guest_name = '  ' WHERE id = $1",
                [f.bookingId],
                '23514',
                'bookings_contact_not_blank',
            );
        },
    );

    await runCase('rejects duplicate public references', async (db, f) => {
        await expectConstraint(
            db,
            `INSERT INTO bookings
             (id, reference, room_type_id, check_in, check_out, guests, guest_name, guest_email,
              guest_phone, status, room_name_snapshot, room_subtotal_vnd, total_vnd, currency,
              policy_snapshot, cancellation_deadline_at, created_at, updated_at, cancelled_at)
             SELECT $1::uuid, reference, room_type_id, check_in, check_out,
             guests, guest_name, guest_email, guest_phone, status, room_name_snapshot,
             room_subtotal_vnd, total_vnd, currency, policy_snapshot, cancellation_deadline_at,
             created_at, updated_at, cancelled_at FROM bookings WHERE id = $2`,
            [randomUUID(), f.bookingId],
            '23505',
            'bookings_reference_key',
        );
    });

    await runCase(
        'rejects allocations for a different room type or missing inventory night',
        async (db, f) => {
            const insert = `INSERT INTO booking_nights (booking_id, room_type_id, stay_date, price_vnd)
                        VALUES ($1, $2, $3, 1500000)`;
            await expectConstraint(
                db,
                insert,
                [f.bookingId, f.otherRoomTypeId, '2030-12-10'],
                '23503',
                'booking_nights_booking_fkey',
            );
            await expectConstraint(
                db,
                insert,
                [f.bookingId, f.roomTypeId, '2030-12-12'],
                '23503',
                'booking_nights_inventory_fkey',
            );
        },
    );

    await runCase('rejects duplicate nights and negative nightly prices', async (db, f) => {
        const insert = `INSERT INTO booking_nights (booking_id, room_type_id, stay_date, price_vnd)
                        VALUES ($1, $2, '2030-12-10', $3)`;
        await expectConstraint(
            db,
            insert,
            [f.bookingId, f.roomTypeId, -1],
            '23514',
            'booking_nights_price_nonnegative',
        );
        await db.query(insert, [f.bookingId, f.roomTypeId, 1500000]);
        await expectConstraint(
            db,
            insert,
            [f.bookingId, f.roomTypeId, 1500000],
            '23505',
            'booking_nights_pkey',
        );
        await expectConstraint(
            db,
            'DELETE FROM bookings WHERE id = $1',
            [f.bookingId],
            '23001',
            'booking_nights_booking_fkey',
        );
        await expectConstraint(
            db,
            "DELETE FROM room_inventory_days WHERE room_type_id = $1 AND stay_date = '2030-12-10'",
            [f.roomTypeId],
            '23001',
            'booking_nights_inventory_fkey',
        );
    });

    await runCase('keeps cancellation timestamps consistent with booking status', async (db, f) => {
        await expectConstraint(
            db,
            "UPDATE bookings SET status = 'CANCELLED' WHERE id = $1",
            [f.bookingId],
            '23514',
            'bookings_cancellation_state_valid',
        );
        await expectConstraint(
            db,
            'UPDATE bookings SET cancelled_at = now() WHERE id = $1',
            [f.bookingId],
            '23514',
            'bookings_cancellation_state_valid',
        );
        await db.query(
            "UPDATE bookings SET status = 'CANCELLED', cancelled_at = now() WHERE id = $1",
            [f.bookingId],
        );
    });

    await runCase(
        'accepts valid history and rejects orphan or malformed transition records',
        async (db, f) => {
            const insert = `INSERT INTO booking_events
            (id, booking_id, event_type, previous_status, new_status)
            VALUES ($1, $2, $3, $4, $5)`;
            await db.query(insert, [randomUUID(), f.bookingId, 'CREATED', null, 'CONFIRMED']);
            await expectConstraint(
                db,
                insert,
                [randomUUID(), randomUUID(), 'CREATED', null, 'CONFIRMED'],
                '23503',
                'booking_events_booking_fkey',
            );
            await expectConstraint(
                db,
                insert,
                [randomUUID(), f.bookingId, 'CANCELLED', null, 'CANCELLED'],
                '23514',
                'booking_events_transition_valid',
            );
            await db.query(insert, [
                randomUUID(),
                f.bookingId,
                'CANCELLED',
                'CONFIRMED',
                'CANCELLED',
            ]);
            await expectConstraint(
                db,
                'DELETE FROM bookings WHERE id = $1',
                [f.bookingId],
                '23001',
                'booking_events_booking_fkey',
            );
        },
    );
}
