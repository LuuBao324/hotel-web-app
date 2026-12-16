import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { TestContext } from 'node:test';
import { hash, argon2id } from 'argon2';
import { SignJWT } from 'jose';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createIdentityService } from '../../src/modules/identity/identity.service.js';
import { provisionStaffSchema } from '../../src/modules/identity/identity.schemas.js';
import { tokenHash } from '../../src/modules/identity/identity.tokens.js';
import express from 'express';
import { createIdentityRouter } from '../../src/modules/identity/identity.routes.js';
import { createStaffEmployeesRouter } from '../../src/modules/identity/staff-employees.routes.js';
import { errorHandler } from '../../src/middleware/error-handler.js';
import { requireStaff } from '../../src/modules/identity/identity.middleware.js';
import { execFileSync } from 'node:child_process';
import pg from 'pg';

const origin = 'http://127.0.0.1:5173';
const password = 'Fictional-staff-password-2027';

export async function runIdentityChecks(
    context: TestContext,
    database: PrismaClient,
    url: string,
    baseUrl: string,
) {
    const admin = await database.staffUser.create({
        data: {
            normalizedEmail: 'admin@example.test',
            passwordHash: await hash(password, { type: argon2id }),
            role: 'ADMIN',
        },
    });
    const secret = process.env.STAFF_JWT_SECRET;
    assert.ok(secret);
    const service = createIdentityService(database, secret);
    const secondDatabase = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url, max: 2 }),
    });
    const secondService = createIdentityService(secondDatabase, secret);
    const endpoint = `${baseUrl}/api/v1/staff/auth`;

    function post(
        path: string,
        body: unknown = {},
        cookie?: string,
        requestOrigin: string | null = origin,
    ) {
        return fetch(`${endpoint}/${path}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...(requestOrigin ? { Origin: requestOrigin } : {}),
                ...(cookie ? { Cookie: cookie } : {}),
            },
            body: JSON.stringify(body),
        });
    }
    async function signIn() {
        const response = await post('login', { email: admin.normalizedEmail, password });
        assert.equal(response.status, 200);
        const body = await response.json();
        const cookie = response.headers.get('set-cookie')?.split(';')[0];
        assert.ok(cookie);
        assert.equal(typeof body.data.accessToken, 'string');
        return {
            response,
            data: body.data,
            access: String(body.data.accessToken),
            cookie,
            rawRefresh: cookie.slice(cookie.indexOf('=') + 1),
        };
    }
    function me(token?: string) {
        return fetch(`${endpoint}/me`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
    }
    async function resetLimits() {
        await database.authRateLimit.deleteMany();
    }

    try {
        await context.test(
            'only current administrators can filter and page employee accounts',
            async () => {
                await resetLimits();
                const session = await signIn();
                const receptionist = await database.staffUser.create({
                    data: {
                        normalizedEmail: 'directory-desk@example.test',
                        passwordHash: admin.passwordHash,
                        role: 'RECEPTIONIST',
                    },
                });
                const deskSession = await service.login(
                    { email: receptionist.normalizedEmail, password },
                    'directory-test',
                );
                const disabled = Array.from({ length: 26 }, (_, i) => ({
                    normalizedEmail: `directory-disabled-${i}@example.test`,
                    passwordHash: admin.passwordHash,
                    role: 'RECEPTIONIST' as const,
                    isActive: false,
                }));
                await database.staffUser.createMany({ data: disabled });

                const directory = `${baseUrl}/api/v1/staff/employees`;
                const headers = { Authorization: `Bearer ${session.access}` };
                assert.equal((await fetch(directory)).status, 401);
                assert.equal(
                    (
                        await fetch(directory, {
                            headers: { Authorization: `Bearer ${deskSession.accessToken}` },
                        })
                    ).status,
                    403,
                );
                for (const query of [
                    'role=OWNER',
                    'status=unknown',
                    'cursor=invalid',
                    'limit=1000',
                ]) {
                    assert.equal((await fetch(`${directory}?${query}`, { headers })).status, 422);
                }
                const filtered = `${directory}?role=RECEPTIONIST&status=DISABLED`;
                const first = await fetch(filtered, { headers });
                assert.equal(first.status, 200);
                assert.equal(first.headers.get('cache-control'), 'no-store');
                const firstPage = await first.json();
                assert.equal(firstPage.data.length, 25);
                assert.ok(firstPage.pagination.nextCursor);
                const second = await fetch(
                    `${filtered}&cursor=${firstPage.pagination.nextCursor}`,
                    { headers },
                );
                assert.equal(second.status, 200);
                const secondPage = await second.json();
                assert.equal(secondPage.pagination.nextCursor, null);
                const rows = [...firstPage.data, ...secondPage.data];
                assert.equal(rows.length, 26);
                assert.equal(new Set(rows.map((row) => row.id)).size, 26);
                assert.deepEqual(
                    new Set(rows.map((row) => row.normalizedEmail)),
                    new Set(disabled.map((row) => row.normalizedEmail)),
                );
                for (const row of rows) {
                    assert.deepEqual(Object.keys(row).sort(), [
                        'displayName',
                        'id',
                        'isActive',
                        'isPendingActivation',
                        'normalizedEmail',
                        'role',
                    ]);
                    assert.equal(row.role, 'RECEPTIONIST');
                    assert.equal(row.isActive, false);
                    assert.equal(row.isPendingActivation, false);
                    assert.equal(row.displayName, null);
                }
                await database.staffUser.update({
                    where: { id: admin.id },
                    data: { role: 'RECEPTIONIST' },
                });
                try {
                    assert.equal((await fetch(directory, { headers })).status, 403);
                } finally {
                    await database.staffUser.update({
                        where: { id: admin.id },
                        data: { role: 'ADMIN' },
                    });
                }
            },
        );
        await context.test(
            'administrator deactivation revokes access and records the actor once',
            async () => {
                await resetLimits();
                const supervisor = await signIn();
                const account = await database.staffUser.create({
                    data: {
                        normalizedEmail: 'disabled-after-active@example.test',
                        passwordHash: admin.passwordHash,
                        role: 'RECEPTIONIST',
                    },
                });
                const first = await service.login(
                    { email: account.normalizedEmail, password },
                    'staff-disable-test',
                );
                const second = await service.login(
                    { email: account.normalizedEmail, password },
                    'staff-disable-test',
                );
                const disable = (
                    target: string,
                    token?: string,
                    currentPassword = password,
                    requestOrigin = origin,
                ) =>
                    fetch(`${baseUrl}/api/v1/staff/employees/${target}/deactivations`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            Origin: requestOrigin,
                            ...(token ? { Authorization: `Bearer ${token}` } : {}),
                        },
                        body: JSON.stringify({ currentPassword }),
                    });
                assert.equal((await disable(account.id)).status, 401);
                assert.equal((await disable(account.id, first.accessToken)).status, 403);
                assert.equal(
                    (
                        await disable(
                            account.id,
                            supervisor.access,
                            password,
                            'https://untrusted.example',
                        )
                    ).status,
                    403,
                );
                assert.equal(
                    (await disable(account.id, supervisor.access, 'wrong-password')).status,
                    422,
                );
                assert.equal(
                    (await disable(admin.id.toUpperCase(), supervisor.access)).status,
                    409,
                );
                assert.equal((await disable(account.id, supervisor.access)).status, 204);
                const record = await database.staffUser.findUniqueOrThrow({
                    where: { id: account.id },
                });
                assert.equal(record.isActive, false);
                assert.equal(record.disabledById, admin.id);
                assert.ok(record.disabledAt);
                assert.equal((await me(first.accessToken)).status, 401);
                await assert.rejects(service.authorizeRealtime(first.accessToken), { status: 401 });
                for (const credential of [first, second]) {
                    await assert.rejects(
                        service.refresh(credential.refreshToken, 'staff-disable-test'),
                        { status: 401 },
                    );
                }
                assert.equal(
                    (await post('login', { email: account.normalizedEmail, password })).status,
                    401,
                );
                assert.equal((await me(supervisor.access)).status, 200);
                assert.equal((await disable(account.id, supervisor.access)).status, 204);
                assert.deepEqual(
                    (await database.staffUser.findUniqueOrThrow({ where: { id: account.id } }))
                        .disabledAt,
                    record.disabledAt,
                );
            },
        );
        await context.test(
            'employee activation requires both fresh codes and consumes them once',
            async () => {
                await resetLimits();
                const administrator = await signIn();
                const email = 'invited-desk@example.test';
                const deliveries: string[] = [];
                const invitationService = createIdentityService(
                    database,
                    secret,
                    async (recipient, code, purpose) => {
                        assert.equal(recipient, email);
                        assert.equal(purpose, 'activate');
                        deliveries.push(code);
                    },
                );
                const app = express();
                app.use(express.json({ limit: '8kb' }));
                app.use('/employees', createStaffEmployeesRouter(invitationService, origin));
                app.use('/auth', createIdentityRouter(invitationService, origin, false));
                app.use(errorHandler);
                const server = app.listen(0, '127.0.0.1');
                try {
                    await new Promise<void>((resolve) => server.once('listening', resolve));
                    const address = server.address();
                    assert.ok(address && typeof address === 'object');
                    const target = `http://127.0.0.1:${address.port}`;
                    const body = {
                        email: email.toUpperCase(),
                        displayName: 'New Desk Employee',
                        role: 'RECEPTIONIST',
                        currentPassword: password,
                    };
                    const send = (
                        path: string,
                        data: unknown,
                        token?: string,
                        requestOrigin = origin,
                    ) =>
                        fetch(target + path, {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                Origin: requestOrigin,
                                ...(token ? { Authorization: `Bearer ${token}` } : {}),
                            },
                            body: JSON.stringify(data),
                        });
                    const invite = () => send('/employees/invitations', body, administrator.access);
                    const activate = (invitationCode: string, emailCode: string) =>
                        send('/auth/activations', {
                            email,
                            invitationCode,
                            emailCode,
                            newPassword: 'Fictional-permanent-password-2027',
                        });
                    assert.equal((await send('/employees/invitations', body)).status, 401);
                    assert.equal(
                        (
                            await send(
                                '/employees/invitations',
                                body,
                                administrator.access,
                                'https://untrusted.example',
                            )
                        ).status,
                        403,
                    );
                    assert.equal(
                        (
                            await send(
                                '/employees/invitations',
                                { ...body, currentPassword: 'wrong' },
                                administrator.access,
                            )
                        ).status,
                        422,
                    );

                    const first = await invite();
                    assert.equal(first.status, 201);
                    const firstCode = (await first.json()).data.invitationCode;
                    assert.match(firstCode, /^[A-HJ-NP-Z2-9]{8}$/);
                    assert.equal(deliveries.length, 1);
                    const pending = await database.staffUser.findUniqueOrThrow({
                        where: { normalizedEmail: email },
                    });
                    assert.equal(pending.isActive, false);
                    assert.equal(pending.invitedById, admin.id);
                    assert.equal(pending.displayName, body.displayName);
                    assert.equal(pending.recoveryEmailVerifiedAt, null);
                    assert.match(pending.activationHash ?? '', /^[0-9a-f]{64}$/);
                    const pendingList = await fetch(target + '/employees?status=PENDING', {
                        headers: { Authorization: `Bearer ${administrator.access}` },
                    });
                    assert.equal(pendingList.status, 200);
                    assert.deepEqual((await pendingList.json()).data, [
                        {
                            id: pending.id,
                            normalizedEmail: email,
                            role: 'RECEPTIONIST',
                            isActive: false,
                            displayName: body.displayName,
                            isPendingActivation: true,
                        },
                    ]);
                    assert.equal(
                        (await send('/auth/login', { email, password: firstCode })).status,
                        401,
                    );
                    const wrongMailCode = deliveries[0] === '000000' ? '000001' : '000000';
                    assert.equal((await activate(firstCode, wrongMailCode)).status, 422);
                    await database.staffUser.update({
                        where: { id: pending.id },
                        data: { activationExpiresAt: new Date(0) },
                    });
                    assert.equal((await activate(firstCode, deliveries[0])).status, 422);

                    const renewed = await invite();
                    assert.equal(renewed.status, 201);
                    const currentCode = (await renewed.json()).data.invitationCode;
                    assert.equal(deliveries.length, 2);
                    assert.notEqual(currentCode, firstCode);
                    assert.equal((await activate(firstCode, deliveries[0])).status, 422);
                    const race = await Promise.all([
                        activate(currentCode, deliveries[1]),
                        activate(currentCode, deliveries[1]),
                    ]);
                    assert.deepEqual(race.map((response) => response.status).sort(), [204, 422]);
                    assert.equal(
                        race.find((response) => response.status === 204)?.headers.get('set-cookie'),
                        null,
                    );
                    const activated = await database.staffUser.findUniqueOrThrow({
                        where: { id: pending.id },
                    });
                    assert.equal(activated.isActive, true);
                    assert.equal(activated.activationHash, null);
                    assert.equal(activated.activationExpiresAt, null);
                    assert.ok(activated.recoveryEmailVerifiedAt);
                    assert.equal((await invite()).status, 409);
                    await resetLimits();
                    assert.equal((await activate(currentCode, deliveries[1])).status, 422);
                    const login = await send('/auth/login', {
                        email,
                        password: 'Fictional-permanent-password-2027',
                    });
                    assert.equal(login.status, 200);
                    assert.equal((await login.json()).data.staff.role, 'RECEPTIONIST');
                } finally {
                    await new Promise<void>((resolve, reject) =>
                        server.close((error) => (error ? reject(error) : resolve())),
                    );
                }
            },
        );

        await context.test(
            'staff verify their mailbox and reset their own password through an emailed code',
            async () => {
                const target = await database.staffUser.create({
                    data: {
                        normalizedEmail: 'self-recovery@example.test',
                        passwordHash: admin.passwordHash,
                        role: 'RECEPTIONIST',
                    },
                });
                const deliveries: { email: string; purpose: string; code: string }[] = [];
                const recoveryService = createIdentityService(
                    database,
                    secret,
                    async (email, code, purpose) => {
                        deliveries.push({ email, code, purpose });
                    },
                );
                const app = express();
                app.use(express.json());
                app.use('/auth', createIdentityRouter(recoveryService, origin, false));
                app.use(errorHandler);
                const server = app.listen(0, '127.0.0.1');
                await new Promise<void>((resolve, reject) => {
                    server.once('listening', resolve);
                    server.once('error', reject);
                });
                try {
                    const address = server.address();
                    assert.ok(address && typeof address !== 'string');
                    const staff = await recoveryService.login(
                        { email: target.normalizedEmail, password },
                        'self-recovery',
                    );
                    const send = (path: string, body: unknown, bearer?: string) =>
                        fetch(`http://127.0.0.1:${address.port}/auth/${path}`, {
                            method: 'POST',
                            headers: {
                                Origin: origin,
                                'Content-Type': 'application/json',
                                ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
                            },
                            body: JSON.stringify(body),
                        });
                    async function codeFor(purpose: 'verify' | 'reset') {
                        for (let attempt = 0; attempt < 100; attempt++) {
                            const delivery = deliveries.find((item) => item.purpose === purpose);
                            if (delivery) {
                                assert.equal(delivery.email, target.normalizedEmail);
                                assert.match(delivery.code, /^\d{6}$/);
                                return delivery.code;
                            }
                            await sleep(10);
                        }
                        assert.fail(`No ${purpose} code was delivered`);
                    }
                    assert.equal((await send('recovery-email/requests', {})).status, 401);
                    assert.equal(
                        (await send('recovery-email/requests', {}, staff.accessToken)).status,
                        202,
                    );
                    const verification = await codeFor('verify');
                    const resetBody = {
                        email: target.normalizedEmail,
                        newPassword: 'Fictional-employee-new-password-2027',
                    };
                    assert.equal(
                        (await send('password-resets', { ...resetBody, code: verification }))
                            .status,
                        422,
                    );
                    assert.equal(
                        (
                            await send(
                                'recovery-email/verification',
                                { code: verification },
                                staff.accessToken,
                            )
                        ).status,
                        204,
                    );
                    assert.equal(
                        (await send('recovery-email/requests', {}, staff.accessToken)).status,
                        204,
                    );
                    assert.equal(
                        (
                            await send('password-reset-requests', {
                                email: 'missing-staff@example.test',
                            })
                        ).status,
                        202,
                    );
                    assert.equal(
                        (await send('password-reset-requests', { email: target.normalizedEmail }))
                            .status,
                        202,
                    );
                    const reset = await codeFor('reset');
                    assert.equal(
                        (await send('password-resets', { ...resetBody, code: reset })).status,
                        204,
                    );
                    assert.equal(
                        (await send('password-resets', { ...resetBody, code: reset })).status,
                        422,
                    );
                    const sessions = await database.refreshSession.count({
                        where: { staffUserId: target.id, revokedAt: null },
                    });
                    assert.equal(sessions, 0);
                    assert.ok(
                        await recoveryService.login(
                            { email: target.normalizedEmail, password: resetBody.newPassword },
                            'self-recovery-new',
                        ),
                    );
                } finally {
                    await new Promise<void>((resolve, reject) =>
                        server.close((error) => (error ? reject(error) : resolve())),
                    );
                }
            },
        );

        await context.test('admin issues a one-time staff recovery code', async () => {
            const target = await database.staffUser.create({
                data: {
                    normalizedEmail: 'recover-staff@example.test',
                    passwordHash: admin.passwordHash,
                    role: 'RECEPTIONIST',
                },
            });
            const actor = await signIn();
            const desk = await service.login(
                { email: target.normalizedEmail, password },
                'recover-test',
            );
            const issue = await fetch(`${endpoint}/password-recovery-codes`, {
                method: 'POST',
                headers: {
                    Origin: origin,
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${actor.access}`,
                },
                body: JSON.stringify({ email: target.normalizedEmail, currentPassword: password }),
            });
            assert.equal(issue.status, 201);
            const {
                data: { code },
            } = await issue.json();
            assert.match(code, /^sr1_[A-Za-z0-9_-]{43}$/);
            const newPassword = 'Fictional-recovered-password-2027';
            const invalid = await post('password-resets', {
                code: 'sr1_' + 'a'.repeat(43),
                newPassword,
            });
            assert.equal(invalid.status, 422);
            const results = await Promise.all([
                post('password-resets', { code, newPassword }),
                post('password-resets', { code, newPassword }),
            ]);
            assert.deepEqual(results.map((r) => r.status).sort(), [204, 422]);
            await assert.rejects(service.refresh(desk.refreshToken, 'recover-test'), {
                status: 401,
            });
            assert.equal(
                (await post('login', { email: target.normalizedEmail, password: newPassword }))
                    .status,
                200,
            );
            await resetLimits();
        });
        await context.test(
            'both staff roles change only their own password and revoke their own refresh sessions',
            async () => {
                const account = await database.staffUser.create({
                    data: {
                        normalizedEmail: 'change-password@example.test',
                        passwordHash: await hash(password, { type: argon2id }),
                        role: 'ADMIN',
                    },
                });
                const first = await service.login(
                    { email: account.normalizedEmail, password },
                    'change-test',
                );
                const second = await service.login(
                    { email: account.normalizedEmail, password },
                    'change-test',
                );
                const nextPassword = 'Different-fictional-password-2027';
                const change = (currentPassword: string, token?: string, requestOrigin = origin) =>
                    fetch(`${endpoint}/change-password`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            Origin: requestOrigin,
                            ...(token ? { Authorization: `Bearer ${token}` } : {}),
                        },
                        body: JSON.stringify({ currentPassword, newPassword: nextPassword }),
                    });
                assert.equal((await change(password)).status, 401);
                const receptionist = await database.staffUser.create({
                    data: {
                        normalizedEmail: 'change-receptionist@example.test',
                        passwordHash: account.passwordHash,
                        role: 'RECEPTIONIST',
                    },
                });
                const desk = await service.login(
                    { email: receptionist.normalizedEmail, password },
                    'change-test',
                );
                const secondDeskSession = await service.login(
                    { email: receptionist.normalizedEmail, password },
                    'change-test',
                );
                assert.equal((await change('wrong-password', desk.accessToken)).status, 422);
                const deskChange = await change(password, desk.accessToken);
                assert.equal(deskChange.status, 204);
                assert.match(deskChange.headers.get('set-cookie') ?? '', /hotel_staff_refresh=;/);
                for (const credential of [desk, secondDeskSession]) {
                    await assert.rejects(service.refresh(credential.refreshToken, 'change-test'), {
                        status: 401,
                    });
                }
                assert.equal(
                    await database.refreshSession.count({
                        where: { staffUserId: account.id, revokedAt: null },
                    }),
                    2,
                );
                assert.equal(
                    (await post('login', { email: receptionist.normalizedEmail, password })).status,
                    401,
                );
                assert.equal(
                    (
                        await post('login', {
                            email: receptionist.normalizedEmail,
                            password: nextPassword,
                        })
                    ).status,
                    200,
                );
                assert.equal(
                    (await change(password, first.accessToken, 'https://other.example')).status,
                    403,
                );
                const wrong = await change('wrong-password', first.accessToken);
                assert.equal(wrong.status, 422);
                assert.equal((await wrong.json()).code, 'CURRENT_PASSWORD_INVALID');
                const changed = await change(password, first.accessToken);
                assert.equal(changed.status, 204);
                assert.match(changed.headers.get('set-cookie') ?? '', /hotel_staff_refresh=;/);
                for (const session of [first, second])
                    await assert.rejects(service.refresh(session.refreshToken, 'change-test'), {
                        status: 401,
                    });
                assert.equal(
                    (await post('login', { email: account.normalizedEmail, password })).status,
                    401,
                );
                assert.equal(
                    (
                        await post('login', {
                            email: account.normalizedEmail,
                            password: nextPassword,
                        })
                    ).status,
                    200,
                );
            },
        );
        await context.test(
            'out-of-band provisioning hashes passwords and never overwrites an existing staff account',
            async () => {
                const options = {
                    env: {
                        ...process.env,
                        DATABASE_URL: url,
                        STAFF_CREATE_EMAIL: 'provisioned@example.test',
                        STAFF_CREATE_PASSWORD: password,
                        STAFF_CREATE_ROLE: 'RECEPTIONIST',
                    },
                    stdio: 'pipe' as const,
                };
                const args = ['--import', 'tsx', 'scripts/create-staff.ts'];
                const output = execFileSync(process.execPath, args, options).toString();
                assert.equal(output.includes(password), false);
                const provisioned = await database.staffUser.findUniqueOrThrow({
                    where: { normalizedEmail: 'provisioned@example.test' },
                });
                assert.match(provisioned.passwordHash, /^\$argon2id\$/);
                assert.equal(provisioned.role, 'RECEPTIONIST');
                assert.throws(() => execFileSync(process.execPath, args, options));
                assert.equal(
                    (await database.staffUser.findUniqueOrThrow({ where: { id: provisioned.id } }))
                        .passwordHash,
                    provisioned.passwordHash,
                );
            },
        );
        await context.test(
            'login hides hashes and refresh tokens; protected operations require a bearer token',
            async () => {
                await resetLimits();
                assert.equal((await me()).status, 401);
                const signedIn = await signIn();
                const flags = signedIn.response.headers.get('set-cookie') ?? '';
                assert.match(flags, /HttpOnly/);
                assert.match(flags, /SameSite=Strict/);
                assert.match(flags, /Path=\/api\/v1\/staff\/auth/);
                assert.equal(signedIn.response.headers.get('cache-control'), 'no-store');
                const response = await me(signedIn.access);
                assert.equal(response.status, 200);
                assert.deepEqual((await response.json()).data, {
                    id: admin.id,
                    normalizedEmail: admin.normalizedEmail,
                    role: 'ADMIN',
                });
                assert.deepEqual(Object.keys(signedIn.data).sort(), [
                    'accessToken',
                    'expiresIn',
                    'staff',
                    'tokenType',
                ]);
                assert.equal(JSON.stringify(signedIn.data).includes(admin.passwordHash), false);
                assert.equal(JSON.stringify(signedIn.data).includes(signedIn.rawRefresh), false);
                const session = await database.refreshSession.findUniqueOrThrow({
                    where: { tokenHash: tokenHash(signedIn.rawRefresh) },
                });
                assert.notEqual(session.tokenHash, signedIn.rawRefresh);
                assert.equal(session.id, session.familyId);
                assert.match(admin.passwordHash, /^\$argon2id\$/);
                assert.equal(
                    (await fetch(`${endpoint}/me`, { headers: { Cookie: signedIn.cookie } }))
                        .status,
                    401,
                );
            },
        );

        await context.test(
            'production cookie options require Secure and preserve HttpOnly on clearing',
            async () => {
                await resetLimits();
                const app = express();
                app.use(express.json());
                app.use('/auth', createIdentityRouter(service, origin, true));
                app.use(errorHandler);
                const server = app.listen(0, '127.0.0.1');
                await new Promise<void>((resolve, reject) => {
                    server.once('listening', resolve);
                    server.once('error', reject);
                });
                try {
                    const address = server.address();
                    assert.ok(address && typeof address !== 'string');
                    const login = await fetch(`http://127.0.0.1:${address.port}/auth/login`, {
                        method: 'POST',
                        headers: { Origin: origin, 'Content-Type': 'application/json' },
                        body: JSON.stringify({ email: admin.normalizedEmail, password }),
                    });
                    assert.equal(login.status, 200);
                    assert.match(login.headers.get('set-cookie') ?? '', /; Secure;/);
                    const logout = await fetch(`http://127.0.0.1:${address.port}/auth/logout`, {
                        method: 'POST',
                        headers: { Origin: origin, 'Content-Type': 'application/json' },
                        body: '{}',
                    });
                    assert.match(logout.headers.get('set-cookie') ?? '', /; HttpOnly; Secure;/);
                } finally {
                    await new Promise<void>((resolve, reject) =>
                        server.close((error) => (error ? reject(error) : resolve())),
                    );
                }
            },
        );

        await context.test(
            'unknown users, wrong passwords and disabled accounts share a safe rejection',
            async () => {
                await resetLimits();
                for (const input of [
                    { email: 'missing@example.test', password },
                    { email: admin.normalizedEmail, password: 'incorrect' },
                ]) {
                    const response = await post('login', input);
                    assert.equal(response.status, 401);
                    const body = await response.json();
                    assert.equal(body.code, 'INVALID_CREDENTIALS');
                    assert.equal(JSON.stringify(body).includes(input.password), false);
                }
                assert.equal(
                    (await post('login', { email: admin.normalizedEmail, password, role: 'ADMIN' }))
                        .status,
                    422,
                );
                assert.equal(
                    provisionStaffSchema.safeParse({
                        email: admin.normalizedEmail,
                        password: 'short',
                        role: 'ADMIN',
                    }).success,
                    false,
                );
            },
        );

        await context.test(
            'origin and JSON defenses reject login CSRF and cross-origin rotation',
            async () => {
                await resetLimits();
                const session = await signIn();
                for (const badOrigin of [null, 'https://attacker.example', 'null']) {
                    assert.equal(
                        (await post('refresh', {}, session.cookie, badOrigin)).status,
                        403,
                    );
                    assert.equal(
                        (
                            await post(
                                'login',
                                { email: admin.normalizedEmail, password },
                                undefined,
                                badOrigin,
                            )
                        ).status,
                        403,
                    );
                }
                const invalidType = await fetch(`${endpoint}/login`, {
                    method: 'POST',
                    headers: { Origin: origin, 'Content-Type': 'text/plain' },
                    body: '{}',
                });
                assert.equal(invalidType.status, 415);
                assert.equal((await post('refresh', {}, session.cookie)).status, 200);
                assert.equal(
                    (await post('refresh', {}, `${session.cookie}; ${session.cookie}`)).status,
                    401,
                );
                assert.equal(
                    (await post('refresh', { refreshToken: session.rawRefresh }, session.cookie))
                        .status,
                    422,
                );
                assert.equal((await post('logout', { role: 'ADMIN' }, session.cookie)).status, 422);
            },
        );

        await context.test(
            'rotation consumes parents and reuse commits revocation of every descendant',
            async () => {
                await resetLimits();
                const session = await signIn();
                const child = await service.refresh(session.rawRefresh, 'rotation-check');
                const grandchild = await secondService.refresh(
                    child.refreshToken,
                    'rotation-check',
                );
                assert.notEqual(child.refreshToken, session.rawRefresh);
                await assert.rejects(service.refresh(session.rawRefresh, 'rotation-check'), {
                    status: 401,
                });
                await assert.rejects(
                    secondService.refresh(grandchild.refreshToken, 'rotation-check'),
                    { status: 401 },
                );
                const root = await database.refreshSession.findUniqueOrThrow({
                    where: { tokenHash: tokenHash(session.rawRefresh) },
                });
                const family = await database.refreshSession.findMany({
                    where: { familyId: root.familyId },
                });
                assert.equal(family.length, 3);
                assert.ok(family.every((row) => row.revokedAt !== null));
            },
        );

        await context.test(
            'independent clients serialize a refresh race and revoke the winning child on reuse',
            async () => {
                await resetLimits();
                const session = await signIn();
                const results = await Promise.allSettled([
                    service.refresh(session.rawRefresh, 'race-check'),
                    secondService.refresh(session.rawRefresh, 'race-check'),
                ]);
                assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
                assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
                const winner = results.find((result) => result.status === 'fulfilled');
                assert.ok(winner?.status === 'fulfilled');
                await assert.rejects(service.refresh(winner.value.refreshToken, 'race-check'), {
                    status: 401,
                });
            },
        );

        await context.test(
            'current roles and disabled status override previously issued JWTs',
            async () => {
                await resetLimits();
                const session = await signIn();
                await database.staffUser.update({
                    where: { id: admin.id },
                    data: { role: 'RECEPTIONIST' },
                });
                assert.equal((await service.authenticate(session.access)).role, 'RECEPTIONIST');
                await assert.rejects(service.authenticate(session.access, ['ADMIN']), {
                    status: 403,
                });
                const protectedApp = express();
                protectedApp.get('/admin-only', requireStaff(service, ['ADMIN']), (_req, res) => {
                    res.sendStatus(204);
                });
                protectedApp.use(errorHandler);
                const protectedServer = protectedApp.listen(0, '127.0.0.1');
                await new Promise<void>((resolve, reject) => {
                    protectedServer.once('listening', resolve);
                    protectedServer.once('error', reject);
                });
                try {
                    const address = protectedServer.address();
                    assert.ok(address && typeof address !== 'string');
                    const forbidden = await fetch(`http://127.0.0.1:${address.port}/admin-only`, {
                        headers: { Authorization: `Bearer ${session.access}` },
                    });
                    assert.equal(forbidden.status, 403);
                    assert.equal((await forbidden.json()).code, 'FORBIDDEN');
                } finally {
                    await new Promise<void>((resolve, reject) =>
                        protectedServer.close((error) => (error ? reject(error) : resolve())),
                    );
                }
                await database.staffUser.update({
                    where: { id: admin.id },
                    data: { isActive: false },
                });
                assert.equal((await me(session.access)).status, 401);
                assert.equal(
                    (await post('login', { email: admin.normalizedEmail, password })).status,
                    401,
                );
                assert.equal((await post('refresh', {}, session.cookie)).status, 401);
                await database.staffUser.update({
                    where: { id: admin.id },
                    data: { isActive: true, role: 'ADMIN' },
                });
            },
        );

        await context.test(
            'reusing an ancestor cannot race a valid descendant into an unrevoked session',
            async () => {
                await resetLimits();
                const session = await signIn();
                const child = await service.refresh(session.rawRefresh, 'ancestor-race');
                const root = await database.refreshSession.findUniqueOrThrow({
                    where: { tokenHash: tokenHash(session.rawRefresh) },
                });
                const locker = new pg.Client({ connectionString: url });
                await locker.connect();
                let results: PromiseSettledResult<Awaited<ReturnType<typeof service.refresh>>>[] =
                    [];
                try {
                    await locker.query('BEGIN');
                    await locker.query(
                        'SELECT id FROM refresh_sessions WHERE id = $1::uuid FOR UPDATE',
                        [root.id],
                    );
                    const pending = Promise.allSettled([
                        service.refresh(session.rawRefresh, 'ancestor-race'),
                        secondService.refresh(child.refreshToken, 'ancestor-race'),
                    ]);
                    try {
                        let waiting = 0;
                        const deadline = Date.now() + 5000;
                        while (waiting < 2 && Date.now() < deadline) {
                            await locker.query('SELECT pg_stat_clear_snapshot()');
                            const activity = await locker.query<{ count: string }>(
                                "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'SELECT id FROM refresh_sessions WHERE id%'",
                            );
                            waiting = Number(activity.rows[0].count);
                            if (waiting < 2)
                                await new Promise((resolve) => setTimeout(resolve, 10));
                        }
                        assert.equal(
                            waiting,
                            2,
                            'Both rotations must contend on the same family root.',
                        );
                    } finally {
                        await locker.query('COMMIT');
                        results = await pending;
                    }
                    assert.equal(results[0].status, 'rejected');
                    const family = await database.refreshSession.findMany({
                        where: { familyId: root.id },
                    });
                    assert.ok(family.every((row) => row.revokedAt !== null));
                    if (results[1].status === 'fulfilled') {
                        await assert.rejects(
                            service.refresh(results[1].value.refreshToken, 'ancestor-race'),
                            { status: 401 },
                        );
                    }
                } finally {
                    await locker.end();
                }
            },
        );

        await context.test(
            'logout revokes the family and clears the cookie; existing access expires naturally',
            async () => {
                await resetLimits();
                const session = await signIn();
                const child = await service.refresh(session.rawRefresh, 'logout-check');
                const response = await post('logout', {}, session.cookie);
                assert.equal(response.status, 204);
                assert.match(response.headers.get('set-cookie') ?? '', /Expires=Thu, 01 Jan 1970/);
                await assert.rejects(service.refresh(child.refreshToken, 'logout-check'), {
                    status: 401,
                });
                assert.equal((await me(session.access)).status, 200);
                assert.equal((await post('logout')).status, 204);
            },
        );

        await context.test(
            'JWT validation rejects wrong signatures, algorithms, issuer, audience and expiry',
            async () => {
                const key = new TextEncoder().encode(secret);
                for (const mutation of [
                    'signature',
                    'algorithm',
                    'issuer',
                    'audience',
                    'expired',
                    'type',
                    'scope',
                ]) {
                    const jwt = await new SignJWT({
                        token_use: mutation === 'scope' ? 'guest_access' : 'staff_access',
                    })
                        .setProtectedHeader({
                            alg: mutation === 'algorithm' ? 'HS384' : 'HS256',
                            typ: mutation === 'type' ? 'JWT' : 'at+jwt',
                        })
                        .setSubject(admin.id)
                        .setIssuedAt()
                        .setJti('test-jti')
                        .setIssuer(mutation === 'issuer' ? 'other-issuer' : 'hotel-api')
                        .setAudience(mutation === 'audience' ? 'other-client' : 'hotel-staff')
                        .setExpirationTime(mutation === 'expired' ? -1 : '5m')
                        .sign(mutation === 'signature' ? randomBytes(64) : key);
                    assert.equal((await me(jwt)).status, 401, mutation);
                }
            },
        );

        await context.test(
            'expired refresh sessions are rejected and shared account throttling returns 429',
            async () => {
                await resetLimits();
                const session = await signIn();
                await database.refreshSession.update({
                    where: { tokenHash: tokenHash(session.rawRefresh) },
                    data: {
                        createdAt: new Date(Date.now() - 172800000),
                        expiresAt: new Date(Date.now() - 86400000),
                    },
                });
                assert.equal((await post('refresh', {}, session.cookie)).status, 401);
                await resetLimits();
                for (let attempt = 0; attempt < 10; attempt++) {
                    await assert.rejects(
                        (attempt % 2 === 0 ? service : secondService).login(
                            { email: 'rate-test@example.test', password: 'invalid' },
                            `rate-client-${attempt}`,
                        ),
                        { status: 401 },
                    );
                }
                const limited = await post('login', {
                    email: 'rate-test@example.test',
                    password: 'invalid',
                });
                assert.equal(limited.status, 429);
                assert.equal(limited.headers.get('retry-after'), '900');
                assert.equal((await limited.json()).code, 'RATE_LIMITED');
            },
        );
    } finally {
        await secondDatabase.$disconnect();
        await database.staffUser.update({
            where: { id: admin.id },
            data: { isActive: true, role: 'ADMIN' },
        });
    }
}
