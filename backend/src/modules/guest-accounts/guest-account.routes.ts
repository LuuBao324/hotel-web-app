import { issueAuthenticatedBookingManagement } from '../bookings/booking-access.service.js';
import { createHash, randomBytes } from 'node:crypto';
import { Router, type Request } from 'express';
import { linkGuestBookings } from './link-guest-bookings.js';
import { verifyGoogleIdentity } from './google-identity.js';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { env, vnpayConfig } from '../../config/env.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { createPostgresRateLimiter } from '../../shared/postgres-rate-limit.js';
import { requireWebOrigin } from '../identity/identity.middleware.js';
import { inventoryTime } from '../bookings/booking-inventory.js';
import { checkoutResumeState } from '../payments/checkout-resume.js';

const sessionCookie = 'serein_guest';
const cookieOptions = {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/api/v1',
};
const callbackPath = '/api/v1/guest/google/callback';
const callbackOptions = { ...cookieOptions, path: callbackPath };
const oauthCookie = 'serein_google_flow';
export const googleReady = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const random = () => randomBytes(32).toString('base64url');
function cookie(req: Request, name: string) {
    const part = req.headers.cookie
        ?.split(';')
        .map((item) => item.trim())
        .find((item) => item.startsWith(name + '='));
    return part?.slice(name.length + 1);
}
export async function currentGuest(req: Request) {
    const raw = cookie(req, sessionCookie);
    if (!raw || !/^[\w-]{43}$/.test(raw)) return null;
    const row = await prisma.guestSession.findFirst({
        where: { tokenHash: hash(raw), expiresAt: { gt: new Date() } },
        select: { guest: { select: { id: true, name: true, email: true, phone: true } } },
    });
    return row?.guest ?? null;
}
export async function requireGuest(req: Request) {
    const guest = await currentGuest(req);
    if (!guest)
        throw new HttpError(
            401,
            'GUEST_LOGIN_REQUIRED',
            'Sign in with your guest account to continue.',
        );
    return guest;
}
export const contactSchema = z.object({
    name: z.string().trim().min(1).max(120),
    phone: z
        .string()
        .trim()
        .min(7)
        .max(32)
        .regex(/^\+?[\d ()-]+$/)
        .refine((v) => v.replace(/\D/g, '').length >= 7),
});
const profileSchema = contactSchema
    .extend({
        phone: z
            .string()
            .trim()
            .pipe(contactSchema.shape.phone.or(z.literal(''))),
    })
    .strict();

export function createGuestAccountRouter(provider = vnpayConfig) {
    const router = Router();
    const origin = requireWebOrigin(env.WEB_ORIGIN);
    const limit = createPostgresRateLimiter(prisma, env.STAFF_JWT_SECRET, 'guest-account');
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        next();
    });
    router.get('/session', async (req, res) => {
        res.json({
            data: {
                guest: await currentGuest(req),
                googleEnabled: googleReady,
                onlineEnabled: Boolean(vnpayConfig),
            },
        });
    });
    router.post('/google/start', origin, async (req, res) => {
        if (!googleReady)
            throw new HttpError(503, 'GOOGLE_UNAVAILABLE', 'Google sign-in is not configured.');
        await limit('start', req.ip ?? 'unknown', 40);
        const verifier = random(),
            state = random();
        res.cookie(oauthCookie, state + '.' + verifier, { ...callbackOptions, maxAge: 600000 });
        const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        url.search = new URLSearchParams({
            client_id: env.GOOGLE_CLIENT_ID!,
            redirect_uri: env.WEB_ORIGIN + callbackPath,
            response_type: 'code',
            scope: 'openid email profile',
            state,
            nonce: hash(verifier),
            code_challenge: createHash('sha256').update(verifier).digest('base64url'),
            code_challenge_method: 'S256',
        }).toString();
        res.json({ data: { url: url.href } });
    });
    router.get('/google/callback', async (req, res) => {
        const flow = cookie(req, oauthCookie)?.split('.');
        res.clearCookie(oauthCookie, callbackOptions);
        const failed = () => res.redirect(303, env.WEB_ORIGIN + '/my-reservations?signin=failed');
        if (
            !googleReady ||
            !flow ||
            flow.length !== 2 ||
            flow[0] !== req.query.state ||
            !/^[\w-]{43}$/.test(flow[1]) ||
            typeof req.query.code !== 'string'
        ) {
            failed();
            return;
        }
        let claims;
        try {
            const exchange = await fetch('https://oauth2.googleapis.com/token', {
                method: 'POST',
                body: new URLSearchParams({
                    grant_type: 'authorization_code',
                    code: req.query.code,
                    code_verifier: flow[1],
                    client_id: env.GOOGLE_CLIENT_ID!,
                    client_secret: env.GOOGLE_CLIENT_SECRET!,
                    redirect_uri: env.WEB_ORIGIN + callbackPath,
                }),
                signal: AbortSignal.timeout(8000),
            });
            if (!exchange.ok) {
                failed();
                return;
            }
            const token = z.object({ id_token: z.string() }).parse(await exchange.json());
            claims = await verifyGoogleIdentity(
                token.id_token,
                env.GOOGLE_CLIENT_ID!,
                hash(flow[1]),
            );
        } catch {
            failed();
            return;
        }
        const raw = random();
        const email = claims.email.toLowerCase();
        await prisma.$transaction(async (tx) => {
            const guest = await tx.guestAccount.upsert({
                where: { googleSubject: claims.sub },
                create: { googleSubject: claims.sub, email, name: claims.name ?? '' },
                update: { email },
            });
            await linkGuestBookings(tx, guest.id, email);
            await tx.guestSession.deleteMany({
                where: {
                    OR: [
                        { expiresAt: { lt: new Date() } },
                        { tokenHash: hash(cookie(req, sessionCookie) ?? '') },
                    ],
                },
            });
            await tx.guestSession.create({
                data: {
                    guestId: guest.id,
                    tokenHash: hash(raw),
                    expiresAt: new Date(Date.now() + 86400000),
                },
            });
        });
        res.cookie(sessionCookie, raw, { ...cookieOptions, maxAge: 86400000 });
        res.redirect(303, env.WEB_ORIGIN + '/my-reservations?signin=complete');
    });
    router.post('/logout', origin, async (req, res) => {
        await prisma.guestSession.deleteMany({
            where: { tokenHash: hash(cookie(req, sessionCookie) ?? '') },
        });
        res.clearCookie(sessionCookie, cookieOptions).sendStatus(204);
    });
    router.patch('/profile', origin, async (req, res) => {
        const guest = await requireGuest(req);
        await limit('profile', guest.id, 30);
        const parsed = profileSchema.safeParse(req.body);
        if (!parsed.success)
            throw new HttpError(
                422,
                'VALIDATION_ERROR',
                'Enter a name and a valid phone number or leave the phone blank.',
            );
        const data = await prisma.guestAccount.update({
            where: { id: guest.id },
            data: parsed.data,
            select: { id: true, name: true, email: true, phone: true },
        });
        res.json({ data });
    });
    router.get('/reservations', async (req, res) => {
        const guest = await requireGuest(req);
        const [rows, now] = await prisma.$transaction(
            async (tx) => {
                const rows = await tx.booking.findMany({
                    where: { ownerId: guest.id },
                    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                    select: {
                        id: true,
                        reference: true,
                        status: true,
                        roomNameSnapshot: true,
                        checkIn: true,
                        checkOut: true,
                        guests: true,
                        totalVnd: true,
                        paymentChoice: true,
                        holdExpiresAt: true,
                        rooms: { select: { childCount: true } },
                        paymentAttempts: {
                            where: { isCheckout: true },
                            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                            take: 1,
                            select: {
                                status: true,
                                expiresAt: true,
                                requiresReview: true,
                                merchantCode: true,
                            },
                        },
                    },
                });
                return [rows, await inventoryTime(tx)] as const;
            },
            { isolationLevel: 'RepeatableRead' },
        );
        res.json({
            data: rows.map(({ rooms, paymentAttempts: [attempt], holdExpiresAt, ...row }) => ({
                ...row,
                roomNameSnapshot: rooms.length > 1 ? `${rooms.length} rooms` : row.roomNameSnapshot,
                roomCount: Math.max(1, rooms.length),
                ...(rooms.some(({ childCount }) => childCount !== null)
                    ? { children: rooms.reduce((sum, room) => sum + (room.childCount ?? 0), 0) }
                    : {}),
                checkout:
                    row.status === 'PENDING_PAYMENT'
                        ? checkoutResumeState(
                              holdExpiresAt,
                              attempt,
                              now,
                              Boolean(provider && attempt?.merchantCode === provider.merchantCode),
                          )
                        : null,
                totalVnd: String(row.totalVnd),
                checkIn: row.checkIn.toISOString().slice(0, 10),
                checkOut: row.checkOut.toISOString().slice(0, 10),
            })),
        });
    });
    router.post('/reservations/:id/checkout/resume', origin, async (req, res) => {
        const guest = await requireGuest(req);
        await limit('resume', guest.id, 40);
        const id = z.uuid().safeParse(req.params.id);
        if (!id.success) throw new HttpError(404, 'NOT_FOUND', 'Reservation not found.');
        const data = await prisma.$transaction(
            async (tx) => {
                const booking = await tx.booking.findFirst({
                    where: { id: id.data, ownerId: guest.id },
                    select: {
                        status: true,
                        holdExpiresAt: true,
                        paymentAttempts: {
                            where: { isCheckout: true },
                            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                            take: 1,
                            select: {
                                status: true,
                                expiresAt: true,
                                requiresReview: true,
                                merchantCode: true,
                                paymentUrl: true,
                            },
                        },
                    },
                });
                if (!booking) throw new HttpError(404, 'NOT_FOUND', 'Reservation not found.');
                if (booking.status !== 'PENDING_PAYMENT') return { state: 'RESERVATION' as const };
                const [attempt] = booking.paymentAttempts;
                const status = checkoutResumeState(
                    booking.holdExpiresAt,
                    attempt,
                    await inventoryTime(tx),
                    Boolean(provider && attempt?.merchantCode === provider.merchantCode),
                );
                return status.state === 'READY' && attempt
                    ? { state: status.state, paymentUrl: attempt.paymentUrl }
                    : status;
            },
            { isolationLevel: 'RepeatableRead' },
        );
        res.json({ data });
    });
    router.post('/reservations/:id/access', origin, async (req, res) => {
        const guest = await requireGuest(req);
        await limit('access', guest.id, 80);
        const id = z.uuid().safeParse(req.params.id);
        if (
            !id.success ||
            !(await prisma.booking.findFirst({
                where: { id: id.data, ownerId: guest.id },
                select: { id: true },
            }))
        )
            throw new HttpError(404, 'NOT_FOUND', 'Reservation not found.');
        const guestSessionHash = hash(cookie(req, sessionCookie) ?? '');
        const session = await prisma.guestSession.findUnique({
            where: { tokenHash: guestSessionHash },
        });
        if (!session || session.expiresAt.getTime() <= Date.now())
            throw new HttpError(401, 'GUEST_LOGIN_REQUIRED', 'Sign in again.');
        const access = await issueAuthenticatedBookingManagement(
            prisma,
            id.data,
            session.expiresAt,
            { guestSessionHash },
        );
        res.json({ data: access });
    });
    return router;
}
