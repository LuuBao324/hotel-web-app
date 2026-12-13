import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { PrismaClient, Prisma } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';

const verificationSchema = z.string().regex(/^bv1_[A-Za-z0-9_-]{43}$/);
const managementSchema = z.string().regex(/^bm1_[A-Za-z0-9_-]{43}$/);
const bookingIdSchema = z.uuid();
const verificationLifetimeMs = 15 * 60 * 1000;
const managementLifetimeMs = 15 * 60 * 1000;

function denied(): never {
    throw new HttpError(401, 'BOOKING_ACCESS_DENIED', 'Verify your booking access to continue.');
}

function digest(token: string): string {
    return createHash('sha256').update(token).digest('hex');
}

async function clock(tx: Prisma.TransactionClient): Promise<Date> {
    const rows = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
    return rows[0].now;
}

async function lockBooking(tx: Prisma.TransactionClient, bookingId: string): Promise<void> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
    if (!rows.length) denied();
}

export async function issueVerificationGrant(
    tx: Prisma.TransactionClient,
    bookingId: string,
    credential: { id: string; token: string },
) {
    if (
        !bookingIdSchema.safeParse(bookingId).success ||
        !z.uuid().safeParse(credential.id).success ||
        !verificationSchema.safeParse(credential.token).success
    )
        denied();
    await lockBooking(tx, bookingId);
    const now = await clock(tx);
    await tx.bookingAccessGrant.updateMany({
        where: { bookingId, kind: 'VERIFICATION', consumedAt: null, revokedAt: null },
        data: { revokedAt: now },
    });
    const expiresAt = new Date(now.getTime() + verificationLifetimeMs);
    await tx.bookingAccessGrant.create({
        data: {
            id: credential.id,
            bookingId,
            kind: 'VERIFICATION',
            tokenHash: digest(credential.token),
            createdAt: now,
            expiresAt,
        },
    });
    return { token: credential.token, expiresAt };
}

export async function authorizeBookingManagement(
    database: Pick<Prisma.TransactionClient, '$queryRaw'>,
    raw: unknown,
    bookingId: unknown,
): Promise<string> {
    const parsed = managementSchema.safeParse(raw);
    const id = bookingIdSchema.safeParse(bookingId);
    if (!parsed.success || !id.success) denied();
    const tokenHash = digest(parsed.data);
    const rows = await database.$queryRaw<{ bookingId: string }[]>`
        SELECT booking_id AS "bookingId" FROM booking_access_grants
        WHERE token_hash = ${tokenHash} AND booking_id = ${id.data}::uuid
            AND kind = 'MANAGEMENT' AND revoked_at IS NULL AND consumed_at IS NULL
            AND expires_at > clock_timestamp()`;
    if (rows.length !== 1) denied();
    return rows[0].bookingId;
}

export async function lockAndAuthorizeBookingManagement(
    tx: Prisma.TransactionClient,
    raw: unknown,
    bookingId: unknown,
): Promise<string> {
    const parsed = managementSchema.safeParse(raw);
    const id = bookingIdSchema.safeParse(bookingId);
    if (!parsed.success || !id.success) denied();
    const tokenHash = digest(parsed.data);
    // Lock without an expiry predicate, then evaluate database time after any wait.
    // The cancellation transaction already holds its room-type/booking/nightly locks.
    await tx.$queryRaw`SELECT id FROM booking_access_grants
        WHERE token_hash = ${tokenHash} AND booking_id = ${id.data}::uuid AND kind = 'MANAGEMENT' FOR SHARE`;
    return authorizeBookingManagement(tx, parsed.data, id.data);
}

export async function issueAuthenticatedBookingManagement(
    database: PrismaClient,
    bookingId: string,
    sessionExpiry: Date,
    source: { guestSessionHash: string } | { emailChallengeId: string },
) {
    return database.$transaction(async (tx) => {
        await lockBooking(tx, bookingId);
        const now = await clock(tx);
        if (sessionExpiry <= now) denied();
        await tx.$executeRaw`
            UPDATE booking_access_grants
            SET revoked_at = GREATEST(created_at, clock_timestamp())
            WHERE booking_id = ${bookingId}::uuid AND kind = 'MANAGEMENT'
                AND revoked_at IS NULL AND consumed_at IS NULL`;
        const accessToken = 'bm1_' + randomBytes(32).toString('base64url');
        const expiresAt = new Date(
            Math.min(sessionExpiry.getTime(), now.getTime() + managementLifetimeMs),
        );
        await tx.bookingAccessGrant.create({
            data: {
                bookingId,
                kind: 'MANAGEMENT',
                tokenHash: digest(accessToken),
                createdAt: now,
                expiresAt,
                ...source,
            },
        });
        return { bookingId, accessToken, expiresAt };
    });
}

export function createBookingAccessService(database: PrismaClient) {
    return {
        // Internal delivery boundary only: never return this token from a public lookup request.
        async issueVerification(bookingId: string) {
            if (!bookingIdSchema.safeParse(bookingId).success) denied();
            const token = `bv1_${randomBytes(32).toString('base64url')}`;
            return database.$transaction((tx) =>
                issueVerificationGrant(tx, bookingId, { id: randomUUID(), token }),
            );
        },

        async exchangeVerification(raw: unknown) {
            const parsed = verificationSchema.safeParse(raw);
            if (!parsed.success) denied();
            const tokenHash = digest(parsed.data);
            const candidate = await database.bookingAccessGrant.findUnique({
                where: { tokenHash },
            });
            if (!candidate || candidate.kind !== 'VERIFICATION') denied();
            return database.$transaction(async (tx) => {
                // Issue and exchange use the same booking lock, then re-read after waiting.
                await lockBooking(tx, candidate.bookingId);
                const now = await clock(tx);
                const consumed = await tx.bookingAccessGrant.updateMany({
                    where: {
                        id: candidate.id,
                        kind: 'VERIFICATION',
                        consumedAt: null,
                        revokedAt: null,
                        expiresAt: { gt: now },
                    },
                    data: { consumedAt: now },
                });
                if (consumed.count !== 1) denied();
                // The latest verified session replaces older management credentials for this booking.
                await tx.bookingAccessGrant.updateMany({
                    where: { bookingId: candidate.bookingId, kind: 'MANAGEMENT', revokedAt: null },
                    data: { revokedAt: now },
                });
                const token = `bm1_${randomBytes(32).toString('base64url')}`;
                const expiresAt = new Date(now.getTime() + managementLifetimeMs);
                await tx.bookingAccessGrant.create({
                    data: {
                        bookingId: candidate.bookingId,
                        kind: 'MANAGEMENT',
                        tokenHash: digest(token),
                        createdAt: now,
                        expiresAt,
                    },
                });
                return { bookingId: candidate.bookingId, token, expiresAt };
            });
        },

        async authorizeManagement(raw: unknown, bookingId: unknown): Promise<string> {
            return authorizeBookingManagement(database, raw, bookingId);
        },

        async revokeManagement(raw: unknown): Promise<void> {
            const parsed = managementSchema.safeParse(raw);
            if (!parsed.success) denied();
            const tokenHash = digest(parsed.data);
            await database.$executeRaw`
                UPDATE booking_access_grants SET revoked_at = clock_timestamp()
                WHERE token_hash = ${tokenHash} AND kind = 'MANAGEMENT' AND revoked_at IS NULL`;
        },
    };
}
