import { createPostgresRateLimiter } from '../../shared/postgres-rate-limit.js';
import { randomUUID } from 'node:crypto';
import { hash, verify, argon2id } from 'argon2';
import type { PrismaClient, StaffRole } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import {
    changePasswordSchema,
    issueRecoverySchema,
    loginSchema,
    redeemRecoverySchema,
} from './identity.schemas.js';
import { assertStaffPermissions } from './identity.permissions.js';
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

    const rateLimit = createPostgresRateLimiter(database, secret);

    async function currentStaff(staffId: string, allowedRoles: StaffRole[]) {
        const staff = await database.staffUser.findUnique({
            where: { id: staffId },
            select: { ...publicStaff, isActive: true },
        });
        assertStaffPermissions(staff, allowedRoles);
        return { id: staff.id, normalizedEmail: staff.normalizedEmail, role: staff.role };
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
        async issueRecovery(staffId: string, raw: unknown, ip: string) {
            await rateLimit('recovery-issue-ip', ip, 30);
            await rateLimit('recovery-issue-admin', staffId, 10);
            const parsed = issueRecoverySchema.safeParse(raw);
            if (!parsed.success)
                throw new HttpError(
                    422,
                    'VALIDATION_ERROR',
                    'Enter a staff email and your current password.',
                );
            const { email, currentPassword } = parsed.data;
            const admin = await database.staffUser.findUnique({ where: { id: staffId } });
            assertStaffPermissions(admin, ['ADMIN']);
            if (!(await verify(admin.passwordHash, currentPassword)))
                throw new HttpError(
                    422,
                    'CURRENT_PASSWORD_INVALID',
                    'The current password is incorrect.',
                );
            if (email === admin.normalizedEmail)
                throw new HttpError(
                    422,
                    'RECOVERY_SELF',
                    'Use Change password for your own account.',
                );

            const code = `sr1_${refreshToken()}`;
            await database.$transaction(async (tx) => {
                await tx.$queryRaw`SELECT id FROM staff_users
                    WHERE id = ${staffId}::uuid OR normalized_email = ${email} ORDER BY id FOR UPDATE`;
                const actor = await tx.staffUser.findUnique({ where: { id: staffId } });
                assertStaffPermissions(actor, ['ADMIN']);
                if (actor.passwordHash !== admin.passwordHash) denied();
                const changed = await tx.$executeRaw`UPDATE staff_users
                    SET password_reset_hash = ${tokenHash(code)}, password_reset_expires_at = clock_timestamp() + interval '15 minutes'
                    WHERE normalized_email = ${email} AND is_active AND id <> ${staffId}::uuid`;
                if (changed !== 1)
                    throw new HttpError(
                        404,
                        'STAFF_NOT_FOUND',
                        'No active staff account matches this email.',
                    );
            });
            return { code };
        },

        async redeemRecovery(raw: unknown, ip: string): Promise<void> {
            await rateLimit('recovery-redeem-ip', ip, 15);
            const parsed = redeemRecoverySchema.safeParse(raw);
            const invalid = () =>
                new HttpError(
                    422,
                    'RECOVERY_INVALID',
                    'The recovery code is invalid, expired, or already used.',
                );
            if (!parsed.success) throw invalid();
            const digest = tokenHash(parsed.data.code);
            const target = await database.staffUser.findUnique({
                where: { passwordResetHash: digest },
                select: { id: true, isActive: true, passwordHash: true },
            });
            if (!target?.isActive) throw invalid();
            if (await verify(target.passwordHash, parsed.data.newPassword))
                throw new HttpError(422, 'VALIDATION_ERROR', 'Choose a different password.');
            const passwordHash = await hash(parsed.data.newPassword, { type: argon2id });
            await database.$transaction(async (tx) => {
                await tx.$queryRaw`SELECT id FROM staff_users WHERE id = ${target.id}::uuid FOR UPDATE`;
                const changed = await tx.$executeRaw`UPDATE staff_users
                    SET password_hash = ${passwordHash}, password_reset_hash = NULL,
                        password_reset_expires_at = NULL, updated_at = clock_timestamp()
                    WHERE id = ${target.id}::uuid AND is_active AND password_reset_hash = ${digest}
                        AND password_reset_expires_at > clock_timestamp()`;
                if (changed !== 1) throw invalid();
                await tx.$executeRaw`UPDATE refresh_sessions SET revoked_at = clock_timestamp()
                    WHERE staff_user_id = ${target.id}::uuid AND revoked_at IS NULL`;
            });
        },

        async changePassword(staffId: string, raw: unknown, ip: string): Promise<void> {
            await rateLimit('password-change-ip', ip, 30);
            await rateLimit('password-change-staff', staffId, 10);
            const parsed = changePasswordSchema.safeParse(raw);
            if (!parsed.success)
                throw new HttpError(
                    422,
                    'VALIDATION_ERROR',
                    'Choose a different password of 12 to 128 characters.',
                );

            const staff = await database.staffUser.findUnique({
                where: { id: staffId },
                select: { role: true, isActive: true, passwordHash: true },
            });
            assertStaffPermissions(staff, ['ADMIN']);
            if (!(await verify(staff.passwordHash, parsed.data.currentPassword)))
                throw new HttpError(
                    422,
                    'CURRENT_PASSWORD_INVALID',
                    'The current password is incorrect.',
                );
            const passwordHash = await hash(parsed.data.newPassword, { type: argon2id });
            await database.$transaction(async (tx) => {
                // A concurrent login or refresh must finish before all sessions are revoked.
                await tx.$queryRaw`SELECT id FROM staff_users WHERE id = ${staffId}::uuid FOR UPDATE`;
                const current = await tx.staffUser.findUnique({
                    where: { id: staffId },
                    select: { role: true, isActive: true, passwordHash: true },
                });
                assertStaffPermissions(current, ['ADMIN']);
                if (current.passwordHash !== staff.passwordHash)
                    throw new HttpError(
                        409,
                        'PASSWORD_CHANGED',
                        'The password changed. Sign in again.',
                    );
                await tx.staffUser.update({
                    where: { id: staffId },
                    data: { passwordHash, passwordResetHash: null, passwordResetExpiresAt: null },
                });
                await tx.$executeRaw`UPDATE refresh_sessions SET revoked_at = clock_timestamp()
                    WHERE staff_user_id = ${staffId}::uuid AND revoked_at IS NULL`;
            });
        },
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
            return currentStaff(staffId, allowedRoles);
        },
        async authorizeRealtime(accessToken: string) {
            const claims = await tokens.details(accessToken);
            const staff = await currentStaff(claims.staffId, ['ADMIN', 'RECEPTIONIST']);
            return { staffId: staff.id, expiresAt: claims.expiresAt };
        },
    };
}

export type IdentityService = ReturnType<typeof createIdentityService>;
