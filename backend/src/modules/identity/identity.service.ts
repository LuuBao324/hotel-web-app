import { createHmac, randomUUID } from 'node:crypto';
import { hash, verify, argon2id } from 'argon2';
import type { PrismaClient, StaffRole } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { loginSchema } from './identity.schemas.js';
import {
    createAccessTokens,
    refreshLifetimeMs,
    refreshToken,
    tokenHash,
} from './identity.tokens.js';

const publicStaff = { id: true, normalizedEmail: true, role: true } as const;

function denied(): never {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'The credentials or session are invalid.');
}

export function createIdentityService(database: PrismaClient, secret: string) {
    const tokens = createAccessTokens(secret);
    const dummyHash = hash(refreshToken(), { type: argon2id });

    async function rateLimit(scope: string, value: string, limit: number): Promise<void> {
        const key = createHmac('sha256', secret)
            .update(`auth-limit:${scope}:${value}`)
            .digest('hex');
        const rows = await database.$queryRaw<{ attempts: number }[]>`
            INSERT INTO auth_rate_limits (key, attempts, window_start)
            VALUES (${key}, 1, CURRENT_TIMESTAMP)
            ON CONFLICT (key) DO UPDATE SET
                attempts = CASE WHEN auth_rate_limits.window_start <= CURRENT_TIMESTAMP - INTERVAL '15 minutes'
                    THEN 1 ELSE LEAST(auth_rate_limits.attempts + 1, ${limit + 1}) END,
                window_start = CASE WHEN auth_rate_limits.window_start <= CURRENT_TIMESTAMP - INTERVAL '15 minutes'
                    THEN CURRENT_TIMESTAMP ELSE auth_rate_limits.window_start END
            RETURNING attempts`;
        if (rows[0].attempts > limit)
            throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Try again later.');
    }

    async function response(
        staff: { id: string; normalizedEmail: string; role: StaffRole },
        rawRefresh: string,
        expiresAt: Date,
    ) {
        return {
            accessToken: await tokens.issue(staff.id),
            staff,
            refreshToken: rawRefresh,
            expiresAt,
        };
    }

    return {
        async login(raw: unknown, ip: string) {
            await rateLimit('login-ip', ip, 30);
            const parsed = loginSchema.safeParse(raw);
            if (!parsed.success)
                throw new HttpError(422, 'VALIDATION_ERROR', 'Provide a valid email and password.');
            await rateLimit('login-account', parsed.data.email, 10);
            const staff = await database.staffUser.findUnique({
                where: { normalizedEmail: parsed.data.email },
            });
            const valid = await verify(
                staff?.passwordHash ?? (await dummyHash),
                parsed.data.password,
            );
            if (!staff || !valid || !staff.isActive) denied();
            const rawRefresh = refreshToken();
            const familyId = randomUUID();
            const result = await database.$transaction(async (tx) => {
                await tx.$queryRaw`SELECT id FROM staff_users WHERE id = ${staff.id}::uuid FOR SHARE`;
                const current = await tx.staffUser.findUnique({
                    where: { id: staff.id },
                    select: { ...publicStaff, isActive: true, passwordHash: true },
                });
                if (!current?.isActive || current.passwordHash !== staff.passwordHash) return null;
                const clock = await tx.$queryRaw<{ now: Date }[]>`SELECT CURRENT_TIMESTAMP AS now`;
                const expiresAt = new Date(clock[0].now.getTime() + refreshLifetimeMs);
                // The family root's ID equals familyId; every rotation/logout locks this row.
                await tx.refreshSession.create({
                    data: {
                        id: familyId,
                        staffUserId: staff.id,
                        familyId,
                        tokenHash: tokenHash(rawRefresh),
                        expiresAt,
                    },
                });
                return {
                    staff: {
                        id: current.id,
                        normalizedEmail: current.normalizedEmail,
                        role: current.role,
                    },
                    expiresAt,
                };
            });
            if (!result) denied();
            return response(result.staff, rawRefresh, result.expiresAt);
        },

        async refresh(rawToken: string | null, ip: string) {
            await rateLimit('refresh-ip', ip, 90);
            if (!rawToken) denied();
            const known = await database.refreshSession.findUnique({
                where: { tokenHash: tokenHash(rawToken) },
            });
            if (!known) denied();
            const replacement = refreshToken();
            const result = await database.$transaction(
                async (tx) => {
                    await tx.$queryRaw`SELECT id FROM staff_users WHERE id = ${known.staffUserId}::uuid FOR SHARE`;
                    await tx.$queryRaw`SELECT id FROM refresh_sessions WHERE id = ${known.familyId}::uuid FOR UPDATE`;
                    const staff = await tx.staffUser.findUnique({
                        where: { id: known.staffUserId },
                        select: { ...publicStaff, isActive: true },
                    });
                    const root = await tx.refreshSession.findUniqueOrThrow({
                        where: { id: known.familyId },
                    });
                    const current = await tx.refreshSession.findUniqueOrThrow({
                        where: { id: known.id },
                    });
                    const clock = await tx.$queryRaw<
                        { now: Date }[]
                    >`SELECT clock_timestamp() AS now`;
                    const now = clock[0].now;
                    if (
                        !staff?.isActive ||
                        root.revokedAt ||
                        current.revokedAt ||
                        current.consumedAt ||
                        current.expiresAt <= now
                    ) {
                        await tx.refreshSession.updateMany({
                            where: { familyId: known.familyId, revokedAt: null },
                            data: { revokedAt: now },
                        });
                        // Return, then reject outside the transaction so revocation commits.
                        return null;
                    }
                    const child = await tx.refreshSession.create({
                        data: {
                            staffUserId: staff.id,
                            familyId: known.familyId,
                            tokenHash: tokenHash(replacement),
                            expiresAt: root.expiresAt,
                        },
                    });
                    await tx.refreshSession.update({
                        where: { id: current.id },
                        data: { consumedAt: now, replacementSessionId: child.id },
                    });
                    return {
                        staff: {
                            id: staff.id,
                            normalizedEmail: staff.normalizedEmail,
                            role: staff.role,
                        },
                        expiresAt: root.expiresAt,
                    };
                },
                { maxWait: 5000, timeout: 10000 },
            );
            if (!result) denied();
            return response(result.staff, replacement, result.expiresAt);
        },

        async logout(rawToken: string | null, ip: string): Promise<void> {
            await rateLimit('logout-ip', ip, 90);
            if (!rawToken) return;
            const known = await database.refreshSession.findUnique({
                where: { tokenHash: tokenHash(rawToken) },
            });
            if (!known) return;
            await database.$transaction(async (tx) => {
                await tx.$queryRaw`SELECT id FROM staff_users WHERE id = ${known.staffUserId}::uuid FOR SHARE`;
                await tx.$queryRaw`SELECT id FROM refresh_sessions WHERE id = ${known.familyId}::uuid FOR UPDATE`;
                const clock = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
                await tx.refreshSession.updateMany({
                    where: { familyId: known.familyId, revokedAt: null },
                    data: { revokedAt: clock[0].now },
                });
            });
        },

        async authenticate(accessToken: string, allowedRoles: StaffRole[] = []) {
            const staffId = await tokens.subject(accessToken);
            const staff = await database.staffUser.findUnique({
                where: { id: staffId },
                select: { ...publicStaff, isActive: true },
            });
            if (!staff?.isActive) denied();
            if (allowedRoles.length > 0 && !allowedRoles.includes(staff.role)) {
                throw new HttpError(
                    403,
                    'FORBIDDEN',
                    'You do not have permission for this operation.',
                );
            }
            return { id: staff.id, normalizedEmail: staff.normalizedEmail, role: staff.role };
        },
    };
}

export type IdentityService = ReturnType<typeof createIdentityService>;
