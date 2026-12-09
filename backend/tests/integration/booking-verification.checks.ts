import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { TestContext } from 'node:test';
import express from 'express';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createBookingVerificationRouter } from '../../src/modules/bookings/booking-verification.routes.js';
import { createBookingVerificationService } from '../../src/modules/bookings/booking-verification.service.js';
import {
    createVerificationWorker,
    type VerificationMessage,
} from '../../src/modules/bookings/booking-verification.worker.js';
import { createLocalMailbox } from '../../src/modules/notifications/local-mailbox.js';
import { errorHandler } from '../../src/middleware/error-handler.js';
import { execFileSync } from 'node:child_process';
import { runVerificationResendChecks } from './verification-resend.checks.js';
import { runVerificationProcessingChecks } from './verification-processing.checks.js';

export async function runBookingVerificationChecks(
    context: TestContext,
    database: PrismaClient,
    url: string,
    bookingId: string,
    rootUrl: string,
) {
    const secret = randomBytes(48).toString('hex');
    const origin = 'http://127.0.0.1:5173';
    const other = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 2 }) });
    const booking = await database.booking.findUniqueOrThrow({ where: { id: bookingId } });
    const body = { reference: booking.reference, email: booking.guestEmail };
    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    app.use('/access', createBookingVerificationRouter(database, secret, origin));
    app.use(errorHandler);
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/access`;
    const service = createBookingVerificationService(database, secret);
    let ip = 1;
    function post(
        path: string,
        value: unknown,
        clientIp = `198.51.100.${ip++}`,
        requestOrigin = origin,
    ) {
        return fetch(`${base}/${path}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Origin: requestOrigin,
                'X-Forwarded-For': clientIp,
            },
            body: JSON.stringify(value),
        });
    }
    async function reset() {
        await database.bookingVerificationDelivery.deleteMany({ where: { grant: { bookingId } } });
        await database.bookingAccessGrant.deleteMany({ where: { bookingId } });
        await database.authRateLimit.deleteMany();
    }
    const grants = () =>
        database.bookingAccessGrant.findMany({
            where: { bookingId },
            include: { verificationDelivery: true },
        });
    try {
        await context.test(
            'lookup responses hide matches and reject invalid bodies/origins; preview is off in the main app',
            async () => {
                await reset();
                const replies = [];
                for (const value of [
                    body,
                    { ...body, email: 'wrong@example.test' },
                    { ...body, reference: `H-${'F'.repeat(24)}` },
                ]) {
                    const response = await post('verification-requests', value);
                    assert.equal(response.status, 202);
                    assert.equal(response.headers.get('cache-control'), 'no-store');
                    replies.push(await response.json());
                }
                assert.deepEqual(replies[0], replies[1]);
                assert.deepEqual(replies[0], replies[2]);
                assert.equal((await grants()).length, 1);
                assert.ok(!JSON.stringify(replies).includes(bookingId));
                assert.equal(
                    (await post('verification-requests', { ...body, token: 'invented' })).status,
                    422,
                );
                assert.equal(
                    (
                        await post(
                            'verification-requests',
                            body,
                            undefined,
                            'https://foreign.example',
                        )
                    ).status,
                    403,
                );
                assert.equal(
                    (
                        await fetch(`${rootUrl}/api/v1/bookings/access/verification-requests`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(body),
                        })
                    ).status,
                    404,
                );
            },
        );
        await context.test(
            'a failed delivery-intent insert rolls back grant issuance',
            async () => {
                await reset();
                await database.$executeRawUnsafe(
                    `CREATE FUNCTION fail_verification_intent() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Test-only intent failure'; END $$`,
                );
                await database.$executeRawUnsafe(
                    'CREATE TRIGGER fail_verification_intent BEFORE INSERT ON booking_verification_deliveries FOR EACH ROW EXECUTE FUNCTION fail_verification_intent()',
                );
                try {
                    await assert.rejects(service.request(body, 'rollback'));
                    assert.equal((await grants()).length, 0);
                } finally {
                    await database.$executeRawUnsafe(
                        'DROP TRIGGER fail_verification_intent ON booking_verification_deliveries',
                    );
                    await database.$executeRawUnsafe('DROP FUNCTION fail_verification_intent()');
                }
            },
        );
        await context.test(
            'private local delivery and POST exchange establish scoped access exactly once',
            async () => {
                await reset();
                assert.equal((await post('verification-requests', body)).status, 202);
                const directory = await mkdtemp(join(tmpdir(), 'hotel-verification-'));
                try {
                    assert.equal(
                        await createVerificationWorker(
                            database,
                            secret,
                            origin,
                            createLocalMailbox<VerificationMessage>(directory),
                        ).processOne(),
                        'processed',
                    );
                    const [grant] = await grants();
                    assert.ok(grant);
                    const message = JSON.parse(
                        await readFile(join(directory, `${grant.id}.json`), 'utf8'),
                    );
                    assert.equal(message.to, booking.guestEmail);
                    const link = new URL(
                        message.text.split('\n').find((line: string) => line.startsWith(origin)),
                    );
                    assert.equal(link.search, '');
                    const token = new URLSearchParams(link.hash.slice(1)).get('verification');
                    assert.ok(token);
                    assert.ok(!JSON.stringify(grant).includes(token));
                    assert.equal((await fetch(`${base}/verification-exchanges`)).status, 404);
                    const response = await post('verification-exchanges', { token });
                    assert.equal(response.status, 200);
                    assert.equal(response.headers.get('cache-control'), 'no-store');
                    const result = await response.json();
                    assert.equal(result.data.bookingId, bookingId);
                    assert.match(result.data.accessToken, /^bm1_/);
                    assert.equal((await post('verification-exchanges', { token })).status, 401);
                } finally {
                    await rm(directory, { recursive: true, force: true });
                }
            },
        );
        await context.test(
            'worker retries after lost acknowledgement reuse the identical link and mailbox file',
            async () => {
                await reset();
                await service.request(body, 'retry');
                const directory = await mkdtemp(join(tmpdir(), 'hotel-verification-retry-'));
                const sink = createLocalMailbox<VerificationMessage>(directory);
                try {
                    const [grant] = await grants();
                    assert.ok(grant);
                    const first = createVerificationWorker(
                        database,
                        secret,
                        origin,
                        async (message) => {
                            await sink(message);
                            await database.$executeRaw`UPDATE booking_verification_deliveries SET lease_expires_at = clock_timestamp() - INTERVAL '1 second' WHERE grant_id = ${grant.id}::uuid`;
                        },
                    );
                    assert.equal(await first.processOne(), 'lease-lost');
                    const initial = await readFile(join(directory, `${grant.id}.json`), 'utf8');
                    assert.equal(
                        await createVerificationWorker(other, secret, origin, sink).processOne(),
                        'processed',
                    );
                    assert.equal(
                        await readFile(join(directory, `${grant.id}.json`), 'utf8'),
                        initial,
                    );
                    assert.equal(
                        (
                            await database.bookingVerificationDelivery.findUniqueOrThrow({
                                where: { grantId: grant.id },
                            })
                        ).attemptCount,
                        2,
                    );
                } finally {
                    await rm(directory, { recursive: true, force: true });
                }
            },
        );
        await context.test('independent workers cannot claim an active lease', async () => {
            await reset();
            await service.request(body, 'race');
            let release = () => {};
            let entered = () => {};
            const enteredPromise = new Promise<void>((resolve) => {
                entered = resolve;
            });
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            const pending = createVerificationWorker(database, secret, origin, async () => {
                entered();
                await gate;
            }).processOne();
            try {
                await enteredPromise;
                assert.equal(
                    await createVerificationWorker(
                        other,
                        secret,
                        origin,
                        async () => {},
                    ).processOne(),
                    'idle',
                );
            } finally {
                release();
            }
            assert.equal(await pending, 'processed');
        });
        await context.test(
            'expired/replaced links and changed keys never reach delivery',
            async () => {
                for (const mode of ['expired', 'replaced', 'key'] as const) {
                    await reset();
                    await service.request(body, mode);
                    const [grant] = await grants();
                    assert.ok(grant);
                    if (mode === 'expired')
                        await database.$executeRaw`UPDATE booking_access_grants SET created_at = clock_timestamp() - INTERVAL '20 minutes', expires_at = clock_timestamp() - INTERVAL '5 minutes' WHERE id = ${grant.id}::uuid`;
                    if (mode === 'replaced') await service.request(body, 'resend');
                    // Only inspect the older event in the resend case.
                    if (mode === 'replaced')
                        await database.$executeRaw`UPDATE booking_verification_deliveries SET available_at = clock_timestamp() + INTERVAL '1 hour' WHERE grant_id <> ${grant.id}::uuid`;
                    let calls = 0;
                    const worker = createVerificationWorker(
                        database,
                        mode === 'key' ? 'changed-key'.repeat(8) : secret,
                        origin,
                        async () => {
                            calls++;
                        },
                    );
                    assert.equal(await worker.processOne(), 'failed');
                    assert.equal(calls, 0);
                    const delivery = await database.bookingVerificationDelivery.findUniqueOrThrow({
                        where: { grantId: grant.id },
                    });
                    assert.ok(delivery.failedAt);
                    assert.equal(
                        delivery.lastErrorCode,
                        mode === 'key' ? 'KEY_CHANGED' : 'GRANT_UNAVAILABLE',
                    );
                }
            },
        );
        await context.test(
            'lookup and exchange have independent shared database rate limits',
            async () => {
                await reset();
                for (let index = 0; index < 3; index++)
                    assert.equal((await post('verification-requests', body)).status, 202);
                const blocked = await post('verification-requests', body);
                assert.equal(blocked.status, 429);
                assert.equal(blocked.headers.get('retry-after'), '900');
                for (let index = 0; index < 10; index++)
                    assert.equal(
                        (
                            await post(
                                'verification-requests',
                                { ...body, email: `unknown-${index}@example.test` },
                                '203.0.113.1',
                            )
                        ).status,
                        202,
                    );
                assert.equal(
                    (
                        await post(
                            'verification-requests',
                            { ...body, email: 'another@example.test' },
                            '203.0.113.1',
                        )
                    ).status,
                    429,
                );
                for (let index = 0; index < 30; index++)
                    assert.equal(
                        (await post('verification-exchanges', { token: 'invalid' }, '203.0.113.2'))
                            .status,
                        401,
                    );
                assert.equal(
                    (await post('verification-exchanges', { token: 'invalid' }, '203.0.113.2'))
                        .status,
                    429,
                );
            },
        );
        await context.test(
            'queue availability follows database time when the application clock is ahead',
            async (test) => {
                await reset();
                test.mock.timers.enable({ apis: ['Date'], now: Date.now() + 24 * 60 * 60 * 1000 });
                try {
                    await service.request(body, 'clock-skew');
                    assert.equal(
                        await createVerificationWorker(
                            database,
                            secret,
                            origin,
                            async () => {},
                        ).processOne(),
                        'processed',
                    );
                } finally {
                    test.mock.timers.reset();
                }
            },
        );
        await context.test(
            'delivery failures back off and stop after five attempts without exposing exception text',
            async () => {
                await reset();
                await service.request(body, 'delivery-failure');
                const [grant] = await grants();
                assert.ok(grant);
                const worker = createVerificationWorker(database, secret, origin, async () => {
                    throw new Error('Fictional private failure details');
                });
                for (let index = 0; index < 5; index++) {
                    assert.equal(await worker.processOne(), 'failed');
                    if (index < 4) {
                        assert.equal(await worker.processOne(), 'idle');
                        await database.$executeRaw`UPDATE booking_verification_deliveries SET available_at = clock_timestamp() WHERE grant_id = ${grant.id}::uuid`;
                    }
                }
                const delivery = await database.bookingVerificationDelivery.findUniqueOrThrow({
                    where: { grantId: grant.id },
                });
                assert.equal(delivery.attemptCount, 5);
                assert.ok(delivery.failedAt);
                assert.equal(delivery.lastErrorCode, 'PROCESSING_FAILED');
                assert.equal(await worker.processOne(), 'idle');
            },
        );
        await context.test(
            'production configuration cannot enable verification without a Resend worker',
            () => {
                assert.throws(() =>
                    execFileSync(
                        process.execPath,
                        [
                            '--import',
                            'tsx',
                            '--input-type=module',
                            '-e',
                            "await import('./src/config/env.ts')",
                        ],
                        {
                            env: {
                                ...process.env,
                                NODE_ENV: 'production',
                                WEB_ORIGIN: 'https://demo.example',
                                GUEST_VERIFICATION_ENABLED: 'true',
                                GUEST_VERIFICATION_SECRET: secret,
                                GUEST_VERIFICATION_WORKER_ENABLED: 'false',
                            },
                            stdio: 'pipe',
                        },
                    ),
                );
            },
        );
        await runVerificationResendChecks(context, database, bookingId, secret);
        await runVerificationProcessingChecks(context);
    } finally {
        await reset();
        await new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
        );
        await other.$disconnect();
    }
}
