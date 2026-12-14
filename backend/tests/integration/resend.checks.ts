import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createOutboxService } from '../../src/modules/notifications/outbox.service.js';
import { createNotificationWorker } from '../../src/modules/notifications/notification-worker.js';
import { createResendDelivery } from '../../src/modules/notifications/resend-delivery.js';
import { readResendConfig } from '../../src/modules/notifications/resend.config.js';
import type { NotificationMessage } from '../../src/modules/notifications/notification-message.js';
import { createBookingService } from '../../src/modules/bookings/bookings.service.js';
import { bookingPolicy } from '../../src/modules/bookings/booking-policy.js';
import { createStaffCancellationService } from '../../src/modules/bookings/staff-cancellation.service.js';
import {
    addCalendarDays,
    getPropertyDate,
    toCalendarDate,
} from '../../src/shared/utils/stay-dates.js';
import { hash } from 'argon2';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export async function runResendChecks(context: TestContext, database: PrismaClient) {
    const store = createOutboxService(database);
    const config = { apiKey: 're_fictional_test_key', fromEmail: 'onboarding@resend.dev' };
    async function fixture() {
        const room = await database.roomType.create({
            data: {
                slug: `resend-${randomUUID()}`,
                name: 'Fictional Resend Room',
                description: 'Own test fixture.',
                pricePerNight: 500000,
                maxGuests: 2,
                isPublished: true,
            },
        });
        const checkIn = addCalendarDays(getPropertyDate(), 60);
        const checkOut = addCalendarDays(checkIn, 1);
        const key = { roomTypeId: room.id, stayDate: toCalendarDate(checkIn) };
        await database.roomInventoryDay.create({ data: { ...key, allotment: 2 } });
        await database.roomDailyRate.create({ data: { ...key, pricePerNight: 500000 } });
        const booking = await createBookingService(database, bookingPolicy, 'RESEND').createBooking(
            {
                roomTypeId: room.id,
                checkIn,
                checkOut,
                guests: 2,
                guest: {
                    name: 'Fictional Provider Guest',
                    email: 'provider@example.test',
                    phone: '+84000000000',
                },
                reviewedTotalVnd: '500000',
                reviewedPolicyVersion: bookingPolicy.version,
            },
            randomUUID(),
        );
        const event = await database.outboxEvent.findFirstOrThrow({
            where: { bookingId: booking.bookingId },
        });
        const message: NotificationMessage = {
            outboxId: event.id,
            bookingId: booking.bookingId,
            eventType: 'BOOKING_CONFIRMED',
            to: 'provider@example.test',
            subject: 'Fictional message',
            text: 'Fictional accepted agreement.',
        };
        return { event, message };
    }
    await context.test(
        'Resend configuration rejects missing values without exposing credentials',
        () => {
            assert.throws(() => readResendConfig({}), /RESEND_API_KEY/);
            assert.throws(
                () =>
                    readResendConfig({
                        RESEND_API_KEY: config.apiKey,
                        RESEND_FROM_EMAIL: 'invalid',
                    }),
                (error) => error instanceof Error && !error.message.includes(config.apiKey),
            );
            assert.equal(
                readResendConfig({ RESEND_API_KEY: config.apiKey }).fromEmail,
                'onboarding@resend.dev',
            );
        },
    );
    await context.test(
        'targeted channel claims prevent local workers from consuming external intent',
        async () => {
            const { event } = await fixture();
            assert.equal(event.deliveryChannel, 'RESEND');
            assert.equal(await store.claim('LOCAL', event.id), null);
            assert.equal(await store.claim('RESEND', randomUUID()), null);
            const claim = await store.claim('RESEND', event.id);
            assert.equal(claim?.id, event.id);
            assert.equal(await store.claim('RESEND', event.id), null);
        },
    );
    await context.test(
        'HTTP delivery uses a stable key and persists provider acceptance before outbox acknowledgement',
        async () => {
            const { event, message } = await fixture();
            message.html = '<p>Fictional accepted agreement.</p>';
            const claim = await store.claim('RESEND', event.id);
            assert.ok(claim);
            const providerId = randomUUID();
            let calls = 0;
            const fakeFetch: typeof fetch = async (url, options) => {
                calls++;
                assert.equal(url, 'https://api.resend.com/emails');
                assert.equal(options?.method, 'POST');
                assert.equal(options?.redirect, 'error');
                const headers = new Headers(options?.headers);
                assert.equal(headers.get('Authorization'), `Bearer ${config.apiKey}`);
                assert.equal(headers.get('Idempotency-Key'), `hotel-notification/${event.id}`);
                const body: unknown = JSON.parse(String(options?.body));
                assert.deepEqual(body, {
                    from: 'Serein Saigon <onboarding@resend.dev>',
                    to: [message.to],
                    subject: message.subject,
                    text: message.text,
                    html: message.html,
                });
                return Response.json({ id: providerId });
            };
            const deliver = createResendDelivery(database, config, fakeFetch);
            await deliver(message, { leaseToken: claim.leaseToken });
            assert.equal(
                (await database.outboxEvent.findUniqueOrThrow({ where: { id: event.id } }))
                    .providerMessageId,
                providerId,
            );
            // Simulate a crash after receipt persistence, before outbox.complete.
            await database.outboxEvent.update({
                where: { id: event.id },
                data: { leaseExpiresAt: new Date(0), deliveryStartedAt: new Date(0) },
            });
            const next = await store.claim('RESEND', event.id);
            assert.ok(next);
            await deliver(message, { leaseToken: next.leaseToken });
            assert.equal(calls, 1);
            assert.equal(await store.complete(event.id, next.leaseToken), true);
            assert.equal(await store.complete(event.id, claim.leaseToken), false);
        },
    );
    await context.test(
        'uncertain sends retry with the same payload but stop after the provider deduplication window',
        async () => {
            const { event, message } = await fixture();
            const claim = await store.claim('RESEND', event.id);
            assert.ok(claim);
            let calls = 0;
            const providerId = randomUUID();
            const deliver = createResendDelivery(database, config, async (_url, options) => {
                assert.equal(Object.hasOwn(JSON.parse(String(options?.body)), 'html'), false);
                calls++;
                if (calls === 1) throw Error('Private response recipient@example.test');
                return Response.json({ id: providerId });
            });
            await assert.rejects(deliver(message, { leaseToken: claim.leaseToken }), {
                code: 'RESEND_UNAVAILABLE',
            });
            await assert.rejects(
                deliver({ ...message, text: 'Changed' }, { leaseToken: claim.leaseToken }),
                { code: 'PROVIDER_CONFIG_CHANGED' },
            );
            await assert.rejects(
                createResendDelivery(
                    database,
                    { ...config, apiKey: 're_rotated_account_key' },
                    async () => {
                        throw Error('Must not send');
                    },
                )(message, { leaseToken: claim.leaseToken }),
                { code: 'PROVIDER_CONFIG_CHANGED' },
            );
            assert.equal(calls, 1);
            await deliver(
                { ...message, html: '<p>New visual design after deployment.</p>' },
                { leaseToken: claim.leaseToken },
            );
            assert.equal(calls, 2);
            const uncertain = await fixture();
            const uncertainClaim = await store.claim('RESEND', uncertain.event.id);
            assert.ok(uncertainClaim);
            const failing = createResendDelivery(database, config, async () => {
                calls++;
                throw Error('Unknown');
            });
            await assert.rejects(
                failing(uncertain.message, { leaseToken: uncertainClaim.leaseToken }),
            );
            await database.outboxEvent.update({
                where: { id: uncertain.event.id },
                data: { deliveryStartedAt: new Date(0) },
            });
            const before = calls;
            await assert.rejects(
                failing(uncertain.message, { leaseToken: uncertainClaim.leaseToken }),
                { code: 'PROVIDER_REVIEW_REQUIRED', retryable: false },
            );
            assert.equal(calls, before);
        },
    );
    await context.test(
        'provider errors are redacted and permanent rejection retains failed intent without changing bookings',
        async () => {
            const { event } = await fixture();
            const rejected = createNotificationWorker(
                database,
                createResendDelivery(database, config, async () =>
                    Response.json(
                        { message: 'secret-key recipient@example.test' },
                        { status: 403 },
                    ),
                ),
                { channel: 'RESEND', eventId: event.id },
            );
            assert.equal(await rejected.processOne(), 'failed');
            const saved = await database.outboxEvent.findUniqueOrThrow({ where: { id: event.id } });
            assert.ok(saved.failedAt);
            assert.equal(saved.lastErrorCode, 'RESEND_REJECTED');
            assert.equal(saved.providerMessageId, null);
            assert.ok(!JSON.stringify(saved).includes('secret-key'));
            assert.equal(
                (await database.booking.findUniqueOrThrow({ where: { id: event.bookingId } }))
                    .status,
                'CONFIRMED',
            );
            assert.equal(await rejected.processOne(), 'idle');
            const limited = await fixture();
            const throttled = createNotificationWorker(
                database,
                createResendDelivery(
                    database,
                    config,
                    async () => new Response(null, { status: 429 }),
                ),
                { channel: 'RESEND', eventId: limited.event.id },
            );
            assert.equal(await throttled.processOne(), 'failed');
            const retryable = await database.outboxEvent.findUniqueOrThrow({
                where: { id: limited.event.id },
            });
            assert.equal(retryable.failedAt, null);
            assert.equal(retryable.lastErrorCode, 'RESEND_UNAVAILABLE');
            const concurrent = await fixture();
            const inProgress = createNotificationWorker(
                database,
                createResendDelivery(database, config, async () =>
                    Response.json(
                        {
                            name: 'concurrent_idempotent_requests',
                            message: 'Private provider text',
                        },
                        { status: 409 },
                    ),
                ),
                { channel: 'RESEND', eventId: concurrent.event.id },
            );
            assert.equal(await inProgress.processOne(), 'failed');
            assert.equal(
                (
                    await database.outboxEvent.findUniqueOrThrow({
                        where: { id: concurrent.event.id },
                    })
                ).failedAt,
                null,
            );
        },
    );
    await context.test(
        'an expired lease cannot start an external request and malformed success stays retryable',
        async () => {
            const { event, message } = await fixture();
            const claim = await store.claim('RESEND', event.id);
            assert.ok(claim);
            await database.outboxEvent.update({
                where: { id: event.id },
                data: { leaseExpiresAt: new Date(0) },
            });
            let calls = 0;
            await assert.rejects(
                createResendDelivery(database, config, async () => {
                    calls++;
                    return Response.json({});
                })(message, { leaseToken: claim.leaseToken }),
                { code: 'LEASE_LOST' },
            );
            assert.equal(calls, 0);
            const next = await store.claim('RESEND', event.id);
            assert.ok(next);
            await assert.rejects(
                createResendDelivery(database, config, async () =>
                    Response.json({ id: 'invalid-id' }),
                )(message, { leaseToken: next.leaseToken }),
                { code: 'RESEND_UNAVAILABLE' },
            );
        },
    );
    await context.test(
        'cancellation intent can use Resend while preserving confirmation-first ordering',
        async () => {
            const { event } = await fixture();
            const staff = await database.staffUser.create({
                data: {
                    normalizedEmail: `provider-staff-${randomUUID()}@example.test`,
                    role: 'ADMIN',
                    passwordHash: await hash('Fictional-provider-staff-2027'),
                },
            });
            await createStaffCancellationService(database, 'RESEND').cancel(
                event.bookingId,
                'Provider fixture',
                staff.id,
            );
            const cancellation = await database.outboxEvent.findFirstOrThrow({
                where: { bookingId: event.bookingId, eventType: 'BOOKING_CANCELLED' },
            });
            assert.equal(cancellation.deliveryChannel, 'RESEND');
            assert.equal(await store.claim('RESEND', cancellation.id), null);
            const confirmation = await store.claim('RESEND', event.id);
            assert.ok(confirmation);
            await store.complete(event.id, confirmation.leaseToken);
            assert.equal((await store.claim('RESEND', cancellation.id))?.id, cancellation.id);
        },
    );
    await context.test(
        'a terminal confirmation failure does not block the cancellation notice forever',
        async () => {
            const { event } = await fixture();
            const staff = await database.staffUser.create({
                data: {
                    normalizedEmail: `terminal-email-${randomUUID()}@example.test`,
                    role: 'ADMIN',
                    passwordHash: await hash('Fictional-email-admin-2027'),
                },
            });
            await createStaffCancellationService(database, 'RESEND').cancel(
                event.bookingId,
                'Test-only cancellation',
                staff.id,
            );
            const cancellation = await database.outboxEvent.findFirstOrThrow({
                where: { bookingId: event.bookingId, eventType: 'BOOKING_CANCELLED' },
            });
            const confirmation = await store.claim('RESEND', event.id);
            assert.ok(confirmation);
            await store.fail(event.id, confirmation.leaseToken, 'RESEND_UNAVAILABLE', 1);
            assert.equal(await store.claim('RESEND', cancellation.id), null);
            const retried =
                await database.$executeRaw`UPDATE outbox_events SET available_at = clock_timestamp() WHERE id = ${event.id}::uuid`;
            assert.equal(retried, 1);
            const final = await store.claim('RESEND', event.id);
            assert.ok(final);
            await store.fail(event.id, final.leaseToken, 'RESEND_REJECTED', 2, false);
            assert.equal(await store.retryFailed(event.id), false);
            const released = await store.claim('RESEND', cancellation.id);
            assert.equal(released?.id, cancellation.id);
            assert.ok(released);
            assert.equal(await store.retryFailed(event.id), false);
            await store.complete(cancellation.id, released.leaseToken);
        },
    );

    await context.test(
        'Express automatically sends confirmation then cancellation without manual commands',
        async () => {
            const { event } = await fixture();
            // Keep unrelated test fixtures out of this process's due queue.
            await database.$executeRaw`UPDATE outbox_events SET available_at = clock_timestamp() + INTERVAL '1 hour' WHERE id <> ${event.id}::uuid AND processed_at IS NULL`;
            const staff = await database.staffUser.create({
                data: {
                    normalizedEmail: `automatic-email-${randomUUID()}@example.test`,
                    role: 'ADMIN',
                    passwordHash: await hash('Fictional-automatic-admin-2027'),
                },
            });
            const script = `
            import assert from 'node:assert/strict';
            import { createServer } from 'node:net';
            import { randomUUID } from 'node:crypto';
            import { setTimeout as delay } from 'node:timers/promises';
            const reservation=createServer();
            await new Promise(resolve=>reservation.listen(0,'127.0.0.1',resolve));
            process.env.PORT=String(reservation.address().port);
            await new Promise(resolve=>reservation.close(resolve));
            const subjects=[];
            globalThis.fetch=async (url,init)=>{
                assert.equal(url,'https://api.resend.com/emails');
                const payload=JSON.parse(init.body);
                assert.deepEqual(payload.to,['provider@example.test']);
                subjects.push(payload.subject);
                return Response.json({id:randomUUID()});
            };
            const {prisma}=await import('./src/config/database.ts');
            const {createStaffCancellationService}=await import('./src/modules/bookings/staff-cancellation.service.ts');
            await import('./src/server.ts');
            const completed=async (type)=>{
                const deadline=Date.now()+10000;
                while(Date.now()<deadline){
                    const row=await prisma.outboxEvent.findFirst({where:{bookingId:'${event.bookingId}',eventType:type}});
                    if(row?.processedAt && row?.providerMessageId)return;
                    await delay(25);
                }
                throw new Error('Automatic notification did not complete.');
            };
            try {
                await completed('BOOKING_CONFIRMED');
                await createStaffCancellationService(prisma,'RESEND').cancel('${event.bookingId}','Automatic notification fixture','${staff.id}');
                await completed('BOOKING_CANCELLED');
                assert.equal(subjects.length,2);
                assert.match(subjects[0],/^Booking confirmed/);
                assert.match(subjects[1],/^Booking cancelled/);
            }finally{process.emit('SIGTERM');}
        `;
            await promisify(execFile)(
                process.execPath,
                ['--import', 'tsx', '--input-type=module', '-e', script],
                {
                    env: {
                        ...process.env,
                        NODE_ENV: 'test',
                        NOTIFICATION_CHANNEL: 'RESEND',
                        NOTIFICATION_WORKER_ENABLED: 'true',
                        GUEST_VERIFICATION_ENABLED: 'false',
                        GUEST_VERIFICATION_WORKER_ENABLED: 'false',
                        RESEND_API_KEY: config.apiKey,
                        RESEND_FROM_EMAIL: config.fromEmail,
                    },
                    timeout: 30000,
                },
            );
            assert.equal(
                (await database.booking.findUniqueOrThrow({ where: { id: event.bookingId } }))
                    .status,
                'CANCELLED',
            );
        },
    );
}
