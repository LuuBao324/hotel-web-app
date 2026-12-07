import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStaffSession } from '../src/services/staff-session.ts';
import { StaffApiError, staffApi } from '../src/services/staff-api.ts';

const identity = {
    id: 'fdf44725-c831-4b8d-b806-1db9716ac931',
    normalizedEmail: 'staff@example.test',
    role: 'ADMIN',
};

function deferred() {
    let resolve;
    const promise = new Promise((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

function harness() {
    let marker = { phase: 'active', action: 'login', owner: 'previous-page' };
    let queue = Promise.resolve();
    let cookie = 1;
    let issued = 0;
    let clock = 0;
    const listeners = new Map();
    const tokens = new Map();
    const writes = [];
    const counts = { refresh: 0, login: 0, logout: 0, me: 0, concurrent: 0, maximum: 0, reuse: 0 };
    let staff = { ...identity };
    const controls = {
        refreshGate: null,
        refreshStarted: null,
        meGate: null,
        meStarted: null,
        lostRefresh: false,
        failedLogout: false,
        failedMe: false,
        invalidAccess: false,
    };
    function response() {
        const accessToken = `token-${++issued}`;
        tokens.set(accessToken, { ...staff });
        return { accessToken, expiresIn: 300, staff: { ...staff } };
    }
    const api = {
        async login(email, password) {
            counts.login++;
            if (password === 'incorrect') throw new StaffApiError(401, 'Invalid credentials.');
            staff = { ...identity, normalizedEmail: email };
            cookie = (cookie ?? 0) + 1;
            return response();
        },
        async refresh() {
            counts.refresh++;
            const usedCookie = cookie;
            counts.concurrent++;
            counts.maximum = Math.max(counts.maximum, counts.concurrent);
            controls.refreshStarted?.resolve();
            try {
                await (controls.refreshGate?.promise ?? Promise.resolve());
                if (!usedCookie || cookie !== usedCookie) {
                    counts.reuse++;
                    throw new StaffApiError(401, 'Session ended.');
                }
                cookie++;
                if (controls.lostRefresh)
                    throw new StaffApiError(0, 'Response lost after rotation.');
                controls.invalidAccess = false;
                return response();
            } finally {
                counts.concurrent--;
            }
        },
        async logout() {
            counts.logout++;
            if (controls.failedLogout)
                throw new StaffApiError(0, 'Server sign-out was not confirmed.');
            cookie = null;
        },
        async me(token) {
            counts.me++;
            controls.meStarted?.resolve();
            await (controls.meGate?.promise ?? Promise.resolve());
            if (controls.failedMe) throw new StaffApiError(503, 'Service unavailable.');
            if (!tokens.has(token) || controls.invalidAccess)
                throw new StaffApiError(401, 'Access expired.');
            return { ...staff };
        },
    };
    function coordinator(owner) {
        return {
            owner,
            exclusive(task) {
                const next = queue.then(task);
                queue = next.then(
                    () => undefined,
                    () => undefined,
                );
                return next;
            },
            read() {
                return marker ? { ...marker } : null;
            },
            write(phase, action) {
                marker = { phase, action, owner };
                writes.push({ ...marker });
                queueMicrotask(() => {
                    for (const [other, callback] of listeners) if (other !== owner) callback();
                });
            },
            listen(callback) {
                listeners.set(owner, callback);
                return () => listeners.delete(owner);
            },
        };
    }
    return {
        api,
        controls,
        counts,
        writes,
        coordinator,
        client(owner) {
            return createStaffSession(api, coordinator(owner), () => clock);
        },
        advance(ms) {
            clock += ms;
        },
        marker: () => marker,
        setMarker(value) {
            marker = value;
        },
    };
}

async function settled() {
    // Drain queued storage notifications and the short fake transports, without wall-clock sleeps.
    for (let turn = 0; turn < 30; turn++) await Promise.resolve();
}

test('concurrent bootstrap calls share one refresh and never expose tokens in public state', async () => {
    const h = harness();
    const client = h.client('a');
    assert.deepEqual(await Promise.all([client.ensure(), client.ensure(), client.ensure()]), [
        true,
        true,
        true,
    ]);
    assert.equal(h.counts.refresh, 1);
    assert.equal(client.snapshot().staff.normalizedEmail, identity.normalizedEmail);
    assert.equal(JSON.stringify(client.snapshot()).includes('token-'), false);
    assert.ok(
        h.writes.every((marker) => Object.keys(marker).sort().join(',') === 'action,owner,phase'),
    );
    client.dispose();
});

test('two tabs serialize cookie rotation instead of reusing the same refresh cookie', async () => {
    const h = harness();
    const a = h.client('a');
    const b = h.client('b');
    assert.deepEqual(await Promise.all([a.ensure(), b.ensure()]), [true, true]);
    await settled();
    assert.equal(h.counts.refresh, 2);
    assert.equal(h.counts.maximum, 1);
    assert.equal(h.counts.reuse, 0);
    assert.equal(a.snapshot().status, 'authenticated');
    assert.equal(b.snapshot().status, 'authenticated');
    a.dispose();
    b.dispose();
});

test('a lost refresh response blocks automatic retries, including after reload', async () => {
    const h = harness();
    h.controls.lostRefresh = true;
    const a = h.client('a');
    assert.equal(await a.ensure(), false);
    assert.equal(h.marker().phase, 'uncertain');
    a.dispose();
    const reloaded = h.client('reloaded');
    assert.equal(await reloaded.ensure(), false);
    assert.equal(h.counts.refresh, 1);
    h.controls.lostRefresh = false;
    assert.equal(await reloaded.login('new@example.test', 'fictional-password'), true);
    assert.equal(h.counts.login, 1);
    reloaded.dispose();
});

test('an interrupted tab leaves a marker that requires a fresh login', async () => {
    const h = harness();
    h.setMarker({ phase: 'changing', action: 'refresh', owner: 'closed-tab' });
    const client = h.client('a');
    assert.equal(await client.ensure(), false);
    assert.equal(h.counts.refresh, 0);
    assert.equal(await client.login(identity.normalizedEmail, 'fictional-password'), true);
    client.dispose();
});

test('logout invalidates a delayed refresh result before waiting for its lock', async () => {
    const h = harness();
    h.controls.refreshGate = deferred();
    h.controls.refreshStarted = deferred();
    const client = h.client('a');
    const refresh = client.ensure();
    await h.controls.refreshStarted.promise;
    const logout = client.logout();
    h.controls.refreshGate.resolve();
    assert.equal(await refresh, false);
    assert.equal(await logout, true);
    assert.equal(client.snapshot().status, 'anonymous');
    assert.equal(h.marker().phase, 'signed-out');
    assert.equal(await client.ensure(), false);
    client.dispose();
});

test('a delayed identity response cannot restore access after logout', async () => {
    const h = harness();
    const client = h.client('a');
    await client.ensure();
    h.controls.meGate = deferred();
    h.controls.meStarted = deferred();
    const profile = client.profile();
    await h.controls.meStarted.promise;
    await client.logout();
    h.controls.meGate.resolve();
    assert.equal(await profile, null);
    assert.equal(client.snapshot().staff, null);
    client.dispose();
});

test('sign-out notifications clear the other tab and prevent silent restoration', async () => {
    const h = harness();
    const a = h.client('a');
    const b = h.client('b');
    await Promise.all([a.ensure(), b.ensure()]);
    const refreshCount = h.counts.refresh;
    await a.logout();
    await settled();
    assert.equal(b.snapshot().status, 'anonymous');
    assert.equal(await b.ensure(), false);
    assert.equal(h.counts.refresh, refreshCount);
    a.dispose();
    b.dispose();
});

test('switching accounts replaces the other tab identity without persisting credentials', async () => {
    const h = harness();
    const a = h.client('a');
    const b = h.client('b');
    await Promise.all([a.ensure(), b.ensure()]);
    await a.login('other-staff@example.test', 'fictional-private-password');
    await settled();
    assert.equal(b.snapshot().staff?.normalizedEmail, 'other-staff@example.test');
    const persisted = JSON.stringify(h.writes);
    for (const privateValue of ['other-staff@example.test', 'fictional-private-password', 'token-'])
        assert.equal(persisted.includes(privateValue), false);
    a.dispose();
    b.dispose();
});

test('failed server sign-out remains pending across reload and must be retried before login', async () => {
    const h = harness();
    const a = h.client('a');
    await a.ensure();
    h.controls.failedLogout = true;
    assert.equal(await a.logout(), false);
    a.dispose();
    const reloaded = h.client('reloaded');
    assert.equal(await reloaded.ensure(), false);
    assert.equal(reloaded.snapshot().pendingLogout, true);
    assert.equal(await reloaded.login(identity.normalizedEmail, 'fictional-password'), false);
    assert.equal(h.counts.login, 0);
    h.controls.failedLogout = false;
    assert.equal(await reloaded.logout(), true);
    assert.equal(reloaded.snapshot().pendingLogout, false);
    reloaded.dispose();
});

test('concurrent unauthorized identity reads join one refresh and retry only once', async () => {
    const h = harness();
    const client = h.client('a');
    await client.ensure();
    h.controls.invalidAccess = true;
    const results = await Promise.all([client.profile(), client.profile()]);
    assert.ok(results.every((staff) => staff?.id === identity.id));
    assert.equal(h.counts.refresh, 2);
    client.dispose();
});

test('safe identity read failures remain retryable and expiring access renews on demand', async () => {
    const h = harness();
    const client = h.client('a');
    await client.ensure();
    h.controls.failedMe = true;
    await assert.rejects(client.profile(), { status: 503 });
    assert.equal(client.snapshot().status, 'authenticated');
    h.controls.failedMe = false;
    h.advance(290000);
    assert.equal((await client.profile()).id, identity.id);
    assert.equal(h.counts.refresh, 2);
    client.dispose();
});

test('unavailable coordination or site storage blocks cookie mutations', async () => {
    for (const failingMethod of ['exclusive', 'write']) {
        const h = harness();
        const coordinator = h.coordinator('a');
        coordinator[failingMethod] = () => {
            throw new Error('Coordination unavailable.');
        };
        const client = createStaffSession(h.api, coordinator);
        assert.equal(await client.login(identity.normalizedEmail, 'fictional-password'), false);
        assert.equal(h.counts.login, 0);
        assert.equal(client.snapshot().status, 'uncertain');
        client.dispose();
    }
});

test('even a rejected logout cannot be presented as confirmed server sign-out', async () => {
    const h = harness();
    const client = h.client('a');
    await client.ensure();
    h.api.logout = async () => {
        throw new StaffApiError(401, 'Sign-out rejected.');
    };
    assert.equal(await client.logout(), false);
    assert.equal(h.marker().phase, 'uncertain');
    assert.equal(client.snapshot().pendingLogout, true);
    client.dispose();
});

test('authorized writes retry only a rejected bearer token, never an uncertain network result', async () => {
    const h = harness();
    const client = h.client('a');
    await client.ensure();
    let calls = 0;
    assert.equal(
        await client.authorized(async () => {
            calls++;
            if (calls === 1) throw new StaffApiError(401, 'Expired before write.');
            return 'saved';
        }),
        'saved',
    );
    assert.equal(calls, 2);
    assert.equal(h.counts.refresh, 2);
    calls = 0;
    await assert.rejects(
        client.authorized(async () => {
            calls++;
            throw new StaffApiError(0, 'Write result unknown.');
        }),
        { status: 0 },
    );
    assert.equal(calls, 1);
    client.dispose();
});

test('a rejected operation cannot be retried under a newly signed-in account', async () => {
    const h = harness();
    const client = h.client('a');
    await client.ensure();
    const started = deferred();
    const gate = deferred();
    let calls = 0;
    const operation = client.authorized(async () => {
        calls++;
        started.resolve();
        await gate.promise;
        throw new StaffApiError(401, 'Old access rejected.');
    });
    const outcome = assert.rejects(operation, { status: 409 });
    await started.promise;
    await client.login('different@example.test', 'fictional-password');
    gate.resolve();
    await outcome;
    assert.equal(calls, 1);
    client.dispose();
});

test('repeated bearer rejection ends locally after one refresh instead of looping writes', async () => {
    const h = harness();
    const client = h.client('a');
    await client.ensure();
    let calls = 0;
    await assert.rejects(
        client.authorized(async () => {
            calls++;
            throw new StaffApiError(401, 'No access.');
        }),
        { status: 401 },
    );
    assert.equal(calls, 2);
    assert.equal(h.counts.refresh, 2);
    assert.equal(client.snapshot().status, 'anonymous');
    client.dispose();
});

test('an operation waiting for refresh is cancelled when another login starts', async () => {
    const h = harness();
    const client = h.client('a');
    await client.ensure();
    h.advance(290000);
    h.controls.refreshGate = deferred();
    h.controls.refreshStarted = deferred();
    let calls = 0;
    const operation = client.authorized(async () => {
        calls++;
        return 'saved';
    });
    const outcome = assert.rejects(
        operation,
        (error) => error.status === 401 || error.status === 409,
    );
    await h.controls.refreshStarted.promise;
    const switched = client.login('different@example.test', 'fictional-password');
    h.controls.refreshGate.resolve();
    await switched;
    await outcome;
    assert.equal(calls, 0);
    client.dispose();
});

test('a late identity read cannot overwrite a role obtained by a newer refresh', async () => {
    const h = harness();
    const client = h.client('a');
    await client.ensure();
    h.controls.meGate = deferred();
    h.controls.meStarted = deferred();
    const oldProfile = client.profile();
    await h.controls.meStarted.promise;
    const refresh = h.api.refresh;
    h.api.refresh = async () => {
        const result = await refresh();
        return { ...result, staff: { ...result.staff, role: 'RECEPTIONIST' } };
    };
    let calls = 0;
    await client.authorized(async () => {
        calls++;
        if (calls === 1) throw new StaffApiError(401, 'Expired.');
        return 'read';
    });
    h.controls.meGate.resolve();
    assert.equal(await oldProfile, null);
    assert.equal(client.snapshot().staff.role, 'RECEPTIONIST');
    client.dispose();
});

test('the HTTP client validates runtime identities and uses cookies without storing tokens', async () => {
    const original = globalThis.fetch;
    const calls = [];
    try {
        globalThis.fetch = async (_url, options) => {
            calls.push(options);
            return Response.json({
                data: {
                    accessToken: 'header.payload.signature',
                    tokenType: 'Bearer',
                    expiresIn: 300,
                    staff: { ...identity, role: 'OWNER' },
                },
            });
        };
        await assert.rejects(staffApi.login(identity.normalizedEmail, 'fictional-password'), {
            status: 0,
        });
        assert.equal(calls.length, 1);
        assert.equal(calls[0].credentials, 'same-origin');
        assert.equal(calls[0].cache, 'no-store');
        assert.equal(calls[0].headers.Origin, undefined);
        globalThis.fetch = async () =>
            Response.json({ data: { ...identity, role: 'ADMINISTRATOR' } });
        await assert.rejects(staffApi.me('test-access-token'), { status: 0 });
    } finally {
        globalThis.fetch = original;
    }
});
