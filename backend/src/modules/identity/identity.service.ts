import { createPostgresRateLimiter } from '../../shared/postgres-rate-limit.js';
import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { hash, verify, argon2id } from 'argon2';
import type { PrismaClient, StaffRole } from '../../generated/prisma/client.js';
import { HttpError } from '../../shared/errors/http-error.js';
import {
    changePasswordSchema,
    staffActivationSchema,
    staffInviteSchema,
    type StaffEmployeesQuery,
    issueRecoverySchema,
    loginSchema,
    recoveryEmailSchema,
    redeemRecoverySchema,
    verifyRecoveryEmailSchema,
} from './identity.schemas.js';
import { assertStaffPermissions } from './identity.permissions.js';
import {
    createAccessTokens,
    refreshLifetimeMs,
    refreshToken,
    tokenHash,
} from './identity.tokens.js';

const publicStaff = { id: true, normalizedEmail: true, role: true } as const;
const invitationAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function invalidActivation(): HttpError {
    return new HttpError(
        422,
        'STAFF_ACTIVATION_INVALID',
        'Check your email and both activation codes.',
    );
}

function denied(): never {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'The credentials or session are invalid.');
}

type EmailCodePurpose = 'verify' | 'reset';
export type StaffRecoveryMail = (
    email: string,
    code: string,
    purpose: EmailCodePurpose | 'activate',
) => Promise<void>;

function invalidRecovery(): HttpError {
    return new HttpError(
        422,
        'RECOVERY_INVALID',
        'The recovery code is invalid, expired, or already used.',
    );
}

export function createIdentityService(
    database: PrismaClient,
    secret: string,
    deliverCode?: StaffRecoveryMail,
) {
    const tokens = createAccessTokens(secret);
    const dummyHash = hash(refreshToken(), { type: argon2id });

    const rateLimit = createPostgresRateLimiter(database, secret);

    function emailCodeHash(email: string, code: string, purpose: EmailCodePurpose) {
        return createHmac('sha256', secret)
            .update(JSON.stringify(['staff-recovery-email', purpose, email, code]))
            .digest('hex');
    }

    function activationDigest(email: string, invitationCode: string, emailCode: string) {
        return createHmac('sha256', secret)
            .update(JSON.stringify(['staff-activation', email, invitationCode, emailCode]))
            .digest('hex');
    }

    async function issueEmailCode(email: string, purpose: EmailCodePurpose) {
        if (!deliverCode) return;
        const code = String(randomInt(1000000)).padStart(6, '0');
        const changed = await database.$executeRaw`
            UPDATE staff_users
            SET password_reset_hash = ${emailCodeHash(email, code, purpose)},
                password_reset_expires_at = clock_timestamp() + interval '10 minutes'
            WHERE normalized_email = ${email} AND is_active
              AND (recovery_email_verified_at IS NOT NULL) = ${purpose === 'reset'}`;
        if (changed === 1) await deliverCode(email, code, purpose);
    }

    function queueEmailCode(email: string, purpose: EmailCodePurpose) {
        // A retry requests a fresh code if this process stops before delivery.
        setImmediate(() => {
            void issueEmailCode(email, purpose).catch(() =>
                console.error('Staff recovery email could not be delivered.'),
            );
        });
    }

    function requireEmailDelivery() {
        if (!deliverCode)
            throw new HttpError(
                503,
                'RECOVERY_EMAIL_UNAVAILABLE',
                'Recovery email is unavailable.',
            );
    }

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
        async requestEmailReset(raw: unknown, ip: string) {
            requireEmailDelivery();
            await rateLimit('recovery-email-request-ip', ip, 20);
            const parsed = recoveryEmailSchema.safeParse(raw);
            if (!parsed.success)
                throw new HttpError(422, 'VALIDATION_ERROR', 'Enter a valid work email.');
            const { email } = parsed.data;
            await rateLimit('recovery-email-request-account', email, 3);
            queueEmailCode(email, 'reset');
        },

        async requestRecoveryEmailVerification(staffId: string, ip: string) {
            requireEmailDelivery();
            await rateLimit('recovery-email-verify-request-ip', ip, 20);
            const staff = await currentStaff(staffId, []);
            const record = await database.staffUser.findUniqueOrThrow({
                where: { id: staffId },
                select: { recoveryEmailVerifiedAt: true },
            });
            if (record.recoveryEmailVerifiedAt) return false;
            await rateLimit('recovery-email-verify-request-account', staffId, 3);
            queueEmailCode(staff.normalizedEmail, 'verify');
            return true;
        },

        async verifyRecoveryEmail(staffId: string, raw: unknown, ip: string) {
            requireEmailDelivery();
            await rateLimit('recovery-email-verify-ip', ip, 20);
            await rateLimit('recovery-email-verify-account', staffId, 5);
            const parsed = verifyRecoveryEmailSchema.safeParse(raw);
            if (!parsed.success) throw invalidRecovery();
            const staff = await currentStaff(staffId, []);
            const digest = emailCodeHash(staff.normalizedEmail, parsed.data.code, 'verify');
            const changed = await database.$executeRaw`
                UPDATE staff_users
                SET recovery_email_verified_at = clock_timestamp(), password_reset_hash = NULL,
                    password_reset_expires_at = NULL
                WHERE id = ${staffId}::uuid AND normalized_email = ${staff.normalizedEmail}
                    AND is_active AND recovery_email_verified_at IS NULL
                    AND password_reset_hash = ${digest}
                    AND password_reset_expires_at > clock_timestamp()`;
            if (changed !== 1) throw invalidRecovery();
        },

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
            if (!parsed.success) throw invalidRecovery();
            const input = parsed.data;
            const email = 'email' in input ? input.email : undefined;
            if (email) {
                requireEmailDelivery();
                await rateLimit('recovery-email-redeem-account', email, 5);
            }
            const digest = email
                ? emailCodeHash(email, input.code, 'reset')
                : tokenHash(input.code);
            const target = await database.staffUser.findUnique({
                where: { passwordResetHash: digest },
                select: {
                    id: true,
                    isActive: true,
                    passwordHash: true,
                    passwordResetExpiresAt: true,
                },
            });
            if (
                !target?.isActive ||
                !target.passwordResetExpiresAt ||
                target.passwordResetExpiresAt.getTime() <= Date.now()
            )
                throw invalidRecovery();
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
                if (changed !== 1) throw invalidRecovery();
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
            assertStaffPermissions(staff);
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
                assertStaffPermissions(current);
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

        async inviteStaff(staffId: string, raw: unknown, ip: string) {
            if (!deliverCode)
                throw new HttpError(
                    503,
                    'STAFF_INVITE_EMAIL_UNAVAILABLE',
                    'Staff activation email is unavailable.',
                );
            await rateLimit('staff-invite-ip', ip, 30);
            await rateLimit('staff-invite-actor', staffId, 10);
            const parsed = staffInviteSchema.safeParse(raw);
            if (!parsed.success)
                throw new HttpError(
                    422,
                    'VALIDATION_ERROR',
                    'Enter a name, work email, role and your current password.',
                );
            const { displayName, email, role, currentPassword } = parsed.data;
            const actor = await database.staffUser.findUnique({ where: { id: staffId } });
            assertStaffPermissions(actor, ['ADMIN']);
            if (!(await verify(actor.passwordHash, currentPassword)))
                throw new HttpError(
                    422,
                    'CURRENT_PASSWORD_INVALID',
                    'Your current password is incorrect.',
                );

            await rateLimit('staff-invite-recipient', email, 3);
            const invitationCode = Array.from(
                { length: 8 },
                () => invitationAlphabet[randomInt(invitationAlphabet.length)],
            ).join('');
            const emailCode = String(randomInt(1000000)).padStart(6, '0');
            const activationHash = activationDigest(email, invitationCode, emailCode);
            const placeholder = await dummyHash;
            const expiresAt = await database.$transaction(async (tx) => {
                await tx.$queryRaw`SELECT id FROM staff_users WHERE id = ${staffId}::uuid FOR SHARE`;
                const currentActor = await tx.staffUser.findUnique({ where: { id: staffId } });
                assertStaffPermissions(currentActor, ['ADMIN']);
                if (currentActor.passwordHash !== actor.passwordHash) denied();
                const [clock] = await tx.$queryRaw<{ expiry: Date }[]>`
                    SELECT clock_timestamp() + interval '30 minutes' AS expiry`;
                const data = {
                    displayName,
                    role,
                    activationHash,
                    activationExpiresAt: clock.expiry,
                    invitedById: staffId,
                };
                const inserted = await tx.staffUser.createMany({
                    data: {
                        ...data,
                        normalizedEmail: email,
                        passwordHash: placeholder,
                        isActive: false,
                    },
                    skipDuplicates: true,
                });
                if (!inserted.count) {
                    const refreshed = await tx.staffUser.updateMany({
                        where: {
                            normalizedEmail: email,
                            isActive: false,
                            activationHash: { not: null },
                        },
                        data,
                    });
                    if (!refreshed.count)
                        throw new HttpError(
                            409,
                            'STAFF_ACCOUNT_EXISTS',
                            'This email already belongs to a staff account.',
                        );
                }
                return clock.expiry.toISOString();
            });
            try {
                await deliverCode(email, emailCode, 'activate');
            } catch {
                throw new HttpError(
                    503,
                    'STAFF_INVITE_EMAIL_UNAVAILABLE',
                    'Activation email could not be sent. Reissue the invitation to try again.',
                );
            }
            return { email, invitationCode, expiresAt };
        },

        async activateStaff(raw: unknown, ip: string) {
            await rateLimit('staff-activate-ip', ip, 20);
            const parsed = staffActivationSchema.safeParse(raw);
            if (!parsed.success) throw invalidActivation();
            const { email, invitationCode, emailCode, newPassword } = parsed.data;
            await rateLimit('staff-activate-account', email, 5);
            const digest = activationDigest(email, invitationCode, emailCode);
            const pending = await database.staffUser.findFirst({
                where: { normalizedEmail: email, activationHash: digest, isActive: false },
                select: { id: true },
            });
            if (!pending) throw invalidActivation();

            const passwordHash = await hash(newPassword, { type: argon2id });
            const changed = await database.$executeRaw`
                UPDATE staff_users
                SET password_hash = ${passwordHash}, is_active = true,
                    activation_hash = NULL, activation_expires_at = NULL,
                    recovery_email_verified_at = clock_timestamp(), updated_at = clock_timestamp()
                WHERE id = ${pending.id}::uuid AND NOT is_active
                  AND activation_hash = ${digest} AND activation_expires_at > clock_timestamp()`;
            if (changed !== 1) throw invalidActivation();
        },

        async deactivateStaff(
            staffId: string,
            targetId: string,
            currentPassword: string,
            ip: string,
        ) {
            await rateLimit('staff-deactivate-ip', ip, 30);
            await rateLimit('staff-deactivate-actor', staffId, 10);
            if (staffId === targetId)
                throw new HttpError(
                    409,
                    'STAFF_SELF_DEACTIVATION',
                    'You cannot disable your own account.',
                );

            const actor = await database.staffUser.findUnique({ where: { id: staffId } });
            assertStaffPermissions(actor, ['ADMIN']);
            if (!(await verify(actor.passwordHash, currentPassword)))
                throw new HttpError(
                    422,
                    'CURRENT_PASSWORD_INVALID',
                    'Your current password is incorrect.',
                );

            await database.$transaction(async (tx) => {
                // Lock both accounts in the same order, including simultaneous cross-deactivation.
                await tx.$queryRaw`SELECT id FROM staff_users
                    WHERE id IN (${staffId}::uuid, ${targetId}::uuid) ORDER BY id FOR UPDATE`;
                const currentActor = await tx.staffUser.findUnique({ where: { id: staffId } });
                assertStaffPermissions(currentActor, ['ADMIN']);
                if (currentActor.passwordHash !== actor.passwordHash) denied();
                const target = await tx.staffUser.findUnique({
                    where: { id: targetId },
                    select: { isActive: true, activationHash: true, disabledAt: true },
                });
                if (!target)
                    throw new HttpError(404, 'STAFF_NOT_FOUND', 'The employee could not be found.');
                if (target.disabledAt) return;
                if (!target.isActive || target.activationHash)
                    throw new HttpError(
                        409,
                        'STAFF_NOT_ACTIVE',
                        'Only active staff accounts can be disabled here.',
                    );

                await tx.$executeRaw`UPDATE staff_users
                    SET is_active = false, disabled_at = clock_timestamp(), disabled_by_id = ${staffId}::uuid,
                        password_reset_hash = NULL, password_reset_expires_at = NULL, updated_at = clock_timestamp()
                    WHERE id = ${targetId}::uuid`;
                await tx.$executeRaw`UPDATE refresh_sessions SET revoked_at = clock_timestamp()
                    WHERE staff_user_id = ${targetId}::uuid AND revoked_at IS NULL`;
            });
        },

        async listEmployees(query: StaffEmployeesQuery) {
            const limit = 25;
            const rows = await database.staffUser.findMany({
                where: {
                    ...(query.role ? { role: query.role } : {}),
                    ...(query.status === 'ACTIVE' ? { isActive: true } : {}),
                    ...(query.status === 'PENDING'
                        ? { isActive: false, activationExpiresAt: { not: null } }
                        : {}),
                    ...(query.status === 'DISABLED'
                        ? { isActive: false, activationExpiresAt: null }
                        : {}),
                    ...(query.cursor ? { id: { gt: query.cursor } } : {}),
                },
                select: {
                    ...publicStaff,
                    isActive: true,
                    displayName: true,
                    activationExpiresAt: true,
                },
                orderBy: { id: 'asc' },
                take: limit + 1,
            });
            const data = rows.slice(0, limit).map(({ activationExpiresAt, ...row }) => ({
                ...row,
                isPendingActivation: activationExpiresAt !== null,
            }));
            return {
                data,
                pagination: { nextCursor: rows.length > limit ? data[limit - 1].id : null },
            };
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
