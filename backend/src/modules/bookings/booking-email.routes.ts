import { issueAuthenticatedBookingManagement } from './booking-access.service.js';
import { createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { createPostgresRateLimiter } from '../../shared/postgres-rate-limit.js';
import { requireWebOrigin } from '../identity/identity.middleware.js';
import { currentGuest } from '../guest-accounts/guest-account.routes.js';
import { createLocalMailbox } from '../notifications/local-mailbox.js';
import { readResendConfig } from '../notifications/resend.config.js';
import { sendResendEmail } from '../notifications/resend-transport.js';
import { bookingCodeEmail } from '../notifications/booking-email-template.js';
import { hashBookingCredential } from './booking-view-token.js';

const email = z
    .email()
    .max(254)
    .transform((value) => value.toLowerCase());
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const secret = env.GUEST_VERIFICATION_SECRET ?? env.STAFF_JWT_SECRET;
const codeHash = (id: string, code: string) =>
    createHmac('sha256', secret)
        .update('booking-email-otp:' + id + ':' + code)
        .digest('hex');
const denial = () =>
    new HttpError(401, 'BOOKING_ACCESS_DENIED', 'This link or code is invalid or has expired.');
const stayFields = {
    id: true,
    reference: true,
    checkIn: true,
    checkOut: true,
    status: true,
    roomNameSnapshot: true,
    totalVnd: true,
    _count: { select: { rooms: true } },
} as const;
function staySummary({
    _count,
    ...stay
}: {
    _count: { rooms: number };
    roomNameSnapshot: string;
    checkIn: Date;
    checkOut: Date;
    totalVnd: bigint;
}) {
    return {
        ...stay,
        roomNameSnapshot: _count.rooms > 1 ? `${_count.rooms} rooms` : stay.roomNameSnapshot,
        checkIn: stay.checkIn.toISOString().slice(0, 10),
        checkOut: stay.checkOut.toISOString().slice(0, 10),
        totalVnd: String(stay.totalVnd),
    };
}
async function viewBooking(raw: unknown) {
    const parsed = token.safeParse(raw);
    if (!parsed.success) throw denial();
    const link = await prisma.bookingViewLink.findUnique({
        where: { tokenHash: hashBookingCredential(parsed.data) },
        select: { booking: { select: stayFields } },
    });
    if (!link || Date.now() >= link.booking.checkOut.getTime() + 17 * 60 * 60 * 1000)
        throw denial();
    return link.booking;
}
const recoveryCookie = 'serein_booking_email';
function recoveryToken(req: Request): string | undefined {
    return req.headers.cookie?.match(
        /(?:^|;\s*)serein_booking_email=([A-Za-z0-9_-]{43})(?=;|$)/,
    )?.[1];
}

async function verifiedEmail(raw: unknown) {
    const parsed = token.safeParse(raw);
    if (!parsed.success) throw denial();
    const challenge = await prisma.bookingEmailChallenge.findFirst({
        where: {
            accessHash: hashBookingCredential(parsed.data),
            accessExpiresAt: { gt: new Date() },
        },
    });
    if (!challenge?.accessExpiresAt) throw denial();
    return { id: challenge.id, email: challenge.email, expiresAt: challenge.accessExpiresAt };
}

export function createBookingEmailRouter() {
    const router = Router();
    const origin = requireWebOrigin(env.WEB_ORIGIN);
    const limit = createPostgresRateLimiter(prisma, secret, 'booking-email');
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        next();
    });
    router.post('/view', origin, async (req, res) => {
        await limit('view-ip', req.ip ?? 'unknown', 120);
        const stay = await viewBooking(req.body?.token);
        const guest = await currentGuest(req);
        const owner =
            guest &&
            (await prisma.booking.findFirst({
                where: { id: stay.id, ownerId: guest.id },
                select: { id: true },
            }));
        const cookie = recoveryToken(req);
        const recovery = cookie ? await verifiedEmail(cookie).catch(() => null) : null;
        const verified =
            recovery &&
            (await prisma.booking.findFirst({
                where: { id: stay.id, guestEmail: { equals: recovery.email, mode: 'insensitive' } },
                select: { id: true },
            }));
        res.json({
            data: { ...staySummary(stay), owned: Boolean(owner), verified: Boolean(verified) },
        });
    });
    router.post('/codes', origin, async (req, res) => {
        const ip = req.ip ?? 'unknown';
        await limit('issue-ip', ip, 12);
        const parsed = z
            .object({ email: email.optional(), viewToken: token.optional() })
            .strict()
            .safeParse(req.body);
        if (!parsed.success || Boolean(parsed.data.email) === Boolean(parsed.data.viewToken))
            throw new HttpError(
                422,
                'VALIDATION_ERROR',
                'Provide an email address or an active booking link.',
            );
        const address =
            parsed.data.email ??
            (
                await prisma.booking.findUniqueOrThrow({
                    where: { id: (await viewBooking(parsed.data.viewToken)).id },
                    select: { guestEmail: true },
                })
            ).guestEmail.toLowerCase();
        await limit('issue-email', address, 4);
        const id = randomUUID();
        const code = String(randomInt(0, 1000000)).padStart(6, '0');
        const expiresAt = new Date(Date.now() + 10 * 60000);
        await prisma.bookingEmailChallenge.create({
            data: { id, email: address, codeHash: codeHash(id, code), expiresAt },
        });
        const message = {
            outboxId: id,
            to: address,
            subject: 'Serein Saigon booking access code',
            text: 'Your booking access code is ' + code + '. It expires in 10 minutes.',
            html: bookingCodeEmail(code),
        };
        try {
            if (env.NOTIFICATION_CHANNEL === 'RESEND') {
                const config = readResendConfig(process.env);
                await sendResendEmail(
                    config.apiKey,
                    {
                        from: 'Serein Saigon <' + config.fromEmail + '>',
                        to: [address],
                        subject: message.subject,
                        text: message.text,
                        html: message.html,
                    },
                    'hotel-booking-code/' + id,
                );
            } else if (env.NODE_ENV !== 'production') {
                await createLocalMailbox<typeof message>('.local/booking-codes')(message);
            } else {
                throw new Error('Booking email delivery is disabled.');
            }
        } catch {
            await prisma.bookingEmailChallenge.deleteMany({ where: { id } });
            // Preserve the same public response even if the provider rejects a mailbox.
            console.warn('Booking access code delivery failed.', {
                requestId: res.getHeader('X-Request-Id'),
            });
        }
        res.status(202).json({ data: { challengeId: id } });
    });
    router.post('/codes/exchange', origin, async (req, res) => {
        await limit('exchange-ip', req.ip ?? 'unknown', 25);
        const body = z
            .object({ challengeId: z.uuid(), code: z.string().regex(/^\d{6}$/) })
            .strict()
            .safeParse(req.body);
        if (!body.success) throw denial();
        const { challengeId, code } = body.data;
        await limit('exchange-challenge', challengeId, 5);
        const accessToken = randomBytes(32).toString('base64url');
        const now = new Date();
        const exchanged = await prisma.bookingEmailChallenge.updateMany({
            where: {
                id: challengeId,
                codeHash: codeHash(challengeId, code),
                expiresAt: { gt: now },
                accessHash: null,
            },
            data: {
                accessHash: hashBookingCredential(accessToken),
                accessExpiresAt: new Date(now.getTime() + 15 * 60000),
            },
        });
        if (exchanged.count !== 1) throw denial();
        res.cookie(recoveryCookie, accessToken, {
            path: '/api/v1/booking-email',
            httpOnly: true,
            secure: env.NODE_ENV === 'production',
            sameSite: 'lax',
            maxAge: 15 * 60000,
        });
        res.json({ data: { accessToken } });
    });
    router.post('/reservations', origin, async (req, res) => {
        const recovery = await verifiedEmail(req.body?.accessToken || recoveryToken(req));
        const rows = await prisma.booking.findMany({
            where: {
                guestEmail: { equals: recovery.email, mode: 'insensitive' },
                status: { not: 'PENDING_PAYMENT' },
            },
            select: stayFields,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        });
        res.json({ data: rows.map(staySummary) });
    });
    router.post('/reservations/access', origin, async (req, res) => {
        const recovery = await verifiedEmail(req.body?.accessToken || recoveryToken(req));
        await limit('management', recovery.id, 30);
        const id = z.uuid().safeParse(req.body?.bookingId);
        if (
            !id.success ||
            !(await prisma.booking.findFirst({
                where: { id: id.data, guestEmail: { equals: recovery.email, mode: 'insensitive' } },
                select: { id: true },
            }))
        )
            throw denial();
        const access = await issueAuthenticatedBookingManagement(
            prisma,
            id.data,
            recovery.expiresAt,
            { emailChallengeId: recovery.id },
        );
        res.json({ data: access });
    });
    return router;
}
