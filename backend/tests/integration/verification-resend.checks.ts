import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { TestContext } from 'node:test';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createBookingVerificationService } from '../../src/modules/bookings/booking-verification.service.js';
import {
    createVerificationWorker,
    type VerificationMessage,
} from '../../src/modules/bookings/booking-verification.worker.js';
import { createVerificationResendDelivery } from '../../src/modules/bookings/booking-verification.resend-delivery.js';

export async function runVerificationResendChecks(
    context: TestContext,
    database: PrismaClient,
    bookingId: string,
    secret: string,
) {
    const origin = 'http://127.0.0.1:5173';
    const config = { apiKey: 're_fictional_verification_key', fromEmail: 'onboarding@resend.dev' };
    const booking = await database.booking.findUniqueOrThrow({ where: { id: bookingId } });
    const service = createBookingVerificationService(database, secret, 'RESEND');
    async function fixture() {
        await database.bookingVerificationDelivery.deleteMany({ where: { grant: { bookingId } } });
        await database.bookingAccessGrant.deleteMany({ where: { bookingId } });
        await database.authRateLimit.deleteMany();
        await service.request(
            { reference: booking.reference, email: booking.guestEmail },
            'fictional-resend',
        );
        return database.bookingVerificationDelivery.findFirstOrThrow({
            where: { grant: { bookingId } },
        });
    }
    const row = (id: string) =>
        database.bookingVerificationDelivery.findUniqueOrThrow({ where: { grantId: id } });
    const due = (id: string) =>
        database.$executeRaw`UPDATE booking_verification_deliveries SET available_at = clock_timestamp() WHERE grant_id = ${id}::uuid`;
    const worker = (fetcher: typeof fetch, id: string, settings = config, webOrigin = origin) =>
        createVerificationWorker(
            database,
            secret,
            webOrigin,
            createVerificationResendDelivery(database, settings, fetcher),
            { channel: 'RESEND', grantId: id },
        );

    await context.test(
        'verification channel is persisted and LOCAL/wrong-id workers cannot send RESEND intent',
        async () => {
            const delivery = await fixture();
            assert.equal(delivery.deliveryChannel, 'RESEND');
            let calls = 0;
            const sink = async () => {
                calls++;
            };
            assert.equal(
                await createVerificationWorker(database, secret, origin, sink).processOne(),
                'idle',
            );
            assert.equal(
                await createVerificationWorker(database, secret, origin, sink, {
                    channel: 'RESEND',
                    grantId: randomUUID(),
                }).processOne(),
                'idle',
            );
            assert.equal(calls, 0);
            assert.equal((await row(delivery.grantId)).attemptCount, 0);
        },
    );

    await context.test(
        'Resend verification uses a stable private payload and retries uncertainty with the same key',
        async () => {
            const delivery = await fixture();
            const requests: { key: string | null; body: string }[] = [];
            const receipt = randomUUID();
            const fetcher: typeof fetch = async (url, init) => {
                assert.equal(url, 'https://api.resend.com/emails');
                assert.equal(init?.redirect, 'error');
                const headers = new Headers(init?.headers);
                requests.push({ key: headers.get('Idempotency-Key'), body: String(init?.body) });
                if (requests.length === 1) throw new Error('Fictional private timeout');
                return Response.json({ id: receipt });
            };
            const sender = worker(fetcher, delivery.grantId);
            assert.equal(await sender.processOne(), 'failed');
            assert.equal((await row(delivery.grantId)).lastErrorCode, 'RESEND_UNAVAILABLE');
            assert.equal(await sender.processOne(), 'idle');
            await due(delivery.grantId);
            assert.equal(await sender.processOne(), 'processed');
            assert.deepEqual(requests[0], requests[1]);
            assert.equal(requests[0]?.key, `hotel-verification/${delivery.grantId}`);
            assert.ok(requests[0]);
            const payload = JSON.parse(requests[0].body);
            assert.deepEqual(payload.to, [booking.guestEmail]);
            assert.match(payload.text, /choose Verify access/);
            const link = new URL(
                payload.text.split('\n').find((line: string) => line.startsWith(origin)),
            );
            assert.equal(link.search, '');
            assert.match(link.hash, /^#verification=bv1_/);
            const saved = await row(delivery.grantId);
            assert.equal(saved.providerMessageId, receipt);
            assert.match(saved.requestDigest ?? '', /^[0-9a-f]{64}$/);
            assert.ok(!JSON.stringify(saved).includes(link.hash.slice(1)));
        },
    );

    await context.test(
        'accepted receipt survives lease loss and prevents a second provider request',
        async () => {
            const delivery = await fixture();
            let calls = 0;
            const receipt = randomUUID();
            const sender = worker(async () => {
                calls++;
                await database.$executeRaw`UPDATE booking_verification_deliveries SET lease_expires_at = clock_timestamp() - INTERVAL '1 second' WHERE grant_id = ${delivery.grantId}::uuid`;
                return Response.json({ id: receipt });
            }, delivery.grantId);
            assert.equal(await sender.processOne(), 'lease-lost');
            assert.equal((await row(delivery.grantId)).providerMessageId, receipt);
            assert.equal(await sender.processOne(), 'processed');
            assert.equal(calls, 1);
        },
    );

    await context.test(
        'changed credentials or link origin stop uncertain retries before HTTP',
        async () => {
            for (const mode of ['key', 'origin', 'sender'] as const) {
                const delivery = await fixture();
                let calls = 0;
                const fetcher: typeof fetch = async () => {
                    calls++;
                    throw new Error('Fictional uncertainty');
                };
                assert.equal(await worker(fetcher, delivery.grantId).processOne(), 'failed');
                await due(delivery.grantId);
                const settings =
                    mode === 'key'
                        ? { ...config, apiKey: 're_other_fictional_account' }
                        : mode === 'sender'
                          ? { ...config, fromEmail: 'other@example.test' }
                          : config;
                assert.equal(
                    await worker(
                        fetcher,
                        delivery.grantId,
                        settings,
                        mode === 'origin' ? 'http://127.0.0.1:5174' : origin,
                    ).processOne(),
                    'failed',
                );
                assert.equal(calls, 1);
                const saved = await row(delivery.grantId);
                assert.equal(saved.lastErrorCode, 'PROVIDER_CONFIG_CHANGED');
                assert.ok(saved.failedAt);
            }
        },
    );

    await context.test(
        'provider errors are classified without persisting response contents',
        async () => {
            for (const [status, name, retryable] of [
                [429, 'private', true],
                [503, 'private', true],
                [409, 'concurrent_idempotent_requests', true],
                [409, 'invalid_idempotent_request', false],
                [401, 'private', false],
            ] as const) {
                const delivery = await fixture();
                assert.equal(
                    await worker(
                        async () =>
                            Response.json({ name, private: booking.guestEmail }, { status }),
                        delivery.grantId,
                    ).processOne(),
                    'failed',
                );
                const saved = await row(delivery.grantId);
                assert.equal(
                    saved.lastErrorCode,
                    retryable ? 'RESEND_UNAVAILABLE' : 'RESEND_REJECTED',
                );
                assert.equal(saved.failedAt === null, retryable);
                assert.ok(!JSON.stringify(saved).includes(booking.guestEmail));
            }
        },
    );

    await context.test(
        'invalid success receipts remain retryable without marking delivery processed',
        async () => {
            const delivery = await fixture();
            assert.equal(
                await worker(
                    async () => Response.json({ id: 'invalid-private-receipt' }),
                    delivery.grantId,
                ).processOne(),
                'failed',
            );
            const saved = await row(delivery.grantId);
            assert.equal(saved.providerMessageId, null);
            assert.equal(saved.processedAt, null);
            assert.equal(saved.failedAt, null);
            assert.equal(saved.lastErrorCode, 'RESEND_UNAVAILABLE');
        },
    );

    await context.test(
        'adapter rechecks grant expiry between worker preflight and provider I/O',
        async () => {
            const delivery = await fixture();
            let calls = 0;
            const send = createVerificationResendDelivery(database, config, async () => {
                calls++;
                return Response.json({ id: randomUUID() });
            });
            const sender = createVerificationWorker(
                database,
                secret,
                origin,
                async (message: VerificationMessage, lease) => {
                    await database.$executeRaw`UPDATE booking_access_grants SET created_at = clock_timestamp() - INTERVAL '20 minutes', expires_at = clock_timestamp() - INTERVAL '1 second' WHERE id = ${delivery.grantId}::uuid`;
                    await send(message, lease);
                },
                { channel: 'RESEND', grantId: delivery.grantId },
            );
            assert.equal(await sender.processOne(), 'failed');
            assert.equal(calls, 0);
            assert.equal((await row(delivery.grantId)).lastErrorCode, 'GRANT_UNAVAILABLE');
        },
    );

    await context.test(
        'uncertain sends beyond provider retry window require review instead of HTTP',
        async () => {
            const delivery = await fixture();
            let calls = 0;
            const sender = worker(async () => {
                calls++;
                throw new Error('Fictional uncertainty');
            }, delivery.grantId);
            assert.equal(await sender.processOne(), 'failed');
            await database.$executeRaw`UPDATE booking_verification_deliveries SET available_at = clock_timestamp(), delivery_started_at = clock_timestamp() - INTERVAL '23 hours' WHERE grant_id = ${delivery.grantId}::uuid`;
            assert.equal(await sender.processOne(), 'failed');
            assert.equal(calls, 1);
            assert.equal((await row(delivery.grantId)).lastErrorCode, 'PROVIDER_REVIEW_REQUIRED');
        },
    );
    await context.test(
        'Express startup processes verification automatically and shuts down cleanly',
        async () => {
            const delivery = await fixture();
            const run = promisify(execFile);
            const script = `
            import assert from 'node:assert/strict';
            import { createServer } from 'node:net';
            import { randomUUID } from 'node:crypto';
            import { setTimeout as delay } from 'node:timers/promises';
            const reservation = createServer();
            await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
            process.env.PORT = String(reservation.address().port);
            await new Promise(resolve => reservation.close(resolve));
            let calls = 0;
            globalThis.fetch = async (url, init) => {
                assert.equal(url, 'https://api.resend.com/emails');
                assert.equal(new Headers(init.headers).get('Idempotency-Key'), 'hotel-verification/${delivery.grantId}');
                calls++;
                return Response.json({ id: randomUUID() });
            };
            const { prisma } = await import('./src/config/database.ts');
            await import('./src/server.ts');
            try {
                const deadline = Date.now() + 10000;
                let processed = false;
                while (Date.now() < deadline) {
                    const row = await prisma.bookingVerificationDelivery.findUniqueOrThrow({ where: { grantId: '${delivery.grantId}' } });
                    if (row.processedAt && row.providerMessageId) { processed = true; break; }
                    await delay(25);
                }
                assert.equal(processed, true);
                assert.equal(calls, 1);
            } finally { process.emit('SIGTERM'); }
        `;
            await run(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
                env: {
                    ...process.env,
                    NODE_ENV: 'test',
                    GUEST_VERIFICATION_ENABLED: 'true',
                    GUEST_VERIFICATION_SECRET: secret,
                    GUEST_VERIFICATION_CHANNEL: 'RESEND',
                    GUEST_VERIFICATION_WORKER_ENABLED: 'true',
                    RESEND_API_KEY: config.apiKey,
                    RESEND_FROM_EMAIL: config.fromEmail,
                },
                timeout: 20000,
            });
            const saved = await row(delivery.grantId);
            assert.ok(saved.processedAt);
            assert.ok(saved.providerMessageId);
        },
    );
}
